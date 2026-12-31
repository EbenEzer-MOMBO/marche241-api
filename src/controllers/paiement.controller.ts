import { Request, Response } from 'express';
import axios from 'axios';
import { TransactionModel } from '../models/transaction.model';
import { CommandeModel } from '../models/commande.model';
import { StatutPaiement, Transaction, MethodePaiement, Commande } from '../lib/database-types';
import { ProduitModel } from '../models/produit.model';
import { VendeurModel } from '../models/vendeur.model';
import { WhatsappSubscriberModel } from '../models/whatsapp_subscriber.model';
import { WhatsAppService } from '../services/whatsapp.service';
import { PushService } from '../services/push.service';
import { BilletService } from '../services/billet.service';
import { BilletModel } from '../models/billet.model';
import { BoostModel } from '../models/boost.model';
import { BoostService } from '../services/boost.service';
import { PubliciteModel } from '../models/publicite.model';
import { PubliciteService } from '../services/publicite.service';
import { CampagneAchatModel } from '../models/campagne.model';
import { CampagneService } from '../services/campagne.service';
import { logger } from '../utils/logger';
import { notifier } from '../services/telegram.service';
import { formaterFcfa } from '../lib/boost/devis';
import { normaliserTauxMarge } from '../lib/marge/marge';
import { montantAttenduPourPaiement } from '../lib/marge/montant-attendu';
import { BoutiqueModel } from '../models/boutique.model';
import { viaRelaisEbilling } from '../lib/ebilling-relais';
import { CoupureOperateurService, OperateurIndisponibleErreur, doitCouperMoov } from '../services/coupure-operateur.service';

/** Notification Telegram de l'équipe pour une commande payée (sans attente : n'interrompt jamais le flux). */
function notifierEquipeCommande(commande: Commande, montantPaye: number, systeme: string | null | undefined): void {
  void (async () => {
    const boutique = await BoutiqueModel.getBoutiqueById(commande.boutique_id).catch(() => null);
    await notifier('commande_payee', {
      titre: `Commande ${commande.numero_commande} payée`,
      lignes: [
        `Boutique : ${boutique?.nom ?? `#${commande.boutique_id}`}`,
        `Payé : ${formaterFcfa(montantPaye)}${montantPaye < commande.total ? ` sur ${formaterFcfa(commande.total)}` : ''}${systeme ? ` (${systeme})` : ''}`,
        `Client : ${commande.client_nom}`
      ],
      lien: '/commandes'
    });
  })().catch(() => undefined);
}

const PREFIXE_ANOMALIE = 'ANOMALIE :';
const MESSAGE_COMMANDE_A_REGULARISER =
  "Votre paiement a bien été reçu, mais votre commande n'a pas pu être confirmée (article momentanément indisponible). Notre équipe vous contacte pour la régulariser ou vous rembourser.";

/** Paiement reçu mais commande non confirmée : trace sur la transaction + alerte Telegram de l'équipe (jamais bloquant). */
async function signalerCommandeARegulariser(
  commande: Commande,
  transaction: Transaction,
  montantPaye: number,
  raison: string
): Promise<void> {
  logger.error(`[PaiementController] Commande ${commande.numero_commande} payée mais non confirmée: ${raison}`);
  // La note de confirmation (état eBilling, système de paiement) est conservée : utile pour rembourser
  const noteAnomalie = `${PREFIXE_ANOMALIE} paiement reçu, commande non confirmée (${raison}). Régularisation ou remboursement à faire.`;
  const noteExistante = (await TransactionModel.getTransactionById(transaction.id).catch(() => null))?.notes ?? transaction.notes;
  await TransactionModel.updateTransaction(transaction.id, {
    notes: noteExistante ? `${noteAnomalie} | ${noteExistante}` : noteAnomalie
  }).catch((err: any) => logger.error('[PaiementController] Annotation de la transaction impossible:', err?.message));

  void notifier('commande_a_regulariser', {
    titre: `Commande ${commande.numero_commande} payée mais non confirmée`,
    lignes: [
      `Payé : ${formaterFcfa(montantPaye)}`,
      `Client : ${commande.client_nom} (${commande.client_telephone})`,
      `Cause : ${raison}`
    ],
    lien: '/commandes'
  }).catch(() => undefined);
}

export class PaiementController {
  private static ebillingTokenCache: { value: string; expiresAt: number } | null = null;

  private static mapPaymentSystemToMethode(paymentSystemName: string | null | undefined): MethodePaiement | undefined {
    if (!paymentSystemName) {
      return undefined;
    }

    const name = paymentSystemName.toLowerCase();
    if (name === 'airtelmoney' || name === 'airtel_money') {
      return 'airtel_money';
    }
    if (name === 'moovmoney1' || name === 'moovmoney' || name === 'moov_money') {
      return 'moov_money';
    }
    if (name.includes('orabank') || name === 'visa' || name === 'mastercard' || name.includes('card')) {
      return 'carte_bancaire';
    }

    return 'mobile_money';
  }


  /**
   * Vérifie que le montant d'une transaction correspond au montant attendu selon le type de paiement
   * @param transaction Transaction à vérifier
   * @param commandePrechargee Commande déjà chargée (évite un SELECT redondant)
   * @returns {Promise<boolean>} true si le montant est correct, false sinon
   */
  private static async verifierMontantTransaction(
    transaction: Transaction,
    commandePrechargee?: Awaited<ReturnType<typeof CommandeModel.getCommandeById>> | null
  ): Promise<{ isValid: boolean, message?: string, commande?: Awaited<ReturnType<typeof CommandeModel.getCommandeById>> }> {
    try {
      // Transaction de boost publicitaire : le montant doit être le total figé à la soumission
      if (transaction.boost_id) {
        const boost = await BoostModel.getById(transaction.boost_id);
        if (!boost) {
          return { isValid: false, message: `Boost ${transaction.boost_id} non trouvé` };
        }
        if (Math.abs(boost.total_fcfa - transaction.montant) > 1) {
          logger.error(`[PaiementController] Montant boost incorrect: ${transaction.montant} au lieu de ${boost.total_fcfa}`);
          return {
            isValid: false,
            message: `Montant de la transaction (${transaction.montant} FCFA) non conforme au montant du boost (${boost.total_fcfa} FCFA)`
          };
        }
        return { isValid: true };
      }

      // Transaction de publicité interne : même contrôle sur le total figé à la soumission
      if (transaction.publicite_id) {
        const publicite = await PubliciteModel.getById(transaction.publicite_id);
        if (!publicite) {
          return { isValid: false, message: `Publicité ${transaction.publicite_id} non trouvée` };
        }
        if (Math.abs(publicite.total_fcfa - transaction.montant) > 1) {
          logger.error(`[PaiementController] Montant publicité incorrect: ${transaction.montant} au lieu de ${publicite.total_fcfa}`);
          return {
            isValid: false,
            message: `Montant de la transaction (${transaction.montant} FCFA) non conforme au montant de la publicité (${publicite.total_fcfa} FCFA)`
          };
        }
        return { isValid: true };
      }

      // Pack de crédits d'envoi : prix figé à l'achat
      if (transaction.campagne_achat_id) {
        const achat = await CampagneAchatModel.getById(transaction.campagne_achat_id);
        if (!achat) {
          return { isValid: false, message: `Achat de pack ${transaction.campagne_achat_id} non trouvé` };
        }
        if (Math.abs(achat.total_fcfa - transaction.montant) > 1) {
          logger.error(`[PaiementController] Montant pack incorrect: ${transaction.montant} au lieu de ${achat.total_fcfa}`);
          return {
            isValid: false,
            message: `Montant de la transaction (${transaction.montant} FCFA) non conforme au prix du pack (${achat.total_fcfa} FCFA)`
          };
        }
        return { isValid: true };
      }

      const commandeId = transaction.commande_id;
      if (!commandeId) {
        return { isValid: true };
      }

      const commande = commandePrechargee ?? await CommandeModel.getCommandeById(commandeId);
      if (!commande) {
        logger.error(`[PaiementController] Commande ${commandeId} non trouvée`);
        return { isValid: false, message: `Commande ${commandeId} non trouvée` };
      }

      // Vérifier que la commande a des articles
      const articles = commande.articles;
      if (!articles || articles.length === 0) {
        logger.error(`[PaiementController] Aucun article trouvé pour la commande ${commandeId}`);
        return { isValid: false, message: `Aucun article trouvé pour la commande ${commandeId}` };
      }

      // Calculer le total des articles (prix HT sans majoration)
      const totalArticles = articles.reduce((sum, article) => {
        return sum + (article.prix_unitaire * article.quantite);
      }, 0);

      const fraisLivraison = commande.frais_livraison || 0;
      const montantTransaction = transaction.montant;

      // Taux figé sur la commande à sa création : un changement de marge du vendeur
      // ne doit pas invalider les paiements d'une commande déjà passée
      const tauxMarge = normaliserTauxMarge(commande.taux_marge);
      const attendu = montantAttenduPourPaiement(
        transaction.type_paiement,
        { totalArticles, fraisLivraison },
        tauxMarge,
        commande.marge_plafonnee ?? null
      );

      if (!attendu) {
        // Paiement complémentaire : pas de montant de référence à contrôler
        return { isValid: true, commande };
      }

      if (attendu.typeInconnu) {
        logger.warn(`[PaiementController] Type de paiement non reconnu: ${transaction.type_paiement}`);
      }

      const { montant: montantAttendu, description: typePaiementDescription } = attendu;

      const difference = Math.abs(montantAttendu - montantTransaction);
      if (difference > 2) {
        logger.error(`[PaiementController] Montant incorrect: différence de ${difference}`);
        return {
          isValid: false,
          message: `Montant de la transaction (${montantTransaction} FCFA) non conforme au montant attendu pour ${typePaiementDescription} (${montantAttendu} FCFA)`,
          commande
        };
      }

      return { isValid: true, commande };
    } catch (error: any) {
      logger.error(`[PaiementController] Erreur lors de la vérification du montant:`, error);
      return { isValid: false, message: 'Erreur lors de la vérification du montant' };
    }
  }

  /** Opérateurs mobile money actuellement proposables au paiement. */
  static async disponibilite(_req: Request, res: Response): Promise<void> {
    const reprise = await CoupureOperateurService.repriseMoov();
    res.status(200).json({ success: true, moov: { disponible: !reprise, reprise_a: reprise } });
  }

  /**
   * Initialise un paiement mobile (Airtel Money ou Moov Money)
   * @param req Requête HTTP
   * @param res Réponse HTTP
   */
  static async initierPaiementMobile(req: Request, res: Response): Promise<void> {
    try {

      // Utiliser les données validées par le middleware
      const validatedData = (req as any).validatedBody || req.body;

      const {
        email,
        msisdn,
        amount,
        reference,
        payment_system,
        description,
        lastname,
        firstname
      } = validatedData;

      // Moov coupé : refuser avant de créer une facture eBilling
      if (payment_system === 'moovmoney' && await CoupureOperateurService.repriseMoov()) {
        const indisponible = new OperateurIndisponibleErreur();
        res.status(503).json({ success: false, code: indisponible.code, message: indisponible.message });
        return;
      }

      // Récupérer le jeton d'accès
      const accessToken = await PaiementController.getAccessToken();

      // Créer la facture
      const factureData = {
        email,
        msisdn,
        amount,
        reference,
        description,
        lastname,
        firstname
      };

      const factureResponse = await PaiementController.creerFacture(factureData, accessToken);

      if (factureResponse && factureResponse.response && factureResponse.response.e_bills && factureResponse.response.e_bills[0] && factureResponse.response.e_bills[0].bill_id) {
        // Récupérer l'ID de la facture
        const billId = factureResponse.response.e_bills[0].bill_id;

        // Recherche de la transaction avec référence
        const transaction = await TransactionModel.getTransactionByReference(reference);

        let payment_system_ebilling = '';
        if (payment_system === 'airtelmoney') {
          payment_system_ebilling = 'airtelmoney';
        } else if (payment_system === 'moovmoney') {
          payment_system_ebilling = 'moovmoney1';
        }

        // Envoyer le push USSD
        const ussdData = {
          bill_id: billId,
          payment_system_name: payment_system_ebilling,
          payer_msisdn: msisdn
        };

        await PaiementController.envoyerUSSDPush(ussdData, accessToken);

        res.status(200).json({
          success: true,
          bill_id: billId,
          message: 'Paiement mobile initialisé avec succès'
        });

      } else {
        res.status(400).json({
          success: false,
          message: 'Erreur lors de la création de la facture'
        });
      }
    } catch (error: any) {
      logger.error('[PaiementController] Exception dans initierPaiementMobile:', error);
      logger.error('[PaiementController] Stack trace:', error.stack);

      if (error instanceof OperateurIndisponibleErreur) {
        res.status(503).json({ success: false, code: error.code, message: error.message });
        return;
      }

      res.status(500).json({
        success: false,
        message: 'Erreur lors de l\'initialisation du paiement mobile',
        error: error.message
      });
    }
  }

  /**
   * Initialise un paiement par carte bancaire (Visa)
   * @param req Requête HTTP
   * @param res Réponse HTTP
   */
  static async initierPaiementVisa(req: Request, res: Response): Promise<void> {
    try {

      // Utiliser les données validées par le middleware
      const validatedData = (req as any).validatedBody || req.body;

      const {
        transaction_id,
        return_url,
        email,
        msisdn,
        lastname,
        firstname
      } = validatedData;


      const transaction = await TransactionModel.getTransactionById(parseInt(transaction_id));
      if (!transaction) {
        res.status(404).json({
          success: false,
          message: 'Transaction non trouvée'
        });
        return;
      }

      if (transaction.statut !== 'en_attente') {
        res.status(400).json({
          success: false,
          message: 'Cette transaction n\'est plus en attente de paiement'
        });
        return;
      }

      const montantVerification = await PaiementController.verifierMontantTransaction(transaction);

      if (!montantVerification.isValid) {
        logger.error(`[PaiementController] Erreur de vérification du montant: ${montantVerification.message}`);
        res.status(400).json({
          success: false,
          message: montantVerification.message || 'Montant de la transaction non conforme'
        });
        return;
      }

      const accessToken = await PaiementController.getAccessToken();

      const factureResponse = await PaiementController.creerFacture({
        email: email || 'client@example.com',
        msisdn: msisdn || '00000000000',
        amount: transaction.montant,
        reference: transaction.reference_transaction,
        description: `Paiement commande ${transaction.commande_id}`,
        lastname: lastname || 'Client',
        firstname: firstname || ''
      }, accessToken);

      if (factureResponse && factureResponse.response && factureResponse.response.e_bills && factureResponse.response.e_bills[0] && factureResponse.response.e_bills[0].bill_id) {
        const billId = factureResponse.response.e_bills[0].bill_id;

        await TransactionModel.updateTransaction(transaction.id, {
          statut: 'en_attente' as StatutPaiement,
          methode_paiement: 'carte_bancaire',
          reference_operateur: billId
        });

        res.status(200).json({
          success: true,
          redirect: true,
          url: PaiementController.urlRedirectionCarte(billId, return_url),
          bill_id: billId,
          message: 'Redirection vers la plateforme de paiement Visa...'
        });
      } else {
        res.status(500).json({
          success: false,
          message: 'Erreur lors de la création de la facture pour le paiement Visa'
        });
      }
    } catch (error: any) {
      // Ne pas logger l'objet AxiosError entier : config.headers contient jetons et clé du relais
      logger.error(
        `[PaiementController] Exception dans initierPaiementVisa: ${error.message}`,
        { statut: error.response?.status, detail: error.response?.data }
      );
      res.status(500).json({
        success: false,
        message: 'Erreur lors de l\'initialisation du paiement Visa',
        error: error.message
      });
    }
  }

  /**
   * Vérifie l'état d'un paiement
   * @param req Requête HTTP
   * @param res Réponse HTTP
   */
  static async verifierPaiement(req: Request, res: Response): Promise<void> {
    try {
      const validatedParams = (req as any).validatedParams || req.params;
      const { bill_id } = validatedParams;

      // Short-circuit: ne pas rappeler Ebilling si la transaction est déjà finalisée
      const existing = await TransactionModel.findByReferenceOperateur(bill_id);
      if (existing && (existing.statut === 'paye' || existing.statut === 'echec' || existing.statut === 'rembourse')) {
        const anomalie = existing.statut === 'paye' && (existing.notes ?? '').startsWith(PREFIXE_ANOMALIE);
        res.status(200).json({
          success: existing.statut === 'paye',
          ...(anomalie && { needs_review: true }),
          message: anomalie
            ? MESSAGE_COMMANDE_A_REGULARISER
            : existing.statut === 'paye'
              ? 'Le paiement a déjà été confirmé'
              : `Paiement déjà en statut ${existing.statut}`,
          status: existing.statut,
          transaction: existing,
          cached: true
        });
        return;
      }

      const result = await PaiementController.processPaymentVerification(bill_id, existing);

      if (result.success && result.needsReview) {
        // Paiement reçu mais commande non confirmée : ne pas afficher un succès générique
        res.status(200).json({
          success: true,
          needs_review: true,
          message: result.message,
          status: result.billState,
          transaction: result.transaction
        });
      } else if (result.success) {
        res.status(200).json({
          success: true,
          message: 'Le paiement a été confirmé avec succès',
          status: result.billState,
          transaction: result.transaction
        });
      } else if (result.state === 'ready') {
        res.status(200).json({
          success: false,
          message: result.message,
          state: result.state,
          transaction: result.transaction
        });
      } else {
        res.status(200).json({
          success: false,
          message: result.message,
          state: result.state
        });
      }
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: 'Erreur lors de la vérification du paiement',
        error: error.message
      });
    }
  }

  /**
   * Récupère le jeton d'accès pour l'API de paiement
   * @private
   * @returns Jeton d'accès
   */
  /**
   * URL de la page de paiement carte eBilling ; `bill_id` est ajouté à l'URL de retour.
   */
  static urlRedirectionCarte(billId: string, returnUrl: string): string {
    const cardRedirectBase = process.env.EBILLING_CARD_REDIRECT_BASE || 'https://staging.billing-easy.net/';
    const cardOperator = process.env.EBILLING_CARD_OPERATOR || 'ORABANK_NG';

    const returnWithBill = new URL(returnUrl);
    returnWithBill.searchParams.set('bill_id', billId);

    const redirectUrl = new URL(cardRedirectBase);
    redirectUrl.searchParams.set('invoice', billId);
    redirectUrl.searchParams.set('operator', cardOperator);
    redirectUrl.searchParams.set('redirect', '1');
    redirectUrl.searchParams.set('redirect_url', returnWithBill.toString());

    return redirectUrl.toString();
  }

  static async getAccessToken(): Promise<string> {
    try {
      const cached = PaiementController.ebillingTokenCache;
      if (cached && Date.now() < cached.expiresAt) {
        return cached.value;
      }

      const authUrl = process.env.EBILLING_AUTH_URL || "https://staging.billing-easy.net/shap/api/v1/merchant/auth";
      const apiId = process.env.EBILLING_API_ID || '';
      const apiSecret = process.env.EBILLING_API_SECRET || '';

      const authData = new URLSearchParams();
      authData.append('api_id', apiId);
      authData.append('api_secret', apiSecret);

      const req = viaRelaisEbilling({
        url: authUrl,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
      const response = await axios.post(req.url, authData, { headers: req.headers });

      if (response.data && response.data.access_token) {
        const expiresInSec = Number(response.data.expires_in) || 3600;
        const safetySkewMs = 60_000;
        PaiementController.ebillingTokenCache = {
          value: response.data.access_token,
          expiresAt: Date.now() + Math.max(expiresInSec * 1000 - safetySkewMs, 60_000)
        };
        return response.data.access_token;
      } else {
        throw new Error("Erreur lors de l'authentification");
      }
    } catch (error: any) {
      PaiementController.ebillingTokenCache = null;
      throw new Error(`Erreur lors de l'obtention du jeton d'accès: ${error.message}`);
    }
  }

  /**
   * Crée une facture sur la plateforme de paiement
   * @private
   * @param paymentData Données du paiement
   * @param accessToken Jeton d'accès
   * @returns Réponse de l'API
   */
  static async creerFacture(paymentData: any, accessToken: string): Promise<any> {
    try {
      const paymentUrl = process.env.EBILLING_CREATE_INVOICE_URL || "https://staging.billing-easy.net/shap/api/v1/merchant/create-invoice";

      const globalArray = {
        payer_email: paymentData.email,
        payer_msisdn: paymentData.msisdn,
        amount: paymentData.amount,
        short_description: paymentData.description,
        label: paymentData.reference,
        payer_last_name: paymentData.lastname,
        payer_first_name: paymentData.firstname || ''
      };

      const req = viaRelaisEbilling({
        url: paymentUrl,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`
        }
      });
      const response = await axios.post(req.url, globalArray, { headers: req.headers });

      return response.data;
    } catch (error: any) {
      // eBilling détaille la cause dans le corps (ex. « missing required field payer_first_name »)
      const detail = error.response?.data?.error_description ?? error.response?.data?.message;
      throw new Error(`Erreur lors de la création de la facture: ${error.message}${detail ? ` (${detail})` : ''}`);
    }
  }

  /**
   * Envoie un push USSD pour le paiement mobile
   * @private
   * @param ussdData Données USSD
   * @param accessToken Jeton d'accès
   * @returns Réponse de l'API
   */
  static async envoyerUSSDPush(ussdData: any, accessToken: string): Promise<any> {
    try {
      const ussdPushUrl = process.env.EBILLING_SEND_USSD_PUSH_URL || "https://staging.billing-easy.net/shap/api/v1/merchant/send-ussd-push";

      const req = viaRelaisEbilling({
        url: ussdPushUrl,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`
        }
      });
      const response = await axios.post(req.url, ussdData, { headers: req.headers });

      return response.data;
    } catch (error: any) {
      // Opérateur et corps de la réponse eBilling : seule trace exploitable auprès de leur support
      const statut: number | undefined = error.response?.status;
      logger.error(`[PaiementController] Push USSD refusé (${ussdData.payment_system_name}, HTTP ${statut ?? 'sans réponse'}) : ${JSON.stringify(error.response?.data ?? null).slice(0, 500)}`);
      if (doitCouperMoov(ussdData.payment_system_name, statut, ussdData.payer_msisdn)) {
        await CoupureOperateurService.couperMoov();
        throw new OperateurIndisponibleErreur();
      }
      throw new Error(`Erreur lors de l'envoi du push USSD: ${error.message}`);
    }
  }

  /**
   * Vérifie l'état d'un paiement
   * @private
   * @param billId ID de la facture
   * @returns Résultat de la vérification
   */
  /**
   * Vérifie une facture Ebilling et met à jour transaction/commande si payée.
   * Exposé pour la réconciliation cron après 1h.
   */
  static async processPaymentVerification(
    billId: string,
    transactionPrechargee?: Transaction | null
  ): Promise<any> {
    try {

      const SERVER_URL = process.env.EBILLING_SERVER_URL || "https://stg.billing-easy.com/api/v1/merchant/e_bills";
      const USER_NAME = process.env.EBILLING_USER_NAME || '';
      const SHARED_KEY = process.env.EBILLING_SHARED_KEY || '';

      // Vérifier l'état du bill
      const checkBillUrl = `${SERVER_URL}/${billId}`;


      let billState: string | null = null;
      let psTransactionId: string | null = null;
      let paymentSystemName: string | null = null;

      try {
        // Accepter tous les types de contenu, comme dans l'implémentation PHP
        const req = viaRelaisEbilling({
          url: checkBillUrl,
          headers: { 'Accept': '*/*' },
          auth: { username: USER_NAME, password: SHARED_KEY }
        });
        const response = await axios.get(req.url, { auth: req.auth, headers: req.headers });


        if (response.status !== 200) {
          return {
            success: false,
            message: `Erreur lors de la vérification du paiement: Statut ${response.status}`
          };
        }

        const billInfo = response.data;

        // Récupérer les informations importantes de la facture
        billState = billInfo.state || null;
        psTransactionId = billInfo.ps_transaction_id || null;
        paymentSystemName = billInfo.payment_system_name || null;

      } catch (axiosError: any) {
        logger.error(`[PaiementController] Erreur axios lors de la vérification:`, axiosError.message);
        if (axiosError.response) {
          logger.error(`[PaiementController] Détails de la réponse d'erreur:`, {
            status: axiosError.response.status,
            data: axiosError.response.data
          });
        }
        return {
          success: false,
          message: 'Erreur lors de la communication avec le serveur de paiement'
        };
      }

      // Rechercher la transaction associée (réutilise celle du short-circuit si déjà chargée)
      const transaction = transactionPrechargee ?? await TransactionModel.findByReferenceOperateur(billId);

      if (!transaction) {
        return {
          success: false,
          message: "Transaction non trouvée pour cette facture."
        };
      }


      // Traiter selon l'état de la facture
      if (billState === 'processed' || billState === 'paid') {
        // Charger la commande une seule fois (réutilisée pour montant + update)
        let commande = transaction.commande_id
          ? await CommandeModel.getCommandeById(transaction.commande_id)
          : null;

        const montantVerification = await PaiementController.verifierMontantTransaction(transaction, commande);

        if (!montantVerification.isValid) {
          logger.error(`[PaiementController] Erreur de vérification du montant: ${montantVerification.message}`);
          return {
            success: false,
            message: montantVerification.message || 'Montant de la transaction non conforme',
            needsReview: true
          };
        }

        if (montantVerification.commande) {
          commande = montantVerification.commande;
        }

        const methode_paiement = PaiementController.mapPaymentSystemToMethode(paymentSystemName);

        const statutTransaction: StatutPaiement = 'paye';

        const updateData: any = {
          statut: statutTransaction,
          reference_operateur: billId,
          reference_transaction: psTransactionId,
          date_confirmation: new Date(),
          notes: `Paiement confirmé via API. État: ${billState}${paymentSystemName ? `, Système: ${paymentSystemName}` : ''}`
        };

        if (methode_paiement) {
          updateData.methode_paiement = methode_paiement;
        }

        await TransactionModel.updateTransaction(transaction.id, updateData);

        // Paiement à l'acte d'un boost publicitaire : passage en file de validation (pas de notification de commande)
        if (transaction.boost_id) {
          try {
            await BoostService.confirmerPaiement(transaction.boost_id, transaction.id, transaction.montant);
          } catch (boostError: any) {
            logger.error(`[PaiementController] Confirmation du boost ${transaction.boost_id}:`, boostError.message);
          }
        }

        // Paiement à l'acte d'une bannière sponsorisée : passage en file de validation
        if (transaction.publicite_id) {
          try {
            await PubliciteService.confirmerPaiement(transaction.publicite_id, transaction.id, transaction.montant);
          } catch (publiciteError: any) {
            logger.error(`[PaiementController] Confirmation de la publicité ${transaction.publicite_id}:`, publiciteError.message);
          }
        }

        // Pack de crédits d'envoi : crédité sur le solde de la boutique
        if (transaction.campagne_achat_id) {
          try {
            await CampagneService.confirmerAchat(transaction.campagne_achat_id);
          } catch (campagneError: any) {
            logger.error(`[PaiementController] Crédit du pack ${transaction.campagne_achat_id}:`, campagneError.message);
          }
        }

        if (transaction.commande_id && commande) {
          const montantPaye = await CommandeModel.getMontantPaye(transaction.commande_id);

          let nouveauStatutPaiement: StatutPaiement;
          let nouveauStatutCommande = commande.statut;

          if (montantPaye <= 0) {
            nouveauStatutPaiement = 'en_attente';
          } else if (montantPaye < commande.total) {
            nouveauStatutPaiement = 'partiellement_paye';
          } else {
            nouveauStatutPaiement = 'paye';
          }

          if (montantPaye > 0 && commande.statut === 'en_attente') {
            const estEvenement = await BilletService.isCommandeEvenement(commande);
            nouveauStatutCommande = estEvenement ? 'livree' : 'confirmee';
          }

          await CommandeModel.updatePaymentStatus(
            transaction.commande_id,
            nouveauStatutPaiement,
            updateData.methode_paiement || commande.methode_paiement
          );

          if (nouveauStatutCommande !== commande.statut) {
            try {
              await CommandeModel.updateCommandeStatus(transaction.commande_id, nouveauStatutCommande);
            } catch (confirmationError: any) {
              // Le paiement est réel mais la commande n'a pas pu être confirmée (ex. stock épuisé entre-temps) :
              // on ne le présente pas comme un échec au client et on alerte l'équipe pour régulariser ou rembourser.
              await signalerCommandeARegulariser(
                commande, transaction, montantPaye, confirmationError?.message ?? String(confirmationError)
              );
              return {
                success: true,
                needsReview: true,
                message: MESSAGE_COMMANDE_A_REGULARISER,
                billState: billState,
                transaction: await TransactionModel.getTransactionById(transaction.id)
              };
            }
          }

          if (commande.client_telephone) {
            try {
              await WhatsappSubscriberModel.subscribe(commande.client_telephone, commande.client_nom);
            } catch (subError: any) {
              logger.error(`[PaiementController] Échec de l'abonnement automatique WhatsApp pour ${commande.client_telephone}:`, subError.message);
            }
          }

          // Notifications + billets au premier paiement (confirmee ou livree pour un événement)
          if (
            commande.statut === 'en_attente' &&
            (nouveauStatutCommande === 'confirmee' || nouveauStatutCommande === 'livree')
          ) {
            let billetsUrl: string | null = null;
            try {
              billetsUrl = await BilletService.emitSiCommandeEvenement(commande);
            } catch (billetError: any) {
              logger.error('[PaiementController] Émission des billets:', billetError.message);
            }
            await this.sendConfirmationNotifications(transaction.commande_id, montantPaye, billetsUrl);
            notifierEquipeCommande(commande, montantPaye, paymentSystemName);
          }
        }

        return {
          success: true,
          message: "Le paiement a été confirmé avec succès.",
          billState: billState,
          transaction: await TransactionModel.getTransactionById(transaction.id)
        };
      } else {
        // Mettre à jour la transaction avec les informations disponibles
        if (paymentSystemName) {
          const methode_paiement = PaiementController.mapPaymentSystemToMethode(paymentSystemName);
          if (methode_paiement) {
            await TransactionModel.updateTransaction(transaction.id, {
              methode_paiement: methode_paiement,
              notes: `Paiement en attente. Système de paiement: ${paymentSystemName}`
            });
          }
        }

        return {
          success: false,
          message: "Paiement en attente de confirmation. La facture est prête pour le paiement.",
          state: billState,
          transaction: await TransactionModel.getTransactionById(transaction.id)
        };
      }

      return {
        success: false,
        message: `Paiement en attente de confirmation. État: ${billState}`,
        state: billState
      };
    } catch (error: any) {
      // Le détail reste dans les journaux : cette réponse est publique
      logger.error('[PaiementController] Exception dans la vérification du paiement:', error);
      return {
        success: false,
        message: 'Erreur lors de la vérification'
      };
    }
  }

  /**
   * Réconciliation des transactions encore en_attente après le délai configuré.
   * Relit l'état Ebilling : paid/processed → confirmation ; ready/expired → échec + WhatsApp.
   */
  static async reconcileStalePayments(): Promise<{
    confirmations: number;
    echecs_notifies: number;
    erreurs: number;
    timeout_minutes: number;
    examined: number;
  }> {
    const timeoutMinutes = Math.max(
      1,
      parseInt(process.env.PAYMENT_RECONCILE_AFTER_MINUTES || '60', 10) || 60
    );

    const SERVER_URL = process.env.EBILLING_SERVER_URL || 'https://stg.billing-easy.com/api/v1/merchant/e_bills';
    const USER_NAME = process.env.EBILLING_USER_NAME || '';
    const SHARED_KEY = process.env.EBILLING_SHARED_KEY || '';

    let confirmations = 0;
    let echecs_notifies = 0;
    let erreurs = 0;

    const staleTransactions = await TransactionModel.getStalePendingTransactions(timeoutMinutes);
    logger.info(
      `[PaiementController] Réconciliation: ${staleTransactions.length} transaction(s) en_attente > ${timeoutMinutes} min`
    );

    for (const transaction of staleTransactions) {
      const billId = transaction.reference_operateur;
      if (!billId) {
        continue;
      }

      try {
        const req = viaRelaisEbilling({
          url: `${SERVER_URL}/${billId}`,
          headers: { Accept: '*/*' },
          auth: { username: USER_NAME, password: SHARED_KEY },
        });
        const response = await axios.get(req.url, { auth: req.auth, headers: req.headers });

        const billState = String(response.data?.state || '').toLowerCase();

        if (billState === 'processed' || billState === 'paid') {
          const result = await PaiementController.processPaymentVerification(billId, transaction);
          if (result.success && !result.needsReview) {
            confirmations += 1;
            logger.info(
              `[PaiementController] Réconciliation: TX ${transaction.id} confirmée (bill ${billId})`
            );
          } else {
            erreurs += 1;
            logger.warn(
              `[PaiementController] Réconciliation: TX ${transaction.id} paid/processed mais process a échoué: ${result.message}`
            );
          }
          continue;
        }

        if (billState === 'ready' || billState === 'expired') {
          await TransactionModel.markTransactionAsFailed(
            transaction.id,
            transaction.commande_id,
            `Réconciliation cron: facture Ebilling encore "${billState}" après ${timeoutMinutes} min`
          );

          const phone =
            (transaction as any).commande?.client_telephone ||
            transaction.numero_telephone;

          // Le message d'échec WhatsApp concerne une commande : pas d'envoi pour un boost
          if (phone && !transaction.boost_id && !transaction.publicite_id && !transaction.campagne_achat_id) {
            try {
              const messageId = await WhatsAppService.notifyPaymentFailed(phone);
              if (messageId) {
                echecs_notifies += 1;
              }
            } catch (waError: any) {
              logger.error(
                `[PaiementController] Réconciliation WhatsApp échec paiement TX ${transaction.id}:`,
                waError.message
              );
            }
          }

          logger.info(
            `[PaiementController] Réconciliation: TX ${transaction.id} en échec (bill ${billId}, state=${billState})`
          );
          void notifier('paiement_echoue', {
            titre: transaction.boost_id
              ? 'Paiement de boost non abouti'
              : transaction.publicite_id
                ? 'Paiement de bannière non abouti'
                : transaction.campagne_achat_id
                ? 'Paiement de pack d\'envoi non abouti'
                : 'Paiement de commande non abouti',
            lignes: [
              `Montant : ${formaterFcfa(transaction.montant)}`,
              transaction.boost_id
                ? `Boost #${transaction.boost_id}`
                : transaction.publicite_id
                  ? `Bannière #${transaction.publicite_id}`
                  : transaction.campagne_achat_id
                  ? `Pack d'envoi #${transaction.campagne_achat_id}`
                  : `Commande #${transaction.commande_id}`,
              `Facture eBilling ${billId} restée « ${billState} » après ${timeoutMinutes} min`
            ],
            lien: transaction.boost_id
              ? `/boosts/${transaction.boost_id}`
              : transaction.publicite_id
                ? `/publicites/${transaction.publicite_id}`
                : '/transactions'
          });
          continue;
        }

        logger.debug(
          `[PaiementController] Réconciliation: TX ${transaction.id} état Ebilling ignoré: ${billState}`
        );
      } catch (error: any) {
        erreurs += 1;
        logger.error(
          `[PaiementController] Réconciliation erreur TX ${transaction.id} (bill ${billId}):`,
          error.message
        );
      }
    }

    return {
      confirmations,
      echecs_notifies,
      erreurs,
      timeout_minutes: timeoutMinutes,
      examined: staleTransactions.length,
    };
  }

  /**
   * Envoie les notifications WhatsApp de confirmation (client + vendeur) après paiement.
   * Ne bloque jamais le flux de paiement en cas d'échec WhatsApp.
   */
  private static async sendConfirmationNotifications(
    commandeId: number,
    montantPaye: number,
    billetsUrl: string | null = null
  ): Promise<void> {
    try {
      const commande = await CommandeModel.getCommandeById(commandeId);
      if (!commande) {
        logger.warn(`[PaiementController] Commande ${commandeId} introuvable pour notifications WhatsApp`);
        return;
      }

      const articles = commande.articles || [];
      const boutiqueName = commande.boutique?.nom || 'La boutique';
      const boutiqueTelephone = commande.boutique?.telephone;

      if (commande.client_telephone) {
        try {
          const messageId = await WhatsAppService.sendOrderStatusNotification('confirmee', {
            clientNom: commande.client_nom || 'Client',
            clientTelephone: commande.client_telephone,
            numeroCommande: commande.numero_commande,
            boutiqueName,
            boutiqueTelephone,
            total: commande.total,
            fraisLivraison: commande.frais_livraison || 0,
            clientAdresse: commande.client_adresse,
            clientVille: commande.client_ville,
            clientCommune: commande.client_commune,
            articles,
            montantPaye,
          });

          if (messageId) {
            logger.debug(`[PaiementController] Confirmation WhatsApp client envoyée: ${messageId}`);
          } else {
            logger.debug('[PaiementController] Confirmation WhatsApp client non envoyée');
          }
        } catch (clientWaError: any) {
          logger.error('[PaiementController] Erreur WhatsApp client:', clientWaError.message);
        }
      }

      if (commande.boutique?.vendeur_id) {
        try {
          await PushService.sendToVendeur(commande.boutique.vendeur_id, {
            title: 'Nouvelle commande !',
            body: `${commande.client_nom || 'Un client'} vient de commander pour ${commande.total} FCFA`,
            url: `/admin/${(commande.boutique as any)?.slug || ''}/orders`
          });
        } catch (pushError: any) {
          logger.error('[PaiementController] Erreur envoi push vendeur:', pushError.message);
        }
      }

      if (billetsUrl) {
        await this.sendBilletsNotifications(commande, billetsUrl);
      }

      const vendeurTelephone = await this.resolveVendeurWhatsAppPhone(commande);
      if (!vendeurTelephone) {
        logger.debug(`[PaiementController] Aucun téléphone vendeur pour commande ${commande.numero_commande}`);
        return;
      }

      try {
        const vendeurMessageId = await WhatsAppService.notifyVendeurNewOrder(vendeurTelephone, {
          numeroCommande: commande.numero_commande,
          clientNom: commande.client_nom || 'Client',
          total: commande.total,
          nombreArticles: articles.length,
          articles,
          montantPaye,
          clientAdresse: commande.client_adresse,
          clientVille: commande.client_ville,
          clientCommune: commande.client_commune,
        });

        if (vendeurMessageId) {
          logger.debug(`[PaiementController] Notification WhatsApp vendeur envoyée: ${vendeurMessageId}`);
        } else {
          logger.debug('[PaiementController] Notification WhatsApp vendeur non envoyée');
        }
      } catch (vendeurWaError: any) {
        logger.error('[PaiementController] Erreur WhatsApp vendeur:', vendeurWaError.message);
      }
    } catch (error: any) {
      logger.error('[PaiementController] Erreur notifications confirmation WhatsApp:', error.message);
    }
  }

  private static async sendBilletsNotifications(commande: Commande, billetsUrl: string): Promise<void> {
    const billets = await BilletModel.findByCommandeId(commande.id);
    const evenementNom = commande.articles?.[0]?.nom_produit || 'Événement';

    try {
      await BilletService.envoyerEmailBillets(commande, billets);
    } catch (emailError: any) {
      logger.error('[PaiementController] Email billets:', emailError.message);
    }

    if (commande.client_telephone) {
      try {
        const jeton = billets[0]?.jeton || billetsUrl.split('/').pop() || '';
        await WhatsAppService.sendBilletsLink(commande.client_telephone, {
          clientNom: commande.client_nom || 'Client',
          evenementNom,
          numeroCommande: commande.numero_commande,
          jeton,
        });
      } catch (waError: any) {
        logger.error('[PaiementController] WhatsApp billets:', waError.message);
      }
    }
  }

  /**
   * Résout le numéro WhatsApp du vendeur : téléphone vendeur > boutique > numero_paiement
   */
  private static async resolveVendeurWhatsAppPhone(commande: Commande): Promise<string | null> {
    const boutique = commande.boutique;
    if (!boutique) {
      return null;
    }

    if (boutique.vendeur_id) {
      try {
        const vendeur = await VendeurModel.getVendeurById(boutique.vendeur_id);
        if (vendeur?.telephone) {
          return vendeur.telephone;
        }
        if (vendeur?.numero_paiement) {
          return vendeur.numero_paiement;
        }
      } catch (error: any) {
        logger.error(`[PaiementController] Impossible de charger le vendeur ${boutique.vendeur_id}:`, error.message);
      }
    }

    return boutique.telephone || null;
  }
}

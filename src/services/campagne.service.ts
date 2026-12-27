import { PoolClient } from 'pg';
import { withTransaction } from '../config/database';
import {
  AudienceCampagne,
  Boutique,
  Campagne,
  CampagneParametres,
  CanalCampagne,
  SoldeCampagnes
} from '../lib/database-types';
import { formaterFcfa } from '../lib/boost/devis';
import { LONGUEUR_MAX_MESSAGE, rendreEmailCampagne } from '../lib/campagne/contenu';
import { Destinataire, normaliserEmail, normaliserTelephone, preparerDestinataires } from '../lib/campagne/coordonnees';
import { creerJetonCampagne } from '../lib/campagne/jeton';
import {
  CampagneAchatModel,
  CampagneContactModel,
  CampagneCreditModel,
  CampagneDesinscriptionModel,
  CampagneEnvoiModel,
  CampagneModel,
  CampagneParametresModel,
  DonneesCampagne
} from '../models/campagne.model';
import { BoutiqueModel } from '../models/boutique.model';
import { ProduitModel } from '../models/produit.model';
import { PaiementController } from '../controllers/paiement.controller';
import { DemandePaiement, nomPayeur } from './boost.service';
import { CoupureOperateurService, MESSAGE_MOOV_INDISPONIBLE, OperateurIndisponibleErreur } from './coupure-operateur.service';
import { EmailService } from './email.service';
import { PushService } from './push.service';
import { notifier } from './telegram.service';

/**
 * Campagnes e-mail et WhatsApp des vendeurs (docs/CAMPAGNES_VENDEURS.md).
 * brouillon → en_validation (crédits débités, destinataires figés) → en_cours → terminee
 * Sorties : refusee (modifiable, crédits rendus), annulee (crédits des messages non partis rendus).
 */

export class CampagneErreur extends Error {
  constructor(
    message: string,
    public readonly statusHttp = 400,
    public readonly code = 'CAMPAGNE_ERREUR',
    public readonly errors?: Array<{ field: string; message: string }>
  ) {
    super(message);
    this.name = 'CampagneErreur';
  }
}

const CONTACTS_MAX = 20_000;
const TESTS_MAX_PAR_JOUR = 5;
const LIBELLES_CANAL: Record<CanalCampagne, string> = { email: 'e-mail', whatsapp: 'WhatsApp' };
const statutPerime = () => new CampagneErreur('La campagne a changé entre-temps, rechargez la page', 409, 'CAMPAGNE_STATUT');

export const frontendUrl = () => (process.env.FRONTEND_URL || 'https://marche241.ga').replace(/\/$/, '');

export function liensDesinscription(boutiqueId: number, email: string): { page: string; unClic: string } {
  const jeton = encodeURIComponent(creerJetonCampagne(boutiqueId, email));
  const api = `${(process.env.APP_URL || 'http://localhost:3001').replace(/\/$/, '')}${process.env.API_PREFIX || '/api/v1'}`;
  return {
    page: `${frontendUrl()}/desinscription/campagnes?jeton=${jeton}`,
    unClic: `${api}/campagnes/desinscription?jeton=${jeton}`
  };
}

function notifierVendeur(campagne: Campagne, title: string, body: string): void {
  void PushService.sendToVendeur(campagne.vendeur_id, { title, body, url: `/admin/${campagne.boutique_slug}/campagnes/${campagne.id}` }).catch(() => undefined);
}

const credits = (canal: CanalCampagne, nombre: number): SoldeCampagnes => ({
  emails: canal === 'email' ? nombre : 0,
  whatsapp: canal === 'whatsapp' ? nombre : 0
});

export type ComptesAudience = Record<CanalCampagne, Record<AudienceCampagne, number>>;

export class CampagneService {
  // ---------------------------------------------------------------- Accès, audience et contacts

  /** Raison pour laquelle la boutique ne peut pas utiliser le service, ou null. */
  static async raisonRefus(boutique: Pick<Boutique, 'id' | 'statut'>, parametres: CampagneParametres): Promise<string | null> {
    if (boutique.statut !== 'active') return 'Votre boutique doit être active pour envoyer des campagnes';
    if (!parametres.ouvert_a_tous && !(await CampagneCreditModel.aDejaRecuDesCredits(boutique.id))) {
      return 'Les campagnes seront bientôt ouvertes à toutes les boutiques';
    }
    return null;
  }

  private static async sources(boutiqueId: number) {
    const [acheteurs, importes, emails, telephones] = await Promise.all([
      CampagneContactModel.acheteurs(boutiqueId),
      CampagneContactModel.lister(boutiqueId),
      CampagneDesinscriptionModel.emails(boutiqueId),
      CampagneDesinscriptionModel.telephones()
    ]);
    const desinscrits = {
      email: new Set(emails),
      whatsapp: new Set(telephones.map((t) => normaliserTelephone(t)).filter((t): t is string => t !== null))
    };
    return (canal: CanalCampagne, audience: AudienceCampagne): Destinataire[] => {
      const lignes = [...(audience === 'importes' ? [] : acheteurs), ...(audience === 'acheteurs' ? [] : importes)];
      return preparerDestinataires(
        lignes.map((l) => ({ nom: l.nom, valeur: canal === 'email' ? l.email : l.telephone })),
        canal === 'email' ? normaliserEmail : normaliserTelephone,
        desinscrits[canal]
      );
    };
  }

  static async comptesAudience(boutiqueId: number): Promise<ComptesAudience> {
    const destinataires = await CampagneService.sources(boutiqueId);
    const compter = (canal: CanalCampagne) => ({
      tous: destinataires(canal, 'tous').length,
      acheteurs: destinataires(canal, 'acheteurs').length,
      importes: destinataires(canal, 'importes').length
    });
    return { email: compter('email'), whatsapp: compter('whatsapp') };
  }

  static async importerContacts(
    boutiqueId: number,
    lignes: Array<{ nom?: string | null; email?: string | null; telephone?: string | null }>
  ): Promise<{ ajoutes: number; ignores: number }> {
    const valides = lignes
      .map((l) => ({ nom: l.nom?.trim().slice(0, 120) || null, email: normaliserEmail(l.email), telephone: normaliserTelephone(l.telephone) }))
      .filter((l) => l.email || l.telephone);
    if (!valides.length) throw new CampagneErreur('Aucune adresse e-mail ni aucun numéro valide dans cette liste', 400, 'CONTACTS_INVALIDES');
    if ((await CampagneContactModel.lister(boutiqueId)).length + valides.length > CONTACTS_MAX) {
      throw new CampagneErreur(`Votre liste est limitée à ${CONTACTS_MAX} contacts`, 400, 'CONTACTS_MAX');
    }
    const ajoutes = await CampagneContactModel.importer(boutiqueId, valides);
    return { ajoutes, ignores: lignes.length - ajoutes };
  }

  // ---------------------------------------------------------------- Parcours vendeur

  private static async verifierProduit(boutiqueId: number, produitId: number | null | undefined): Promise<void> {
    if (!produitId) return;
    const produit = await ProduitModel.getProduitById(produitId);
    if (!produit || produit.boutique_id !== boutiqueId) throw new CampagneErreur('Produit introuvable', 404, 'PRODUIT_INTROUVABLE');
  }

  static async creer(boutique: Boutique, vendeurId: number, donnees: DonneesCampagne): Promise<Campagne> {
    const raison = await CampagneService.raisonRefus(boutique, await CampagneParametresModel.lire());
    if (raison) throw new CampagneErreur(raison, 403, 'CAMPAGNES_FERMEES');
    await CampagneService.verifierProduit(boutique.id, donnees.produit_id);
    return CampagneModel.creer(boutique.id, vendeurId, donnees);
  }

  static async modifier(campagne: Campagne, donnees: DonneesCampagne): Promise<Campagne> {
    await CampagneService.verifierProduit(campagne.boutique_id, donnees.produit_id);
    const maj = await CampagneModel.changerStatut(campagne.id, ['brouillon', 'refusee'], 'brouillon', donnees);
    if (!maj) throw new CampagneErreur('Cette campagne ne peut plus être modifiée', 409, 'CAMPAGNE_NON_MODIFIABLE');
    return maj;
  }

  static async supprimer(campagne: Campagne): Promise<void> {
    if (!(await CampagneModel.supprimer(campagne.id))) {
      throw new CampagneErreur('Seul un brouillon peut être supprimé', 409, 'CAMPAGNE_NON_MODIFIABLE');
    }
  }

  static erreursContenu(campagne: Pick<Campagne, 'canal' | 'objet' | 'message'>): Array<{ field: string; message: string }> {
    const erreurs: Array<{ field: string; message: string }> = [];
    if (campagne.canal === 'email' && !campagne.objet?.trim()) erreurs.push({ field: 'objet', message: 'L’objet de l’e-mail est obligatoire' });
    const longueur = campagne.message.trim().length;
    const maximum = LONGUEUR_MAX_MESSAGE[campagne.canal];
    if (longueur < 10) erreurs.push({ field: 'message', message: 'Le message doit contenir au moins 10 caractères' });
    if (longueur > maximum) erreurs.push({ field: 'message', message: `Le message ne doit pas dépasser ${maximum} caractères` });
    return erreurs;
  }

  /** Fige les destinataires, débite les crédits et place la campagne dans la file de validation. */
  static async soumettre(campagne: Campagne, boutique: Boutique): Promise<Campagne> {
    if (campagne.statut !== 'brouillon' && campagne.statut !== 'refusee') {
      throw new CampagneErreur('Cette campagne a déjà été envoyée en validation', 409, 'CAMPAGNE_NON_MODIFIABLE');
    }
    const parametres = await CampagneParametresModel.lire();
    const raison = await CampagneService.raisonRefus(boutique, parametres);
    if (raison) throw new CampagneErreur(raison, 403, 'CAMPAGNES_FERMEES');
    if (parametres.kill_switch) throw new CampagneErreur('Les envois sont momentanément suspendus', 503, 'CAMPAGNES_SUSPENDUES');
    if (campagne.canal === 'whatsapp' && !parametres.whatsapp_actif) {
      throw new CampagneErreur('Les campagnes WhatsApp ne sont pas encore disponibles', 403, 'WHATSAPP_INDISPONIBLE');
    }
    const erreurs = CampagneService.erreursContenu(campagne);
    if (erreurs.length) throw new CampagneErreur('La campagne est incomplète', 400, 'VALIDATION_ERROR', erreurs);
    const destinataires = (await CampagneService.sources(campagne.boutique_id))(campagne.canal, campagne.audience);
    const nombre = destinataires.length;
    if (!nombre) throw new CampagneErreur('Aucun destinataire dans cette audience : importez des contacts', 400, 'AUDIENCE_VIDE');

    const soumise = await withTransaction(async (client) => {
      await CampagneCreditModel.verrouiller(campagne.boutique_id, client);
      const solde = await CampagneCreditModel.solde(campagne.boutique_id, client);
      const disponible = campagne.canal === 'email' ? solde.emails : solde.whatsapp;
      if (disponible < nombre) {
        throw new CampagneErreur(
          `Crédits insuffisants : ${nombre} messages ${LIBELLES_CANAL[campagne.canal]} à envoyer, ${disponible} disponibles`,
          402,
          'CREDITS_INSUFFISANTS'
        );
      }
      const maintenant = new Date();
      // Contenu contrôlé ci-dessus : le réécrire évite qu'une modification concurrente échappe à la vérification.
      const maj = await CampagneModel.changerStatut(
        campagne.id,
        ['brouillon', 'refusee'],
        'en_validation',
        {
          canal: campagne.canal,
          objet: campagne.objet,
          message: campagne.message,
          audience: campagne.audience,
          nb_destinataires: nombre,
          consentement_atteste_le: maintenant,
          date_soumission: maintenant,
          note_revue: null
        },
        client
      );
      if (!maj) throw statutPerime();
      await CampagneEnvoiModel.remplir(campagne.id, destinataires, client);
      const debit = credits(campagne.canal, -nombre);
      await CampagneCreditModel.ajouter(campagne.boutique_id, { type: 'campagne', ...debit, campagne_id: campagne.id }, client);
      return maj;
    });
    void notifier('campagne_a_valider', {
      titre: 'Campagne vendeur à valider',
      lignes: [`Boutique : ${soumise.boutique_nom}`, `${nombre} destinataires par ${LIBELLES_CANAL[soumise.canal]}`],
      lien: `/campagnes-vendeurs/${soumise.id}`
    }).catch(() => undefined);
    return soumise;
  }

  /** E-mail d'essai envoyé au vendeur lui-même, sans débit. */
  static async envoyerTest(campagne: Campagne, boutique: Boutique): Promise<string> {
    if (campagne.canal !== 'email') throw new CampagneErreur('Le test est réservé aux campagnes e-mail', 400, 'TEST_INDISPONIBLE');
    const erreurs = CampagneService.erreursContenu(campagne);
    if (erreurs.length) throw new CampagneErreur('La campagne est incomplète', 400, 'VALIDATION_ERROR', erreurs);
    const email = normaliserEmail(campagne.vendeur_email);
    if (!email) throw new CampagneErreur('Aucune adresse e-mail sur votre compte', 400, 'EMAIL_ABSENT');
    const parametres = await CampagneParametresModel.lire();
    const raison = await CampagneService.raisonRefus(boutique, parametres);
    if (raison) throw new CampagneErreur(raison, 403, 'CAMPAGNES_FERMEES');
    if (parametres.kill_switch) throw new CampagneErreur('Les envois sont momentanément suspendus', 503, 'CAMPAGNES_SUSPENDUES');
    if (
      (await CampagneEnvoiModel.envoyesDepuis24h('email')) >= parametres.email_max_par_jour ||
      !(await CampagneEnvoiModel.compterTest(campagne.vendeur_id, TESTS_MAX_PAR_JOUR))
    ) {
      throw new CampagneErreur('Limite d’e-mails de test atteinte, réessayez demain', 429, 'TESTS_MAX');
    }
    const resultat = await CampagneService.envoyerEmail(campagne, campagne.vendeur_nom ?? null, email, `campagne-test-${campagne.id}-${Date.now()}`);
    if (resultat.etat !== 'envoye') throw new CampagneErreur('L’e-mail de test n’a pas pu partir, réessayez plus tard', 502, 'TEST_ECHOUE');
    return email;
  }

  static async envoyerEmail(campagne: Campagne, nom: string | null, email: string, cleIdempotence: string) {
    const liens = liensDesinscription(campagne.boutique_id, email);
    const rendu = rendreEmailCampagne(campagne, nom, frontendUrl(), liens.page);
    return EmailService.envoyerCampagne({
      to: email,
      expediteur: `${campagne.boutique_nom} via Marché 241`,
      repondreA: normaliserEmail(campagne.vendeur_email),
      ...rendu,
      headers: { 'List-Unsubscribe': `<${liens.unClic}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      cleIdempotence
    });
  }

  // ---------------------------------------------------------------- Validation et clôture

  static async getById(id: number): Promise<Campagne> {
    const campagne = await CampagneModel.getById(id);
    if (!campagne) throw new CampagneErreur('Campagne introuvable', 404, 'CAMPAGNE_INTROUVABLE');
    return campagne;
  }

  static async approuver(id: number, valideur: string, soumiseLe: Date | null = null): Promise<Campagne> {
    const campagne = await CampagneService.getById(id);
    if ((await BoutiqueModel.getBoutiqueById(campagne.boutique_id))?.statut !== 'active') {
      throw new CampagneErreur('Cette boutique n’est plus active : la campagne ne peut pas partir', 409, 'BOUTIQUE_INACTIVE');
    }
    const maj = await CampagneModel.changerStatut(
      id,
      ['en_validation'],
      'en_cours',
      { valide_par: valideur, date_validation: new Date() },
      undefined,
      soumiseLe
    );
    if (!maj) throw statutPerime();
    notifierVendeur(maj, 'Campagne validée', `Votre campagne part vers ${maj.nb_destinataires} contacts.`);
    return maj;
  }

  static async refuser(id: number, note: string, valideur: string): Promise<Campagne> {
    await CampagneService.getById(id);
    const maj = await withTransaction(async (client) => {
      const refusee = await CampagneModel.changerStatut(
        id,
        ['en_validation'],
        'refusee',
        { note_revue: note, valide_par: valideur, date_validation: new Date() },
        client
      );
      if (!refusee) throw statutPerime();
      await CampagneEnvoiModel.vider(id, client);
      await CampagneCreditModel.ajouter(
        refusee.boutique_id,
        { type: 'restitution', ...credits(refusee.canal, refusee.nb_destinataires), campagne_id: id, motif: 'Campagne refusée', acteur: valideur },
        client
      );
      return refusee;
    });
    notifierVendeur(maj, 'Campagne à corriger', `Motif : ${note}. Vos crédits vous ont été rendus.`);
    return maj;
  }

  /** Arrêt par le vendeur (avant validation) ou par l'équipe (aussi pendant l'envoi). */
  static async annuler(id: number, par: { acteur: string; equipe: boolean; note?: string }): Promise<Campagne> {
    await CampagneService.getById(id);
    return CampagneService.cloturer(id, par.equipe ? ['en_validation', 'en_cours'] : ['en_validation'], 'annulee', par.acteur, par.note);
  }

  /** Fin d'envoi : les messages en échec, désinscrits ou annulés sont recrédités. */
  static async terminer(id: number): Promise<Campagne> {
    const campagne = await CampagneService.cloturer(id, ['en_cours'], 'terminee', 'systeme');
    notifierVendeur(campagne, 'Campagne terminée', `${campagne.nb_envoyes} messages envoyés sur ${campagne.nb_destinataires}.`);
    return campagne;
  }

  private static async cloturer(
    id: number,
    depuis: Array<'en_validation' | 'en_cours'>,
    vers: 'annulee' | 'terminee',
    acteur: string,
    note?: string
  ): Promise<Campagne> {
    return withTransaction(async (client) => {
      const maj = await CampagneModel.changerStatut(id, depuis, vers, { date_cloture: new Date(), ...(note ? { note_revue: note } : {}) }, client);
      if (!maj) throw statutPerime();
      await CampagneService.restituer(maj, acteur, client);
      return (await CampagneModel.getById(id, client)) as Campagne;
    });
  }

  /** Annule les messages restants et recrédite tout ce qui n'est pas parti. Rejouable sans double restitution. */
  private static async restituer(campagne: Campagne, acteur: string, client: PoolClient): Promise<void> {
    await CampagneEnvoiModel.annulerRestants(campagne.id, client);
    const du = await CampagneCreditModel.aRestituer(campagne.id, client);
    if (!du) return;
    await CampagneCreditModel.ajouter(
      campagne.boutique_id,
      { type: 'restitution', ...credits(campagne.canal, du), campagne_id: campagne.id, motif: 'Messages non envoyés', acteur },
      client
    );
  }

  /** Campagne arrêtée pendant l'envoi d'un lot : recrédite les messages du lot qui ne sont pas partis. */
  static async regulariser(id: number): Promise<void> {
    await withTransaction(async (client) => {
      await CampagneModel.verrouiller(id, client);
      await CampagneService.restituer((await CampagneModel.getById(id, client)) as Campagne, 'systeme', client);
    });
  }

  // ---------------------------------------------------------------- Crédits

  /** Crédits offerts par l'équipe (ou retirés, valeurs négatives) ; ouvre l'accès au service à la boutique. */
  static async offrirCredits(boutiqueId: number, donnees: SoldeCampagnes & { motif: string; acteur: string; cle?: string }): Promise<SoldeCampagnes> {
    return withTransaction(async (client) => {
      await CampagneCreditModel.verrouiller(boutiqueId, client);
      if (donnees.cle && (await CampagneCreditModel.cleUtilisee(donnees.cle, client))) return CampagneCreditModel.solde(boutiqueId, client);
      const avant = await CampagneCreditModel.solde(boutiqueId, client);
      if (avant.emails + donnees.emails < 0 || avant.whatsapp + donnees.whatsapp < 0) {
        throw new CampagneErreur('Le retrait dépasse le solde de la boutique', 400, 'SOLDE_INSUFFISANT');
      }
      await CampagneCreditModel.ajouter(boutiqueId, { type: 'offert', ...donnees }, client);
      return CampagneCreditModel.solde(boutiqueId, client);
    });
  }

  /** Achat d'un pack : le front vérifie ensuite avec GET /paiements/verification/:bill_id. */
  static async acheterPack(
    boutique: Boutique,
    vendeurId: number,
    codePack: string,
    demande: DemandePaiement
  ): Promise<{ bill_id: string; url?: string; transaction_id: number }> {
    const parametres = await CampagneParametresModel.lire();
    const raison = await CampagneService.raisonRefus(boutique, parametres);
    if (raison) throw new CampagneErreur(raison, 403, 'CAMPAGNES_FERMEES');
    const pack = parametres.packs.find((p) => p.code === codePack);
    if (!pack) throw new CampagneErreur('Pack introuvable', 404, 'PACK_INTROUVABLE');
    if (demande.mode === 'mobile' && demande.operateur === 'moovmoney' && (await CoupureOperateurService.repriseMoov())) {
      throw new CampagneErreur(MESSAGE_MOOV_INDISPONIBLE, 503, 'OPERATEUR_INDISPONIBLE');
    }

    const achat = await CampagneAchatModel.creer({
      boutique_id: boutique.id,
      vendeur_id: vendeurId,
      pack: pack.code,
      emails: pack.emails,
      whatsapp: pack.whatsapp,
      total_fcfa: pack.prix_fcfa
    });
    const reference = `CAMP-${achat.id}-${Date.now()}`;
    const description = `Pack d'envoi ${pack.nom} Marché 241`.slice(0, 100);
    const accessToken = await PaiementController.getAccessToken();
    const payeur = nomPayeur(demande.nom);
    const facture = await PaiementController.creerFacture(
      {
        email: demande.email || 'contact@marche241.ga',
        msisdn: demande.msisdn || '00000000000',
        amount: achat.total_fcfa,
        reference,
        description,
        lastname: payeur.nom,
        firstname: payeur.prenom
      },
      accessToken
    );
    const billId: string | undefined = facture?.response?.e_bills?.[0]?.bill_id;
    if (!billId) throw new CampagneErreur('Erreur lors de la création de la facture', 502, 'EBILLING_ERREUR');
    const transaction = await CampagneAchatModel.creerTransaction(achat.id, {
      reference,
      montant: achat.total_fcfa,
      methode: demande.mode === 'carte' ? 'carte_bancaire' : demande.operateur === 'moovmoney' ? 'moov_money' : 'airtel_money',
      telephone: demande.msisdn ?? null,
      billId,
      description
    });
    if (demande.mode === 'carte') {
      return { bill_id: billId, url: PaiementController.urlRedirectionCarte(billId, demande.return_url as string), transaction_id: transaction.id };
    }
    try {
      await PaiementController.envoyerUSSDPush(
        { bill_id: billId, payment_system_name: demande.operateur === 'moovmoney' ? 'moovmoney1' : 'airtelmoney', payer_msisdn: demande.msisdn },
        accessToken
      );
    } catch (error) {
      if (error instanceof OperateurIndisponibleErreur) throw new CampagneErreur(error.message, 503, error.code);
      throw error;
    }
    return { bill_id: billId, transaction_id: transaction.id };
  }

  /** Crédite un pack payé. Idempotent. */
  static async confirmerAchat(achatId: number): Promise<void> {
    const achat = await withTransaction(async (client) => {
      const paye = await CampagneAchatModel.marquerPaye(achatId, client);
      if (paye) {
        await CampagneCreditModel.ajouter(paye.boutique_id, { type: 'achat', emails: paye.emails, whatsapp: paye.whatsapp, achat_id: paye.id }, client);
      }
      return paye;
    });
    if (!achat) return;
    void notifier('campagne_pack_achete', {
      titre: 'Pack d\'envoi acheté',
      lignes: [`Boutique #${achat.boutique_id}`, `${achat.emails} e-mails + ${achat.whatsapp} WhatsApp`, `Payé : ${formaterFcfa(achat.total_fcfa)}`],
      lien: '/campagnes-vendeurs'
    }).catch(() => undefined);
  }
}

import { logger } from '../utils/logger';
import {
  vendeurBienvenueTemplate,
  vendeurBoutiqueActiveeTemplate,
  vendeurBoutiqueBadgeVerifieTemplate,
  vendeurBoutiqueRemiseEnAttenteTemplate,
  vendeurBoutiqueSuspendueTemplate,
  vendeurCodeConnexionTemplate,
  vendeurCodeInscriptionTemplate,
  billetsCommandeTemplate,
  vendeurEvenementPublieTemplate,
  vendeurEvenementRefuseTemplate,
  vendeurAvisVersementTemplate,
  vendeurBoostEnLigneTemplate,
  vendeurBoostRembourseTemplate,
  vendeurLivraisonAutoTemplate
} from './email-templates';

const RESEND_API_URL = 'https://api.resend.com/emails';

/** Délai maximal d'un appel à Resend : un fournisseur lent ne doit pas bloquer l'appelant. */
const DELAI_ENVOI_MS = 15_000;

export const LIBELLES_MOYEN_VERSEMENT: Record<string, string> = {
  moov_money: 'Moov Money',
  airtel_money: 'Airtel Money',
};

interface ResendEmailResponse {
  id?: string;
  message?: string;
  name?: string;
}

export type ResultatEnvoiCampagne = { etat: 'envoye' } | { etat: 'echec' | 'reporte'; erreur: string };

/**
 * Envoi d'emails transactionnels via l'API HTTP de Resend (pas de SMTP,
 * pour rester compatible avec les restrictions sortantes de Render).
 */
export class EmailService {
  static initialize(): void {
    if (!process.env.RESEND_API_KEY) {
      logger.debug('⚠️ RESEND_API_KEY non configurée - Emails désactivés (mode simulation)');
      return;
    }
    logger.debug('✅ Service email Resend configuré');
  }

  private static async send(
    to: string,
    subject: string,
    html: string,
    text: string,
    headers?: Record<string, string>
  ): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.MAIL_FROM_ADDRESS || 'noreply@marche241.ga';
    const fromName = process.env.MAIL_FROM_NAME || 'Marché241';

    if (!apiKey) {
      logger.debug(`📧 Simulation envoi email (RESEND_API_KEY non configurée) vers ${to} — sujet: ${subject}`);
      return;
    }

    try {
      const response = await fetch(RESEND_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${fromName} <${fromEmail}>`,
          to,
          subject,
          html,
          text,
          ...(headers ? { headers } : {}),
        }),
        signal: AbortSignal.timeout(DELAI_ENVOI_MS),
      });

      const body = (await response.json().catch(() => ({}))) as ResendEmailResponse;

      if (!response.ok) {
        throw new Error(body.message || `Resend a répondu avec le statut ${response.status}`);
      }

      logger.debug(`[EmailService] Email envoyé avec succès à ${to} (id: ${body.id})`);
    } catch (error: any) {
      logger.error('[EmailService] Exception lors de l\'envoi de l\'email:', error);
      throw new Error(`Erreur lors de l'envoi de l'email: ${error.message}`);
    }
  }

  /** Code de vérification envoyé lors de la création d'un compte vendeur. */
  static async envoyerCodeInscription(email: string, code: string, nom?: string): Promise<void> {
    const { subject, html, text } = vendeurCodeInscriptionTemplate({ nom, code });
    await this.send(email, subject, html, text);
  }

  /** Code de vérification envoyé lors d'une connexion vendeur. */
  static async envoyerCodeConnexion(email: string, code: string, contexte?: string): Promise<void> {
    const { subject, html, text } = vendeurCodeConnexionTemplate({ code, contexte });
    await this.send(email, subject, html, text);
  }

  /** Email de bienvenue envoyé lors de la première vérification réussie. */
  static async envoyerEmailBienvenue(email: string, nom: string, boutiqueSlug?: string): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurBienvenueTemplate({
      nom,
      boutiqueUrl: boutiqueSlug ? `${frontendUrl}/${boutiqueSlug}` : frontendUrl,
      dashboardProduitsUrl: `${frontendUrl}/dashboard/produits`,
    });
    await this.send(email, subject, html, text);
  }

  /** Boutique validée par l'équipe et désormais visible dans l'annuaire. */
  static async envoyerBoutiqueActivee(email: string, boutiqueNom: string, boutiqueSlug: string): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurBoutiqueActiveeTemplate({
      boutiqueNom,
      boutiqueUrl: `${frontendUrl}/${boutiqueSlug}`,
      dateActivation: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
    });
    await this.send(email, subject, html, text);
  }

  /** Boutique suspendue par l'équipe (retirée de l'annuaire). */
  static async envoyerBoutiqueSuspendue(email: string, boutiqueNom: string, motif: string): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurBoutiqueSuspendueTemplate({
      boutiqueNom,
      motif,
      dateSuspension: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
      contestationUrl: `${frontendUrl}/dashboard/conformite`,
    });
    await this.send(email, subject, html, text);
  }

  /** Boutique repassée en vérification après modification (ex: paiement). */
  static async envoyerBoutiqueRemiseEnAttente(email: string, boutiqueNom: string, elementAVerifier: string): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurBoutiqueRemiseEnAttenteTemplate({
      boutiqueNom,
      elementAVerifier,
      depuisLe: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
      dashboardBoutiqueUrl: `${frontendUrl}/dashboard/boutique`,
    });
    await this.send(email, subject, html, text);
  }

  /** Badge de vérification attribué manuellement par un admin. */
  static async envoyerBoutiqueBadgeVerifie(email: string, boutiqueNom: string, boutiqueSlug: string): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurBoutiqueBadgeVerifieTemplate({
      boutiqueNom,
      boutiqueUrl: `${frontendUrl}/${boutiqueSlug}`,
      dateAttribution: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
    });
    await this.send(email, subject, html, text);
  }

  /** Avis de versement envoyé au vendeur après un paiement effectué par l'équipe (admin). */
  static async envoyerAvisVersement(
    email: string,
    data: {
      montant: number;
      moyen: string;
      telephone: string;
      periodeLabel: string;
      reference: string;
      nombreCommandes?: number;
      boutiques?: string;
      boutiqueSlug?: string;
    }
  ): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurAvisVersementTemplate({
      montantFormate: new Intl.NumberFormat('fr-FR').format(data.montant).replace(/\s/g, ' '),
      moyenLabel: LIBELLES_MOYEN_VERSEMENT[data.moyen] ?? data.moyen,
      telephone: data.telephone,
      periodeLabel: data.periodeLabel,
      reference: data.reference,
      nombreCommandes: data.nombreCommandes,
      boutiques: data.boutiques,
      paiementsUrl: data.boutiqueSlug
        ? `${frontendUrl}/admin/${data.boutiqueSlug}/payments`
        : `${frontendUrl}/admin/login`,
    });
    await this.send(email, subject, html, text);
  }

  static async envoyerBilletsCommande(
    email: string,
    data: {
      clientNom: string;
      numeroCommande: string;
      evenementNom: string;
      nombreBillets: number;
      billetsUrl: string;
    }
  ): Promise<void> {
    const { subject, html, text } = billetsCommandeTemplate(data);
    await this.send(email, subject, html, text);
  }

  static async envoyerEvenementPublie(
    email: string,
    data: { evenementNom: string; boutiqueSlug: string; produitId: number; dateEvenement?: string }
  ): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurEvenementPublieTemplate({
      evenementNom: data.evenementNom,
      evenementUrl: `${frontendUrl}/${data.boutiqueSlug}/produit/${data.produitId}`,
      dateEvenement: data.dateEvenement,
    });
    await this.send(email, subject, html, text);
  }

  static async envoyerEvenementRefuse(
    email: string,
    data: { evenementNom: string; motif: string; boutiqueSlug: string; produitId: number }
  ): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://marche241.ga';
    const { subject, html, text } = vendeurEvenementRefuseTemplate({
      evenementNom: data.evenementNom,
      motif: data.motif,
      dashboardUrl: `${frontendUrl}/admin/${data.boutiqueSlug}/evenements/${data.produitId}`,
    });
    await this.send(email, subject, html, text);
  }

  /** Publicité acceptée par Meta et en diffusion. */
  static async envoyerBoostEnLigne(email: string, data: Parameters<typeof vendeurBoostEnLigneTemplate>[0]): Promise<void> {
    const { subject, html, text } = vendeurBoostEnLigneTemplate(data);
    await this.send(email, subject, html, text);
  }

  static async envoyerBoostRembourse(email: string, data: Parameters<typeof vendeurBoostRembourseTemplate>[0]): Promise<void> {
    const { subject, html, text } = vendeurBoostRembourseTemplate(data);
    await this.send(email, subject, html, text);
  }

  /** Rappel au vendeur : une commande confirmée va passer automatiquement en livrée. */
  static async envoyerRappelLivraisonAuto(email: string, data: Parameters<typeof vendeurLivraisonAutoTemplate>[0]): Promise<void> {
    const { subject, html, text } = vendeurLivraisonAutoTemplate(data);
    await this.send(email, subject, html, text);
  }

  static async envoyerRelanceBoosts(
    email: string,
    objet: string,
    html: string,
    text: string,
    headers: Record<string, string>
  ): Promise<void> {
    await this.send(email, objet, html, text, headers);
  }

  /**
   * E-mail d'une campagne vendeur. RESEND_API_KEY_CAMPAGNES et MAIL_FROM_CAMPAGNES isolent, si elles sont
   * définies, la réputation et le quota des campagnes de ceux des codes de connexion.
   * `cleIdempotence` : Resend ignore un second envoi portant la même clé pendant 24 h.
   */
  static async envoyerCampagne(envoi: {
    to: string;
    expediteur: string;
    repondreA: string | null;
    objet: string;
    html: string;
    text: string;
    headers: Record<string, string>;
    cleIdempotence: string;
  }): Promise<ResultatEnvoiCampagne> {
    const apiKey = process.env.RESEND_API_KEY_CAMPAGNES || process.env.RESEND_API_KEY;
    if (!apiKey) return { etat: 'reporte', erreur: 'RESEND_API_KEY non configurée' };
    const adresse = process.env.MAIL_FROM_CAMPAGNES || process.env.MAIL_FROM_ADDRESS || 'noreply@marche241.ga';
    const nom = envoi.expediteur.replace(/[\r\n"<>\\]/g, ' ').trim();
    try {
      const response = await fetch(RESEND_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': envoi.cleIdempotence
        },
        body: JSON.stringify({
          from: `"${nom}" <${adresse}>`,
          to: envoi.to,
          ...(envoi.repondreA ? { reply_to: envoi.repondreA } : {}),
          subject: envoi.objet,
          html: envoi.html,
          text: envoi.text,
          headers: envoi.headers
        }),
        signal: AbortSignal.timeout(DELAI_ENVOI_MS)
      });
      if (response.ok) return { etat: 'envoye' };
      const body = (await response.json().catch(() => ({}))) as ResendEmailResponse;
      const erreur = body.message || `Resend a répondu avec le statut ${response.status}`;
      // Clé déjà utilisée avec un contenu différent : ce message est déjà parti.
      if (body.name === 'invalid_idempotent_request') return { etat: 'envoye' };
      // Seule une adresse ou un contenu refusé est définitif ; quota, clé ou panne : on réessaiera.
      return { etat: response.status === 400 || response.status === 422 ? 'echec' : 'reporte', erreur };
    } catch (error: any) {
      return { etat: 'reporte', erreur: error.message };
    }
  }
}

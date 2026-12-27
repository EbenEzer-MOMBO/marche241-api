/**
 * Helpers et builders pour les templates Meta WhatsApp transactionnels.
 */

export interface OrderArticleLike {
  nom_produit?: string;
  quantite?: number;
  prix_unitaire?: number;
  sous_total?: number;
}

export interface TemplateTextParameter {
  type: 'text';
  text: string;
}

export interface TemplateComponent {
  type: 'header' | 'body' | 'button';
  sub_type?: 'url' | 'quick_reply';
  index?: number;
  parameters: TemplateTextParameter[];
}

const META_TEMPLATES = {
  confirmationClient: { name: 'confirmation_de_commande', language: 'fr' },
  expedition: { name: 'commande_expediee', language: 'fr' },
  livraison: { name: 'commande_livree_notification', language: 'fr' },
  confirmationVendeur: { name: 'confirmation_de_commande_vendeur', language: 'fr' },
  annulation: { name: 'commande_annulee_notification', language: 'fr' },
  paiementEchoue: { name: 'tentative_de_paiement_echouee', language: 'fr' },
  billets: { name: 'billets_commande', language: 'fr' },
  invitationAvis: { name: 'invitation_avis', language: 'fr' },
  bienvenueVendeur: { name: 'message_bienvenue_nouveaux_vendeurs', language: 'fr' },
  relanceBoosts: { name: 'relance_boosts_vendeur', language: 'fr' },
  campagneBoutique: { name: 'campagne_boutique', language: 'fr' },
} as const;

export { META_TEMPLATES };

/**
 * Meta interdit les retours à la ligne / tabulations dans les paramètres de template.
 */
export function sanitizeTemplateParam(value: string | number | null | undefined, fallback = '-'): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {5,}/g, '    ')
    .trim();

  return cleaned.length > 0 ? cleaned : fallback;
}

export function formatAmountXaf(amount: number | null | undefined): string {
  const value = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return sanitizeTemplateParam(`${Math.round(value)}`);
}

export function formatOrderDetails(articles: OrderArticleLike[] | undefined): string {
  if (!articles || articles.length === 0) {
    return sanitizeTemplateParam('Aucun article');
  }

  const lines = articles.map((article) => {
    const nom = article.nom_produit || 'Article';
    const qty = article.quantite ?? 1;
    const lineTotal = article.sous_total ?? (article.prix_unitaire ?? 0) * qty;
    return `• ${nom} (x${qty}) - ${Math.round(lineTotal)} XAF`;
  });

  return sanitizeTemplateParam(lines.join(' '));
}

export function formatDeliveryAddress(parts: {
  adresse?: string | null;
  commune?: string | null;
  ville?: string | null;
}): string {
  const chunks = [parts.adresse, parts.commune, parts.ville]
    .map((part) => (part ? String(part).trim() : ''))
    .filter((part) => part.length > 0);

  return sanitizeTemplateParam(chunks.join(', '));
}

function textParams(...values: Array<string | number | null | undefined>): TemplateTextParameter[] {
  return values.map((value) => ({ type: 'text', text: sanitizeTemplateParam(value) }));
}

export function buildConfirmationClientComponents(data: {
  numeroCommande: string;
  details: string;
  total: number;
  montantPaye: number;
  adresseLivraison: string;
  contactBoutique: string;
}): TemplateComponent[] {
  return [
    { type: 'header', parameters: textParams(data.numeroCommande) },
    {
      type: 'body',
      parameters: textParams(
        data.numeroCommande,
        data.details,
        formatAmountXaf(data.total),
        formatAmountXaf(data.montantPaye),
        data.adresseLivraison,
        data.contactBoutique
      ),
    },
  ];
}

export function buildExpeditionComponents(data: {
  numeroCommande: string;
  clientNom: string;
  adresseLivraison: string;
}): TemplateComponent[] {
  return [
    { type: 'header', parameters: textParams(data.numeroCommande) },
    {
      type: 'body',
      parameters: textParams(data.clientNom, data.numeroCommande, data.adresseLivraison),
    },
  ];
}

export function buildLivraisonComponents(data: {
  clientNom: string;
  numeroCommande: string;
  boutiqueName: string;
}): TemplateComponent[] {
  return [
    {
      type: 'body',
      parameters: textParams(data.clientNom, data.numeroCommande, data.boutiqueName),
    },
  ];
}

/**
 * Template `message_bienvenue_nouveaux_vendeurs` (catégorie Marketing) :
 * en-tête texte « Bienvenue à bord, {{1}} ! » (prénom), corps et bouton fixes.
 */
export function buildBienvenueVendeurComponents(data: { prenom: string }): TemplateComponent[] {
  return [
    {
      type: 'header',
      parameters: textParams(data.prenom),
    },
  ];
}

export function buildConfirmationVendeurComponents(data: {
  numeroCommande: string;
  clientNom: string;
  details: string;
  total: number;
  montantPaye: number;
  adresseLivraison: string;
}): TemplateComponent[] {
  return [
    { type: 'header', parameters: textParams(data.numeroCommande) },
    {
      type: 'body',
      parameters: textParams(
        data.clientNom,
        data.details,
        formatAmountXaf(data.total),
        formatAmountXaf(data.montantPaye),
        data.adresseLivraison
      ),
    },
  ];
}

export function buildBilletsComponents(data: {
  clientNom: string;
  evenementNom: string;
  numeroCommande: string;
  jeton: string;
}): TemplateComponent[] {
  return [
    {
      type: 'body',
      parameters: textParams(data.clientNom, data.evenementNom, data.numeroCommande),
    },
    {
      type: 'button',
      sub_type: 'url',
      index: 0,
      parameters: textParams(data.jeton),
    },
  ];
}

export function buildAnnulationComponents(data: {
  clientNom: string;
  boutiqueSlug: string;
}): TemplateComponent[] {
  return [
    { type: 'header', parameters: textParams(data.clientNom) },
    {
      type: 'button',
      sub_type: 'url',
      index: 0,
      parameters: textParams(data.boutiqueSlug),
    },
  ];
}

/**
 * Template `invitation_avis` (catégorie Utility) :
 * corps « Bonjour {{1}}, votre commande {{2}} chez {{3}} a été livrée… »,
 * bouton URL {FRONTEND}/avis/{{1}} avec le jeton de l'invitation.
 */
export function buildInvitationAvisComponents(data: {
  prenom: string;
  numeroCommande: string;
  boutiqueNom: string;
  jeton: string;
}): TemplateComponent[] {
  return [
    {
      type: 'body',
      parameters: textParams(data.prenom, data.numeroCommande, data.boutiqueNom),
    },
    {
      type: 'button',
      sub_type: 'url',
      index: 0,
      parameters: textParams(data.jeton),
    },
  ];
}

/**
 * Template `relance_boosts_vendeur` (catégorie Marketing) :
 * corps {{1}} vendeur, {{2}} boutique, {{3}} résumé ;
 * bouton 0 = suffixe `slug/boost` (URL Meta `…/admin/{{1}}`), bouton 1 = jeton.
 */
export function buildRelanceBoostsComponents(data: {
  vendeur: string;
  boutique: string;
  resume: string;
  slug: string;
  jeton: string;
}): TemplateComponent[] {
  return [
    {
      type: 'body',
      parameters: textParams(data.vendeur, data.boutique, data.resume),
    },
    {
      type: 'button',
      sub_type: 'url',
      index: 0,
      parameters: textParams(`${data.slug}/boost`),
    },
    {
      type: 'button',
      sub_type: 'url',
      index: 1,
      parameters: textParams(data.jeton),
    },
  ];
}

/** Campagne d'un vendeur (catégorie Marketing) ; suffixe = chemin après https://marche241.ga/ */
export function buildCampagneBoutiqueComponents(data: { boutique: string; message: string; suffixe: string }): TemplateComponent[] {
  return [
    { type: 'body', parameters: textParams(data.boutique, data.message) },
    { type: 'button', sub_type: 'url', index: 0, parameters: textParams(data.suffixe) }
  ];
}

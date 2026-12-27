// Types TypeScript correspondant au schéma de base de données
// Modèle Logique de Données pour Marché 241

// Énumérations
export type StatutVendeur = 'actif' | 'inactif' | 'suspendu' | 'en_attente_verification';
export type Sexe = 'M' | 'F' | 'Autre';
export type StatutBoutique = 'active' | 'inactive' | 'en_attente' | 'suspendue';
export type StatutCategorie = 'active' | 'inactive';
export type StatutProduit = 'actif' | 'inactif' | 'brouillon' | 'en_attente_validation' | 'archive';
export type StatutCommande = 'en_attente' | 'confirmee' | 'en_preparation' | 'expedie' | 'livree' | 'annulee' | 'remboursee';
export type StatutPaiement = 'en_attente' | 'partiellement_paye' | 'paye' | 'echec' | 'rembourse';
export type MethodePaiement = 'mobile_money' | 'airtel_money' | 'moov_money' | 'carte_bancaire' | 'especes' | 'virement';
export type TypePaiement = 'paiement_complet' | 'acompte' | 'frais_livraison' | 'solde_apres_livraison' | 'complement' | 'boost' | 'publicite' | 'campagne';
export type StatutAvis = 'en_attente' | 'approuve' | 'rejete';
export type SourceVue = 'whatsapp' | 'facebook' | 'instagram' | 'tiktok' | 'google' | 'direct' | 'interne' | 'autre';
export type AppareilVue = 'android' | 'ios' | 'desktop' | 'autre';
export type DimensionAudience = 'pays' | 'ville' | 'source' | 'appareil' | 'vpn';

export interface StatistiqueVuesJour {
  jour: string;
  type_entite: 'boutique' | 'produit';
  entite_id: number;
  boutique_id: number;
  vues: number;
  visiteurs: number;
}

export interface StatistiqueAudienceJour {
  jour: string;
  dimension: DimensionAudience;
  valeur: string;
  vues: number;
  visiteurs: number;
}

// Interface pour les dimensions
export interface Dimensions {
  longueur: number;
  largeur: number;
  hauteur: number;
}

// Interface pour les variantes de produit
export interface VarianteProduit {
  label: string;
  options: string[];
  required: boolean;
}

// Interface pour les variantes sélectionnées
export interface VariantesSelectionnees {
  [key: string]: string;
}

// Table vendeurs
export interface Vendeur {
  id: number;
  telephone: string; // Identifiant principal unique
  nom: string;
  email?: string; // Optionnel
  
  // Système d'authentification par code WhatsApp
  code_verification?: string; // Code à 4 chiffres
  code_expiration?: Date; // Date d'expiration du code
  tentatives_code: number; // Nombre de tentatives de saisie
  derniere_tentative?: Date; // Dernière tentative de connexion
  
  date_creation: Date;
  date_modification: Date;
  statut: StatutVendeur;
  photo_profil?: string;
  numero_paiement?: string;
  taux_marge?: number; // Marge plateforme en % entier (10 à 50, 10 par défaut) — modifiable par l'admin uniquement
  ville?: string;
  verification_telephone: boolean;
  verification_email: boolean;
  derniere_connexion?: Date;
  relances_boost_desinscrit_le?: Date | null; // null = le vendeur reçoit les relances de boosts
}


// Table vendeur_guides (migration 030) : visites guidées de l'espace vendeur terminées ou passées
export type StatutGuideVendeur = 'termine' | 'ignore';

export interface GuideVendeur {
  vendeur_id: number;
  guide: string; // ex. 'publicite'
  statut: StatutGuideVendeur;
  date_modification: Date;
}
export type PasskeyChallengeType = 'register' | 'login';

export interface VendeurPasskey {
  id: number;
  vendeur_id: number;
  credential_id: string;
  public_key: Buffer;
  counter: number;
  device_name?: string | null;
  transports?: string[] | null;
  created_at: Date;
  updated_at: Date;
}

export interface VendeurPasskeyChallenge {
  id: number;
  vendeur_id: number | null;
  challenge: string;
  type: PasskeyChallengeType;
  expires_at: Date;
  created_at: Date;
}

// Table boutiques
export interface Boutique {
  id: number;
  nom: string;
  slug: string; // URL-friendly name
  description?: string;
  vendeur_id: number;
  logo?: string;
  banniere?: string; // URL de l'image de bannière
  couleur_primaire: string;
  couleur_secondaire: string;
  adresse?: string;
  telephone?: string;
  email?: string;
  ville: string;
  statut: StatutBoutique;
  date_creation: Date;
  date_modification: Date;
  nombre_produits: number;
  note_moyenne: number;
  nombre_avis: number;
  nombre_vues: number; // Nombre de vues uniques de la boutique
  payment_restriction_mode: 'complet_uniquement' | 'livraison_uniquement' | 'les_deux' | 'acompte_50'; // Restriction de paiement de la boutique
  est_verifiee: boolean; // Badge de vérification (attribution manuelle par un admin)
  meta_page_id: string | null; // Page Facebook du compte publicitaire (migration 042). Null = page Marché 241
  meta_page_nom: string | null;
  taux_marge?: number; // Lecture seule : marge du vendeur (jointure vendeurs.taux_marge), renvoyée par GET /boutiques/:id|:slug et la liste des boutiques du vendeur

  // Relations
  vendeur?: Vendeur;
}

// Table catégories
export interface Categorie {
  id: number;
  nom: string;
  slug: string;
  description?: string;
  parent_id?: number;
  ordre_affichage: number;
  statut: StatutCategorie;
  date_creation: Date;
  date_modification: Date;
  boutique_id?: number;

  // Champ calculé, renseigné par les listes de catégories
  nombre_produits?: number;

  // Relations
  parent?: Categorie;
  enfants?: Categorie[];
}

// Table produits
export interface Produit {
  id: number;
  nom: string;
  slug: string;
  description?: string;
  description_courte?: string;
  prix: number; // En centimes
  prix_original?: number; // En centimes
  sku?: string;
  boutique_id: number;
  categorie_id: number;
  images?: any; // JSON dans la base de données
  image_principale?: string;
  variants?: any; // JSON dans la base de données
  en_stock: boolean;
  quantite_stock: number;
  poids?: number; // En grammes
  dimensions?: any; // JSON dans la base de données
  tags?: any; // JSON dans la base de données
  note_moyenne: number;
  nombre_avis: number;
  afficher_note?: boolean; // Calculé par l'API : nombre_avis >= seuil d'affichage (avis_parametres)
  nombre_vues: number;
  nombre_ventes: number;
  est_nouveau: boolean;
  est_en_promotion: boolean;
  est_featured: boolean;
  statut: StatutProduit;
  date_creation: Date;
  date_modification: Date;
  date_publication?: Date;
  
  // Relations
  boutique?: Boutique;
  categorie?: Categorie;
}

// Table commandes
export interface Commande {
  id: number;
  numero_commande: string; // Format: CMD-2024-001234
  boutique_id: number;
  
  // Informations client
  client_nom: string;
  client_telephone: string;
  client_email?: string;
  client_adresse: string;
  client_ville: string;
  client_commune: string;
  client_instructions?: string;
  
  // Montants (en centimes)
  sous_total: number;
  frais_livraison: number;
  taxes: number;
  remise: number;
  total: number;
  montant_paye: number; // Montant déjà payé
  montant_restant: number; // Montant restant à payer (calculé automatiquement)
  taux_marge?: number; // Marge plateforme figée à la création (% entier, copie de vendeurs.taux_marge)
  marge_plafonnee?: number | null; // Marge totale en FCFA si un billet atteint le plafond de 10 000 FCFA ; null = marge au taux_marge
  
  // Statuts et paiement
  statut: StatutCommande;
  statut_paiement: StatutPaiement;
  methode_paiement?: MethodePaiement;
  archivee: boolean;
  
  // Dates
  date_commande: Date;
  date_confirmation?: Date;
  date_expedition?: Date;
  date_livraison?: Date;
  date_modification: Date;

  // Livraison automatique (cron) : rappels e-mail envoyés au vendeur avant le passage en livrée
  rappels_livraison_auto?: number;
  date_dernier_rappel_livraison_auto?: Date;

  // Relations
  boutique?: Boutique;
  articles?: CommandeArticle[];
  transactions?: Transaction[];
}

// Table commande_articles
export interface CommandeArticle {
  id: number;
  commande_id: number;
  produit_id: number;
  nom_produit: string; // Sauvegarde du nom au moment de la commande
  prix_unitaire: number; // En centimes
  quantite: number;
  variants_selectionnes?: any; // JSON dans la base de données
  sous_total: number; // En centimes
  
  // Relations
  commande?: Commande;
  produit?: Produit;
}

export interface Billet {
  id: number;
  commande_id: number;
  produit_id: number;
  type_billet: string;
  numero: number;
  jeton: string;
  scanne_le?: Date | null;
  participant_nom?: string | null;
  participant_telephone?: string | null;
  participant_profession?: string | null;
  participant_email?: string | null;
  date_creation: Date;
}

// Table billets_scans (journal des contrôles à l'entrée, scanner PWA)
export type ResultatScan =
  | 'valide'
  | 'deja_scanne'
  | 'introuvable'
  | 'mauvais_evenement'
  | 'commande_non_valide'
  | 'hors_fenetre'
  | 'qr_invalide'
  | 'annule';
export type ModeScan = 'qr' | 'manuel' | 'dashboard';
export type SourceScan = 'en_ligne' | 'hors_ligne';

export interface BilletScan {
  id: number;
  produit_id: number;
  billet_id: number | null; // NULL si le QR ne correspond à aucun billet
  vendeur_id: number | null; // NULL pour une action du back-office
  resultat: ResultatScan;
  mode: ModeScan;
  source: SourceScan;
  appareil_id: string | null;
  scanne_a: Date; // horodatage côté appareil
  recu_le: Date;
}

// Table transactions
export interface Transaction {
  id: number;
  commande_id: number; // NULL en base pour une transaction de boost ou de publicité (boost_id / publicite_id renseigné)
  boost_id?: number | null; // Boost publicitaire payé (type_paiement = 'boost')
  publicite_id?: number | null; // Publicité interne payée (type_paiement = 'publicite')
  campagne_achat_id?: number | null; // Pack de crédits d'envoi payé (type_paiement = 'campagne')
  reference_transaction: string; // Référence unique de la transaction
  montant: number; // Montant en centimes
  methode_paiement: MethodePaiement;
  statut: StatutPaiement;
  type_paiement: TypePaiement; // Type de paiement (complet, acompte, livraison, solde)
  
  // Informations de paiement mobile
  numero_telephone?: string; // Numéro utilisé pour le paiement mobile
  reference_operateur?: string; // Référence fournie par l'opérateur (Airtel/Moov)
  
  // Dates
  date_creation: Date;
  date_confirmation?: Date; // Date de confirmation du paiement
  date_modification: Date;
  
  // Informations supplémentaires
  notes?: string; // Notes internes
  description?: string; // Description du paiement
  
  // Relations
  commande?: Commande;
}

// Table avis_produits (complétée par la migration 038 : avis vérifiés par achat)
export interface AvisProduit {
  id: number;
  produit_id: number;
  commande_id?: number | null;
  invitation_id?: number | null;
  commande_article_id?: number | null;
  nom_client: string;
  email_client?: string | null;
  telephone_client?: string | null;
  note: number; // 1-5
  commentaire?: string | null;
  statut: StatutAvis;
  reponse_vendeur?: string | null;
  date_reponse_vendeur?: Date | null;
  signale_auto: boolean; // filtre automatique (lien, téléphone, e-mail, mot interdit)
  motifs_auto: string[];
  signale_par_vendeur: boolean;
  motif_signalement?: string | null;
  date_signalement?: Date | null;
  motif_rejet?: string | null;
  modere_par?: string | null;
  ip_hash?: string | null;
  user_agent?: string | null;
  date_creation: Date;
  date_moderation?: Date | null;
  date_modification: Date;

  // Relations
  produit?: Produit;
  commande?: Commande;
}

// Table avis_invitations (migration 038) : lien WhatsApp à jeton, une par commande livrée
export type CanalInvitationAvis = 'meta' | 'green_api' | 'echec';

export interface AvisInvitation {
  id: number;
  commande_id: number;
  jeton_hash: string; // SHA-256 du jeton (jamais le jeton en clair)
  expire_le: Date;
  envoyee_le?: Date | null;
  relancee_le?: Date | null;
  canal?: CanalInvitationAvis | null;
  ouverte_le?: Date | null;
  utilisee_le?: Date | null;
  date_creation: Date;
}

/** Avis tel qu'exposé publiquement (aucune donnée personnelle). */
export interface AvisPublic {
  id: number;
  note: number;
  commentaire: string | null;
  auteur: string; // « Prénom N. »
  achat_verifie: boolean;
  date_creation: string;
  reponse_vendeur: string | null;
  date_reponse_vendeur: string | null;
}

/** Résumé des avis d'un produit. */
export interface ResumeAvisProduit {
  note_moyenne: number;
  nombre_avis: number;
  afficher_note: boolean; // nombre_avis >= seuil_affichage_note
  repartition: Record<1 | 2 | 3 | 4 | 5, number>;
}

/** Produit à noter dans le formulaire d'invitation. */
export interface ProduitANoter {
  produit_id: number;
  nom_produit: string;
  image: string | null;
  deja_note: boolean;
}

/** Invitation telle que présentée sur la page /avis/[jeton]. */
export interface InvitationAvisPublique {
  numero_commande: string;
  prenom_client: string;
  boutique: { nom: string; slug: string; logo: string | null };
  produits: ProduitANoter[];
  expire_le: string;
  terminee: boolean; // tous les produits ont été notés
}

/** Avis vu par le vendeur (dashboard) ou l'équipe (back-office). */
export interface AvisDetaille {
  id: number;
  produit_id: number;
  produit_nom: string;
  produit_image: string | null;
  boutique_id: number;
  boutique_nom: string;
  commande_id: number | null;
  numero_commande: string | null;
  auteur: string;
  note: number;
  commentaire: string | null;
  statut: StatutAvis;
  reponse_vendeur: string | null;
  date_reponse_vendeur: string | null;
  signale_auto: boolean;
  motifs_auto: string[];
  signale_par_vendeur: boolean;
  motif_signalement: string | null;
  motif_rejet: string | null;
  modere_par: string | null;
  date_creation: string;
  date_moderation: string | null;
  // Réservé au back-office
  nom_client?: string;
  telephone_client?: string | null;
}

export type AutoApprobationAvis = 'aucune' | 'positifs_sans_texte_suspect';

export interface AvisParametres {
  actif: boolean; // kill switch : invitations + soumissions
  delai_invitation_jours: number; // délai après la livraison
  relance_jours: number; // 0 = pas de relance
  validite_jeton_jours: number;
  auto_approbation: AutoApprobationAvis;
  seuil_affichage_note: number;
  mots_interdits: string[];
  longueur_max_commentaire: number;
}

export interface StatsAvis {
  en_attente: number;
  signales: number;
  approuves: number;
  rejetes: number;
  invitations_envoyees_30j: number;
  avis_recus_30j: number;
}

// Table paniers
export interface Panier {
  id: number;
  session_id: string;
  boutique_id: number;
  produit_id: number;
  quantite: number;
  variants_selectionnes?: any; // JSON dans la base de données
  date_creation: Date;
  date_modification: Date;
  
  // Relations
  boutique?: Boutique;
  produit?: Produit;
}

// Vues
export interface ProduitComplet extends Produit {
  nom_boutique: string;
  slug_boutique: string;
  logo_boutique?: string;
  nom_categorie: string;
  slug_categorie: string;
  nom_vendeur: string;
  telephone_vendeur: string;
}

export interface CommandeResume extends Commande {
  nom_boutique: string;
  nom_vendeur: string;
  telephone_vendeur: string;
  nombre_articles: number;
  quantite_totale: number;
}

// Types pour les formulaires et API
export interface CreateVendeurData {
  telephone: string;
  nom: string;
  email?: string;
  ville?: string;
}

// ===================================
// Interface pour les communes de livraison
// ===================================

export interface CommuneLivraison {
  id: number;
  boutique_id: number;
  nom_commune: string;
  delimitation?: string;
  tarif_livraison: number;
  delai_livraison_min: number;
  delai_livraison_max: number;
  est_active: boolean;
  date_creation: Date;
  date_modification: Date;
}

export interface CreateCommuneLivraison {
  boutique_id: number;
  nom_commune: string;
  delimitation?: string;
  tarif_livraison: number;
  delai_livraison_min?: number;
  delai_livraison_max?: number;
  est_active?: boolean;
}

export interface UpdateCommuneLivraison {
  nom_commune?: string;
  delimitation?: string;
  tarif_livraison?: number;
  delai_livraison_min?: number;
  delai_livraison_max?: number;
  est_active?: boolean;
}

// ===================================
// Interfaces pour l'authentification
// ===================================

// Types pour l'authentification par code email
export interface DemandeCodeVerification {
  email?: string;
  phone?: string;
}

export interface VerificationCode {
  email?: string;
  phone?: string;
  code: string;
}

export interface ConnexionVendeur {
  telephone: string;
  code: string;
}

export interface ReponseAuthentification {
  success: boolean;
  vendeur?: Vendeur;
  token?: string;
  message?: string;
  tentatives_restantes?: number;
}

export interface CreateBoutiqueData {
  nom: string;
  slug: string;
  description?: string;
  vendeur_id: number;
  logo?: string;
  couleur_primaire?: string;
  couleur_secondaire?: string;
  adresse?: string;
  telephone?: string;
}

export interface CreateProduitData {
  nom: string;
  slug: string;
  description?: string;
  description_courte?: string;
  prix: number;
  prix_original?: number;
  sku?: string;
  boutique_id: number;
  categorie_id: number;
  images?: any; // JSON dans la base de données
  image_principale?: string;
  variants?: any; // JSON dans la base de données
  quantite_stock?: number;
  poids?: number;
  dimensions?: any; // JSON dans la base de données
  tags?: any; // JSON dans la base de données
  est_nouveau?: boolean;
  est_en_promotion?: boolean;
  est_featured?: boolean;
}

export interface CreateCommandeData {
  boutique_id: number;
  client_nom: string;
  client_telephone: string;
  client_email?: string;
  client_adresse: string;
  client_ville: string;
  client_commune: string;
  client_instructions?: string;
  articles: {
    produit_id: number;
    quantite: number;
    variants_selectionnes?: any; // JSON dans la base de données
  }[];
  frais_livraison?: number;
  methode_paiement?: MethodePaiement;
}

// Types pour les statistiques
export interface StatistiquesBoutique {
  nombre_produits: number;
  nombre_commandes: number;
  chiffre_affaires: number; // En centimes
  note_moyenne: number;
  nombre_avis: number;
  produits_populaires: Produit[];
  commandes_recentes: Commande[];
}

export interface StatistiquesVendeur {
  nombre_boutiques: number;
  chiffre_affaires_total: number; // En centimes
  nombre_commandes_total: number;
  boutiques: (Boutique & { statistiques: StatistiquesBoutique })[];
}

// Types pour les filtres et recherche
export interface FiltresProduits {
  categorie_id?: number;
  prix_min?: number;
  prix_max?: number;
  en_stock?: boolean;
  est_nouveau?: boolean;
  est_en_promotion?: boolean;
  note_min?: number;
  boutique_id?: number;
  recherche?: string;
  tags?: string[];
}

export interface FiltresCommandes {
  statut?: StatutCommande;
  statut_paiement?: StatutPaiement;
  date_debut?: Date;
  date_fin?: Date;
  boutique_id?: number;
  client_telephone?: string;
  numero_commande?: string;
}

// Types pour la pagination
export interface OptionsPagination {
  page: number;
  limite: number;
  tri_par?: string;
  ordre?: 'ASC' | 'DESC';
}

export interface ResultatPagine<T> {
  donnees: T[];
  total: number;
  page: number;
  limite: number;
  total_pages: number;
}
// ============================================
// Boost publicitaire Meta Ads (migrations 026/027)
// ============================================

export type StatutBoost =
  | 'brouillon'
  | 'en_attente_paiement'
  | 'en_attente_validation'
  | 'refuse'
  | 'actif'
  | 'en_pause'
  | 'termine'
  | 'rejete_meta'
  | 'erreur';
export type ObjectifBoost = 'trafic' | 'whatsapp' | 'notoriete';
export type TypeCibleBoost = 'boutique' | 'produit';
export type StatutRemboursementBoost = 'aucun' | 'a_rembourser' | 'rembourse';
export type SexeCiblage = 'homme' | 'femme';

export interface CiblageBoost {
  pays: string[]; // codes ISO 2 lettres
  villes: string[]; // clés géo Meta
  age_min: number;
  age_max: number;
  sexes: SexeCiblage[];
  langues: string[]; // locales Meta
  interets: string[]; // IDs d'intérêts Meta
  etape_wizard?: number;
}

// Table boosts
export interface Boost {
  id: number;
  boutique_id: number;
  vendeur_id: number;
  type_cible: TypeCibleBoost;
  produit_id: number | null;
  objectif: ObjectifBoost;
  statut: StatutBoost;
  nom: string;

  budget_media_fcfa: number;
  commission_bps: number;
  commission_fcfa: number;
  tva_fcfa: number;
  frais_encaissement_fcfa: number; // frais eBilling non remboursables, figés à la soumission (inclus dans total_fcfa)
  frais_video_fcfa: number; // frais fixe d'une créa vidéo, figé à la soumission (inclus dans total_fcfa, déduit avant la commission)
  total_fcfa: number; // montant payé par le vendeur
  depense_fcfa: number;

  duree_jours: number;
  date_debut: Date | null;
  date_fin: Date | null;

  ciblage: CiblageBoost;
  url_destination: string | null;
  whatsapp_e164: string | null;

  titre: string | null;
  texte_principal: string | null;
  description: string | null;
  image_url: string | null;
  media_type: 'image' | 'video';
  video_url: string | null;
  video_duree_sec: number | null;
  meta_video_id: string | null;
  cta: string;

  note_revue: string | null;
  conformite: string[] | null;
  valide_par: string | null;
  date_validation: Date | null;

  meta_campaign_id: string | null;
  meta_adset_id: string | null;
  meta_ad_id: string | null;
  meta_page_id: string | null; // snapshot de la Page publiée (migration 042)
  meta_page_nom: string | null;
  meta_instagram_id: string | null;
  meta_instagram_nom: string | null;
  meta_statut_effectif: string | null;
  meta_derniere_erreur: string | null;
  dry_run: boolean;
  date_derniere_synchro: Date | null;

  statut_remboursement: StatutRemboursementBoost;
  montant_a_rembourser_fcfa: number;
  date_remboursement: Date | null;
  note_remboursement: string | null;

  date_soumission: Date | null;
  date_paiement: Date | null;
  date_cloture: Date | null;
  date_creation: Date;
  date_modification: Date;

  // Relations
  boutique?: Pick<Boutique, 'id' | 'nom' | 'slug' | 'logo' | 'meta_page_id' | 'meta_page_nom'>;
}

// Table boost_insights_jour
export interface BoostInsightJour {
  id: number;
  boost_id: number;
  date: string; // AAAA-MM-JJ
  depense_fcfa: number;
  depense_devise: number;
  impressions: number;
  portee: number;
  clics: number;
  messages: number;
  brut?: unknown;
  date_maj: Date;
}

// Table boost_evenements
export interface BoostEvenement {
  id: number;
  boost_id: number;
  type_evenement: string;
  acteur: 'vendeur' | 'admin' | 'systeme' | 'meta';
  donnees: Record<string, unknown> | null;
  date_creation: Date;
}

export interface PackBoost {
  code: string;
  nom: string;
  total_fcfa: number; // montant payé par le vendeur
  duree_jours: number;
}

// Table boost_parametres (clé/valeur), une fois typée
export interface BoostParametres {
  commission_bps: number;
  commission_min_fcfa: number;
  tva_bps: number;
  frais_encaissement_bps: number; // frais eBilling retenus sur les remboursements (250 = 2,5 %)
  frais_video_fcfa: number; // frais fixe ajouté aux boosts vidéo (1000 par défaut), conservé seulement si la pub a diffusé
  total_min_fcfa: number;
  total_max_fcfa: number;
  duree_min_jours: number;
  duree_max_jours: number;
  packs: PackBoost[];
  fx_xaf_par_usd: number;
  cpm_min_fcfa: number;
  cpm_max_fcfa: number;
  budget_jour_min_fcfa: number;
  budget_jour_min_whatsapp_usd: number; // plancher Meta tous objectifs (clé historique), en $US par jour (Meta exige > 2 $US)
  kill_switch: boolean;
  relance_active: boolean;
  relance_whatsapp_active: boolean;
  relance_email_active: boolean;
  relance_delai_initial_heures: number;
  relance_intervalle_heures: number;
  relance_max: number;
  relance_heure_envoi: number;
  relance_age_max_jours: number;
  relance_email_objet: string;
  relance_email_message: string;
}

// Table meta_connexion (ligne unique, migration 028) : connexion Meta Ads découverte et choisie dans
// le back-office. Aucun secret (jeton et secret d'app restent dans l'environnement de l'API).
export interface MetaConnexion {
  id: 1;
  ad_account_id: string | null; // sans préfixe act_
  ad_account_nom: string | null;
  devise: string | null;
  fuseau: string | null;
  statut_compte: number | null; // account_status Meta : 1 = actif
  page_id: string | null;
  page_nom: string | null;
  instagram_id: string | null;
  instagram_nom: string | null;
  jeton_valide: boolean | null;
  jeton_permissions: string[];
  jeton_expire_le: Date | null;
  verifie_le: Date | null;
  message_erreur: string | null;
  modifie_par: string | null;
  date_modification: Date;
}

// ============================================
// Publicité interne (bannières sponsorisées, migrations 032/033)
// ============================================

export type FormulePublicite = 'categorie' | 'accueil' | 'premium';
export type StatutPublicite =
  | 'brouillon'
  | 'en_attente_paiement'
  | 'en_attente_validation'
  | 'refusee'
  | 'programmee'
  | 'active'
  | 'terminee'
  | 'annulee';
export type TypeAnnonceurPublicite = 'vendeur' | 'externe';
export type CreneauPublicite = 'accueil' | 'pages' | 'categorie';
export type TypeInteractionPublicite = 'affichage' | 'clic';
export type ModePaiementPublicite = 'ebilling' | 'hors_plateforme' | 'offert';
export type CibleTypePublicite = 'boutique' | 'produit';
/** Page publique où une bannière est diffusée (mesure des affichages et des clics). */
export type PagePublicite = 'accueil' | 'produits' | 'categorie' | 'evenements' | 'boutiques' | 'autre';

// Table publicites
export interface Publicite {
  id: number;
  type_annonceur: TypeAnnonceurPublicite;
  boutique_id: number | null;
  vendeur_id: number | null;
  annonceur_nom: string;
  annonceur_contact: string | null;

  formule: FormulePublicite;
  categorie_id: number | null;
  statut: StatutPublicite;

  semaine_debut: string | null; // AAAA-MM-JJ (lundi)
  nb_semaines: number;
  semaines_offertes: number;
  date_debut: Date | null;
  date_fin: Date | null;

  image_url: string | null;
  image_mobile_url: string | null;
  texte_alternatif: string | null;
  cible_type: CibleTypePublicite | null;
  produit_id: number | null;
  url_destination: string | null;

  prix_semaine_fcfa: number;
  remise_fcfa: number;
  frais_encaissement_fcfa: number; // frais eBilling non remboursables (inclus dans total_fcfa)
  total_fcfa: number;
  mode_paiement: ModePaiementPublicite;
  reference_paiement_externe: string | null;

  note_revue: string | null;
  valide_par: string | null;
  date_validation: Date | null;
  publication_reseaux_faite: boolean;

  statut_remboursement: StatutRemboursementBoost;
  montant_a_rembourser_fcfa: number;
  date_remboursement: Date | null;
  note_remboursement: string | null;

  date_soumission: Date | null;
  date_paiement: Date | null;
  date_cloture: Date | null;
  date_creation: Date;
  date_modification: Date;

  // Relations
  boutique?: Pick<Boutique, 'id' | 'nom' | 'slug' | 'logo'> | null;
  categorie?: { id: number; nom: string; slug: string } | null;
  produit_nom?: string | null;
}

// Table publicite_reservations
export interface PubliciteReservation {
  id: number;
  publicite_id: number;
  creneau: CreneauPublicite;
  categorie_id: number | null;
  semaine: string; // AAAA-MM-JJ (lundi)
  date_creation: Date;
}

// Table publicite_interactions
export interface PubliciteInteraction {
  id: number;
  publicite_id: number;
  type: TypeInteractionPublicite;
  page: PagePublicite;
  ip_hash: string | null;
  date_creation: Date;
}

// Table publicite_evenements
export interface PubliciteEvenement {
  id: number;
  publicite_id: number;
  type_evenement: string;
  acteur: 'vendeur' | 'admin' | 'systeme';
  donnees: Record<string, unknown> | null;
  date_creation: Date;
}

// Table publicite_parametres (clé/valeur), une fois typée
export interface PubliciteParametres {
  tarifs: Record<FormulePublicite, number>; // prix d'une semaine en FCFA
  remise_4_pour_3: boolean; // 4 semaines consécutives = prix de 3
  semaines_max: number; // durée maximale d'une réservation
  semaines_avance_max: number; // horizon de réservation (en semaines)
  garantie_affichages: Record<FormulePublicite, number>; // seuil hebdomadaire sous lequel une semaine peut être offerte
  eligibilite: 'verifiees' | 'toutes'; // boutiques autorisées à acheter
  frais_encaissement_bps: number;
  delai_paiement_minutes: number; // durée de blocage des semaines pendant le paiement
  plateforme_active: boolean; // ouvre l'offre aux vendeurs (carte du dashboard)
  kill_switch: boolean; // coupe la diffusion et les nouvelles réservations
}

/** Statistiques d'une publicité (affichages comptés côté navigateur, clics via la redirection). */
export interface StatsPublicite {
  affichages: number;
  visiteurs_uniques: number;
  clics: number;
  taux_clic: number; // en %, 2 décimales
  par_jour: Array<{ date: string; affichages: number; clics: number }>;
  par_page: Array<{ page: PagePublicite; affichages: number; clics: number }>;
}

/** Disponibilité d'une semaine pour une formule. */
export interface DisponibiliteSemaine {
  semaine: string; // AAAA-MM-JJ (lundi)
  libre: boolean;
}

export type CleAssetMarque =
  | 'logo_icone'
  | 'logo_texte'
  | 'logo_complet'
  | 'logo_email'
  | 'favicon'
  | 'icone_app'
  | 'image_partage'
  | 'hero_home'
  | 'illustration_1'
  | 'illustration_2'
  | 'illustration_3'
  | 'fond_billetterie'
  | 'image_boutique_defaut'
  | 'image_produit_defaut';

export interface Media {
  id: number;
  nom: string;
  url: string;
  storage_path: string;
  mime_type: string;
  taille_octets: number;
  largeur: number | null;
  hauteur: number | null;
  cree_par: string | null;
  created_at: Date;
}

export interface AssetMarque {
  cle: CleAssetMarque;
  media_id: number | null;
  libelle: string;
  description: string | null;
  formats: string;
  dimensions_conseillees: string | null;
  updated_at: Date;
}

/** Bannière telle que servie aux pages publiques. */
export interface BannierePubliciteDiffusee {
  id: number;
  formule: FormulePublicite;
  creneau: CreneauPublicite;
  type_annonceur: TypeAnnonceurPublicite; // externe : lien ouvert dans un nouvel onglet
  image_url: string;
  image_mobile_url: string | null;
  texte_alternatif: string;
  annonceur_nom: string;
}

// ============================================================================
// Campagnes e-mail et WhatsApp des vendeurs (migration 051)
// ============================================================================

export type CanalCampagne = 'email' | 'whatsapp';
export type StatutCampagne = 'brouillon' | 'en_validation' | 'refusee' | 'en_cours' | 'terminee' | 'annulee';
export type AudienceCampagne = 'tous' | 'acheteurs' | 'importes';

export interface Campagne {
  id: number;
  boutique_id: number;
  vendeur_id: number;
  canal: CanalCampagne;
  statut: StatutCampagne;
  objet: string | null; // E-mail uniquement
  message: string;
  image_url: string | null; // E-mail uniquement
  texte_bouton: string | null;
  produit_id: number | null; // Destination du bouton ; NULL = la boutique
  audience: AudienceCampagne;
  envoyer_apres: Date | string | null; // Envoi programmé ; NULL = dès la validation
  nb_destinataires: number;
  nb_envoyes: number; // Calculé depuis campagne_envois
  nb_non_envoyes: number; // Échecs, désinscrits et annulés : crédits rendus
  consentement_atteste_le: Date | string | null;
  note_revue: string | null;
  valide_par: string | null;
  date_soumission: Date | string | null;
  date_validation: Date | string | null;
  date_cloture: Date | string | null;
  date_creation: Date | string;
  date_modification: Date | string;
  // Jointures
  boutique_nom?: string;
  boutique_slug?: string;
  boutique_logo?: string | null;
  vendeur_nom?: string | null;
  vendeur_email?: string | null;
  produit_nom?: string | null;
}

export interface CampagneContact {
  id: number;
  boutique_id: number;
  nom: string | null;
  email: string | null;
  telephone: string | null; // 241XXXXXXXXX, sans « + »
  date_creation: Date | string;
}

export interface SoldeCampagnes {
  emails: number;
  whatsapp: number;
}

export interface PackCampagne {
  code: string;
  nom: string;
  emails: number;
  whatsapp: number;
  prix_fcfa: number;
}

export interface CampagneParametres {
  ouvert_a_tous: boolean; // false : seules les boutiques ayant déjà reçu des crédits ont accès
  kill_switch: boolean; // suspend les envois et les nouvelles soumissions
  whatsapp_actif: boolean; // à activer une fois le template Meta « campagne_boutique » approuvé
  email_max_par_jour: number;
  whatsapp_max_par_jour: number;
  packs: PackCampagne[];
}

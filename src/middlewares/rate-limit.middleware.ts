import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

/**
 * Limiteur de débit global standard (1500 requêtes par 15 minutes par IP)
 */
export const standardLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1500, // Limite chaque IP à 1500 requêtes par windowMs
  standardHeaders: true, // Retourne les infos de limite dans les headers `RateLimit-*`
  legacyHeaders: false, // Désactive les headers `X-RateLimit-*`
  message: {
    success: false,
    message: 'Trop de requêtes effectuées depuis cette adresse IP, veuillez réessayer plus tard.',
    code: 'TOO_MANY_REQUESTS'
  }
});

/**
 * Limiteur de débit strict pour la création de commandes (5 requêtes par 15 minutes par IP)
 * Évite les attaques d'injection de fausses commandes en boucle.
 */
export const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limite chaque IP à 5 créations de commande par windowMs
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Nombre maximal de commandes atteint pour cette adresse IP. Veuillez patienter avant de réessayer.',
    code: 'TOO_MANY_COMMANDS'
  }
});

/**
 * Limiteur de débit strict pour l'initialisation de paiements (5 requêtes par 15 minutes par IP)
 */
export const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limite chaque IP à 5 initiations de paiement par windowMs
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Nombre maximal de tentatives de paiement atteint pour cette adresse IP. Veuillez patienter avant de réessayer.',
    code: 'TOO_MANY_PAYMENT_ATTEMPTS'
  }
});

/**
 * Limiteur de débit pour l'envoi de messages WhatsApp (3 requêtes par 15 minutes par IP)
 */
export const whatsappLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 3, // Limite à 3 requêtes par windowMs
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Trop de requêtes de messagerie WhatsApp pour cette adresse IP. Veuillez réessayer dans 15 minutes.',
    code: 'TOO_MANY_WHATSAPP_REQUESTS'
  }
});

/**
 * Limiteur de débit strict pour l'inscription et la vérification vendeur (10 requêtes par heure par IP)
 * Évite les inscriptions en masse (emails jetables, abonnement WhatsApp automatique en spam).
 */
export const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 heure
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Trop de tentatives d\'inscription ou de vérification depuis cette adresse IP. Veuillez réessayer plus tard.',
    code: 'TOO_MANY_REGISTRATION_ATTEMPTS'
  }
});

/**
 * Limiteur de débit pour la vérification de numéros WhatsApp (20 requêtes par 15 minutes par IP)
 */
export const whatsappCheckLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Trop de vérifications de numéro WhatsApp pour cette adresse IP. Veuillez réessayer dans 15 minutes.',
    code: 'TOO_MANY_WHATSAPP_CHECK_REQUESTS'
  }
});

/**
 * Limiteur dédié au polling de vérification de paiement (30 requêtes / 15 min par IP)
 */
export const paymentVerificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Trop de vérifications de paiement pour cette adresse IP. Veuillez réessayer plus tard.',
    code: 'TOO_MANY_PAYMENT_VERIFICATIONS'
  }
});


/**
 * Limiteur pour le renvoi des billets par email depuis l'espace vendeur
 * (20 envois par 15 minutes par IP) : évite de spammer un acheteur.
 */
export const renvoiBilletsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Trop d'envois d'emails de billets, veuillez réessayer dans quelques minutes.",
    code: 'TOO_MANY_REQUESTS'
  }
});

/**
 * Limiteur des invitations à laisser un avis (lecture + soumission par jeton) :
 * 30 requêtes par 15 minutes par IP, pour rendre l'essai de jetons au hasard inutile.
 */
export const avisJetonLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Trop de tentatives, veuillez réessayer dans quelques minutes.',
    code: 'TOO_MANY_REQUESTS'
  }
});

/**
 * Limiteur des soumissions d'avis : 10 envois par heure par IP.
 */
export const avisSoumissionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Trop d'envois d'avis depuis cette connexion, veuillez réessayer plus tard.",
    code: 'TOO_MANY_REQUESTS'
  }
});

/**
 * Limiteur du scanner de billets (PWA marche241_scan) : large, car une entrée d'événement
 * enchaîne les scans, mais compté par vendeur (plusieurs appareils sur le même réseau du lieu).
 */
export const scannerLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.vendeur ? `vendeur:${req.vendeur.id}` : ipKeyGenerator(req.ip ?? '')),
  message: {
    success: false,
    message: 'Trop de scans en peu de temps, veuillez patienter quelques secondes.',
    code: 'TOO_MANY_REQUESTS'
  }
});

/**
 * Connexion par passkey (options + vérification) : sans email, la PWA scanner demande les options à chaque ouverture
 * de l'écran de connexion (proposition automatique). Simple défi, sans envoi ni création de compte.
 */
export const passkeyOptionsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Trop de tentatives de connexion par clé d\'accès, veuillez réessayer dans quelques minutes.',
    code: 'TOO_MANY_REQUESTS'
  }
});

/**
 * Limiteur des URL d'upload vidéo de boost : chaque appel émet une URL PUT valable 10 minutes vers un
 * nouveau fichier de R2. Compté par vendeur (pas par IP) pour borner le stockage qu'un compte peut remplir.
 */
export const creerLimiteurUploadVideo = (max: number) =>
  rateLimit({
    windowMs: 60 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => (req.vendeur ? `vendeur:${req.vendeur.id}` : ipKeyGenerator(req.ip ?? '')),
    message: {
      success: false,
      message: "Trop d'envois de vidéos en peu de temps, veuillez réessayer dans une heure.",
      code: 'TOO_MANY_REQUESTS'
    }
  });

export const LIMITE_UPLOAD_VIDEO_PAR_HEURE = 20;

export const uploadVideoLimiter = creerLimiteurUploadVideo(LIMITE_UPLOAD_VIDEO_PAR_HEURE);

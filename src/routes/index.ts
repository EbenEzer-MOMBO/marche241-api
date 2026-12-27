import { Router } from 'express';
import boutiqueRoutes from './boutique.routes';
import vendeurRoutes from './vendeur.routes';
import categorieRoutes from './categorie.routes';
import produitRoutes from './produit.routes';
import panierRoutes from './panier.routes';
import communeRoutes from './commune.routes';
import transactionRoutes from './transaction.routes';
import paiementRoutes from './paiement.routes';
import commandeRoutes from './commande.routes';
import whatsappRoutes from './whatsapp.routes';
import pushRoutes from './push.routes';
import uploadRoutes from './upload.routes';
import cronRoutes from './cron.routes';
import politiqueRoutes from './politique.routes';
import emailRoutes from './email.routes';
import billetRoutes from './billet.routes';
import boostRoutes from './boost.routes';
import publiciteRoutes from './publicite.routes';
import campagneRoutes from './campagne.routes';
import notificationRoutes from './notification.routes';
import vueRoutes from './vue.routes';
import avisRoutes from './avis.routes';
import assetMarqueRoutes from './asset-marque.routes';
import scannerRoutes from './scanner.routes';
import { CronController } from '../controllers/cron.controller';
import { requireCronSecret } from '../middlewares/cron-auth.middleware';

const router = Router();

// Préfixe API défini dans les variables d'environnement
const apiPrefix = process.env.API_PREFIX || '/api/v1';

// Routes pour les boutiques
router.use(`${apiPrefix}/boutiques`, boutiqueRoutes);

// Routes pour les vendeurs
router.use(`${apiPrefix}/vendeurs`, vendeurRoutes);

// Routes pour les catégories
router.use(`${apiPrefix}/categories`, categorieRoutes);

// Routes pour les produits
router.use(`${apiPrefix}/produits`, produitRoutes);

// Routes pour le panier
router.use(`${apiPrefix}/panier`, panierRoutes);

// Routes pour les communes de livraison
router.use(`${apiPrefix}/communes`, communeRoutes);

// Routes pour les transactions
router.use(`${apiPrefix}/transactions`, transactionRoutes);

// Routes pour les paiements
router.use(`${apiPrefix}/paiements`, paiementRoutes);

// Routes pour les commandes
router.use(`${apiPrefix}/commandes`, commandeRoutes);

// Routes pour WhatsApp
router.use(`${apiPrefix}/whatsapp`, whatsappRoutes);

// Routes pour les notifications push web (VAPID)
router.use(`${apiPrefix}/push`, pushRoutes);

// Routes pour l'upload d'images
router.use(`${apiPrefix}/upload`, uploadRoutes);

// Routes pour la politique de confidentialité
router.use(`${apiPrefix}/politique-confidentialite`, politiqueRoutes);

// Routes emails transactionnels (clé de service admin)
router.use(`${apiPrefix}/emails`, emailRoutes);

// Consultation publique des billets événement (jeton)
router.use(`${apiPrefix}/billets`, billetRoutes);

// Scanner de billets (PWA marche241_scan, vendeur JWT)
router.use(`${apiPrefix}/scanner`, scannerRoutes);

// Boost publicitaire Meta Ads (vendeur JWT + back-office x-service-key)
router.use(`${apiPrefix}/boosts`, boostRoutes);

// Publicité interne : bannières sponsorisées (public, vendeur JWT, back-office x-service-key).
// Chemin public /mises-en-avant : les bloqueurs de pub (Liste FR : règle « /publicites/* ») bloquent
// toute URL contenant /publicites/ dans le navigateur. /publicites reste servi pour les appels serveur
// (back-office) et la compatibilité.
router.use(`${apiPrefix}/mises-en-avant`, publiciteRoutes);
router.use(`${apiPrefix}/publicites`, publiciteRoutes);

// Campagnes e-mail et WhatsApp des vendeurs (vendeur JWT, back-office x-service-key, désinscription publique)
router.use(`${apiPrefix}/campagnes`, campagneRoutes);

// Notifications Telegram de l'équipe (back-office)
router.use(`${apiPrefix}/notifications`, notificationRoutes);

router.use(`${apiPrefix}/vues`, vueRoutes);

// Routes pour les avis produits vérifiés
router.use(`${apiPrefix}/avis`, avisRoutes);

// Assets de marque (public + back-office)
router.use(`${apiPrefix}/assets-marque`, assetMarqueRoutes);

// Routes pour les tâches cron
router.use(`${apiPrefix}/cron`, cronRoutes);

// ============================================
// ROUTES PUBLIQUES À LA RACINE (pour cPanel)
// ============================================

// Route de santé à la racine
router.get('/health', CronController.healthCheck);

// Route pour exécuter les tâches cron depuis cPanel
// Exemple: curl https://votre-api.onrender.com/cron/tasks?key=votre_cle_secrete
router.get('/cron/tasks', requireCronSecret, CronController.executeAllTasks);

// Route pour expirer manuellement les transactions en attente
// Exemple: curl https://votre-api.onrender.com/cron/expirer-transactions?key=votre_cle_secrete
router.get('/cron/expirer-transactions', requireCronSecret, CronController.executeExpirerTransactions);

// Route pour annuler manuellement les commandes orphelines
// Exemple: curl https://votre-api.onrender.com/cron/annuler-commandes-orphelines?key=votre_cle_secrete
router.get('/cron/annuler-commandes-orphelines', requireCronSecret, CronController.executeAnnulerCommandesOrphelines);
router.get('/cron/agreger-statistiques', requireCronSecret, CronController.executeAgregerStatistiques);

export default router;

import { Router } from 'express';
import { CronController } from '../controllers/cron.controller';
import { auth, isAdmin } from '../middlewares/auth.middleware';
import { requireCronSecret } from '../middlewares/cron-auth.middleware';
import { BoostController } from '../controllers/boost.controller';
import { CampagneController } from '../controllers/campagne.controller';
import { PubliciteController } from '../controllers/publicite.controller';
import { AvisController } from '../controllers/avis.controller';

const router = Router();

router.post('/retirer-statut-nouveau', auth, isAdmin, CronController.executeRetirerStatutNouveau);
router.get('/stats-produits-nouveau', auth, isAdmin, CronController.getStatsProduitNouveau);
router.get('/jobs', auth, isAdmin, CronController.listCronJobs);
router.post('/jobs/:jobName/stop', auth, isAdmin, CronController.stopCronJob);
router.post('/jobs/:jobName/start', auth, isAdmin, CronController.startCronJob);

/**
 * Triggers publics (cPanel / cron externe) — CRON_SECRET_KEY obligatoire
 */
router.get('/tasks', requireCronSecret, CronController.executeAllTasks);
router.get('/health', CronController.healthCheck);
router.get('/retirer-statut-nouveau', requireCronSecret, CronController.executeRetirerStatutNouveau);
router.get('/expirer-transactions/execute', requireCronSecret, CronController.executeExpirerTransactions);
router.get('/nettoyer-vues', requireCronSecret, CronController.executeNettoyerVues);
router.get('/nettoyer-vues-mois', requireCronSecret, CronController.executeNettoyerVuesMoisEnCours);
router.get('/agreger-statistiques', requireCronSecret, CronController.executeAgregerStatistiques);
router.get('/annuler-commandes-orphelines', requireCronSecret, CronController.executeAnnulerCommandesOrphelines);
router.get('/livraison-auto', requireCronSecret, CronController.executeLivraisonAuto);
router.get('/boosts/sync', requireCronSecret, BoostController.synchroniser);
router.get('/boosts/relances', requireCronSecret, BoostController.relancesCron);
router.get('/boosts/nettoyer-videos', requireCronSecret, BoostController.nettoyerVideosCron);
router.get('/publicites/statuts', requireCronSecret, PubliciteController.rafraichirStatuts);
router.get('/campagnes/envois', requireCronSecret, CampagneController.executerEnvois);
router.get('/avis/invitations', requireCronSecret, AvisController.cronInvitations);

export default router;

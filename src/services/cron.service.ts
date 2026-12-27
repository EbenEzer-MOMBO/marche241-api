import cron, { ScheduledTask } from 'node-cron';
import { query } from '../config/database';
import { cronInterneActif } from '../config/cron.config';
import { logger } from '../utils/logger';

/**
 * Service pour gérer les tâches planifiées (cron jobs)
 */
export class CronService {
  private static jobs: Map<string, ScheduledTask> = new Map();

  /**
   * Initialise tous les cron jobs
   */
  static init(): void {
    if (!cronInterneActif()) {
      logger.info('[CronService] CRON_INTERNE_ACTIVE=false : tâches internes désactivées (pilotage externe via /api/v1/cron/*)');
      return;
    }

    console.log('[CronService] Initialisation des tâches planifiées...');

    // Tâche pour retirer le statut 'nouveau' des produits
    this.scheduleRetirerStatutNouveauProduits();

    // Tâche pour expirer les transactions en attente
    this.scheduleExpirerTransactions();

    // Tâche pour nettoyer les anciennes vues
    this.scheduleAgregerStatistiques();
    this.scheduleNettoyerAnciennesVues();

    // Tâche pour annuler les commandes orphelines
    this.scheduleAnnulerCommandesOrphelines();

    // Synchronisation des boosts Meta (insights, revue Meta, clôture)
    this.scheduleSyncBoosts();
    this.scheduleClotureBoostsEchus();
    this.scheduleRelancesBoosts();
    this.scheduleNettoyerVideosBoosts();

    // Publicité interne : début/fin de diffusion, libération des semaines non payées
    this.scheduleStatutsPublicites();

    // Campagnes des vendeurs : file d'envoi
    this.scheduleEnvoisCampagnes();

    console.log('[CronService] Tâches planifiées initialisées avec succès');
  }

  /**
   * Synchronise les boosts publicitaires en diffusion toutes les heures (à la 20e minute).
   * Équivalent du cron /api/cron/meta-sync de boost_meta.
   */
  static scheduleSyncBoosts(): void {
    const jobName = 'sync-boosts-meta';

    const task = cron.schedule('20 * * * *', async () => {
      try {
        const { BoostService } = await import('./boost.service');
        const result = await BoostService.synchroniserTous();
        console.log(
          `[CronService] Synchro boosts : ${result.examines} examiné(s), ${result.termines} terminé(s), ${result.rejetes} rejeté(s) par Meta, ${result.erreurs} erreur(s)`
        );
        const bilans = await BoostService.reglerBilans();
        if (bilans.examines > 0) {
          console.log(`[CronService] Bilans boosts : ${bilans.examines} en cours, ${bilans.finalises} finalisé(s), ${bilans.erreurs} erreur(s)`);
        }
      } catch (error) {
        console.error('[CronService] Erreur lors de la synchro des boosts:', error);
      }
    });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - Toutes les heures`);
  }

  /**
   * Clôture les boosts dont la date de fin est passée, toutes les 5 minutes : la synchro horaire laissait
   * un boost « actif » chez nous jusqu'à une heure après la fin de diffusion sur Meta.
   * Ne fait aucun appel Meta tant qu'aucun boost n'est échu.
   */
  static scheduleClotureBoostsEchus(): void {
    const jobName = 'cloture-boosts-echus';

    // 3, 8, 13… : jamais à la 20e minute, réservée à la synchro horaire (pas de double clôture)
    const task = cron.schedule('3-58/5 * * * *', async () => {
      try {
        const { BoostService } = await import('./boost.service');
        const result = await BoostService.synchroniserTous(true);
        if (result.examines > 0) {
          console.log(`[CronService] Clôture des boosts échus : ${result.examines} examiné(s), ${result.termines} terminé(s), ${result.erreurs} erreur(s)`);
        }
      } catch (error) {
        console.error('[CronService] Erreur lors de la clôture des boosts échus:', error);
      }
      try {
        // Publicités validées en attente de la revue Meta : notification dès leur mise en ligne
        const { BoostService } = await import('./boost.service');
        await BoostService.verifierMisesEnLigne();
      } catch (error) {
        console.error('[CronService] Erreur lors de la vérification des mises en ligne:', error);
      }
    });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - Toutes les 5 minutes`);
  }

  /**
   * Relance les boosts Meta non finalisés, une fois par heure.
   * L'envoi effectif n'a lieu qu'à l'heure de Libreville configurée.
   */
  static scheduleNettoyerVideosBoosts(): void {
    const jobName = 'nettoyer-videos-boosts';

    const task = cron.schedule('30 3 * * *', async () => {
      try {
        const { BoostService } = await import('./boost.service');
        const result = await BoostService.nettoyerVideos();
        console.log(
          `[CronService] Vidéos de boosts : ${result.examinees} examinée(s), ${result.supprimees} supprimée(s), ${result.erreurs} erreur(s)`
        );
      } catch (error) {
        console.error('[CronService] Erreur lors du nettoyage des vidéos de boosts:', error);
      }
    }, { timezone: 'Africa/Libreville' });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - chaque jour à 03:30 (Libreville), brouillons 7 jours, boosts terminés 30 jours`);
  }

  static scheduleRelancesBoosts(): void {
    const jobName = 'relances-boosts';

    const task = cron.schedule('40 * * * *', async () => {
      try {
        const { BoostRelanceService } = await import('./boost-relance.service');
        const result = await BoostRelanceService.executerRelancesAuto();
        console.log(
          `[CronService] Relances boosts : ${result.boutiques_examinees} boutique(s), ${result.relancees} relancée(s), ${result.whatsapp_ok} WhatsApp, ${result.email_ok} e-mail, ${result.erreurs} erreur(s)`
        );
      } catch (error) {
        console.error('[CronService] Erreur lors des relances de boosts:', error);
      }
    });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - Toutes les heures`);
  }

  /**
   * Fait avancer les bannières sponsorisées (programmée → active → terminée) et libère les semaines
   * bloquées par un paiement non abouti. Toutes les heures (5e minute) ; la diffusion publique se fie
   * de toute façon aux dates de la période.
   */
  static scheduleStatutsPublicites(): void {
    const jobName = 'statuts-publicites';

    const task = cron.schedule('5 * * * *', async () => {
      try {
        const { PubliciteService } = await import('./publicite.service');
        const r = await PubliciteService.rafraichirStatuts();
        console.log(`[CronService] Publicités : ${r.demarrees} démarrée(s), ${r.terminees} terminée(s), ${r.liberees} libérée(s)`);
      } catch (error) {
        console.error('[CronService] Erreur lors du rafraîchissement des publicités:', error);
      }
    });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - Toutes les heures`);
  }

  /**
   * Envoie un lot des campagnes e-mail et WhatsApp validées, chaque minute (de 8 h à 20 h, heure de Libreville).
   */
  static scheduleEnvoisCampagnes(): void {
    const jobName = 'envois-campagnes';

    const task = cron.schedule('* * * * *', async () => {
      try {
        const { CampagneEnvoiService } = await import('./campagne-envoi.service');
        const r = await CampagneEnvoiService.traiterFile();
        if (r.envoyes + r.echecs > 0) {
          logger.info(`[CronService] Campagnes : ${r.envoyes} envoyé(s), ${r.echecs} échec(s), ${r.terminees} terminée(s)`);
        }
      } catch (error) {
        logger.error('[CronService] Erreur lors des envois de campagnes:', error);
      }
    });

    this.jobs.set(jobName, task);
  }

  /**
   * Planifie la tâche pour retirer le statut 'nouveau' des produits
   * S'exécute tous les jours à 2h du matin
   */
  static scheduleRetirerStatutNouveauProduits(): void {
    const jobName = 'retirer-statut-nouveau-produits';

    // Planifier l'exécution tous les jours à 2h du matin
    // Format cron: seconde minute heure jour mois jour_semaine
    // '0 2 * * *' = tous les jours à 2h00
    const task = cron.schedule('0 2 * * *', async () => {
      console.log('[CronService] Début de la tâche: retirer le statut nouveau des produits');

      try {
        const result = await this.retirerStatutNouveauProduits();
        console.log(`[CronService] Tâche terminée: ${result.count} produit(s) mis à jour`);
      } catch (error) {
        console.error('[CronService] Erreur lors de la tâche:', error);
      }
    });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - Tous les jours à 2h00`);
  }

  /**
   * Retire le statut 'nouveau' des produits créés il y a plus de 7 jours
   */
  static async retirerStatutNouveauProduits(): Promise<{ count: number }> {
    try {
      // Appeler la fonction SQL dédiée
      const { rows } = await query<{ count: number }>(
        `SELECT retirer_statut_nouveau_produits() AS count`
      );

      return { count: Number(rows[0]?.count) || 0 };
    } catch (error) {
      console.error('[CronService] Exception dans retirerStatutNouveauProduits:', error);
      throw error;
    }
  }

  /**
   * Obtient les statistiques sur les produits avec le statut 'nouveau'
   */
  static async getStatsProduitNouveau(): Promise<{
    total_produits: number;
    produits_nouveau: number;
    produits_nouveau_recents: number;
    produits_nouveau_anciens: number;
  }> {
    try {
      const { rows } = await query<{
        total_produits: number;
        produits_nouveau: number;
        produits_nouveau_recents: number;
        produits_nouveau_anciens: number;
      }>(`SELECT * FROM stats_produits_nouveau()`);

      return rows[0] || {
        total_produits: 0,
        produits_nouveau: 0,
        produits_nouveau_recents: 0,
        produits_nouveau_anciens: 0
      };
    } catch (error) {
      console.error('[CronService] Exception dans getStatsProduitNouveau:', error);
      throw error;
    }
  }

  /**
   * Arrête une tâche planifiée spécifique
   */
  static stopJob(jobName: string): boolean {
    const job = this.jobs.get(jobName);
    if (job) {
      job.stop();
      this.jobs.delete(jobName);
      console.log(`[CronService] Tâche arrêtée: ${jobName}`);
      return true;
    }
    console.warn(`[CronService] Tâche introuvable: ${jobName}`);
    return false;
  }

  /**
   * Arrête toutes les tâches planifiées
   */
  static stopAll(): void {
    console.log('[CronService] Arrêt de toutes les tâches planifiées...');
    this.jobs.forEach((job, name) => {
      job.stop();
      console.log(`[CronService] Tâche arrêtée: ${name}`);
    });
    this.jobs.clear();
    console.log('[CronService] Toutes les tâches ont été arrêtées');
  }

  /**
   * Démarre une tâche planifiée spécifique
   */
  static startJob(jobName: string): boolean {
    const job = this.jobs.get(jobName);
    if (job) {
      job.start();
      console.log(`[CronService] Tâche démarrée: ${jobName}`);
      return true;
    }
    console.warn(`[CronService] Tâche introuvable: ${jobName}`);
    return false;
  }

  /**
   * Liste toutes les tâches planifiées
   */
  static listJobs(): string[] {
    return Array.from(this.jobs.keys());
  }

  /**
   * Exécute manuellement la tâche de retrait du statut 'nouveau'
   * Utile pour les tests ou l'exécution à la demande
   */
  static async executeRetirerStatutNouveauManually(): Promise<{ count: number }> {
    console.log('[CronService] Exécution manuelle: retirer le statut nouveau des produits');
    return await this.retirerStatutNouveauProduits();
  }

  /**
   * Planifie la tâche de réconciliation des paiements en attente
   * S'exécute toutes les 15 minutes (fallback si cron externe indisponible)
   */
  static scheduleExpirerTransactions(): void {
    const jobName = 'expirer-transactions-en-attente';

    const task = cron.schedule('*/15 * * * *', async () => {
      console.log('[CronService] Début de la tâche: réconciliation paiements stale');

      try {
        const result = await this.expirerTransactions();
        console.log(
          `[CronService] Réconciliation terminée: ${result.confirmations} confirmation(s), ${result.echecs_notifies} échec(s) notifié(s), ${result.erreurs} erreur(s)`
        );
      } catch (error) {
        console.error('[CronService] Erreur lors de la tâche:', error);
      }
    });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - Toutes les 15 minutes (préférer cron externe)`);
  }

  /**
   * Réconcilie les transactions en_attente via Ebilling (seuil PAYMENT_RECONCILE_AFTER_MINUTES)
   */
  static async expirerTransactions(): Promise<{
    confirmations: number;
    echecs_notifies: number;
    erreurs: number;
    timeout_minutes: number;
    examined: number;
    count: number;
  }> {
    try {
      const { PaiementController } = await import('../controllers/paiement.controller');
      const result = await PaiementController.reconcileStalePayments();
      return {
        ...result,
        count: result.confirmations + result.echecs_notifies,
      };
    } catch (error) {
      console.error('[CronService] Exception dans expirerTransactions/reconcile:', error);
      throw error;
    }
  }

  /**
   * Exécute manuellement la réconciliation des paiements
   */
  static async executeExpirerTransactionsManually(): Promise<{
    confirmations: number;
    echecs_notifies: number;
    erreurs: number;
    timeout_minutes: number;
    examined: number;
    count: number;
  }> {
    console.log('[CronService] Exécution manuelle: réconciliation paiements stale');
    return await this.expirerTransactions();
  }

  /**
   * Agrège les vues de la veille et des trois jours précédents (idempotent).
   * 00:15, fuseau Africa/Libreville.
   */
  static scheduleAgregerStatistiques(): void {
    const jobName = 'agreger-statistiques';

    const task = cron.schedule('15 0 * * *', async () => {
      console.log('[CronService] Début de la tâche: agréger les statistiques');
      try {
        const jours = await this.agregerStatistiquesRecentes();
        console.log(`[CronService] Agrégation terminée: ${jours.lignes} ligne(s)`);
      } catch (error) {
        console.error('[CronService] Erreur lors de l\'agrégation:', error);
      }
    }, { timezone: 'Africa/Libreville' });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - chaque jour à 00:15 (Libreville)`);
  }

  static async agregerStatistiquesRecentes(): Promise<{ jours: string[]; lignes: number }> {
    const { rows } = await query<{ jour: string }>(
      `SELECT to_char(d, 'YYYY-MM-DD') AS jour
       FROM generate_series(
         (NOW() AT TIME ZONE 'Africa/Libreville')::date - 4,
         (NOW() AT TIME ZONE 'Africa/Libreville')::date - 1,
         INTERVAL '1 day'
       ) AS d`
    );

    let lignes = 0;
    for (const row of rows) {
      const { rows: compte } = await query<{ agreger_statistiques_jour: number }>(
        `SELECT agreger_statistiques_jour($1::date) AS agreger_statistiques_jour`,
        [row.jour]
      );
      lignes += Number(compte[0]?.agreger_statistiques_jour) || 0;
    }

    return { jours: rows.map((row) => row.jour), lignes };
  }

  /**
   * Planifie le nettoyage des vues de plus de 90 jours, après l'agrégation.
   */
  static scheduleNettoyerAnciennesVues(): void {
    const jobName = 'nettoyer-anciennes-vues';

    const task = cron.schedule('45 0 * * *', async () => {
      console.log('[CronService] Début de la tâche: nettoyer les anciennes vues');

      try {
        const result = await this.nettoyerAnciennesVues();
        console.log(`[CronService] Tâche terminée: ${result.count} vue(s) supprimée(s)`);
      } catch (error) {
        console.error('[CronService] Erreur lors de la tâche:', error);
      }
    }, { timezone: 'Africa/Libreville' });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - chaque jour à 00:45 (Libreville), conservation 90 jours`);
  }

  /**
   * Nettoie les vues plus anciennes que X jours
   * @param joursRetention Nombre de jours à conserver (défaut: 90)
   */
  static async nettoyerAnciennesVues(joursRetention: number = 90): Promise<{ count: number }> {
    try {
      console.log(`[CronService] Nettoyage des vues de plus de ${joursRetention} jours`);

      // Appeler la fonction SQL dédiée
      const { rows } = await query<{ count: number }>(
        `SELECT nettoyer_anciennes_vues($1) AS count`,
        [joursRetention]
      );

      const count = Number(rows[0]?.count) || 0;
      // Interactions des bannières sponsorisées : conservées 180 jours (bilans)
      const { PubliciteInteractionModel } = await import('../models/publicite.model');
      await PubliciteInteractionModel.nettoyer(180);
      console.log(`[CronService] ${count} vue(s) supprimée(s) (plus de ${joursRetention} jours)`);

      return { count };
    } catch (error) {
      console.error('[CronService] Exception dans nettoyerAnciennesVues:', error);
      throw error;
    }
  }

  /**
   * Nettoie toutes les vues sauf celles du mois en cours
   * Supprime les vues dont la date est antérieure au 1er jour du mois actuel
   */
  static async nettoyerVuesHorsMoisEnCours(): Promise<{ count: number; mois_conserve: string }> {
    try {
      const { rows: bornes } = await query<{ mois_conserve: string }>(
        `SELECT to_char(NOW() AT TIME ZONE 'Africa/Libreville', 'YYYY-MM') AS mois_conserve`
      );
      const moisConserve = bornes[0].mois_conserve;
      console.log(`[CronService] Rétention 90 jours (mois courant ${moisConserve}, historique conservé)`);
      const result = await this.nettoyerAnciennesVues(90);
      return {
        count: result.count,
        mois_conserve: moisConserve
      };
    } catch (error) {
      console.error('[CronService] Exception dans nettoyerVuesHorsMoisEnCours:', error);
      throw error;
    }
  }

  /**
   * Exécute manuellement la tâche de nettoyage des anciennes vues
   * @param joursRetention Nombre de jours à conserver (défaut: 30)
   */
  static async executeNettoyerAnciennesVuesManually(joursRetention: number = 90): Promise<{ count: number }> {
    console.log(`[CronService] Exécution manuelle: nettoyer les vues de plus de ${joursRetention} jours`);
    return await this.nettoyerAnciennesVues(joursRetention);
  }

  /**
   * Exécute manuellement le nettoyage des vues hors mois en cours
   * Supprime toutes les vues sauf celles du mois actuel
   */
  static async executeNettoyerVuesMoisEnCoursManually(): Promise<{ count: number; mois_conserve: string }> {
    console.log('[CronService] Exécution manuelle: nettoyer toutes les vues sauf le mois en cours');
    return await this.nettoyerVuesHorsMoisEnCours();
  }

  /**
   * Planifie la tâche pour annuler les commandes orphelines
   * S'exécute toutes les 30 minutes
   */
  static scheduleAnnulerCommandesOrphelines(): void {
    const jobName = 'annuler-commandes-orphelines';

    const task = cron.schedule('*/30 * * * *', async () => {
      console.log('[CronService] Début de la tâche: annuler les commandes orphelines');

      try {
        const result = await this.annulerCommandesOrphelines();
        console.log(`[CronService] Tâche terminée: ${result.nbAnnulees} commande(s) orpheline(s) annulée(s)`);
      } catch (error) {
        console.error('[CronService] Erreur lors de la tâche:', error);
      }
    });

    this.jobs.set(jobName, task);
    console.log(`[CronService] Tâche planifiée: ${jobName} - Toutes les 30 minutes`);
  }

  /**
   * Annule les commandes orphelines
   */
  static async annulerCommandesOrphelines(
    delaiHeures: number = 1
  ): Promise<{ nbAnnulees: number; notificationsEnvoyees: number }> {
    try {
      const { CommandeModel } = await import('../models/commande.model');
      return await CommandeModel.annulerCommandesOrphelines(delaiHeures);
    } catch (error) {
      console.error('[CronService] Exception dans annulerCommandesOrphelines:', error);
      throw error;
    }
  }

  /**
   * Exécute manuellement la tâche d'annulation des commandes orphelines
   */
  static async executeAnnulerCommandesOrphelinesManually(
    delaiHeures: number = 1
  ): Promise<{ nbAnnulees: number; notificationsEnvoyees: number }> {
    console.log(`[CronService] Exécution manuelle: annuler les commandes orphelines de plus de ${delaiHeures}h`);
    return await this.annulerCommandesOrphelines(delaiHeures);
  }
}


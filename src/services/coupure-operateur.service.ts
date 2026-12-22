import { query } from '../config/database';
import { logger } from '../utils/logger';

/** Durée pendant laquelle Moov Money est retiré après une erreur 500 du push USSD. */
export const DUREE_COUPURE_MOOV_HEURES = 2;

export const MESSAGE_MOOV_INDISPONIBLE =
  'Moov Money est momentanément indisponible. Payez avec Airtel Money ou par carte bancaire.';

export class OperateurIndisponibleErreur extends Error {
  readonly code = 'OPERATEUR_INDISPONIBLE';

  constructor() {
    super(MESSAGE_MOOV_INDISPONIBLE);
    this.name = 'OperateurIndisponibleErreur';
  }
}

/** Numéro Moov gabonais (06…), avec ou sans indicatif 241. */
const NUMERO_MOOV = /^(\+?241)?0?6\d{7}$/;

/**
 * Vrai si l'échec du push doit couper l'opérateur : réponse HTTP 500 pour un numéro Moov.
 * La route de paiement est publique : un numéro d'un autre format ne doit pas pouvoir couper Moov pour tous.
 */
export function doitCouperMoov(systemeEbilling: string, statutHttp: number | undefined, msisdn: string | undefined): boolean {
  return systemeEbilling === 'moovmoney1' && statutHttp === 500 && NUMERO_MOOV.test(msisdn ?? '');
}

/**
 * Coupure de Moov Money. La réactivation est automatique à l'échéance (aucun cron).
 * Une erreur de base ne doit jamais bloquer un paiement : lecture et écriture la journalisent seulement.
 */
export class CoupureOperateurService {
  static async couperMoov(): Promise<void> {
    try {
      await query(
        `INSERT INTO coupures_operateurs (operateur, coupe_jusqu_a)
         VALUES ('moov', NOW() + make_interval(hours => $1))
         ON CONFLICT (operateur)
         DO UPDATE SET coupe_jusqu_a = EXCLUDED.coupe_jusqu_a, date_modification = NOW()`,
        [DUREE_COUPURE_MOOV_HEURES]
      );
      logger.warn(`[CoupureOperateur] Moov Money coupé pour ${DUREE_COUPURE_MOOV_HEURES} h`);
    } catch (error: any) {
      logger.error(`[CoupureOperateur] Coupure non enregistrée : ${error.message}`);
    }
  }

  /** Échéance de la coupure en cours, ou null si Moov Money est disponible. */
  static async repriseMoov(): Promise<Date | null> {
    try {
      const resultat = await query<{ coupe_jusqu_a: Date }>(
        `SELECT coupe_jusqu_a FROM coupures_operateurs WHERE operateur = 'moov' AND coupe_jusqu_a > NOW()`
      );
      return resultat.rows[0]?.coupe_jusqu_a ?? null;
    } catch (error: any) {
      logger.error(`[CoupureOperateur] Lecture impossible : ${error.message}`);
      return null;
    }
  }
}

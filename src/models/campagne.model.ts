import { PoolClient } from 'pg';
import { query } from '../config/database';
import {
  Campagne,
  CampagneContact,
  CampagneParametres,
  CanalCampagne,
  SoldeCampagnes,
  StatutCampagne,
  Transaction
} from '../lib/database-types';
import { Destinataire } from '../lib/campagne/coordonnees';

type Executeur = Pick<PoolClient, 'query'>;
const pool: Executeur = { query: ((text: string, params?: unknown[]) => query(text, params)) as PoolClient['query'] };

const SELECTION = `c.*, b.nom AS boutique_nom, b.slug AS boutique_slug, b.logo AS boutique_logo,
  v.nom AS vendeur_nom, v.email AS vendeur_email, p.nom AS produit_nom,
  COALESCE(e.nb_envoyes, 0) AS nb_envoyes, COALESCE(e.nb_non_envoyes, 0) AS nb_non_envoyes`;
const JOINTURES = `FROM campagnes c
  JOIN boutiques b ON b.id = c.boutique_id
  JOIN vendeurs v ON v.id = c.vendeur_id
  LEFT JOIN produits p ON p.id = c.produit_id
  LEFT JOIN LATERAL (
    SELECT COUNT(*) FILTER (WHERE statut = 'envoye')::int AS nb_envoyes,
           COUNT(*) FILTER (WHERE statut IN ('echec', 'desinscrit', 'annule'))::int AS nb_non_envoyes
    FROM campagne_envois WHERE campagne_id = c.id
  ) e ON TRUE`;

const COLONNES_AUTORISEES = [
  'canal', 'objet', 'message', 'image_url', 'texte_bouton', 'produit_id', 'audience', 'envoyer_apres',
  'nb_destinataires', 'consentement_atteste_le', 'note_revue', 'valide_par',
  'date_soumission', 'date_validation', 'date_cloture'
] as const;
export type DonneesCampagne = Partial<Pick<Campagne, (typeof COLONNES_AUTORISEES)[number]>>;

const champsAutorises = (donnees: DonneesCampagne): Array<[string, unknown]> =>
  COLONNES_AUTORISEES.filter((c) => donnees[c] !== undefined).map((c) => [c, donnees[c]]);

export interface CampagneEnvoi {
  id: number;
  campagne_id: number;
  nom: string | null;
  destinataire: string;
}

export class CampagneModel {
  static async creer(boutiqueId: number, vendeurId: number, donnees: DonneesCampagne): Promise<Campagne> {
    const champs = champsAutorises(donnees);
    const { rows } = await query<{ id: number }>(
      `INSERT INTO campagnes (${['boutique_id', 'vendeur_id', ...champs.map(([c]) => c)].join(', ')})
       VALUES (${['$1', '$2', ...champs.map((_, i) => `$${i + 3}`)].join(', ')}) RETURNING id`,
      [boutiqueId, vendeurId, ...champs.map(([, v]) => v)]
    );
    return (await CampagneModel.getById(rows[0].id)) as Campagne;
  }

  static async getById(id: number, executeur: Executeur = pool): Promise<Campagne | null> {
    const { rows } = await executeur.query<Campagne>(`SELECT ${SELECTION} ${JOINTURES} WHERE c.id = $1`, [id]);
    return rows[0] ?? null;
  }

  static async listerParBoutique(boutiqueId: number): Promise<Campagne[]> {
    const { rows } = await query<Campagne>(`SELECT ${SELECTION} ${JOINTURES} WHERE c.boutique_id = $1 ORDER BY c.id DESC LIMIT 100`, [boutiqueId]);
    return rows;
  }

  /** Back-office : les brouillons restent privés au vendeur. */
  static async listerAdmin(statut: StatutCampagne | undefined, page: number, limite: number): Promise<{ campagnes: Campagne[]; total: number }> {
    const filtre = `WHERE c.statut <> 'brouillon' AND ($1::text IS NULL OR c.statut = $1)`;
    const [liste, total] = await Promise.all([
      query<Campagne>(`SELECT ${SELECTION} ${JOINTURES} ${filtre} ORDER BY c.date_soumission DESC NULLS LAST, c.id DESC LIMIT $2 OFFSET $3`, [
        statut ?? null,
        limite,
        (page - 1) * limite
      ]),
      query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM campagnes c ${filtre}`, [statut ?? null])
    ]);
    return { campagnes: liste.rows, total: total.rows[0].total };
  }

  /**
   * Transition atomique : null si la campagne n'est plus dans l'un des statuts attendus, ou si elle a été
   * renvoyée depuis `soumiseLe` (le valideur approuverait un texte qu'il n'a pas lu).
   */
  static async changerStatut(
    id: number,
    depuis: StatutCampagne[],
    vers: StatutCampagne,
    donnees: DonneesCampagne = {},
    executeur: Executeur = pool,
    soumiseLe: Date | null = null
  ): Promise<Campagne | null> {
    const champs = champsAutorises(donnees);
    const { rowCount } = await executeur.query(
      `UPDATE campagnes SET ${['statut = $2', ...champs.map(([c], i) => `${c} = $${i + 5}`)].join(', ')}, date_modification = NOW()
       WHERE id = $1 AND statut = ANY($3::text[])
         AND ($4::timestamptz IS NULL OR date_soumission = $4)`,
      [id, vers, depuis, soumiseLe, ...champs.map(([, v]) => v)]
    );
    return rowCount ? CampagneModel.getById(id, executeur) : null;
  }

  /**
   * Campagnes arrêtées pendant qu'un lot partait et dont des messages n'ont finalement pas été envoyés :
   * plus de crédits retenus que de messages partis.
   */
  static async aRegulariser(): Promise<number[]> {
    const { rows } = await query<{ id: number }>(
      `SELECT c.id FROM campagnes c
       WHERE c.statut = 'annulee' AND c.date_cloture > NOW() - INTERVAL '3 days'
         AND -(SELECT COALESCE(SUM(m.emails + m.whatsapp), 0) FROM campagne_mouvements m WHERE m.campagne_id = c.id)
             > (SELECT COUNT(*) FROM campagne_envois e WHERE e.campagne_id = c.id AND e.statut IN ('envoye', 'en_cours'))`
    );
    return rows.map((r) => r.id);
  }

  /** Verrouille la campagne jusqu'à la fin de la transaction. */
  static async verrouiller(id: number, client: PoolClient): Promise<void> {
    await client.query(`SELECT 1 FROM campagnes WHERE id = $1 FOR UPDATE`, [id]);
  }

  static async supprimer(id: number): Promise<boolean> {
    const { rowCount } = await query(`DELETE FROM campagnes WHERE id = $1 AND statut IN ('brouillon', 'refusee')`, [id]);
    return (rowCount ?? 0) > 0;
  }

  /** Campagnes en cours dont toute la file a été traitée. */
  static async aCloturer(): Promise<number[]> {
    const { rows } = await query<{ id: number }>(
      `SELECT c.id FROM campagnes c WHERE c.statut = 'en_cours'
         AND NOT EXISTS (SELECT 1 FROM campagne_envois e WHERE e.campagne_id = c.id AND e.statut IN ('en_attente', 'en_cours'))`
    );
    return rows.map((r) => r.id);
  }
}

export class CampagneEnvoiModel {
  /** Parmi ces campagnes, celles qui peuvent encore partir (ni arrêtées, ni d'une boutique suspendue). */
  static async envoyables(campagneIds: number[]): Promise<Set<number>> {
    const { rows } = await query<{ id: number }>(
      `SELECT c.id FROM campagnes c JOIN boutiques b ON b.id = c.boutique_id
       WHERE c.id = ANY($1::int[]) AND c.statut = 'en_cours' AND b.statut = 'active'`,
      [campagneIds]
    );
    return new Set(rows.map((r) => r.id));
  }

  static async remplir(campagneId: number, destinataires: Destinataire[], executeur: Executeur): Promise<void> {
    await executeur.query(`DELETE FROM campagne_envois WHERE campagne_id = $1`, [campagneId]);
    await executeur.query(
      `INSERT INTO campagne_envois (campagne_id, nom, destinataire) SELECT $1, * FROM unnest($2::text[], $3::text[])`,
      [campagneId, destinataires.map((d) => d.nom), destinataires.map((d) => d.destinataire)]
    );
  }

  static async vider(campagneId: number, executeur: Executeur): Promise<void> {
    await executeur.query(`DELETE FROM campagne_envois WHERE campagne_id = $1`, [campagneId]);
  }

  static async annulerRestants(campagneId: number, executeur: Executeur): Promise<void> {
    await executeur.query(
      `UPDATE campagne_envois SET statut = 'annule', date_modification = NOW() WHERE campagne_id = $1 AND statut = 'en_attente'`,
      [campagneId]
    );
  }

  /**
   * Réserve un lot, partagé à tour de rôle entre les campagnes en cours pour qu'une grande liste ne
   * bloque pas les autres ; SKIP LOCKED évite qu'une seconde instance prenne les mêmes lignes.
   */
  static async reserver(canal: CanalCampagne, limite: number): Promise<CampagneEnvoi[]> {
    const { rows } = await query<CampagneEnvoi>(
      `UPDATE campagne_envois SET statut = 'en_cours', date_modification = NOW()
       WHERE id IN (
         SELECT e.id FROM campagne_envois e
         JOIN (
           SELECT f.id, ROW_NUMBER() OVER (PARTITION BY f.campagne_id ORDER BY f.id) AS rang
           FROM campagne_envois f JOIN campagnes c ON c.id = f.campagne_id JOIN boutiques b ON b.id = c.boutique_id
           WHERE f.statut = 'en_attente' AND c.statut = 'en_cours' AND c.canal = $1 AND b.statut = 'active'
             AND (c.envoyer_apres IS NULL OR c.envoyer_apres <= NOW())
         ) r ON r.id = e.id
         WHERE e.statut = 'en_attente'
         ORDER BY r.rang, e.id LIMIT $2 FOR UPDATE OF e SKIP LOCKED
       )
       RETURNING id, campagne_id, nom, destinataire`,
      [canal, limite]
    );
    return rows;
  }

  static async marquer(ids: number[], statut: 'en_attente' | 'envoye' | 'echec' | 'desinscrit', erreur: string | null = null): Promise<void> {
    if (!ids.length) return;
    await query(`UPDATE campagne_envois SET statut = $2, erreur = $3, date_modification = NOW() WHERE id = ANY($1::bigint[])`, [
      ids,
      statut,
      erreur?.slice(0, 255) ?? null
    ]);
  }

  /**
   * Envois interrompus (redémarrage) : un e-mail est repris, sa clé d'idempotence évitant le doublon ;
   * un message WhatsApp est classé en échec, car il est peut-être déjà parti.
   */
  static async reprendreInterrompus(): Promise<void> {
    await query(
      `UPDATE campagne_envois e
       SET statut = CASE WHEN c.canal = 'email' THEN 'en_attente' ELSE 'echec' END,
           erreur = 'Envoi interrompu', date_modification = NOW()
       FROM campagnes c
       WHERE c.id = e.campagne_id AND e.statut = 'en_cours' AND e.date_modification < NOW() - INTERVAL '10 minutes'`
    );
  }

  static async envoyesDepuis24h(canal: CanalCampagne): Promise<number> {
    const { rows } = await query<{ total: number }>(
      `SELECT ((SELECT COUNT(*) FROM campagne_envois e JOIN campagnes c ON c.id = e.campagne_id
                WHERE e.statut = 'envoye' AND e.date_modification > NOW() - INTERVAL '24 hours' AND c.canal = $1)
             + (SELECT COUNT(*) FROM campagne_tests WHERE $1 = 'email' AND date_creation > NOW() - INTERVAL '24 hours'))::int AS total`,
      [canal]
    );
    return rows[0].total;
  }

  /** Enregistre un e-mail de test si le vendeur n'a pas atteint sa limite sur 24 heures. */
  static async compterTest(vendeurId: number, maximum: number): Promise<boolean> {
    const { rowCount } = await query(
      `INSERT INTO campagne_tests (vendeur_id) SELECT $1::int
       WHERE (SELECT COUNT(*) FROM campagne_tests WHERE vendeur_id = $1 AND date_creation > NOW() - INTERVAL '24 hours') < $2`,
      [vendeurId, maximum]
    );
    return (rowCount ?? 0) > 0;
  }

  static async echantillon(campagneId: number): Promise<Array<{ nom: string | null; destinataire: string; statut: string; erreur: string | null }>> {
    const { rows } = await query<{ nom: string | null; destinataire: string; statut: string; erreur: string | null }>(
      `SELECT nom, destinataire, statut, erreur FROM campagne_envois WHERE campagne_id = $1
       ORDER BY (statut = 'echec') DESC, id LIMIT 50`,
      [campagneId]
    );
    return rows;
  }
}

export class CampagneContactModel {
  static async acheteurs(boutiqueId: number): Promise<Array<{ nom: string | null; email: string | null; telephone: string | null }>> {
    const { rows } = await query<{ nom: string | null; email: string | null; telephone: string | null }>(
      `SELECT client_nom AS nom, client_email AS email, client_telephone AS telephone FROM commandes
       WHERE boutique_id = $1 AND statut_paiement IN ('paye', 'partiellement_paye') ORDER BY id DESC`,
      [boutiqueId]
    );
    return rows;
  }

  static async lister(boutiqueId: number): Promise<CampagneContact[]> {
    const { rows } = await query<CampagneContact>(
      `SELECT id, boutique_id, nom, email, telephone, date_creation FROM campagne_contacts WHERE boutique_id = $1 ORDER BY id DESC`,
      [boutiqueId]
    );
    return rows;
  }

  /** Ajoute les contacts absents de la liste (même e-mail ou même numéro) et renvoie le nombre d'ajouts. */
  static async importer(boutiqueId: number, contacts: Array<{ nom: string | null; email: string | null; telephone: string | null }>): Promise<number> {
    const { rowCount } = await query(
      `INSERT INTO campagne_contacts (boutique_id, nom, email, telephone)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[]) ON CONFLICT DO NOTHING`,
      [boutiqueId, contacts.map((c) => c.nom), contacts.map((c) => c.email), contacts.map((c) => c.telephone)]
    );
    return rowCount ?? 0;
  }

  /** Supprime un contact, ou toute la liste si `contactId` est null. */
  static async supprimer(boutiqueId: number, contactId: number | null): Promise<number> {
    const { rowCount } = await query(`DELETE FROM campagne_contacts WHERE boutique_id = $1 AND ($2::int IS NULL OR id = $2)`, [boutiqueId, contactId]);
    return rowCount ?? 0;
  }
}

export class CampagneDesinscriptionModel {
  static async emails(boutiqueId: number): Promise<string[]> {
    const { rows } = await query<{ email: string }>(`SELECT email FROM campagne_desinscriptions WHERE boutique_id = $1`, [boutiqueId]);
    return rows.map((r) => r.email);
  }

  /** « STOP » WhatsApp : vaut pour tous les envois, qui partent du même numéro. */
  static async telephones(): Promise<string[]> {
    const { rows } = await query<{ phone: string }>(`SELECT phone FROM whatsapp_subscribers WHERE status = 'inactive'`);
    return rows.map((r) => r.phone);
  }

  static async definir(boutiqueId: number, email: string, desinscrit: boolean): Promise<void> {
    await query(
      desinscrit
        ? `INSERT INTO campagne_desinscriptions (boutique_id, email) SELECT id, $2 FROM boutiques WHERE id = $1 ON CONFLICT DO NOTHING`
        : `DELETE FROM campagne_desinscriptions WHERE boutique_id = $1 AND email = $2`,
      [boutiqueId, email]
    );
  }

  static async lire(boutiqueId: number, email: string): Promise<{ boutique: string; desinscrit: boolean } | null> {
    const { rows } = await query<{ boutique: string; desinscrit: boolean }>(
      `SELECT b.nom AS boutique,
              EXISTS (SELECT 1 FROM campagne_desinscriptions d WHERE d.boutique_id = b.id AND d.email = $2) AS desinscrit
       FROM boutiques b WHERE b.id = $1`,
      [boutiqueId, email]
    );
    return rows[0] ?? null;
  }
}

export interface MouvementCredits {
  type: 'achat' | 'offert' | 'campagne' | 'restitution';
  emails: number;
  whatsapp: number;
  achat_id?: number;
  campagne_id?: number;
  motif?: string | null;
  acteur?: string | null;
  cle?: string | null;
}

export class CampagneCreditModel {
  /** Sérialise les opérations sur le solde d'une boutique jusqu'à la fin de la transaction. */
  static async verrouiller(boutiqueId: number, client: PoolClient): Promise<void> {
    await client.query(`SELECT pg_advisory_xact_lock(51, $1::int)`, [boutiqueId]);
  }

  static async solde(boutiqueId: number, executeur: Executeur = pool): Promise<SoldeCampagnes> {
    const { rows } = await executeur.query<SoldeCampagnes>(
      `SELECT COALESCE(SUM(emails), 0)::int AS emails, COALESCE(SUM(whatsapp), 0)::int AS whatsapp FROM campagne_mouvements WHERE boutique_id = $1`,
      [boutiqueId]
    );
    return rows[0];
  }

  /** Crédits débités pour une campagne et qui ne correspondent à aucun message parti ou en train de partir. */
  static async aRestituer(campagneId: number, client: PoolClient): Promise<number> {
    const { rows } = await client.query<{ du: number }>(
      `SELECT (-(SELECT COALESCE(SUM(emails + whatsapp), 0) FROM campagne_mouvements WHERE campagne_id = $1)
              - (SELECT COUNT(*) FROM campagne_envois WHERE campagne_id = $1 AND statut IN ('envoye', 'en_cours')))::int AS du`,
      [campagneId]
    );
    return Math.max(0, rows[0].du);
  }

  static async cleUtilisee(cle: string, executeur: Executeur): Promise<boolean> {
    const { rows } = await executeur.query(`SELECT 1 FROM campagne_mouvements WHERE cle = $1`, [cle]);
    return rows.length > 0;
  }

  static async aDejaRecuDesCredits(boutiqueId: number): Promise<boolean> {
    const { rows } = await query(`SELECT 1 FROM campagne_mouvements WHERE boutique_id = $1 LIMIT 1`, [boutiqueId]);
    return rows.length > 0;
  }

  static async ajouter(boutiqueId: number, m: MouvementCredits, executeur: Executeur): Promise<void> {
    await executeur.query(
      `INSERT INTO campagne_mouvements (boutique_id, type, emails, whatsapp, achat_id, campagne_id, motif, acteur, cle)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [boutiqueId, m.type, m.emails, m.whatsapp, m.achat_id ?? null, m.campagne_id ?? null, m.motif ?? null, m.acteur ?? null, m.cle ?? null]
    );
  }

  /** Soldes des boutiques ayant accès au service, pour le back-office. */
  static async soldes(): Promise<Array<SoldeCampagnes & { boutique_id: number; boutique_nom: string; total_achats_fcfa: number }>> {
    const { rows } = await query<SoldeCampagnes & { boutique_id: number; boutique_nom: string; total_achats_fcfa: number }>(
      `SELECT b.id AS boutique_id, b.nom AS boutique_nom, SUM(m.emails)::int AS emails, SUM(m.whatsapp)::int AS whatsapp,
              COALESCE((SELECT SUM(a.total_fcfa) FROM campagne_achats a WHERE a.boutique_id = b.id AND a.statut = 'paye'), 0)::int AS total_achats_fcfa
       FROM campagne_mouvements m JOIN boutiques b ON b.id = m.boutique_id
       GROUP BY b.id, b.nom ORDER BY MAX(m.id) DESC`
    );
    return rows;
  }
}

export interface CampagneAchat {
  id: number;
  boutique_id: number;
  vendeur_id: number;
  pack: string;
  emails: number;
  whatsapp: number;
  total_fcfa: number;
  statut: 'en_attente' | 'paye';
}

export class CampagneAchatModel {
  static async getById(id: number): Promise<CampagneAchat | null> {
    const { rows } = await query<CampagneAchat>(`SELECT * FROM campagne_achats WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  static async creer(achat: Omit<CampagneAchat, 'id' | 'statut'>): Promise<CampagneAchat> {
    const { rows } = await query<CampagneAchat>(
      `INSERT INTO campagne_achats (boutique_id, vendeur_id, pack, emails, whatsapp, total_fcfa) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [achat.boutique_id, achat.vendeur_id, achat.pack, achat.emails, achat.whatsapp, achat.total_fcfa]
    );
    return rows[0];
  }

  /** null si l'achat est déjà payé (second passage de la vérification). */
  static async marquerPaye(id: number, client: PoolClient): Promise<CampagneAchat | null> {
    const { rows } = await client.query<CampagneAchat>(
      `UPDATE campagne_achats SET statut = 'paye', date_paiement = NOW() WHERE id = $1 AND statut = 'en_attente' RETURNING *`,
      [id]
    );
    return rows[0] ?? null;
  }

  /** Achats encaissés dont le crédit n'a pas abouti (arrêt entre les deux écritures). */
  static async payesNonCredites(): Promise<number[]> {
    const { rows } = await query<{ id: number }>(
      `SELECT DISTINCT a.id FROM campagne_achats a JOIN transactions t ON t.campagne_achat_id = a.id
       WHERE a.statut = 'en_attente' AND t.statut = 'paye'::statut_paiement`
    );
    return rows.map((r) => r.id);
  }

  static async creerTransaction(
    achatId: number,
    d: { reference: string; montant: number; methode: string; telephone: string | null; billId: string; description: string }
  ): Promise<Transaction> {
    const { rows } = await query<Transaction>(
      `INSERT INTO transactions (campagne_achat_id, reference_transaction, montant, methode_paiement, statut, type_paiement,
                                 numero_telephone, reference_operateur, description, date_creation, date_modification)
       VALUES ($1, $2, $3, $4::methode_paiement, 'en_attente'::statut_paiement, 'campagne', $5, $6, $7, NOW(), NOW())
       RETURNING *`,
      [achatId, d.reference, d.montant, d.methode, d.telephone, d.billId, d.description]
    );
    return rows[0];
  }
}

export class CampagneParametresModel {
  static async lire(): Promise<CampagneParametres> {
    const { rows } = await query<{ cle: string; valeur: string }>(`SELECT cle, valeur FROM campagne_parametres`);
    const valeurs = new Map(rows.map((r) => [r.cle, r.valeur]));
    const json = <T>(cle: string, defaut: T): T => (valeurs.has(cle) ? (JSON.parse(valeurs.get(cle) as string) as T) : defaut);
    return {
      ouvert_a_tous: json('ouvert_a_tous', false),
      kill_switch: json('kill_switch', false),
      whatsapp_actif: json('whatsapp_actif', false),
      email_max_par_jour: json('email_max_par_jour', 50),
      whatsapp_max_par_jour: json('whatsapp_max_par_jour', 100),
      packs: json('packs', [])
    };
  }

  static async ecrire(parametres: Partial<CampagneParametres>): Promise<CampagneParametres> {
    const entrees = Object.entries(parametres).filter(([, v]) => v !== undefined);
    await query(
      `INSERT INTO campagne_parametres (cle, valeur) SELECT * FROM unnest($1::text[], $2::text[])
       ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur, date_modification = NOW()`,
      [entrees.map(([c]) => c), entrees.map(([, v]) => JSON.stringify(v))]
    );
    return CampagneParametresModel.lire();
  }
}

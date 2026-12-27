import { TAUX_MARGE_DEFAUT } from './marge';

export interface RequeteInsertionCommande {
  text: string;
  params: unknown[];
}

/**
 * Requête d'insertion d'une commande : le taux de marge n'est jamais fourni par le client,
 * il est copié depuis le vendeur de la boutique (10 si la boutique est introuvable) et figé
 * sur la commande (cf. migration 037). Les colonnes et placeholders viennent de la liste
 * blanche du modèle ; l'identifiant de boutique est ajouté après leurs valeurs.
 * `margePlafonnee` (billets chers, cf. migration 050) n'est retenue qu'au taux standard.
 */
export const construireInsertionCommande = (
  colonnes: string[],
  placeholders: string[],
  valeurs: unknown[],
  boutiqueId: number,
  margePlafonnee: number | null = null
): RequeteInsertionCommande => {
  const parametreBoutique = valeurs.length + 1;
  const tauxMarge = `COALESCE(
             (SELECT v.taux_marge FROM boutiques b JOIN vendeurs v ON v.id = b.vendeur_id
              WHERE b.id = $${parametreBoutique}),
             ${TAUX_MARGE_DEFAUT}
           )`;
  const avecPlafond = margePlafonnee !== null;
  const colonnePlafond = avecPlafond ? ', marge_plafonnee' : '';
  const valeurPlafond = avecPlafond
    ? `
           CASE WHEN ${tauxMarge} = ${TAUX_MARGE_DEFAUT} THEN $${parametreBoutique + 1}::integer END,`
    : '';

  return {
    text: `INSERT INTO commandes (${colonnes.join(', ')}, taux_marge${colonnePlafond}, date_commande, date_modification)
         VALUES (
           ${placeholders.join(', ')},
           ${tauxMarge},${valeurPlafond}
           NOW(), NOW()
         )
         RETURNING *`,
    params: avecPlafond ? [...valeurs, boutiqueId, margePlafonnee] : [...valeurs, boutiqueId]
  };
};

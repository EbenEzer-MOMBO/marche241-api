/** Nombre de boutiques autorisé par vendeur quand MAX_BOUTIQUES_PAR_VENDEUR n'est pas défini. */
export const LIMITE_BOUTIQUES_DEFAUT = 5;

/**
 * Lit la limite de boutiques par vendeur depuis la configuration.
 * Toute valeur absente, non numérique ou inférieure à 1 retombe sur la valeur par défaut.
 * @param valeur Contenu de MAX_BOUTIQUES_PAR_VENDEUR
 */
export const lireLimiteBoutiques = (valeur?: string): number => {
  const nombre = Math.floor(Number(valeur));
  return Number.isFinite(nombre) && nombre >= 1 ? nombre : LIMITE_BOUTIQUES_DEFAUT;
};

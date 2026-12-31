/**
 * Sel de l'empreinte des IP (mesure des publicités). Pas de repli en dur : un sel connu rendrait les IPv4
 * retrouvables par force brute.
 */
export const selEmpreinteIp = (): string => {
  const sel = process.env.IP_HASH_SALT;
  if (!sel) {
    throw new Error('IP_HASH_SALT manquant dans la configuration serveur');
  }
  return sel;
};

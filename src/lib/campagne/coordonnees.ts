/** Normalisation des coordonnées des destinataires d'une campagne. */

const EMAIL = /^[^\s@<>"',;:]+@[^\s@<>"',;:]+\.[a-z]{2,}$/i;

export function normaliserEmail(valeur: string | null | undefined): string | null {
  const email = (valeur ?? '').trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/**
 * Numéro au format d'envoi WhatsApp (indicatif sans « + »), ou null s'il est inexploitable.
 * Les anciens numéros gabonais à 8 chiffres (241 06 12 34 56) sont ramenés au numéro actuel, comme dans
 * DesinscriptionsWhatsapp::cle du back-office : une désinscription doit être reconnue sous les deux formes.
 */
export function normaliserTelephone(valeur: string | null | undefined): string | null {
  let chiffres = (valeur ?? '').replace(/\D/g, '').replace(/^00(?=[1-9])/, '');
  if (chiffres.startsWith('241') && chiffres.length >= 11) chiffres = chiffres.slice(3);
  if (chiffres.length === 8) chiffres = `0${chiffres}`;
  const ancien = /^00([24567])(\d{6})$/.exec(chiffres);
  if (ancien) chiffres = `${ancien[1] === '4' || ancien[1] === '7' ? '07' : '06'}${ancien[1]}${ancien[2]}`;
  if (/^0[67]\d{7}$/.test(chiffres)) return `241${chiffres.slice(1)}`;
  return /^[1-9]\d{9,14}$/.test(chiffres) ? chiffres : null;
}

export interface Destinataire {
  nom: string | null;
  destinataire: string;
}

/** Dédoublonne et retire les désinscrits ; le premier nom connu est conservé. */
export function preparerDestinataires(
  lignes: Array<{ nom: string | null; valeur: string | null }>,
  normaliser: (valeur: string | null) => string | null,
  desinscrits: ReadonlySet<string>
): Destinataire[] {
  const parValeur = new Map<string, Destinataire>();
  for (const ligne of lignes) {
    const destinataire = normaliser(ligne.valeur);
    if (!destinataire || desinscrits.has(destinataire)) continue;
    const nom = ligne.nom?.trim().slice(0, 120) || null;
    const existant = parValeur.get(destinataire);
    if (!existant) parValeur.set(destinataire, { nom, destinataire });
    else existant.nom ??= nom;
  }
  return [...parValeur.values()];
}

import { createHmac, timingSafeEqual } from 'node:crypto';

/** Jeton signé des liens de désinscription : une boutique et une adresse e-mail. */
const signer = (charge: string): string => {
  const secret = process.env.RELANCE_DESINSCRIPTION_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('Secret de désinscription manquant (RELANCE_DESINSCRIPTION_SECRET ou JWT_SECRET)');
  return createHmac('sha256', secret).update(`campagne:${charge}`).digest('base64url');
};

export function creerJetonCampagne(boutiqueId: number, email: string): string {
  const charge = Buffer.from(`${boutiqueId}:${email}`, 'utf8').toString('base64url');
  return `${charge}.${signer(charge)}`;
}

export function lireJetonCampagne(jeton: string): { boutiqueId: number; email: string } | null {
  const [charge, signature, reste] = jeton.split('.');
  if (!charge || !signature || reste !== undefined) return null;
  const recue = Buffer.from(signature);
  const attendue = Buffer.from(signer(charge));
  if (recue.length !== attendue.length || !timingSafeEqual(recue, attendue)) return null;
  const parties = /^(\d+):(.+)$/.exec(Buffer.from(charge, 'base64url').toString('utf8'));
  return parties ? { boutiqueId: Number(parties[1]), email: parties[2] } : null;
}

import { ctaButton, heading, paragraph, renderEmailLayout, spacer } from '../../services/email-templates/layout';
import { Campagne } from '../database-types';
import { urlBoutique, urlProduit } from '../publicite/destination';

export const LONGUEUR_MAX_MESSAGE = { email: 5000, whatsapp: 500 } as const;
const BOUTON_PAR_DEFAUT = 'Découvrir';

export function echapperHtml(valeur: string): string {
  return valeur.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Remplace {prenom} par le premier mot du nom ; sans nom, la balise et l'espace qui la précède disparaissent. */
export function personnaliser(texte: string, nom: string | null): string {
  const prenom = nom?.trim().split(/\s+/)[0] ?? '';
  return texte.replace(/[ \t]?\{prenom\}/gi, (balise) => (prenom ? balise.replace(/\{prenom\}/i, () => prenom) : ''));
}

type CampagneRendue = Pick<Campagne, 'id' | 'objet' | 'message' | 'image_url' | 'texte_bouton' | 'produit_id' | 'canal' | 'boutique_nom' | 'boutique_slug'>;

/** Destination du bouton : toujours la boutique ou l'un de ses produits, jamais un lien libre. */
export function lienCampagne(campagne: CampagneRendue, frontendUrl: string): string {
  const slug = campagne.boutique_slug ?? '';
  const url = new URL(campagne.produit_id ? urlProduit(frontendUrl, slug, campagne.produit_id) : urlBoutique(frontendUrl, slug));
  url.searchParams.set('utm_source', campagne.canal);
  url.searchParams.set('utm_medium', 'campagne');
  url.searchParams.set('utm_campaign', `campagne_${campagne.id}`);
  return url.toString();
}

export function rendreEmailCampagne(
  campagne: CampagneRendue,
  nom: string | null,
  frontendUrl: string,
  lienDesinscription: string
): { objet: string; html: string; text: string } {
  const objet = personnaliser(campagne.objet ?? '', nom).replace(/[\r\n]+/g, ' ').trim();
  const message = personnaliser(campagne.message, nom).replace(/\r\n/g, '\n').trim();
  const lien = lienCampagne(campagne, frontendUrl);
  const bouton = campagne.texte_bouton || BOUTON_PAR_DEFAUT;
  const boutique = campagne.boutique_nom ?? 'Marché 241';
  const mentions = `Vous recevez cet e-mail car vous êtes client ou contact de ${boutique}.`;

  const blocs = [heading(echapperHtml(objet))];
  if (campagne.image_url) {
    blocs.push(
      `<tr><td class="pad" style="padding:0 40px;"><a href="${echapperHtml(lien)}"><img src="${echapperHtml(campagne.image_url)}" alt="" width="520" style="display:block;border:0;width:100%;max-width:520px;height:auto;border-radius:12px;" /></a></td></tr>`
    );
  }
  for (const bloc of message.split(/\n{2,}/)) {
    blocs.push(paragraph(echapperHtml(bloc.trim()).replace(/\n/g, '<br>')));
  }
  blocs.push(ctaButton(echapperHtml(lien), echapperHtml(bouton)));

  return {
    objet,
    html: renderEmailLayout({
      preheader: echapperHtml(message.replace(/\s+/g, ' ').slice(0, 120)),
      kicker: echapperHtml(boutique),
      contentRows: blocs.join(`\n${spacer(20)}\n`),
      lienDesinscription: echapperHtml(lienDesinscription),
      mentions: echapperHtml(mentions),
      libelleDesinscription: `Ne plus recevoir les e-mails de ${echapperHtml(boutique)}`
    }),
    text: `${message}\n\n${bouton} : ${lien}\n\n${mentions}\nNe plus recevoir ces e-mails : ${lienDesinscription}`
  };
}

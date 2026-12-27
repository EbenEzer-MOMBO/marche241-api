import Joi from 'joi';
import { estUrlStockagePublic } from '../config/boost-video.config';
import { MESSAGES_FR_BOOST } from './validation.schemas.boost';
import { paiementPubliciteSchema } from './validation.schemas.publicite';

/** Schémas Joi des campagnes e-mail et WhatsApp des vendeurs. */

const fr = <T extends Joi.Schema>(schema: T): T =>
  schema.prefs({ messages: MESSAGES_FR_BOOST, errors: { wrap: { label: false } } }) as T;
const id = (libelle: string) => Joi.number().integer().positive().label(libelle);
const texte = (libelle: string, max: number) => Joi.string().trim().max(max).allow(null, '').empty('').label(libelle);

export const campagneIdParamSchema = fr(Joi.object({ id: id("L'ID de la campagne").required() }));
export const boutiqueIdParamSchema = fr(Joi.object({ boutiqueId: id("L'ID de la boutique").required() }));
export const contactIdParamSchema = fr(Joi.object({ boutiqueId: id("L'ID de la boutique").required(), contactId: id("L'ID du contact").required() }));

const champs = {
  canal: Joi.string().valid('email', 'whatsapp').label('Le canal'),
  objet: Joi.string().trim().max(120).allow(null, '').label("L'objet"),
  message: Joi.string().max(5000).allow('').label('Le message'),
  // Image téléversée sur Marché 241 uniquement : une image externe pourrait être remplacée après la validation.
  image_url: Joi.string()
    .trim()
    .max(2000)
    .allow(null)
    .custom((url: string, helpers) => (estUrlStockagePublic(url) ? url : helpers.message({ custom: 'Téléversez l’image depuis Marché 241' })))
    .label("L'image"),
  texte_bouton: Joi.string().trim().max(30).allow(null, '').label('Le texte du bouton'),
  produit_id: id("L'ID du produit").allow(null),
  audience: Joi.string().valid('tous', 'acheteurs', 'importes').label("L'audience"),
  envoyer_apres: Joi.date().iso().allow(null).label("La date d'envoi").messages({ 'date.format': "La date d'envoi n’est pas valide" })
};

export const creerCampagneSchema = fr(Joi.object({ boutique_id: id("L'ID de la boutique").required(), ...champs, canal: champs.canal.required() }));
export const modifierCampagneSchema = fr(Joi.object(champs).min(1));

const attestation = Joi.boolean().valid(true).required().label('La confirmation').messages({
  'any.only': 'Confirmez que ces personnes ont accepté de recevoir vos messages',
  'any.required': 'Confirmez que ces personnes ont accepté de recevoir vos messages'
});

export const soumettreCampagneSchema = fr(Joi.object({ consentement: attestation }));

export const importerContactsSchema = fr(
  Joi.object({
    consentement: attestation,
    contacts: Joi.array()
      .items(Joi.object({ nom: texte('Le nom', 200), email: texte("L'e-mail", 255), telephone: texte('Le téléphone', 40) }))
      .min(1)
      .max(2000)
      .required()
      .label('Les contacts')
  })
);

export const acheterPackSchema = fr(
  (paiementPubliciteSchema as Joi.ObjectSchema).keys({
    boutique_id: id("L'ID de la boutique").required(),
    pack: Joi.string().trim().max(40).required().label('Le pack')
  })
);

// ---------------------------------------------------------------- Back-office

const valideur = Joi.string().trim().max(120).default('Équipe Marché 241').label('Le nom du valideur');

export const listeAdminCampagneQuerySchema = fr(
  Joi.object({
    statut: Joi.string().valid('en_validation', 'refusee', 'en_cours', 'terminee', 'annulee').label('Le statut'),
    page: Joi.number().integer().min(1).default(1).label('La page'),
    limite: Joi.number().integer().min(1).max(100).default(20).label('La limite')
  })
);
export const approuverCampagneSchema = fr(Joi.object({ valide_par: valideur, date_soumission: Joi.date().iso().label('La date de transmission') }));
export const refuserCampagneSchema = fr(Joi.object({ note: Joi.string().trim().min(5).max(500).required().label('Le motif'), valide_par: valideur }));

const quantite = (libelle: string) => Joi.number().integer().min(-100000).max(100000).default(0).label(libelle);
export const offrirCreditsSchema = fr(
  Joi.object({
    boutique_id: id("L'ID de la boutique").required(),
    emails: quantite("Le nombre d'e-mails"),
    whatsapp: quantite('Le nombre de messages WhatsApp'),
    motif: Joi.string().trim().min(3).max(255).required().label('Le motif'),
    acteur: valideur,
    cle: Joi.string().uuid().label('La clé de saisie')
  }).custom((v, helpers) => (v.emails === 0 && v.whatsapp === 0 ? helpers.message({ custom: 'Indiquez un nombre de crédits' }) : v))
);

export const parametresCampagneSchema = fr(
  Joi.object({
    ouvert_a_tous: Joi.boolean().label("L'ouverture"),
    kill_switch: Joi.boolean().label("L'arrêt d'urgence"),
    whatsapp_actif: Joi.boolean().label('WhatsApp'),
    email_max_par_jour: Joi.number().integer().min(0).max(100000).label('Le maximum d’e-mails par jour'),
    whatsapp_max_par_jour: Joi.number().integer().min(0).max(100000).label('Le maximum de messages WhatsApp par jour'),
    packs: Joi.array()
      .items(
        Joi.object({
          code: Joi.string().trim().pattern(/^[a-z0-9_-]+$/).max(40).required().label('Le code du pack'),
          nom: Joi.string().trim().max(60).required().label('Le nom du pack'),
          emails: Joi.number().integer().min(0).required().label("Le nombre d'e-mails"),
          whatsapp: Joi.number().integer().min(0).required().label('Le nombre de messages WhatsApp'),
          prix_fcfa: Joi.number().integer().min(100).required().label('Le prix')
        }).custom((p, helpers) => (p.emails + p.whatsapp === 0 ? helpers.message({ custom: 'Un pack doit contenir au moins un message' }) : p))
      )
      .min(1)
      .max(10)
      .unique('code')
      .label('Les packs')
  }).min(1)
);

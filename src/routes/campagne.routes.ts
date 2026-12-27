import { NextFunction, Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { CampagneController } from '../controllers/campagne.controller';
import { auth, isBoutiqueOwner } from '../middlewares/auth.middleware';
import { authOrServiceKey } from '../middlewares/service-auth.middleware';
import { validate, validateParams, validateQuery } from '../middlewares/validation.middleware';
import { paymentLimiter } from '../middlewares/rate-limit.middleware';
import {
  acheterPackSchema,
  approuverCampagneSchema,
  boutiqueIdParamSchema,
  campagneIdParamSchema,
  contactIdParamSchema,
  creerCampagneSchema,
  importerContactsSchema,
  listeAdminCampagneQuerySchema,
  modifierCampagneSchema,
  offrirCreditsSchema,
  parametresCampagneSchema,
  refuserCampagneSchema,
  soumettreCampagneSchema
} from '../utils/validation.schemas.campagne';

const router = Router();

/** Routes de supervision : clé de service du back-office uniquement (pas de JWT vendeur). */
const exigerCleService = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.isAdmin || req.vendeur) {
    res.status(403).json({ success: false, message: 'Accès réservé au back-office Marché 241' });
    return;
  }
  next();
};
const admin = [authOrServiceKey, exigerCleService];

const limiteur = (max: number, minutes: number) =>
  rateLimit({
    windowMs: minutes * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Trop de requêtes, réessayez plus tard' }
  });
const testLimiter = limiteur(10, 60);
const desinscriptionLimiter = limiteur(60, 1);

/**
 * @swagger
 * tags:
 *   - name: Campagnes
 *     description: Campagnes e-mail et WhatsApp envoyées par les vendeurs à leurs clients et contacts
 * /campagnes/desinscription:
 *   get:
 *     summary: État d'un lien de désinscription
 *     tags: [Campagnes]
 *     parameters: [{ in: query, name: jeton, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: "{ success, boutique, desinscrit }" }
 *       400: { description: JETON_INVALIDE }
 *   post:
 *     summary: Se désinscrire (ou se réinscrire avec desinscrit=false) des e-mails d'une boutique
 *     tags: [Campagnes]
 *     parameters: [{ in: query, name: jeton, schema: { type: string } }]
 *     responses:
 *       200: { description: "{ success, desinscrit }" }
 */
router.get('/desinscription', desinscriptionLimiter, CampagneController.lireDesinscription);
router.post('/desinscription', desinscriptionLimiter, CampagneController.majDesinscription);

/**
 * @swagger
 * /campagnes/admin:
 *   get:
 *     summary: Campagnes soumises, soldes des boutiques et paramètres
 *     tags: [Campagnes]
 *     security: [{ serviceKey: [] }]
 *     parameters:
 *       - { in: query, name: statut, schema: { type: string, enum: [en_validation, refusee, en_cours, terminee, annulee] } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limite, schema: { type: integer } }
 *     responses:
 *       200: { description: "{ success, campagnes, total, page, limite, soldes, parametres }" }
 * /campagnes/admin/parametres:
 *   put: { summary: "Modifier l'ouverture, les plafonds journaliers, les packs et l'arrêt d'urgence", tags: [Campagnes], security: [{ serviceKey: [] }], responses: { 200: { description: "{ success, parametres }" } } }
 * /campagnes/admin/credits:
 *   post: { summary: Offrir ou retirer des crédits (ouvre l'accès à la boutique), tags: [Campagnes], security: [{ serviceKey: [] }], responses: { 200: { description: "{ success, solde }" } } }
 * /campagnes/admin/{id}:
 *   get: { summary: Détail et 50 premiers destinataires, tags: [Campagnes], security: [{ serviceKey: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne, envois }" } } }
 * /campagnes/admin/{id}/approuver:
 *   post: { summary: Valider la campagne (l'envoi démarre), tags: [Campagnes], security: [{ serviceKey: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne }" } } }
 * /campagnes/admin/{id}/refuser:
 *   post: { summary: Refuser avec un motif (crédits rendus), tags: [Campagnes], security: [{ serviceKey: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne }" } } }
 * /campagnes/admin/{id}/annuler:
 *   post: { summary: Arrêter la campagne (crédits des messages non partis rendus), tags: [Campagnes], security: [{ serviceKey: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne }" } } }
 */
router.get('/admin', ...admin, validateQuery(listeAdminCampagneQuerySchema), CampagneController.listerAdmin);
router.put('/admin/parametres', ...admin, validate(parametresCampagneSchema), CampagneController.majParametres);
router.post('/admin/credits', ...admin, validate(offrirCreditsSchema), CampagneController.offrirCredits);
router.get('/admin/:id', ...admin, validateParams(campagneIdParamSchema), CampagneController.detailAdmin);
router.post('/admin/:id/approuver', ...admin, validateParams(campagneIdParamSchema), validate(approuverCampagneSchema), CampagneController.approuver);
router.post('/admin/:id/refuser', ...admin, validateParams(campagneIdParamSchema), validate(refuserCampagneSchema), CampagneController.refuser);
router.post('/admin/:id/annuler', ...admin, validateParams(campagneIdParamSchema), validate(refuserCampagneSchema), CampagneController.annulerAdmin);

/**
 * @swagger
 * /campagnes/boutique/{boutiqueId}:
 *   get:
 *     summary: Accès, solde de crédits, packs, taille des audiences et campagnes de la boutique
 *     tags: [Campagnes]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: boutiqueId, required: true, schema: { type: integer } }]
 *     responses:
 *       200: { description: "{ success, acces, solde, packs, audiences, campagnes }" }
 * /campagnes/boutique/{boutiqueId}/contacts:
 *   get: { summary: Contacts importés, tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: boutiqueId, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, contacts }" } } }
 *   post: { summary: "Importer des contacts (2 000 au plus par appel, consentement attesté)", tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: boutiqueId, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, ajoutes, ignores }" } } }
 *   delete: { summary: Vider la liste importée, tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: boutiqueId, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, supprimes }" } } }
 * /campagnes/achats:
 *   post:
 *     summary: Acheter un pack de crédits (paiement eBilling, à vérifier avec GET /paiements/verification/{bill_id})
 *     tags: [Campagnes]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "{ success, bill_id, transaction_id, redirect?, url? }" }
 * /campagnes:
 *   post: { summary: Créer un brouillon, tags: [Campagnes], security: [{ bearerAuth: [] }], responses: { 201: { description: "{ success, campagne }" }, 403: { description: CAMPAGNES_FERMEES } } }
 * /campagnes/{id}:
 *   get: { summary: Détail, tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne }" } } }
 *   put: { summary: Modifier un brouillon ou une campagne refusée, tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne }" } } }
 *   delete: { summary: Supprimer un brouillon ou une campagne refusée, tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: Supprimée } } }
 * /campagnes/{id}/soumettre:
 *   post: { summary: Figer les destinataires, débiter les crédits et demander la validation, tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne }" }, 402: { description: CREDITS_INSUFFISANTS } } }
 * /campagnes/{id}/annuler:
 *   post: { summary: Annuler avant validation (crédits rendus), tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, campagne }" } } }
 * /campagnes/{id}/test:
 *   post: { summary: Recevoir la campagne e-mail sur sa propre adresse, tags: [Campagnes], security: [{ bearerAuth: [] }], parameters: [{ in: path, name: id, required: true, schema: { type: integer } }], responses: { 200: { description: "{ success, message }" } } }
 */
const boutique = [auth, validateParams(boutiqueIdParamSchema), isBoutiqueOwner];
router.get('/boutique/:boutiqueId', ...boutique, CampagneController.tableau);
router.get('/boutique/:boutiqueId/contacts', ...boutique, CampagneController.contacts);
router.post('/boutique/:boutiqueId/contacts', ...boutique, validate(importerContactsSchema), CampagneController.importerContacts);
router.delete('/boutique/:boutiqueId/contacts', ...boutique, CampagneController.supprimerContacts);
router.delete('/boutique/:boutiqueId/contacts/:contactId', auth, validateParams(contactIdParamSchema), isBoutiqueOwner, CampagneController.supprimerContacts);
router.post('/achats', paymentLimiter, auth, validate(acheterPackSchema), isBoutiqueOwner, CampagneController.acheterPack);
router.post('/', auth, validate(creerCampagneSchema), isBoutiqueOwner, CampagneController.creer);

const campagne = [auth, validateParams(campagneIdParamSchema)];
router.get('/:id', ...campagne, CampagneController.detail);
router.put('/:id', ...campagne, validate(modifierCampagneSchema), CampagneController.modifier);
router.delete('/:id', ...campagne, CampagneController.supprimer);
router.post('/:id/soumettre', ...campagne, validate(soumettreCampagneSchema), CampagneController.soumettre);
router.post('/:id/annuler', ...campagne, CampagneController.annuler);
router.post('/:id/test', testLimiter, ...campagne, CampagneController.tester);

export default router;

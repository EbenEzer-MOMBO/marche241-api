import { Request, Response } from 'express';
import { BoutiqueModel } from '../models/boutique.model';
import {
  CampagneContactModel,
  CampagneCreditModel,
  CampagneDesinscriptionModel,
  CampagneEnvoiModel,
  CampagneModel,
  CampagneParametresModel
} from '../models/campagne.model';
import { Boutique, Campagne } from '../lib/database-types';
import { lireJetonCampagne } from '../lib/campagne/jeton';
import { CampagneErreur, CampagneService } from '../services/campagne.service';
import { CampagneEnvoiService } from '../services/campagne-envoi.service';
import { logger } from '../utils/logger';

const corps = (req: Request) => (req as any).validatedBody ?? req.body;
const params = (req: Request) => (req as any).validatedParams ?? req.params;
const requete = (req: Request) => (req as any).validatedQuery ?? req.query;

type Action = (req: Request, res: Response) => Promise<void>;

/** Enveloppe d'une action : erreurs métier au format { success, message, code }, le reste en 500. */
const action = (contexte: string, fn: Action): Action => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof CampagneErreur) {
      res.status(err.statusHttp).json({ success: false, message: err.message, code: err.code, ...(err.errors ? { errors: err.errors } : {}) });
      return;
    }
    logger.error(`[CampagneController] ${contexte}:`, (err as Error)?.message ?? err);
    res.status(500).json({ success: false, message: `Erreur lors de ${contexte}` });
  }
};

async function boutiqueExistante(id: number): Promise<Boutique> {
  const boutique = await BoutiqueModel.getBoutiqueById(id);
  if (!boutique) throw new CampagneErreur('Boutique introuvable', 404, 'BOUTIQUE_INTROUVABLE');
  return boutique;
}

/** Charge la campagne et vérifie que le vendeur connecté possède la boutique. */
async function campagneDuVendeur(req: Request): Promise<Campagne> {
  const campagne = await CampagneService.getById(Number(params(req).id));
  if (!req.vendeur || !(await BoutiqueModel.isOwnedByVendeur(campagne.boutique_id, req.vendeur.id))) {
    throw new CampagneErreur("Cette campagne n'appartient pas à l'une de vos boutiques", 403, 'CAMPAGNE_INTERDITE');
  }
  return campagne;
}

function jetonValide(req: Request): { boutiqueId: number; email: string } {
  const lu = lireJetonCampagne(String(req.body?.jeton ?? req.query.jeton ?? ''));
  if (!lu) throw new CampagneErreur('Lien de désinscription invalide', 400, 'JETON_INVALIDE');
  return lu;
}

export const CampagneController = {
  // ---------------------------------------------------------------- vendeur

  tableau: action('la lecture des campagnes', async (req, res) => {
    const boutique = await boutiqueExistante(Number(params(req).boutiqueId));
    const parametres = await CampagneParametresModel.lire();
    const [raison, solde, audiences, campagnes] = await Promise.all([
      CampagneService.raisonRefus(boutique, parametres),
      CampagneCreditModel.solde(boutique.id),
      CampagneService.comptesAudience(boutique.id),
      CampagneModel.listerParBoutique(boutique.id)
    ]);
    res.json({
      success: true,
      acces: { ouvert: raison === null, raison, suspendu: parametres.kill_switch, whatsapp_actif: parametres.whatsapp_actif },
      solde,
      packs: parametres.packs,
      audiences,
      campagnes
    });
  }),

  creer: action('la création de la campagne', async (req, res) => {
    const { boutique_id, ...donnees } = corps(req);
    const campagne = await CampagneService.creer(await boutiqueExistante(boutique_id), req.vendeur!.id, donnees);
    res.status(201).json({ success: true, campagne });
  }),

  detail: action('la lecture de la campagne', async (req, res) => {
    res.json({ success: true, campagne: await campagneDuVendeur(req) });
  }),

  modifier: action('la modification de la campagne', async (req, res) => {
    res.json({ success: true, campagne: await CampagneService.modifier(await campagneDuVendeur(req), corps(req)) });
  }),

  supprimer: action('la suppression de la campagne', async (req, res) => {
    await CampagneService.supprimer(await campagneDuVendeur(req));
    res.json({ success: true, message: 'Campagne supprimée' });
  }),

  soumettre: action("l'envoi en validation", async (req, res) => {
    const campagne = await campagneDuVendeur(req);
    res.json({ success: true, campagne: await CampagneService.soumettre(campagne, await boutiqueExistante(campagne.boutique_id)) });
  }),

  annuler: action("l'annulation de la campagne", async (req, res) => {
    const campagne = await campagneDuVendeur(req);
    res.json({ success: true, campagne: await CampagneService.annuler(campagne.id, { acteur: 'vendeur', equipe: false }) });
  }),

  tester: action("l'envoi du test", async (req, res) => {
    const campagne = await campagneDuVendeur(req);
    const email = await CampagneService.envoyerTest(campagne, await boutiqueExistante(campagne.boutique_id));
    res.json({ success: true, message: `E-mail de test envoyé à ${email}` });
  }),

  contacts: action('la lecture des contacts', async (req, res) => {
    res.json({ success: true, contacts: await CampagneContactModel.lister(Number(params(req).boutiqueId)) });
  }),

  importerContacts: action("l'import des contacts", async (req, res) => {
    const boutique = await boutiqueExistante(Number(params(req).boutiqueId));
    const raison = await CampagneService.raisonRefus(boutique, await CampagneParametresModel.lire());
    if (raison) throw new CampagneErreur(raison, 403, 'CAMPAGNES_FERMEES');
    res.json({ success: true, ...(await CampagneService.importerContacts(boutique.id, corps(req).contacts)) });
  }),

  supprimerContacts: action('la suppression des contacts', async (req, res) => {
    const { boutiqueId, contactId } = params(req);
    res.json({ success: true, supprimes: await CampagneContactModel.supprimer(Number(boutiqueId), contactId ? Number(contactId) : null) });
  }),

  acheterPack: action("l'initialisation du paiement", async (req, res) => {
    const { boutique_id, pack, ...demande } = corps(req);
    const resultat = await CampagneService.acheterPack(await boutiqueExistante(boutique_id), req.vendeur!.id, pack, {
      ...demande,
      email: req.vendeur?.email || null,
      nom: req.vendeur?.nom || null
    });
    res.json({ success: true, ...resultat, ...(resultat.url ? { redirect: true } : {}) });
  }),

  // ---------------------------------------------------------------- public

  lireDesinscription: action('la lecture de la désinscription', async (req, res) => {
    const { boutiqueId, email } = jetonValide(req);
    const etat = await CampagneDesinscriptionModel.lire(boutiqueId, email);
    if (!etat) throw new CampagneErreur('Lien de désinscription invalide', 400, 'JETON_INVALIDE');
    res.json({ success: true, ...etat });
  }),

  /** Page de désinscription, ou « désinscription en un clic » de la messagerie (sans champ `desinscrit`). */
  majDesinscription: action('la désinscription', async (req, res) => {
    const { boutiqueId, email } = jetonValide(req);
    const desinscrit = req.body?.desinscrit !== false;
    await CampagneDesinscriptionModel.definir(boutiqueId, email, desinscrit);
    res.json({ success: true, desinscrit });
  }),

  // ---------------------------------------------------------------- back-office

  listerAdmin: action('la lecture des campagnes', async (req, res) => {
    const { statut, page, limite } = requete(req);
    const [liste, soldes, parametres] = await Promise.all([
      CampagneModel.listerAdmin(statut, page, limite),
      CampagneCreditModel.soldes(),
      CampagneParametresModel.lire()
    ]);
    res.json({ success: true, ...liste, page, limite, soldes, parametres });
  }),

  detailAdmin: action('la lecture de la campagne', async (req, res) => {
    const campagne = await CampagneService.getById(Number(params(req).id));
    if (campagne.statut === 'brouillon') {
      throw new CampagneErreur('Le vendeur est en train de modifier cette campagne', 404, 'CAMPAGNE_EN_MODIFICATION');
    }
    res.json({ success: true, campagne, envois: await CampagneEnvoiModel.echantillon(campagne.id) });
  }),

  approuver: action('la validation de la campagne', async (req, res) => {
    const { valide_par, date_soumission } = corps(req);
    res.json({ success: true, campagne: await CampagneService.approuver(Number(params(req).id), valide_par, date_soumission) });
  }),

  refuser: action('le refus de la campagne', async (req, res) => {
    const { note, valide_par } = corps(req);
    res.json({ success: true, campagne: await CampagneService.refuser(Number(params(req).id), note, valide_par) });
  }),

  annulerAdmin: action("l'arrêt de la campagne", async (req, res) => {
    const { note, valide_par } = corps(req);
    res.json({ success: true, campagne: await CampagneService.annuler(Number(params(req).id), { acteur: valide_par, equipe: true, note }) });
  }),

  offrirCredits: action("l'ajout de crédits", async (req, res) => {
    const { boutique_id, ...donnees } = corps(req);
    await boutiqueExistante(boutique_id);
    res.json({ success: true, solde: await CampagneService.offrirCredits(boutique_id, donnees) });
  }),

  majParametres: action('la mise à jour des paramètres', async (req, res) => {
    res.json({ success: true, parametres: await CampagneParametresModel.ecrire(corps(req)) });
  }),

  executerEnvois: action('les envois de campagnes', async (_req, res) => {
    res.json({ success: true, resultat: await CampagneEnvoiService.traiterFile() });
  })
};

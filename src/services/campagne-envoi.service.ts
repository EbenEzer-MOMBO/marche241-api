import { Campagne, CanalCampagne } from '../lib/database-types';
import { lienCampagne, personnaliser } from '../lib/campagne/contenu';
import { normaliserTelephone } from '../lib/campagne/coordonnees';
import {
  CampagneAchatModel,
  CampagneDesinscriptionModel,
  CampagneEnvoi,
  CampagneEnvoiModel,
  CampagneModel,
  CampagneParametresModel
} from '../models/campagne.model';
import { heureLibreville } from './boost-relance.service';
import { CampagneService, frontendUrl } from './campagne.service';
import { WhatsAppService } from './whatsapp.service';
import { buildCampagneBoutiqueComponents, META_TEMPLATES } from './whatsapp-templates';
import { logger } from '../utils/logger';

/** Taille des lots d'une minute : Resend accepte 10 requêtes par seconde, partagées avec les e-mails de connexion. */
const LOT_EMAIL = 60;
const EMAILS_SIMULTANES = 4;
const PAUSE_MS = 1000;
const LOT_WHATSAPP = 20;
const HEURE_DEBUT = 8;
const HEURE_FIN = 20;

export interface BilanEnvois {
  envoyes: number;
  echecs: number;
  terminees: number;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function chargerCampagnes(envois: CampagneEnvoi[]): Promise<Map<number, Campagne>> {
  const campagnes = new Map<number, Campagne>();
  for (const id of new Set(envois.map((e) => e.campagne_id))) campagnes.set(id, await CampagneService.getById(id));
  return campagnes;
}

/** Relu avant chaque message : un arrêt d'urgence ou une campagne stoppée interrompt aussi le lot en cours. */
async function campagnesEnvoyables(canal: CanalCampagne, campagnes: Map<number, Campagne>): Promise<Set<number>> {
  const parametres = await CampagneParametresModel.lire();
  if (parametres.kill_switch || (canal === 'whatsapp' && !parametres.whatsapp_actif)) return new Set();
  return CampagneEnvoiModel.envoyables([...campagnes.keys()]);
}

export class CampagneEnvoiService {
  private static enCours = false;

  static async traiterFile(maintenant = new Date()): Promise<BilanEnvois> {
    const bilan: BilanEnvois = { envoyes: 0, echecs: 0, terminees: 0 };
    if (CampagneEnvoiService.enCours) return bilan;
    CampagneEnvoiService.enCours = true;
    try {
      for (const id of await CampagneAchatModel.payesNonCredites()) await CampagneService.confirmerAchat(id);

      const parametres = await CampagneParametresModel.lire();
      const heure = heureLibreville(maintenant);
      if (!parametres.kill_switch && heure >= HEURE_DEBUT && heure < HEURE_FIN) {
        await CampagneEnvoiModel.reprendreInterrompus();
        const resteEmail = parametres.email_max_par_jour - (await CampagneEnvoiModel.envoyesDepuis24h('email'));
        if (resteEmail > 0) await CampagneEnvoiService.envoyerEmails(Math.min(LOT_EMAIL, resteEmail), bilan);
        if (parametres.whatsapp_actif && WhatsAppService.isMetaConfigured()) {
          const resteWhatsapp = parametres.whatsapp_max_par_jour - (await CampagneEnvoiModel.envoyesDepuis24h('whatsapp'));
          if (resteWhatsapp > 0) await CampagneEnvoiService.envoyerWhatsapp(Math.min(LOT_WHATSAPP, resteWhatsapp), bilan);
        }
      }

      for (const id of await CampagneModel.aCloturer()) {
        await CampagneService.terminer(id);
        bilan.terminees += 1;
      }
      for (const id of await CampagneModel.aRegulariser()) await CampagneService.regulariser(id);
      return bilan;
    } finally {
      CampagneEnvoiService.enCours = false;
    }
  }

  private static async envoyerEmails(limite: number, bilan: BilanEnvois): Promise<void> {
    const envois = await CampagneEnvoiModel.reserver('email', limite);
    if (!envois.length) return;
    const campagnes = await chargerCampagnes(envois);
    const desinscrits = new Map<number, Set<string>>();
    for (const { boutique_id: id } of campagnes.values()) {
      if (!desinscrits.has(id)) desinscrits.set(id, new Set(await CampagneDesinscriptionModel.emails(id)));
    }

    for (let i = 0; i < envois.length; i += EMAILS_SIMULTANES) {
      const reportes: string[] = [];
      const envoyables = await campagnesEnvoyables('email', campagnes);
      await Promise.all(
        envois.slice(i, i + EMAILS_SIMULTANES).map(async (envoi) => {
          const campagne = campagnes.get(envoi.campagne_id) as Campagne;
          if (!envoyables.has(campagne.id)) {
            await CampagneEnvoiModel.marquer([envoi.id], 'en_attente');
            return;
          }
          if (desinscrits.get(campagne.boutique_id)?.has(envoi.destinataire)) {
            await CampagneEnvoiModel.marquer([envoi.id], 'desinscrit');
            return;
          }
          const resultat = await CampagneService.envoyerEmail(campagne, envoi.nom, envoi.destinataire, `campagne-envoi-${envoi.id}`);
          if (resultat.etat === 'envoye') {
            await CampagneEnvoiModel.marquer([envoi.id], 'envoye');
            bilan.envoyes += 1;
          } else if (resultat.etat === 'echec') {
            await CampagneEnvoiModel.marquer([envoi.id], 'echec', resultat.erreur);
            bilan.echecs += 1;
          } else {
            await CampagneEnvoiModel.marquer([envoi.id], 'en_attente', resultat.erreur);
            reportes.push(resultat.erreur);
          }
        })
      );
      if (reportes.length) {
        // Quota atteint ou service indisponible : le reste du lot repartira plus tard.
        await CampagneEnvoiModel.marquer(envois.slice(i + EMAILS_SIMULTANES).map((e) => e.id), 'en_attente');
        logger.warn(`[CampagneEnvoi] E-mails reportés : ${reportes[0]}`);
        return;
      }
      if (i + EMAILS_SIMULTANES < envois.length) await pause(PAUSE_MS);
    }
  }

  private static async envoyerWhatsapp(limite: number, bilan: BilanEnvois): Promise<void> {
    const envois = await CampagneEnvoiModel.reserver('whatsapp', limite);
    if (!envois.length) return;
    const campagnes = await chargerCampagnes(envois);
    const desinscrits = new Set((await CampagneDesinscriptionModel.telephones()).map((t) => normaliserTelephone(t)));
    const { name, language } = META_TEMPLATES.campagneBoutique;

    for (const [i, envoi] of envois.entries()) {
      if (!(await campagnesEnvoyables('whatsapp', campagnes)).has(envoi.campagne_id)) {
        await CampagneEnvoiModel.marquer([envoi.id], 'en_attente');
        continue;
      }
      if (desinscrits.has(envoi.destinataire)) {
        await CampagneEnvoiModel.marquer([envoi.id], 'desinscrit');
        continue;
      }
      const campagne = campagnes.get(envoi.campagne_id) as Campagne;
      const base = `${frontendUrl()}/`;
      const resultat = await WhatsAppService.envoyerTemplate(
        envoi.destinataire,
        name,
        language,
        buildCampagneBoutiqueComponents({
          boutique: campagne.boutique_nom ?? 'Marché 241',
          message: personnaliser(campagne.message, envoi.nom),
          suffixe: lienCampagne(campagne, frontendUrl()).slice(base.length)
        })
      );
      if (resultat.etat === 'envoye') {
        await CampagneEnvoiModel.marquer([envoi.id], 'envoye');
        bilan.envoyes += 1;
        continue;
      }
      if (resultat.etat === 'reporte') {
        await CampagneEnvoiModel.marquer([envoi.id], 'en_attente', resultat.erreur);
      } else {
        await CampagneEnvoiModel.marquer([envoi.id], 'echec', resultat.erreur);
        bilan.echecs += 1;
      }
      if (resultat.etat !== 'echec') {
        // Panne, quota ou modèle suspendu : le reste du lot repartira plus tard.
        await CampagneEnvoiModel.marquer(envois.slice(i + 1).map((e) => e.id), 'en_attente');
        logger.warn(`[CampagneEnvoi] Messages WhatsApp reportés : ${resultat.erreur}`);
        return;
      }
    }
  }
}

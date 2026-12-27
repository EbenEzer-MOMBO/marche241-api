/**
 * Test d'intégration HTTP des campagnes vendeurs, contre une base Postgres LOCALE jetable (jamais Neon).
 * Ignoré sauf si BOOST_IT_DATABASE_URL est défini (cf. boost.integration.test.ts) ; le schéma public est
 * réinitialisé : ne pas lancer en même temps que celui des boosts. Resend, Meta et eBilling sont simulés.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { AddressInfo } from 'net';
import http from 'http';
import { Client } from 'pg';
import jwt from 'jsonwebtoken';

const URL_BASE_TEST = process.env.BOOST_IT_DATABASE_URL;
const RACINE = path.resolve(__dirname, '..', '..');
const CLE = 'cle-service-test';
const MIDI = new Date('2027-01-15T11:00:00Z');

let serveur: http.Server;
let base = '';
let sql: Client;
let vendeur = '';
let autreVendeur = '';
let boutiqueId = 0;
let produitId = 0;
let etatResend: (to: string) => number = () => 200;
let reponseMeta: () => { status: number; corps: object } = () => ({ status: 200, corps: { messages: [{ id: 'wamid' }] } });
let pendantEnvoi: () => Promise<unknown> = async () => undefined;
const emails: Array<{ to: string; from: string; subject: string; text: string; reply_to?: string; headers: Record<string, string> }> = [];
const whatsapp: Array<{ to: string; template: any }> = [];
const fetchReel = globalThis.fetch;

async function appel(methode: string, chemin: string, options: { jeton?: string; admin?: boolean; corps?: unknown } = {}) {
  const res = await fetchReel(`${base}${chemin}`, {
    method: methode,
    headers: {
      'Content-Type': 'application/json',
      ...(options.jeton ? { Authorization: `Bearer ${options.jeton}` } : {}),
      ...(options.admin ? { 'x-service-key': CLE } : {})
    },
    body: options.corps === undefined ? undefined : JSON.stringify(options.corps)
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as any };
}

const solde = async () => (await appel('GET', `/campagnes/boutique/${boutiqueId}`, { jeton: vendeur })).json.solde;
const envoyer = async () => (await import('./campagne-envoi.service')).CampagneEnvoiService.traiterFile(MIDI);
const creer = async (corps: object) => (await appel('POST', '/campagnes', { jeton: vendeur, corps: { boutique_id: boutiqueId, ...corps } })).json.campagne;
const soumettre = (id: number) => appel('POST', `/campagnes/${id}/soumettre`, { jeton: vendeur, corps: { consentement: true } });
const EMAIL = { canal: 'email', objet: 'Masterclass', message: 'Bonjour {prenom}, la billetterie est ouverte.' };

describe('Campagnes vendeurs — intégration HTTP (Postgres local)', { skip: URL_BASE_TEST ? false : 'BOOST_IT_DATABASE_URL non défini' }, () => {
  before(async () => {
    if (/neon\.tech/i.test(URL_BASE_TEST!)) throw new Error('Refus : le test d’intégration ne doit jamais viser Neon');
    sql = new Client({ connectionString: URL_BASE_TEST });
    await sql.connect();
    await sql.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    const migration = 'migrations/051_campagnes_vendeurs.sql';
    for (const fichier of [
      'tests/boost/schema-minimal.sql',
      'migrations/026_create_boosts_tables.sql',
      'migrations/027_extend_transactions_for_boost.sql',
      'tests/campagnes/schema-complement.sql',
      'migrations/031_create_notifications_telegram.sql',
      'migrations/032_create_publicites_tables.sql',
      'migrations/033_extend_transactions_for_publicite.sql',
      migration,
      migration
    ]) {
      await sql.query(fs.readFileSync(path.join(RACINE, fichier), 'utf8'));
    }
    const v1 = (await sql.query(`INSERT INTO vendeurs (telephone, nom, email) VALUES ('24177000001', 'Awa', 'awa@test.ga') RETURNING id`)).rows[0].id;
    const v2 = (await sql.query(`INSERT INTO vendeurs (telephone, nom) VALUES ('24177000002', 'Paul') RETURNING id`)).rows[0].id;
    boutiqueId = (await sql.query(`INSERT INTO boutiques (nom, slug, vendeur_id, statut) VALUES ('Okani', 'okani', $1, 'active') RETURNING id`, [v1])).rows[0].id;
    produitId = (await sql.query(`INSERT INTO produits (nom, slug, boutique_id) VALUES ('Billet', 'billet', $1) RETURNING id`, [boutiqueId])).rows[0].id;
    await sql.query(
      `INSERT INTO commandes (boutique_id, numero_commande, client_nom, client_email, client_telephone, statut_paiement) VALUES
       ($1, 'C1', 'Léa Mba', 'lea@test.ga', '077000010', 'paye'),
       ($1, 'C2', 'Léa Mba', 'LEA@test.ga', '+24177000010', 'paye'),
       ($1, 'C3', 'Non payé', 'non@test.ga', '077000011', 'en_attente')`,
      [boutiqueId]
    );
    await sql.query(`INSERT INTO whatsapp_subscribers (phone, status) VALUES ('+24106000012', 'inactive')`);

    Object.assign(process.env, {
      DATABASE_URL: URL_BASE_TEST,
      DATABASE_SSL: 'false',
      JWT_SECRET: 'secret-test',
      ADMIN_SERVICE_KEY: CLE,
      RESEND_API_KEY: 'cle-resend',
      WHATSAPP_ACCESS_TOKEN: 'jeton',
      WHATSAPP_PHONE_NUMBER_ID: '1',
      FRONTEND_URL: 'https://marche241.ga',
      ALLOWED_ADMIN_IDS: '',
      STORAGE_ENDPOINT: 'http://127.0.0.1:9',
      STORAGE_ACCESS_KEY_ID: 'test',
      STORAGE_SECRET_ACCESS_KEY: 'test',
      STORAGE_PUBLIC_URL: 'https://cdn.test'
    });
    vendeur = jwt.sign({ id: v1 }, 'secret-test');
    autreVendeur = jwt.sign({ id: v2 }, 'secret-test');

    globalThis.fetch = (async (url: string, init: { body: string }) => {
      const corps = JSON.parse(init.body);
      if (String(url).includes('api.resend.com')) {
        await pendantEnvoi();
        const status = etatResend(corps.to);
        if (status === 200) emails.push(corps);
        return new Response(JSON.stringify(status === 200 ? { id: 'x' } : { message: `erreur ${status}` }), { status });
      }
      if (String(url).includes('graph.facebook.com')) {
        const r = reponseMeta();
        if (r.status === 200) whatsapp.push(corps);
        return new Response(JSON.stringify(r.corps), { status: r.status });
      }
      throw new Error(`Appel externe inattendu : ${url}`);
    }) as unknown as typeof fetch;

    const { PaiementController } = await import('../controllers/paiement.controller');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const axios = require('axios');
    let factures = 0;
    (PaiementController as any).getAccessToken = async () => 'jeton';
    (PaiementController as any).creerFacture = async () => ({ response: { e_bills: [{ bill_id: `BILL-${++factures}` }] } });
    (PaiementController as any).envoyerUSSDPush = async () => ({ ok: true });
    axios.get = async () => ({ status: 200, data: { state: 'paid', ps_transaction_id: `PS-${factures}`, payment_system_name: 'airtelmoney' } });

    serveur = (await import('../app')).default.listen(0);
    await new Promise((r) => serveur.once('listening', r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/api/v1`;
  });

  after(async () => {
    globalThis.fetch = fetchReel;
    serveur?.close();
    await sql?.end();
    await (await import('../config/database')).closePool();
  });

  test('accès fermé tant que l’équipe n’a pas offert de crédits', async () => {
    const t = await appel('GET', `/campagnes/boutique/${boutiqueId}`, { jeton: vendeur });
    assert.equal(t.status, 200);
    assert.equal(t.json.acces.ouvert, false);
    assert.deepEqual(t.json.packs.map((p: any) => p.prix_fcfa), [5000, 15000, 35000]);
    assert.equal((await appel('POST', '/campagnes', { jeton: vendeur, corps: { boutique_id: boutiqueId, ...EMAIL } })).json.code, 'CAMPAGNES_FERMEES');
    assert.equal((await appel('GET', `/campagnes/boutique/${boutiqueId}`, { jeton: autreVendeur })).status, 403);

    const credits = { boutique_id: boutiqueId, emails: 5, whatsapp: 5, motif: 'Essai Okani' };
    assert.equal((await appel('POST', '/campagnes/admin/credits', { jeton: vendeur, corps: credits })).status, 403);
    for (let i = 0; i < 2; i++) {
      const r = await appel('POST', '/campagnes/admin/credits', { admin: true, corps: { ...credits, cle: '3f1c2a52-6a0e-4a53-9c0b-0d8f0a7b1c11' } });
      assert.deepEqual(r.json.solde, { emails: 5, whatsapp: 5 }, 'une même saisie ne crédite qu’une fois');
    }
    assert.equal((await appel('POST', '/campagnes/admin/credits', { admin: true, corps: { ...credits, emails: -6 } })).json.code, 'SOLDE_INSUFFISANT');
    assert.equal((await appel('GET', `/campagnes/boutique/${boutiqueId}`, { jeton: vendeur })).json.acces.ouvert, true);
  });

  test('contacts : import, doublons, attestation obligatoire', async () => {
    const chemin = `/campagnes/boutique/${boutiqueId}/contacts`;
    const contacts = [
      { nom: 'Marc', email: 'marc@test.ga', telephone: '066 00 00 12' },
      { nom: 'Marc bis', email: 'MARC@test.ga' },
      { nom: 'Ida', email: 'ida@test.ga', telephone: '' },
      { nom: 'Rien', email: 'pas-un-email', telephone: '12' }
    ];
    assert.equal((await appel('POST', chemin, { jeton: vendeur, corps: { contacts } })).status, 400);
    const r = await appel('POST', chemin, { jeton: vendeur, corps: { contacts, consentement: true } });
    assert.deepEqual([r.json.ajoutes, r.json.ignores], [2, 2]);
    assert.equal((await appel('GET', chemin, { jeton: autreVendeur })).status, 403);
    const { audiences } = (await appel('GET', `/campagnes/boutique/${boutiqueId}`, { jeton: vendeur })).json;
    assert.deepEqual(audiences.email, { tous: 3, acheteurs: 1, importes: 2 });
    assert.deepEqual(audiences.whatsapp, { tous: 1, acheteurs: 1, importes: 0 }, 'Marc a envoyé STOP depuis son ancien numéro');
  });

  test('e-mail : soumission, refus, renvoi, validation, échec recrédité', async () => {
    const c = await creer({ ...EMAIL, produit_id: produitId });
    assert.equal((await appel('GET', `/campagnes/${c.id}`, { jeton: autreVendeur })).status, 403);
    assert.equal((await appel('POST', `/campagnes/${c.id}/soumettre`, { jeton: vendeur, corps: {} })).status, 400);
    assert.equal((await soumettre(c.id)).json.campagne.nb_destinataires, 3);
    assert.equal((await soumettre(c.id)).status, 409);
    assert.deepEqual(await solde(), { emails: 2, whatsapp: 5 });
    await envoyer();
    assert.equal(emails.length, 0, 'rien ne part avant la validation');

    const refus = await appel('POST', `/campagnes/admin/${c.id}/refuser`, { admin: true, corps: { note: 'Texte à revoir' } });
    assert.equal(refus.json.campagne.statut, 'refusee');
    assert.deepEqual(await solde(), { emails: 5, whatsapp: 5 });
    assert.equal((await appel('PUT', `/campagnes/${c.id}`, { jeton: vendeur, corps: { objet: 'Masterclass {prenom}' } })).json.campagne.statut, 'brouillon');
    assert.equal((await appel('GET', `/campagnes/admin/${c.id}`, { admin: true })).status, 404, 'un brouillon reste privé');
    const date_soumission = (await soumettre(c.id)).json.campagne.date_soumission;
    const perimee = { date_soumission: new Date(Date.parse(date_soumission) - 1000).toISOString() };
    assert.equal((await appel('POST', `/campagnes/admin/${c.id}/approuver`, { admin: true, corps: perimee })).status, 409);
    assert.equal((await appel('POST', `/campagnes/admin/${c.id}/approuver`, { admin: true, corps: { date_soumission } })).json.campagne.statut, 'en_cours');
    assert.equal((await appel('PUT', `/campagnes/${c.id}`, { jeton: vendeur, corps: { objet: 'X' } })).status, 409);

    etatResend = () => 429;
    assert.deepEqual(await envoyer(), { envoyes: 0, echecs: 0, terminees: 0 }, 'quota atteint : tout est reporté');
    etatResend = (to) => (to === 'ida@test.ga' ? 422 : 200);
    assert.deepEqual(await envoyer(), { envoyes: 2, echecs: 1, terminees: 1 });
    const lea = emails.find((e) => e.to === 'lea@test.ga')!;
    assert.equal(lea.subject, 'Masterclass Léa');
    assert.match(lea.from, /^"Okani via Marché 241" </);
    assert.equal(lea.reply_to, 'awa@test.ga');
    assert.ok(lea.text.includes(`/okani/produit/${produitId}?`));
    assert.equal(lea.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    const fin = (await appel('GET', `/campagnes/${c.id}`, { jeton: vendeur })).json.campagne;
    assert.deepEqual([fin.statut, fin.nb_envoyes, fin.nb_non_envoyes], ['terminee', 2, 1]);
    assert.deepEqual(await solde(), { emails: 3, whatsapp: 5 });
  });

  test('désinscription : prise en compte par les campagnes suivantes', async () => {
    const jeton = /jeton=([^>&\s]+)/.exec(emails[0].headers['List-Unsubscribe'])![1];
    assert.deepEqual((await appel('GET', `/campagnes/desinscription?jeton=${jeton}`)).json, { success: true, boutique: 'Okani', desinscrit: false });
    assert.equal((await appel('POST', `/campagnes/desinscription?jeton=${jeton}`)).json.desinscrit, true);
    assert.equal((await appel('GET', '/campagnes/desinscription?jeton=faux')).json.code, 'JETON_INVALIDE');
    const { audiences } = (await appel('GET', `/campagnes/boutique/${boutiqueId}`, { jeton: vendeur })).json;
    assert.equal(audiences.email.tous, 2);
  });

  test('crédits insuffisants, puis pack payé crédité une seule fois', async () => {
    await appel('POST', '/campagnes/admin/credits', { admin: true, corps: { boutique_id: boutiqueId, emails: -3, motif: 'Remise à zéro' } });
    const c = await creer(EMAIL);
    const refus = await soumettre(c.id);
    assert.deepEqual([refus.status, refus.json.code], [402, 'CREDITS_INSUFFISANTS']);

    const achat = { boutique_id: boutiqueId, pack: 'decouverte', mode: 'mobile', operateur: 'airtelmoney', msisdn: '077000001' };
    assert.equal((await appel('POST', '/campagnes/achats', { jeton: autreVendeur, corps: achat })).status, 403);
    const r = await appel('POST', '/campagnes/achats', { jeton: vendeur, corps: achat });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await sql.query(`SELECT montant::int AS m FROM transactions WHERE reference_operateur = $1`, [r.json.bill_id])).rows[0].m, 5000);
    for (let i = 0; i < 2; i++) await appel('GET', `/paiements/verification/${r.json.bill_id}`);
    assert.deepEqual(await solde(), { emails: 500, whatsapp: 105 });

    // Crédit manqué (arrêt entre l'encaissement et le crédit) : rattrapé par la file
    await sql.query(`DELETE FROM campagne_mouvements WHERE type = 'achat'`);
    await sql.query(`UPDATE campagne_achats SET statut = 'en_attente'`);
    await envoyer();
    assert.deepEqual(await solde(), { emails: 500, whatsapp: 105 });

    assert.equal((await soumettre(c.id)).status, 200);
    const annulee = await appel('POST', `/campagnes/${c.id}/annuler`, { jeton: vendeur });
    assert.equal(annulee.json.campagne.statut, 'annulee');
    assert.deepEqual(await solde(), { emails: 500, whatsapp: 105 });
  });

  test('soumissions simultanées : le solde ne devient jamais négatif', async () => {
    await appel('POST', '/campagnes/admin/credits', { admin: true, corps: { boutique_id: boutiqueId, emails: -497, motif: 'Test' } });
    const ids = [(await creer(EMAIL)).id, (await creer(EMAIL)).id, (await creer(EMAIL)).id];
    const statuts = (await Promise.all(ids.map(soumettre))).map((r) => r.status).sort();
    assert.deepEqual(statuts, [200, 402, 402]);
    assert.equal((await solde()).emails, 1);
  });

  test('WhatsApp : fermé par défaut, puis envoyé avec le modèle, programmé et arrêtable', async () => {
    const c = await creer({ canal: 'whatsapp', message: 'Bonjour {prenom},\nrendez-vous samedi !', envoyer_apres: '2099-01-01T08:00:00Z' });
    assert.equal((await soumettre(c.id)).json.code, 'WHATSAPP_INDISPONIBLE');
    await appel('PUT', '/campagnes/admin/parametres', { admin: true, corps: { whatsapp_actif: true } });
    assert.equal((await soumettre(c.id)).status, 200);
    await appel('POST', `/campagnes/admin/${c.id}/approuver`, { admin: true, corps: {} });
    await envoyer();
    assert.equal(whatsapp.length, 0, 'date programmée non atteinte');
    await sql.query(`UPDATE campagnes SET envoyer_apres = NULL WHERE id = $1`, [c.id]);
    assert.deepEqual(await envoyer(), { envoyes: 1, echecs: 0, terminees: 1 });
    assert.equal(whatsapp[0].to, '24177000010');
    assert.equal(whatsapp[0].template.name, 'campagne_boutique');
    assert.deepEqual(whatsapp[0].template.components[0].parameters.map((p: any) => p.text), ['Okani', 'Bonjour Léa, rendez-vous samedi !']);
    assert.match(whatsapp[0].template.components[1].parameters[0].text, /^okani\?utm_source=whatsapp/);

    const c2 = await creer({ canal: 'whatsapp', message: 'Un autre message pour vous' });
    await soumettre(c2.id);
    await appel('POST', `/campagnes/admin/${c2.id}/approuver`, { admin: true, corps: {} });
    const avant = await solde();
    const arret = await appel('POST', `/campagnes/admin/${c2.id}/annuler`, { admin: true, corps: { note: 'Arrêt demandé' } });
    assert.equal(arret.json.campagne.statut, 'annulee');
    assert.equal((await solde()).whatsapp, avant.whatsapp + 1);
  });

  test('WhatsApp : une panne de compte reporte, un destinataire refusé échoue et est recrédité', async () => {
    const c = await creer({ canal: 'whatsapp', message: 'Encore un message pour vous' });
    await soumettre(c.id);
    await appel('POST', `/campagnes/admin/${c.id}/approuver`, { admin: true, corps: {} });
    const avant = await solde();
    const normal = reponseMeta;
    reponseMeta = () => ({ status: 401, corps: { error: { code: 190, message: 'Jeton expiré' } } });
    assert.deepEqual(await envoyer(), { envoyes: 0, echecs: 0, terminees: 0 });
    reponseMeta = () => ({ status: 400, corps: { error: { code: 131026, message: 'Injoignable' } } });
    assert.deepEqual(await envoyer(), { envoyes: 0, echecs: 1, terminees: 1 });
    reponseMeta = normal;
    assert.equal((await solde()).whatsapp, avant.whatsapp + 1);
  });

  test('arrêt pendant un lot : seuls les messages partis restent débités', async () => {
    await appel('POST', '/campagnes/admin/credits', { admin: true, corps: { boutique_id: boutiqueId, emails: 50, motif: 'Test' } });
    const chemin = `/campagnes/boutique/${boutiqueId}/contacts`;
    await appel('POST', chemin, {
      jeton: vendeur,
      corps: { consentement: true, contacts: Array.from({ length: 10 }, (_, i) => ({ email: `lot${i}@test.ga` })) }
    });
    // Les campagnes restées en validation dans les tests précédents ne partent pas ; celle-ci est seule en cours.
    const c = await creer({ ...EMAIL, audience: 'importes' });
    const debut = (await solde()).emails;
    const nombre = (await soumettre(c.id)).json.campagne.nb_destinataires;
    assert.ok(nombre > 8);
    await appel('POST', `/campagnes/admin/${c.id}/approuver`, { admin: true, corps: {} });
    const partis = emails.length;
    let arrete = false;
    pendantEnvoi = async () => {
      if (arrete) return;
      arrete = true;
      await appel('POST', `/campagnes/admin/${c.id}/annuler`, { admin: true, corps: { note: 'Arrêt demandé' } });
    };
    etatResend = (to) => (to === 'lot9@test.ga' ? 429 : 200);
    await envoyer();
    pendantEnvoi = async () => undefined;
    etatResend = () => 200;
    const envoyes = emails.length - partis;
    assert.ok(envoyes <= 4, `le lot s'arrête au groupe en cours (${envoyes})`);
    assert.equal((await solde()).emails, debut - envoyes);
    await envoyer();
    assert.equal((await solde()).emails, debut - envoyes, 'pas de double restitution');
  });

  test('une boutique suspendue n’envoie plus et ne peut pas être validée', async () => {
    const ids = [(await creer({ ...EMAIL, audience: 'acheteurs' })).id, (await creer({ ...EMAIL, audience: 'importes' })).id];
    await appel('DELETE', `/campagnes/boutique/${boutiqueId}/contacts`, { jeton: vendeur });
    await appel('POST', `/campagnes/boutique/${boutiqueId}/contacts`, { jeton: vendeur, corps: { consentement: true, contacts: [{ email: 'seul@test.ga' }] } });
    assert.equal((await soumettre(ids[1])).status, 200);
    await sql.query(`UPDATE boutiques SET statut = 'suspendue' WHERE id = $1`, [boutiqueId]);
    assert.equal((await appel('POST', `/campagnes/admin/${ids[1]}/approuver`, { admin: true, corps: {} })).json.code, 'BOUTIQUE_INACTIVE');
    await sql.query(`UPDATE boutiques SET statut = 'active' WHERE id = $1`, [boutiqueId]);
    assert.equal((await appel('POST', `/campagnes/admin/${ids[1]}/approuver`, { admin: true, corps: {} })).status, 200);
    await sql.query(`UPDATE boutiques SET statut = 'suspendue' WHERE id = $1`, [boutiqueId]);
    assert.equal((await envoyer()).envoyes, 0);
    await sql.query(`UPDATE boutiques SET statut = 'active' WHERE id = $1`, [boutiqueId]);
    assert.equal((await envoyer()).envoyes, 1);
  });

  test('une grande campagne ne bloque pas les autres', async () => {
    const { CampagneEnvoiModel } = await import('../models/campagne.model');
    const { rows } = await sql.query(
      `INSERT INTO campagnes (boutique_id, vendeur_id, canal, statut, message) SELECT b.id, b.vendeur_id, 'email', 'en_cours', 'x' FROM boutiques b, generate_series(1, 2) WHERE b.id = $1 RETURNING id`,
      [boutiqueId]
    );
    const [grande, petite] = rows.map((r) => r.id);
    await sql.query(`INSERT INTO campagne_envois (campagne_id, destinataire) SELECT $1, 'g' || i FROM generate_series(1, 100) i`, [grande]);
    await sql.query(`INSERT INTO campagne_envois (campagne_id, destinataire) SELECT $1, 'p' || i FROM generate_series(1, 5) i`, [petite]);
    const lot = await CampagneEnvoiModel.reserver('email', 20);
    assert.deepEqual([lot.length, lot.filter((e) => e.campagne_id === petite).length], [20, 5]);
    await sql.query(`DELETE FROM campagnes WHERE id = ANY($1)`, [[grande, petite]]);
  });

  test('test e-mail : soumis à l’arrêt d’urgence, limité et compté', async () => {
    const c = await creer(EMAIL);
    const tester = () => appel('POST', `/campagnes/${c.id}/test`, { jeton: vendeur });
    await appel('PUT', '/campagnes/admin/parametres', { admin: true, corps: { kill_switch: true, email_max_par_jour: 1000 } });
    assert.equal((await tester()).json.code, 'CAMPAGNES_SUSPENDUES');
    await appel('PUT', '/campagnes/admin/parametres', { admin: true, corps: { kill_switch: false } });
    for (let i = 0; i < 5; i++) assert.equal((await tester()).status, 200);
    assert.equal((await tester()).json.code, 'TESTS_MAX');
  });

  test('sécurité : identifiant exponentiel et image externe refusés', async () => {
    // « 1e0 » : parseInt donne 1 et Joi 1 ; « 1e1 » : parseInt donne 1 mais Joi 10.
    for (const [methode, suffixe] of [['GET', ''], ['GET', '/contacts'], ['DELETE', '/contacts']]) {
      assert.equal((await appel(methode, `/campagnes/boutique/${boutiqueId}e1${suffixe}`, { jeton: vendeur })).status, 400);
    }
    const image = (image_url: string) => appel('POST', '/campagnes', { jeton: vendeur, corps: { boutique_id: boutiqueId, ...EMAIL, image_url } });
    assert.equal((await image('https://pirate.test/a.png')).status, 400);
    assert.equal((await image('https://cdn.test/okani/a.png')).status, 201);
  });

  test('back-office : liste sans brouillons, soldes et détail', async () => {
    const r = await appel('GET', '/campagnes/admin', { admin: true });
    assert.equal(r.status, 200);
    assert.ok(r.json.campagnes.every((c: any) => c.statut !== 'brouillon'));
    assert.equal(r.json.soldes[0].total_achats_fcfa, 5000);
    const d = await appel('GET', `/campagnes/admin/${r.json.campagnes[0].id}`, { admin: true });
    assert.ok(d.json.envois.length > 0);
  });

  test('suppression d’une boutique : possible avec des crédits offerts, refusée avec un pack payé', async () => {
    const { rows } = await sql.query(`INSERT INTO boutiques (nom, slug, vendeur_id, statut) SELECT 'Neuve', 'neuve', vendeur_id, 'active' FROM boutiques WHERE id = $1 RETURNING id`, [boutiqueId]);
    await appel('POST', '/campagnes/admin/credits', { admin: true, corps: { boutique_id: rows[0].id, emails: 5, motif: 'Essai' } });
    await sql.query(`DELETE FROM boutiques WHERE id = $1`, [rows[0].id]);
    await assert.rejects(sql.query(`DELETE FROM boutiques WHERE id = $1`, [boutiqueId]));
  });
});

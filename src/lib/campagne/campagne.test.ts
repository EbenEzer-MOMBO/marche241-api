import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normaliserEmail, normaliserTelephone, preparerDestinataires } from './coordonnees';
import { lienCampagne, personnaliser, rendreEmailCampagne } from './contenu';
import { creerJetonCampagne, lireJetonCampagne } from './jeton';

process.env.JWT_SECRET ||= 'secret-de-test';

const campagne = {
  id: 7,
  canal: 'email' as const,
  objet: 'Bonjour {prenom}',
  message: 'Salut {prenom},\n\nVenez <b>nombreux</b>\nce soir',
  image_url: null,
  texte_bouton: null,
  produit_id: 12,
  boutique_nom: 'Okani & Co',
  boutique_slug: 'okani'
};

test('numéros : formats gabonais actuels et anciens, étrangers, invalides', () => {
  for (const saisie of ['077 12 34 56', '+241 77 12 34 56', '24177123456', '0024177123456', '241077123456']) {
    assert.equal(normaliserTelephone(saisie), '24177123456', saisie);
  }
  assert.equal(normaliserTelephone('+241 06 12 34 56'), '24166123456');
  assert.equal(normaliserTelephone('+33 6 12 34 56 78'), '33612345678');
  for (const saisie of ['', null, '12345', '011 72 00 00']) assert.equal(normaliserTelephone(saisie), null);
});

test('e-mails : casse et format', () => {
  assert.equal(normaliserEmail(' Awa@Exemple.GA '), 'awa@exemple.ga');
  for (const saisie of ['awa', 'awa@x', 'a b@x.ga', 'a@x.ga,b@x.ga', '"a"@x.ga>', null]) assert.equal(normaliserEmail(saisie), null);
});

test('destinataires : doublons fusionnés, nom conservé, désinscrits exclus', () => {
  const lignes = [
    { nom: null, valeur: 'awa@x.ga' },
    { nom: 'Awa N.', valeur: 'AWA@x.ga' },
    { nom: 'Stop', valeur: 'stop@x.ga' },
    { nom: 'Vide', valeur: null }
  ];
  assert.deepEqual(preparerDestinataires(lignes, normaliserEmail, new Set(['stop@x.ga'])), [{ nom: 'Awa N.', destinataire: 'awa@x.ga' }]);
});

test('personnalisation : prénom, absence de nom, caractères spéciaux', () => {
  assert.equal(personnaliser('Bonjour {prenom}, bienvenue', 'Awa Ndong'), 'Bonjour Awa, bienvenue');
  assert.equal(personnaliser('Bonjour {prenom}, bienvenue', null), 'Bonjour, bienvenue');
  assert.equal(personnaliser('{prenom}', '$& Test'), '$&');
});

test('e-mail : contenu échappé, lien vers la boutique, désinscription présente', () => {
  const { objet, html, text } = rendreEmailCampagne(campagne, 'Awa <i>', 'https://marche241.ga', 'https://marche241.ga/stop?jeton=x');
  assert.equal(objet, 'Bonjour Awa');
  assert.ok(html.includes('&lt;b&gt;nombreux&lt;/b&gt;<br>ce soir'));
  assert.ok(!html.includes('<b>nombreux'));
  assert.ok(html.includes('Okani &amp; Co'));
  assert.ok(html.includes('https://marche241.ga/okani/produit/12?utm_source=email&amp;utm_medium=campagne'));
  assert.ok(html.includes('https://marche241.ga/stop?jeton=x') && text.includes('https://marche241.ga/stop?jeton=x'));
  assert.ok(lienCampagne({ ...campagne, produit_id: null }, 'https://marche241.ga').startsWith('https://marche241.ga/okani?'));
});

test('jeton de désinscription : aller-retour et falsification', () => {
  const jeton = creerJetonCampagne(232, 'awa@x.ga');
  assert.deepEqual(lireJetonCampagne(jeton), { boutiqueId: 232, email: 'awa@x.ga' });
  const autre = Buffer.from('233:awa@x.ga').toString('base64url');
  assert.equal(lireJetonCampagne(`${autre}.${jeton.split('.')[1]}`), null);
  for (const faux of ['', 'abc', '.', `${jeton}.x`]) assert.equal(lireJetonCampagne(faux), null);
});

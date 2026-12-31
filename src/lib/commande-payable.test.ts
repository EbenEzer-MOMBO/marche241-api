import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandePayable } from './commande-payable';

test('commande en attente ou en échec de paiement : payable', () => {
  assert.equal(commandePayable({ statut: 'en_attente', statut_paiement: 'en_attente' }), true);
  assert.equal(commandePayable({ statut: 'confirmee', statut_paiement: 'echec' }), true);
});

test('commande réglée, annulée ou remboursée : refusée', () => {
  assert.equal(commandePayable({ statut: 'confirmee', statut_paiement: 'paye' }), false);
  assert.equal(commandePayable({ statut: 'confirmee', statut_paiement: 'partiellement_paye' }), false);
  assert.equal(commandePayable({ statut: 'en_attente', statut_paiement: 'rembourse' }), false);
  assert.equal(commandePayable({ statut: 'annulee', statut_paiement: 'en_attente' }), false);
  assert.equal(commandePayable({ statut: 'remboursee', statut_paiement: 'echec' }), false);
});

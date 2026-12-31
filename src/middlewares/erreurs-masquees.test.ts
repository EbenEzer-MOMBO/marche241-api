import { test } from 'node:test';
import assert from 'node:assert/strict';
import { masquerDetailsErreurs } from './erreurs-masquees.middleware';

function repondre(env: string, statut: number, corps: object): any {
  const avant = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  let envoye: unknown;
  const res: any = { statusCode: statut, json: (c: unknown) => { envoye = c; return res; } };
  masquerDetailsErreurs({} as any, res, () => undefined);
  res.json(corps);
  process.env.NODE_ENV = avant;
  return envoye;
}

const corps = { success: false, message: 'Erreur lors du paiement', error: 'relation "x" does not exist', stack: 'at C:\\app' };

test('hors développement : error et stack retirés des réponses d\'erreur', () => {
  assert.deepEqual(repondre('production', 500, corps), { success: false, message: 'Erreur lors du paiement' });
});

test('en développement : réponse intacte', () => {
  assert.deepEqual(repondre('development', 500, corps), corps);
});

test('réponse réussie : intacte', () => {
  assert.deepEqual(repondre('production', 200, { success: true, error: null }), { success: true, error: null });
});

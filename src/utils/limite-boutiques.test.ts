import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITE_BOUTIQUES_DEFAUT, lireLimiteBoutiques } from './limite-boutiques';

test('la limite par défaut s\'applique sans configuration valide', () => {
  assert.equal(lireLimiteBoutiques(undefined), LIMITE_BOUTIQUES_DEFAUT);
  assert.equal(lireLimiteBoutiques(''), LIMITE_BOUTIQUES_DEFAUT);
  assert.equal(lireLimiteBoutiques('abc'), LIMITE_BOUTIQUES_DEFAUT);
  assert.equal(lireLimiteBoutiques('0'), LIMITE_BOUTIQUES_DEFAUT);
  assert.equal(lireLimiteBoutiques('-3'), LIMITE_BOUTIQUES_DEFAUT);
});

test('une limite valide est utilisée (arrondie à l\'entier inférieur)', () => {
  assert.equal(lireLimiteBoutiques('3'), 3);
  assert.equal(lireLimiteBoutiques('10'), 10);
  assert.equal(lireLimiteBoutiques('2.9'), 2);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';

// Le module charge config/database, qui exige une chaîne (aucune connexion n'est ouverte ici)
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';

test('seule une erreur 500 du push Moov coupe l\'opérateur', async () => {
  const { doitCouperMoov } = await import('./coupure-operateur.service');

  assert.equal(doitCouperMoov('moovmoney1', 500), true);
  assert.equal(doitCouperMoov('airtelmoney', 500), false);
  assert.equal(doitCouperMoov('moovmoney1', 400), false);
  assert.equal(doitCouperMoov('moovmoney1', undefined), false);
});

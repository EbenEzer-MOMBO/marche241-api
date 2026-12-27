-- Compléments à tests/boost/schema-minimal.sql pour src/services/campagne.integration.test.ts.
-- NE PAS exécuter sur Neon.
ALTER TABLE commandes ADD COLUMN client_email TEXT;
ALTER TABLE commandes ADD COLUMN statut_paiement statut_paiement DEFAULT 'en_attente';
CREATE TABLE whatsapp_subscribers (id SERIAL PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT, status TEXT NOT NULL DEFAULT 'active');
ALTER TABLE vendeurs ADD COLUMN taux_marge INTEGER NOT NULL DEFAULT 10;

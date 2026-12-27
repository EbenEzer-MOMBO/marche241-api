-- Migration: 051
-- Description: Campagnes e-mail et WhatsApp envoyées par les vendeurs depuis leur espace (contacts importés,
-- crédits d'envoi prépayés, validation par l'équipe, file d'envoi, désinscriptions par boutique).
-- Une transaction référence désormais une commande, un boost, une publicité ou un achat de crédits d'envoi.
-- Idempotente. Aucun bloc DO : le fichier doit rester exécutable instruction par instruction.

-- 1. Paramètres (clé/valeur, édités depuis le back-office)
CREATE TABLE IF NOT EXISTS campagne_parametres (
    cle VARCHAR(80) PRIMARY KEY,
    valeur TEXT NOT NULL,
    date_modification TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO campagne_parametres (cle, valeur) VALUES
    ('ouvert_a_tous', 'false'),
    ('kill_switch', 'false'),
    ('whatsapp_actif', 'false'),
    ('email_max_par_jour', '50'),
    ('whatsapp_max_par_jour', '100'),
    ('packs', '[{"code":"decouverte","nom":"Découverte","emails":500,"whatsapp":100,"prix_fcfa":5000},{"code":"standard","nom":"Standard","emails":2000,"whatsapp":400,"prix_fcfa":15000},{"code":"pro","nom":"Pro","emails":5000,"whatsapp":1000,"prix_fcfa":35000}]')
ON CONFLICT (cle) DO NOTHING;

-- 2. Contacts importés par la boutique (les acheteurs sont lus directement dans les commandes)
CREATE TABLE IF NOT EXISTS campagne_contacts (
    id SERIAL PRIMARY KEY,
    boutique_id INTEGER NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
    nom VARCHAR(120) NULL,
    email VARCHAR(255) NULL,
    telephone VARCHAR(20) NULL,
    consentement_atteste_le TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    date_creation TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_campagne_contacts_coordonnee CHECK (email IS NOT NULL OR telephone IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_campagne_contacts_email ON campagne_contacts(boutique_id, email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_campagne_contacts_telephone ON campagne_contacts(boutique_id, telephone) WHERE telephone IS NOT NULL;

-- 3. Campagnes
CREATE TABLE IF NOT EXISTS campagnes (
    id SERIAL PRIMARY KEY,
    boutique_id INTEGER NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
    vendeur_id INTEGER NOT NULL REFERENCES vendeurs(id) ON DELETE CASCADE,
    canal VARCHAR(20) NOT NULL,
    statut VARCHAR(20) NOT NULL DEFAULT 'brouillon',
    objet VARCHAR(120) NULL,
    message TEXT NOT NULL DEFAULT '',
    image_url TEXT NULL,
    texte_bouton VARCHAR(30) NULL,
    produit_id INTEGER NULL REFERENCES produits(id) ON DELETE SET NULL,
    audience VARCHAR(20) NOT NULL DEFAULT 'tous',
    envoyer_apres TIMESTAMPTZ NULL,
    nb_destinataires INTEGER NOT NULL DEFAULT 0,
    consentement_atteste_le TIMESTAMPTZ NULL,
    note_revue TEXT NULL,
    valide_par VARCHAR(120) NULL,
    date_soumission TIMESTAMPTZ NULL,
    date_validation TIMESTAMPTZ NULL,
    date_cloture TIMESTAMPTZ NULL,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    date_modification TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_campagnes_canal CHECK (canal IN ('email', 'whatsapp')),
    CONSTRAINT chk_campagnes_statut CHECK (statut IN ('brouillon', 'en_validation', 'refusee', 'en_cours', 'terminee', 'annulee')),
    CONSTRAINT chk_campagnes_audience CHECK (audience IN ('tous', 'acheteurs', 'importes'))
);

CREATE INDEX IF NOT EXISTS idx_campagnes_boutique ON campagnes(boutique_id);
CREATE INDEX IF NOT EXISTS idx_campagnes_statut ON campagnes(statut);

-- 4. File d'envoi : destinataires figés à la soumission
CREATE TABLE IF NOT EXISTS campagne_envois (
    id BIGSERIAL PRIMARY KEY,
    campagne_id INTEGER NOT NULL REFERENCES campagnes(id) ON DELETE CASCADE,
    nom VARCHAR(120) NULL,
    destinataire VARCHAR(255) NOT NULL,
    statut VARCHAR(20) NOT NULL DEFAULT 'en_attente',
    erreur VARCHAR(255) NULL,
    date_modification TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_campagne_envois UNIQUE (campagne_id, destinataire),
    CONSTRAINT chk_campagne_envois_statut CHECK (statut IN ('en_attente', 'en_cours', 'envoye', 'echec', 'desinscrit', 'annule'))
);

CREATE INDEX IF NOT EXISTS idx_campagne_envois_file ON campagne_envois(campagne_id, id) WHERE statut IN ('en_attente', 'en_cours');
CREATE INDEX IF NOT EXISTS idx_campagne_envois_date ON campagne_envois(date_modification) WHERE statut = 'envoye';

-- 5. Désinscriptions e-mail, par boutique (WhatsApp : whatsapp_subscribers, « STOP », vaut pour toute la plateforme)
CREATE TABLE IF NOT EXISTS campagne_desinscriptions (
    boutique_id INTEGER NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
    email VARCHAR(255) NOT NULL,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (boutique_id, email)
);

-- 5 bis. E-mails de test, comptés dans le plafond quotidien
CREATE TABLE IF NOT EXISTS campagne_tests (
    id SERIAL PRIMARY KEY,
    vendeur_id INTEGER NOT NULL REFERENCES vendeurs(id) ON DELETE CASCADE,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campagne_tests_date ON campagne_tests(date_creation);

-- 6. Achats de packs de crédits. Une boutique supprimée emporte ses crédits, mais un pack payé la conserve
-- (transactions.campagne_achat_id est sans cascade), comme une commande.
CREATE TABLE IF NOT EXISTS campagne_achats (
    id SERIAL PRIMARY KEY,
    boutique_id INTEGER NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
    vendeur_id INTEGER NOT NULL REFERENCES vendeurs(id) ON DELETE CASCADE,
    pack VARCHAR(40) NOT NULL,
    emails INTEGER NOT NULL,
    whatsapp INTEGER NOT NULL,
    total_fcfa INTEGER NOT NULL,
    statut VARCHAR(20) NOT NULL DEFAULT 'en_attente',
    date_paiement TIMESTAMPTZ NULL,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_campagne_achats_statut CHECK (statut IN ('en_attente', 'paye')),
    CONSTRAINT chk_campagne_achats_montants CHECK (emails >= 0 AND whatsapp >= 0 AND total_fcfa > 0)
);

CREATE INDEX IF NOT EXISTS idx_campagne_achats_boutique ON campagne_achats(boutique_id);

-- 7. Mouvements de crédits : le solde d'une boutique est leur somme
CREATE TABLE IF NOT EXISTS campagne_mouvements (
    id SERIAL PRIMARY KEY,
    boutique_id INTEGER NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
    type VARCHAR(20) NOT NULL,
    emails INTEGER NOT NULL DEFAULT 0,
    whatsapp INTEGER NOT NULL DEFAULT 0,
    achat_id INTEGER NULL REFERENCES campagne_achats(id),
    campagne_id INTEGER NULL REFERENCES campagnes(id) ON DELETE SET NULL,
    motif VARCHAR(255) NULL,
    acteur VARCHAR(120) NULL,
    -- Identifiant d'une saisie du back-office : un renvoi après une coupure réseau ne crédite pas deux fois
    cle UUID NULL UNIQUE,
    date_creation TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_campagne_mouvements_type CHECK (type IN ('achat', 'offert', 'campagne', 'restitution'))
);

CREATE INDEX IF NOT EXISTS idx_campagne_mouvements_boutique ON campagne_mouvements(boutique_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_campagne_mouvements_achat ON campagne_mouvements(achat_id) WHERE achat_id IS NOT NULL;

-- 8. Paiement eBilling des packs
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS campagne_achat_id INTEGER NULL REFERENCES campagne_achats(id);
CREATE INDEX IF NOT EXISTS idx_transactions_campagne_achat_id ON transactions(campagne_achat_id) WHERE campagne_achat_id IS NOT NULL;
COMMENT ON COLUMN transactions.campagne_achat_id IS 'Pack de crédits d''envoi payé par cette transaction (type_paiement = campagne) ; NULL sinon';

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS chk_transactions_une_cible;
ALTER TABLE transactions ADD CONSTRAINT chk_transactions_une_cible
    CHECK (num_nonnulls(commande_id, boost_id, publicite_id, campagne_achat_id) = 1);

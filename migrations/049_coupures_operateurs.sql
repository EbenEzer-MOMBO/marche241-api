-- Coupure temporaire d'un opérateur mobile money après une panne du push USSD eBilling.
-- Une ligne par opérateur ; il redevient disponible dès que coupe_jusqu_a est dépassée.
CREATE TABLE IF NOT EXISTS coupures_operateurs (
  operateur         VARCHAR(30) PRIMARY KEY,
  coupe_jusqu_a     TIMESTAMPTZ NOT NULL,
  date_modification TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

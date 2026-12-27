-- Plafond de la marge plateforme sur les billets d'événement chers.
--
-- Au taux standard de 10 %, la marge d'un billet est limitée à 10 000 FCFA (prix à partir de
-- 100 000 FCFA). Une marge personnalisée (vendeurs.taux_marge > 10) n'est pas plafonnée.
--
-- commandes.marge_plafonnee : marge totale de la commande en FCFA, figée à la création quand au
--                             moins un billet atteint le plafond. NULL = la marge se calcule avec
--                             commandes.taux_marge (toutes les commandes existantes).
--
-- ⚠️ À appliquer AVANT le déploiement de l'API, d'abord sur une branche Neon, puis sur la base
--    principale avec accord explicite.

ALTER TABLE commandes
  ADD COLUMN IF NOT EXISTS marge_plafonnee INTEGER NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'commandes_marge_plafonnee_positive') THEN
    ALTER TABLE commandes
      ADD CONSTRAINT commandes_marge_plafonnee_positive CHECK (marge_plafonnee > 0);
  END IF;
END $$;

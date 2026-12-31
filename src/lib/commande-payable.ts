import { StatutCommande, StatutPaiement } from './database-types';

/**
 * Une commande annulée, remboursée ou déjà réglée (même partiellement : le paiement initialisé porte sur le
 * total) n'accepte plus de nouveau paiement complet.
 */
export function commandePayable(commande: { statut: StatutCommande; statut_paiement: StatutPaiement }): boolean {
  return (
    commande.statut !== 'annulee' &&
    commande.statut !== 'remboursee' &&
    (commande.statut_paiement === 'en_attente' || commande.statut_paiement === 'echec')
  );
}

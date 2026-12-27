# Tâches planifiées pilotées par cron-job.org

L'API lance elle-même 8 tâches (`CronService.init()`, node-cron). Pour les piloter depuis
cron-job.org, **couper d'abord les tâches internes** (`CRON_INTERNE_ACTIVE=false`, puis
redémarrer l'API), sinon chaque tâche s'exécute deux fois.

## Appel

- Méthode : `GET`, URL de base de l'API (`https://<api>`).
- Authentification : en-tête **`x-cron-key: <CRON_SECRET_KEY>`**. Éviter `?key=` : la clé finirait
  dans les journaux des serveurs.
- Réponse : `200` + `{ success: true, ... }`.
- Délai de cron-job.org : 30 s. Si la tâche dure plus longtemps, le job est marqué en échec côté
  cron-job.org mais l'API va au bout de son traitement.
- L'API ne verrouille pas les tâches : deux appels simultanés d'une même route s'exécutent en
  parallèle. Désactiver les nouvelles tentatives automatiques de cron-job.org sur les jobs qui
  appellent Meta, eBilling ou envoient des messages (`boosts/sync`, `boosts/relances`, `expirer-transactions/execute`) et ne pas rapprocher
  leurs fréquences.

## Jobs de l'API

Fuseau des jobs : `Africa/Libreville` (UTC+1). Les horaires ci-dessous sont ceux de Libreville.
Le retrait du badge « nouveau » tournait jusqu'ici à 02:00 **heure du serveur** (node-cron sans
fuseau) : 03:00 Libreville ne lui correspond que si l'hébergeur est en UTC. L'heure exacte n'a pas
d'importance (la tâche ne retire que les badges de plus de 7 jours), mais à vérifier si elle compte.

| Job | Fréquence | Route |
|---|---|---|
| Réconciliation des paiements en attente | toutes les 15 min | `/api/v1/cron/expirer-transactions/execute` |
| Annulation des commandes orphelines | toutes les 30 min | `/api/v1/cron/annuler-commandes-orphelines` |
| Statuts des publicités | toutes les heures, minute 5 | `/api/v1/cron/publicites/statuts` |
| Envois des campagnes vendeurs | toutes les minutes | `/api/v1/cron/campagnes/envois` |
| Synchronisation des boosts Meta | toutes les heures, minute 20 | `/api/v1/cron/boosts/sync` |
| Relances des boosts non finalisés | toutes les heures, minute 40 | `/api/v1/cron/boosts/relances` |
| Livraison automatique des commandes confirmées | chaque jour à 09:00 | `/api/v1/cron/livraison-auto` |
| Retrait du badge « nouveau » | chaque jour à 03:00 | `/api/v1/cron/retirer-statut-nouveau` |
| Agrégation des statistiques d'audience | chaque jour à 00:15 | `/api/v1/cron/agreger-statistiques` |
| Nettoyage des vues (> 90 jours) | chaque jour à 00:45 | `/api/v1/cron/nettoyer-vues` |
| Santé (optionnel, remplace l'auto-ping) | toutes les 10 min | `/health` (sans clé) |

L'agrégation (00:15) doit passer **avant** le nettoyage (00:45).

Les relances de boosts tournent toutes les heures, mais l'envoi n'a lieu qu'à l'heure de Libreville
réglée dans l'admin (`relance_heure_envoi`) ; les autres appels sont sans effet. Ne pas lancer deux fois
la route dans la même heure : l'API ne verrouille pas la tâche (un doublon est toutefois évité par le
garde-fou « un message par boutique et par intervalle »).

La livraison automatique prévient le vendeur par e-mail (et push) 2 fois, à J+7 puis J+9 après la
confirmation, puis passe la commande « confirmée » en « livrée » à J+10 (WhatsApp au client, push au
vendeur). Un seul appel par jour suffit ; le rappel 1 et le rappel 2 ne partent jamais deux fois
(compteur `commandes.rappels_livraison_auto`), et chaque étape (rappel 1, rappel 2, livraison) est
espacée d'au moins 20 h de la précédente : une commande déjà ancienne à la mise en service du cron
reçoit un rappel par jour, et un cron interrompu ne livre jamais sans préavis. `?simulation=1` liste ce qui serait fait sans rien
envoyer ni modifier. Réglages : `LIVRAISON_AUTO_JOURS` (défaut 10, minimum 3) et
`LIVRAISON_AUTO_ACTIVE=false` pour tout couper. Non incluse dans `/api/v1/cron/tasks`.

Si cron-job.org garde le serveur éveillé via `/health`, mettre `MONITOR_AUTOPING_ACTIVE=false`.

`/api/v1/cron/tasks` regroupe 5 tâches en un appel (retrait « nouveau », agrégation, nettoyage,
commandes orphelines, réconciliation). Ne pas l'utiliser en plus des jobs ci-dessus.
`/api/v1/cron/nettoyer-vues-mois` fait la même chose que `nettoyer-vues` : ne pas le planifier.

## Vérifier

```bash
curl -s -H "x-cron-key: $CRON_SECRET_KEY" https://<api>/api/v1/cron/retirer-statut-nouveau
```

Au démarrage, l'API journalise `CRON_INTERNE_ACTIVE=false : tâches internes désactivées`
quand l'interrupteur est coupé.

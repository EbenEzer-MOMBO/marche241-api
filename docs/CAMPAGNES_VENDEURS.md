# Campagnes e-mail et WhatsApp des vendeurs

Outil en libre-service dans l'espace vendeur (`/admin/<boutique>/campagnes`). L'équipe valide chaque campagne avant l'envoi et gère crédits et réglages dans le back-office (`/campagnes-vendeurs`).

## Cycle

`brouillon` → `en_validation` (destinataires figés, crédits débités) → `en_cours` → `terminee`.
Sorties : `refusee` (crédits rendus, campagne modifiable) et `annulee`. Un message en échec, désinscrit ou annulé est recrédité.

## Accès et crédits

- `ouvert_a_tous=false` : seules les boutiques ayant déjà reçu des crédits ont accès (essai offert par l'équipe).
- Le solde est la somme de `campagne_mouvements` ; un crédit = un message.
- Packs payés par eBilling (`transactions.campagne_achat_id`, `type_paiement='campagne'`), crédités par la vérification du paiement, ou par la file d'envoi si ce crédit a été manqué.

## Destinataires

Acheteurs (commandes payées) et contacts importés par le vendeur, qui atteste du consentement. Sont exclus : les désinscrits e-mail de la boutique (`campagne_desinscriptions`) et les « STOP » WhatsApp (`whatsapp_subscribers.status='inactive'`, communs à toute la plateforme).

## Envoi

Chaque minute, de 8 h à 20 h (Libreville), dans la limite des plafonds glissants sur 24 h `email_max_par_jour` et `whatsapp_max_par_jour`. `kill_switch` suspend tout, y compris le lot en cours et les e-mails de test (5 par vendeur et par jour, comptés dans le plafond). Les campagnes en cours se partagent chaque lot à tour de rôle. Une panne (Resend, Meta, quota, modèle suspendu) reporte les messages ; seul un refus propre au destinataire est un échec. Une boutique qui n'est plus active n'envoie plus.
Le plafond e-mail est de 50 par défaut, car l'offre gratuite de Resend s'arrête à 100 e-mails par jour, codes de connexion compris. L'augmenter seulement après passage à une offre payante.

Variables facultatives : `RESEND_API_KEY_CAMPAGNES` et `MAIL_FROM_CAMPAGNES` pour isoler la réputation d'envoi des campagnes (sous-domaine dédié).

## Modèle WhatsApp à faire approuver

Nom `campagne_boutique`, langue `fr`, catégorie Marketing. Activer ensuite `whatsapp_actif`.

> Bonjour, un message de {{1}}, boutique présente sur Marché 241 :
>
> {{2}}
>
> Pour ne plus recevoir ces messages, répondez STOP.

Bouton lien « Voir » : `https://marche241.ga/{{1}}`.

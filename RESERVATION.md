# Réservation en ligne avec acompte

Les clientes réservent sur `reserver.html` : elles choisissent leurs prestations, un jour et une heure, laissent leurs coordonnées, puis paient un acompte (30 % par défaut) par carte.

La carte est seulement **bloquée**. Sara voit la demande dans l'Agenda de l'app (« Demandes en ligne ») :

- **Accepter** : l'acompte est débité, le rendez-vous et la fiche cliente sont créés, et un SMS de confirmation est prêt à envoyer.
- **Refuser** : la carte est libérée, rien n'est prélevé, et un SMS d'excuse est prêt à envoyer.

Sara doit répondre dans les 6 jours : au-delà de 7 jours, Stripe libère la carte tout seul. Le jour du rendez-vous, l'acompte est déduit automatiquement dans l'écran Prestation.

Les horaires, le délai minimum, la durée de réservation à l'avance et les conditions se règlent dans l'onglet Tarifs, section « Réservation en ligne ». On y trouve aussi le lien à partager (Instagram, WhatsApp).

## Mode essai

Tant que `booking-config.js` est en `mode: 'demo'`, tout reste sur le téléphone, sans paiement. C'est pratique pour essayer : ouvrez `reserver.html`, faites une demande, puis ouvrez l'app : la demande apparaît dans l'Agenda.

## Mise en service (une seule fois)

Coût : Supabase gratuit. Stripe ne prend rien par mois, seulement une commission sur chaque acompte débité (environ 1,5 % + 0,25 € pour une carte européenne). Rien n'est prélevé sur une demande refusée.

### 1. Stripe (le paiement)

1. Créer un compte sur stripe.com. Pays : **France** (La Réunion est acceptée ainsi). Il faut le SIRET, un IBAN et une pièce d'identité.
2. Rester en **mode test** pour commencer (interrupteur en haut à droite).
3. Développeurs > Clés API : noter la **clé secrète** `sk_test_…`. Elle ne doit jamais être publiée ni envoyée par message.

### 2. Supabase (la base de données)

1. Créer un compte sur supabase.com, puis un projet (offre gratuite, région Europe).
2. **SQL Editor** > New query : coller tout le fichier `supabase/schema.sql`, puis Run.
3. **Authentication** > Sign In / Providers : désactiver « Allow new users to sign up ». C'est important, car sinon n'importe qui pourrait créer un compte et lire les demandes.
4. **Authentication** > Users > Add user : l'e-mail et le mot de passe de Sara, avec « Auto confirm » coché.
5. **Edge Functions** > Deploy a new function > Via editor, trois fois, en copiant chaque fichier `index.ts` :
   - `booking-checkout` (fichier `supabase/functions/booking-checkout/index.ts`) : dans ses réglages, **désactiver** « Verify JWT ».
   - `stripe-webhook` (fichier `supabase/functions/stripe-webhook/index.ts`) : **désactiver** « Verify JWT ».
   - `booking-decide` (fichier `supabase/functions/booking-decide/index.ts`) : laisser « Verify JWT » activé.
6. **Edge Functions** > Secrets : ajouter
   - `STRIPE_SECRET_KEY` = la clé `sk_test_…`
   - `SITE_URL` = l'adresse de l'app, par exemple `https://fredericpx.github.io/l-atelier-by-s/`

### 3. Relier Stripe à Supabase

1. Stripe > Développeurs > Webhooks > Ajouter une destination : adresse `https://VOTRE-PROJET.supabase.co/functions/v1/stripe-webhook`.
2. Événements : `checkout.session.completed`, `checkout.session.expired`, `payment_intent.canceled`.
3. Copier la clé de signature `whsec_…` et l'ajouter dans les Secrets Supabase sous le nom `STRIPE_WEBHOOK_SECRET`.

### 4. Brancher l'app

Dans Supabase > Project Settings > API : copier la **Project URL** et la clé **publishable / anon** (clé publique, sans danger). Les mettre dans `booking-config.js` :

```js
window.ATELIER_BOOKING = {
  mode: 'supabase',
  supabaseUrl: 'https://VOTRE-PROJET.supabase.co',
  supabaseKey: 'la clé publishable / anon'
};
```

Puis, dans l'app de Sara : Tarifs > Réservation en ligne > se connecter. La page de réservation se met à jour toute seule à chaque changement de tarif ou de rendez-vous.

### 5. Tester puis passer en réel

Faire une réservation avec la carte de test `4242 4242 4242 4242` (date future, n'importe quel code), l'accepter dans l'app, vérifier le paiement dans Stripe. Ensuite, remplacer `sk_test_…` par la clé `sk_live_…` et refaire le webhook en mode réel.

## Bon à savoir

- Le projet Supabase gratuit se met en pause après 7 jours sans aucune activité. Il suffit que Sara ouvre l'app ou qu'une cliente réserve pour qu'il reste actif.
- Le prix et l'acompte sont recalculés sur le serveur à partir des tarifs publiés : une cliente ne peut pas modifier le montant.
- Les clientes ne voient que les créneaux libres, jamais les noms ni les numéros des autres.

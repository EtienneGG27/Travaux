# Batimatch (v0.2, démo)

Plateforme de mise en relation entre particuliers qui ont des travaux et artisans du bâtiment.
Le particulier dépose son projet gratuitement ; l'artisan consulte les projets gratuitement et paie en crédits pour débloquer les coordonnées du client.

**Paiements simulés par défaut (aucune carte débitée).** Stripe en mode test s'active avec une clé `sk_test_…`.

## Lancer
Node.js 22.13 ou plus récent.

    npm install
    npm start          # http://localhost:3000
    npm test           # 16 tests automatisés
    npm run backup     # sauvegarde de la base (garde les 14 dernières)
    npm run reset      # base de démonstration neuve

Avec Docker : `docker build -t batimatch . && docker run -p 3000:3000 -v batimatch:/data -e SESSION_SECRET=… batimatch`.
Variables : voir `.env.example`.

## Comptes de démonstration (mot de passe : demo1234)
- Particulier : client@batimatch.test (et karim@…, sophie@…)
- Artisans : artisan@batimatch.test, lea@batimatch.test, yanis@batimatch.test
- Admin : admin@batimatch.test

En mode démo, les codes SMS et liens d'e-mail s'affichent à l'écran ; tous les envois sont visibles dans Admin › Envois.
Carte de test : 4242 4242 4242 4242 (acceptée), 4000 0000 0000 0002 (refusée).

## Organisation du code
- `app.js` : application Express (sécurité, sessions, CSRF, mesure d'audience) ; `server.js` : démarrage.
- `db.js` : schéma SQLite, migrations, données de démonstration.
- `lib/` : règles métier (prix, crédits, notifications, SMS, SIRET, géographie, modération, paiement, envois de fichiers).
- `routes/` : public, auth, project, client, artisan, shared (messages, devis, chantier), admin, webhook Stripe.
- `views/` : pages EJS ; `public/` : CSS, JS, PWA (manifest, service worker, icônes).
- `test/` : tests (node:test) ; `.github/workflows/ci.yml` : intégration continue.

## Branchements à faire pour la production
- Envoi réel d'e-mails et SMS : remplacer `sendEmail` / `sendSms` dans `lib/notify.js` (ex. Brevo, Twilio).
- Stripe : `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, webhook sur `/stripe/webhook`.
- Pages légales : compléter les passages surlignés et faire relire.


## Crédits
- Photos : [Unsplash](https://unsplash.com/license), liste et auteurs sur la page `/credits-photos` (fichier `lib/photos.js`). Elles sont chargées depuis le CDN d'Unsplash.
- Icônes : [Lucide](https://lucide.dev) (ISC), intégrées dans `lib/icons.js`.
- Polices : Archivo et IBM Plex Mono (SIL Open Font License), dans `public/fonts/`.

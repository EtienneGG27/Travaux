# Batimatch (v0.4, démo)

Plateforme de mise en relation entre particuliers qui ont des travaux et artisans du bâtiment.
Le particulier dépose son projet gratuitement ; l'artisan consulte les projets gratuitement et paie en crédits pour débloquer les coordonnées du client.

**Paiements simulés par défaut (aucune carte débitée).** Stripe en mode test s'active avec une clé `sk_test_…`.

## Lancer
Node.js 22.13 ou plus récent.

    npm install
    npm start          # http://localhost:3000
    npm test           # 26 tests automatisés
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
- `lib/` : règles métier (prix, crédits, notifications, SMS, SIRET, géographie, modération, paiement, envois de fichiers) ; v0.4 : `trust.js` (justificatifs), `ai.js` (IA + moteur de règles), `referentiel.js` (prix de référence), `pro.js` et `facturx.js` (devis, factures), `settings.js`.
- `routes/` : public, auth, project, client, artisan, shared (messages, devis, chantier), admin, webhook Stripe ; v0.4 : trust, ai, pro.
- `views/` : pages EJS ; `public/` : CSS, JS, PWA (manifest, service worker, icônes).
- `test/` : tests (node:test) ; `.github/workflows/ci.yml` : intégration continue.

## Branchements à faire pour la production
- Envoi réel d'e-mails et SMS : remplacer `sendEmail` / `sendSms` dans `lib/notify.js` (ex. Brevo, Twilio).
- Stripe : `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, webhook sur `/stripe/webhook`.
- Pages légales : compléter les passages surlignés et faire relire.
- IA : `ANTHROPIC_API_KEY` (modèle `claude-opus-5-5` par défaut, `AI_MODEL` pour changer). Sans clé, tout marche avec le moteur de règles (référentiel de prix, modèles de réponse). Le repli automatique de modèle (`fallbacks: "default"`) est activé en cas de refus. Interrupteur dans Admin › Tarifs & IA.
- URSSAF : `URSSAF_CLIENT_ID` / `URSSAF_CLIENT_SECRET` pour l'API de vérification des attestations de vigilance (accès à demander à l'URSSAF ; `URSSAF_TOKEN_URL` et `URSSAF_API_BASE` réglables). Sans accès : contrôle manuel par l'équipe via le service en ligne de l'URSSAF.
- Courriels entrants des artisans : faire pointer le service de réception (Brevo Inbound, Mailgun Routes…) vers `POST /api/inbound/<alias>` avec l'en-tête `x-inbound-secret` = `INBOUND_SECRET`.
- Facturation électronique : les factures sont produites avec le XML Factur-X (CII, EN 16931) ; la transmission passe par une plateforme agréée, à choisir puis brancher.

## Nouveautés v0.4
- Dossier de confiance artisan en 4 étapes (`/artisan/dossier`) : entreprise (INSEE), Kbis, décennale, RC Pro, URSSAF, certifications, photos de réalisations (avant/après). Contrôles automatiques, file de vérification `/admin/verifications`, relances avant expiration, badge « Dossier vérifié ».
- Particuliers : demande guidée (métier › prestation › questions), estimateur `/estimer`, plan 2D `/outils/plan`, analyse d'un devis reçu (`/devis/:id/analyse`).
- Tarification des contacts « selon l'ampleur » (estimation × % → jetons, plancher/plafond) avec simulateur, au choix dans `/admin/tarification`.
- Atelier pro `/pro` : bibliothèque de prix, clients, devis signables en ligne par lien (relance auto à 7 jours), factures d'acompte et de solde + Factur-X, boîte de courriels avec tri et réponses automatiques.
- Acquisition : sources (utm, site d'origine) enregistrées sur les visites, comptes et projets ; tableau `/admin/acquisition` et générateur de liens de campagne ; boutons de partage après le dépôt.


## Crédits
- Photos : [Unsplash](https://unsplash.com/license), liste et auteurs sur la page `/credits-photos` (fichier `lib/photos.js`). Elles sont chargées depuis le CDN d'Unsplash.
- Icônes : [Lucide](https://lucide.dev) (ISC), intégrées dans `lib/icons.js`.
- Polices : Archivo et IBM Plex Mono (SIL Open Font License), dans `public/fonts/`.

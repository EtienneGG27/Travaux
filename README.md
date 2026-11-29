# Batimatch (démo)

Plateforme de mise en relation entre particuliers qui ont des travaux et artisans du bâtiment.
Le particulier dépose son projet gratuitement ; l'artisan consulte les projets gratuitement et paie en crédits pour débloquer les coordonnées du client (4 artisans maximum par projet).

**Paiements simulés (mode test) : aucune carte n'est débitée.**

## Lancer
Node.js 22.13 ou plus récent.

    npm install
    npm start          # http://localhost:3000
    npm run reset      # repart d'une base de démonstration neuve

## Comptes de démonstration (mot de passe : demo1234)
- Particulier : client@batimatch.test
- Artisan : artisan@batimatch.test (34 crédits)
- Admin : admin@batimatch.test

Carte de test acceptée : 4242 4242 4242 4242 · refusée : 4000 0000 0000 0002.

## Fonctionnalités
- Dépôt de projet en 4 à 5 écrans (mobile d'abord) : tuiles de métiers, aide à la rédaction, budget et délai en un geste, ville déduite du code postal, compte créé à la fin, brouillon conservé si on quitte la page.
- Espace particulier : suivi des artisans qui ont pris le projet (1 à 4), appel en un clic, avis et notes, clôture du projet.
- Espace artisan : projets filtrés par métiers et départements, coordonnées masquées, prix du contact selon le budget (+1 si urgent), places restantes, déblocage atomique, mini-CRM (statut + note), crédits et historique, paiement de test, profil public avec avis.
- Administration : indicateurs, projets, artisans, transactions, crédits manuels (geste commercial).
- Sécurité de base : mots de passe hachés (bcrypt), sessions httpOnly, jeton CSRF, requêtes SQL paramétrées.

## Pile
Express 5, EJS, SQLite intégré à Node (`node:sqlite`), CSS et JS sans framework. Aucun service externe requis (sauf l'API publique geo.api.gouv.fr pour la ville, facultative).

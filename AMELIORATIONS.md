# Les 24 améliorations : état

✅ fait et testé · 🟡 fait, à brancher sur un service externe pour la production · ⏸️ non fait (raison indiquée)

## Indispensable avant la mise en ligne
1. 🟡 **Paiement Stripe** (Checkout + webhook, idempotent) prêt, activé par une clé ; sinon paiement simulé. ✅ Factures numérotées avec TVA 20 %, imprimables en PDF. ✅ Mentions légales, CGU, CGV artisans, confidentialité, cookies (modèles à compléter et faire relire).
2. ✅ **Vérification des artisans** : clé de contrôle du SIRET, contrôle INSEE via l'API publique Recherche d'entreprises (sans clé), dépôt de l'attestation décennale et du RGE, validation par l'admin, badges publics.
3. 🟡 **Code SMS** obligatoire avant la publication d'un projet (6 chiffres, 10 min, 5 essais). Les SMS sont simulés tant qu'aucun fournisseur n'est branché.
4. 🟡 **Notifications** dans l'application (cloche + notification du navigateur), e-mail et SMS (simulés, visibles dans Admin › Envois), préférences par artisan.
5. ✅ Mot de passe oublié, verrouillage après 5 erreurs, limite par adresse IP, nouvelle session à la connexion, en-têtes de sécurité. ✅ Sauvegardes (`npm run backup`) et Dockerfile. ⏸️ **PostgreSQL non fait** : SQLite suffit largement au démarrage ; la migration se fera au moment de choisir l'hébergeur.

## Pour les artisans
6. ✅ **Remboursement** des contacts signalés sous 72 h : automatique si le motif est vérifiable ou si l'artisan signale peu, sinon examen par l'admin. La place libérée est remise en vente.
7. ✅ **Alertes par rayon en km** autour de l'entreprise (+ départements), tri « les plus proches ».
8. ✅ **Exclusivité** : 3× le prix, réservé au premier artisan.
9. ✅ **Abonnement Pro** : 49 € HT/mois, 20 crédits, -15 % sur chaque contact, résiliable.
10. ✅ **Devis en ligne** (lignes, TVA 5,5/10/20 %, acompte) et **signature électronique simple** (tracé, nom, horodatage, IP, empreinte SHA-256). Ce n'est pas une signature qualifiée eIDAS.
11. 🟡 **Application installable (PWA)** avec mode hors ligne et notifications du navigateur quand l'appli est ouverte. ⏸️ Les notifications push (appli fermée) demandent un site en HTTPS et des clés VAPID : à faire au déploiement.
12. ✅ **Statistiques** : taux de transformation, chiffre d'affaires signé, retour sur investissement, par métier et par mois.

## Pour les particuliers
13. ✅ **Photos** (5 maximum, aperçu et suppression avant envoi).
14. ✅ **Estimation de prix** affichée pendant le dépôt + page « Prix des travaux » (fourchettes indicatives à affiner).
15. ✅ **Messagerie intégrée** par mise en relation. ⏸️ Numéro de téléphone relais non fait (nécessite un opérateur de téléphonie payant).
16. ✅ **Guide des aides** (MaPrimeRénov', CEE, éco-PTZ, TVA réduite) avec test d'éligibilité simple et renvoi vers France Rénov'.
17. ✅ **Comparateur de devis** côte à côte (prix, notes, garanties, délais, postes).
18. ✅ **Suivi de chantier** : étapes, échéancier d'acompte et de solde (déclaré par le client, confirmé par l'artisan), réception avec réserves.

## Pour la plateforme
19. ✅ **Annuaire public** par métier et département, sitemap.xml, robots.txt, balises de description, données structurées schema.org.
20. ✅ **Modération** : coordonnées ou mots interdits dans l'annonce, doublons, téléphone partagé entre comptes ; avis signalables et masquables ; suspension de comptes.
21. ✅ **Prix dynamique** : -20 % s'il y a peu d'artisans sur la zone, +20 % s'il y en a beaucoup.
22. ✅ **Parrainage** (code et lien de partage) et **fidélité** (3 crédits tous les 50 dépensés).
23. ✅ **Mesure d'audience interne** sans cookie tiers : visiteurs, pages vues, entonnoir du formulaire étape par étape.
24. ✅ **16 tests automatisés** et intégration continue GitHub Actions (tests + audit de sécurité des dépendances).

---

# v3 · Refonte de l'interface « atelier »

## Ce qui a été fait
1. **Nouvelle identité visuelle** : papier chaud, encre, vert sapin et terre cuite ; typographie Archivo (titres élargis) et IBM Plex Mono (étiquettes techniques), hébergées sur le site (aucun appel à Google Fonts).
2. **Icônes dessinées** (Lucide) à la place de tous les émojis, dans toutes les pages.
3. **Vraies photos** de métiers et de réalisations (16 photos Unsplash, licence gratuite), créditées sur `/credits-photos`.
4. **Accueil refait** : accroche manuscrite animée, collage photo avec effet de zoom lent, tampon « 0 € », carte « devis signé », bandeau défilant des métiers, tuiles photo par métier avec le nombre de projets en cours, étapes numérotées, chiffres clés animés, avis, guides illustrés, bandeau artisans photo.
5. **Effets** : apparitions au défilement, parallaxe légère, survols (zoom photo, flèches), en-tête qui se détache, barres de stats animées. Tout est coupé si le visiteur a demandé « réduire les animations ».
6. **Pages avec bandeau photo** : comment ça marche (avec FAQ enrichie), tarifs, prix des travaux, aides, annuaire, pages métier par département.
7. **Connexion et inscription artisan** en écran partagé avec photo.
8. **Profil artisan public** avec photo de couverture, monogramme et badges.
9. **Fil des projets (artisan) et tableau de bord (client)** : vignette photo par projet (la photo du client si elle existe, sinon celle du métier).
10. **Fiche projet** avec photo de couverture.
11. **En-tête mobile** allégé (plus de débordement horizontal), déconnexion en icône.
12. **Pied de page** sombre avec grand logotype.
13. Deux avis de démonstration supplémentaires pour remplir la section avis.

## Propositions pour la suite
- **Vos propres photos** : remplacer les photos Unsplash par des photos de vrais chantiers des artisans inscrits (plus crédible, et unique).
- **Galerie de réalisations** sur le profil artisan (avant / après avec curseur).
- **Logo** dessiné par un graphiste, et déclinaison pour les réseaux sociaux.
- **Pages métier par ville** (« plombier à Montreuil ») avec photos et prix locaux, pour le référencement.
- **Simulateur de budget** visuel sur la page d'accueil (surface, gamme, résultat animé).
- **Carte des artisans** autour de chez soi (Leaflet + OpenStreetMap).
- **Vidéo courte** en tête de page (artisan au travail), chargée seulement sur Wi-Fi.
- **Mode sombre** pour l'espace artisan, souvent consulté le soir.
- **Avis avec photos** du chantier terminé.
- **Témoignages réels** à la place de la citation illustrative de la page de connexion.

# v0.4 · Confiance, IA, outils pro, acquisition

| Demande | État |
|---|---|
| Parcours d'inscription artisan (entreprise, Kbis, certifications, décennale, réalisations) | Fait : dossier en 4 étapes `/artisan/dossier`, données INSEE automatiques, jauge de complétude, badge « Dossier vérifié » |
| Vérifier décennale et URSSAF quand c'est possible | URSSAF : API officielle branchée (accès à demander), sinon contrôle manuel guidé. Décennale : pas de registre public, contrôle des mentions + appel à l'assureur depuis la file `/admin/verifications`. RGE : annuaire ADEME. Relances J-30 / J-7 et expiration automatique. Solvabilité : non incluse, comme demandé |
| Photos de chantiers précédents | Fait : galerie de réalisations avec avant/après sur le profil public |
| Choisir un métier puis décrire les travaux | Fait : métier › prestation › questions ciblées › description (aide à la rédaction) |
| IA pour les particuliers (références, ordres de grandeur, maquettes) | Fait : estimateur `/estimer`, estimation jointe aux projets, plan 2D avec proposition d'aménagement `/outils/plan` |
| Aide à l'évaluation des devis | Fait en bêta : `/devis/:id/analyse` (prix vs référentiel, acompte, TVA, garanties) |
| Tarification selon l'ampleur (estimation IA → % → jetons) | Fait, désactivé par défaut : interrupteur et simulateur dans `/admin/tarification` |
| Outils pros : devis, facturation électronique, courriels, réponses auto, envoi/réception automatisés | Fait : Atelier pro `/pro`. Transmission des factures : à brancher sur une plateforme agréée. Réception des courriels : à brancher sur un service de réception |
| Attirer les particuliers (Facebook, Instagram, TikTok, pub, bouche-à-oreille) | Suivi des sources et liens de campagne `/admin/acquisition`, boutons de partage, encart estimateur ; plan de lancement dans un document à part |

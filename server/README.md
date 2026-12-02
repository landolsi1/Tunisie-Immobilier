# Serveur de démonstration

Requiert Node.js 24. Depuis la racine du dépôt, lancer `node server/index.mjs`, puis ouvrir `http://127.0.0.1:3000`. La base SQLite persiste dans `server/tunisie.sqlite` par défaut. `DB_PATH`, `PORT` et `HOST` permettent de changer le chemin de base ou l’adresse d’écoute. Pour la suite d’intégration, exécuter `node --test server/integration.test.mjs`.

Les rôles de démonstration utilisent les jetons Bearer `dev-particulier`, `dev-pro`, `dev-admin` et `dev-revoque`. L’organisation active est `org_demo`. Les fiches de démonstration `l_terrain`, `l_agricole`, `l_hotes` utilisent respectivement `c_tunis`, `c_testour` et `c_hammamet`. Le simulateur valide le code fixe `123456` et n’envoie aucun SMS.

Cette tranche utilise SQLite et des identités fictives embarquées. La photo de couverture est stockée dans SQLite avec un plafond de 2 Mio. Le schéma PostgreSQL, le stockage média de production et l’authentification de production restent des chantiers distincts. La recherche parcourt les annonces SQLite en mémoire pour ces volumes de démonstration.

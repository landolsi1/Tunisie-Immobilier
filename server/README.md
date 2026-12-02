# Serveur de démonstration

Requiert Node.js 24. Depuis la racine du dépôt, lancer `node server/index.mjs`, puis ouvrir `http://127.0.0.1:3000`. La base SQLite persiste dans `server/tunisie.sqlite` par défaut. `DB_PATH`, `PORT` et `HOST` permettent de changer le chemin de base ou l’adresse d’écoute. Pour la suite d’intégration, exécuter `node --test server/integration.test.mjs`.

Les rôles de démonstration utilisent les jetons Bearer `dev-particulier`, `dev-pro`, `dev-admin` et `dev-revoque`. L’organisation active est `org_demo`. Les fiches de démonstration `l_terrain`, `l_agricole`, `l_hotes` utilisent respectivement `c_tunis`, `c_testour` et `c_hammamet`. Le simulateur valide le code fixe `123456` et n’envoie aucun SMS.

Cette tranche utilise SQLite et des identités fictives embarquées. La photo de couverture est stockée dans SQLite avec un plafond de 2 Mio. Le schéma PostgreSQL, le stockage média de production et l’authentification de production restent des chantiers distincts. La recherche parcourt les annonces SQLite en mémoire pour ces volumes de démonstration.

## Comptes web de recette

Pour vérifier les accès avec des comptes individuels, utilise une base SQLite distincte de celle de démonstration. La CLI ajoute les comptes à cette base à partir d’un mot de passe reçu sur l’entrée standard. Les mots de passe doivent comporter au moins 12 caractères.

```sh
export DB_PATH=/chemin/vers/tunisie-comptes.sqlite
node server/account-cli.mjs create auteur@example.test < /chemin/vers/mot-de-passe-auteur
node server/account-cli.mjs create admin@example.test --admin < /chemin/vers/mot-de-passe-admin
node server/account-cli.mjs join auteur@example.test org_recette
WEB_ACCOUNTS=1 node server/index.mjs
```

Ouvre `http://127.0.0.1:3000`. L’espace professionnel est accessible aux comptes avec une adhésion active. Pour révoquer cette adhésion, utilise `node server/account-cli.mjs revoke auteur@example.test`. La révocation prend effet pour les sessions déjà ouvertes.

`WEB_ORIGIN` désigne l’origine du navigateur autorisée à écrire sur l’API. Sa valeur par défaut est `http://127.0.0.1:3000`. Pour une autre adresse ou un autre port local, indique l’origine exacte. Hors de la boucle locale, l’origine doit utiliser HTTPS et les cookies portent l’attribut `Secure`.

Le mode comptes est prévu pour la recette. Le simulateur SMS est désactivé par défaut dans ce mode. Pour tester localement le dépôt avec le code fictif, démarre le serveur avec `WEB_ACCOUNTS=1 SMS_SIMULATOR=1`. La vérification d’adresse courriel et la récupération de compte restent à intégrer avant une ouverture au public.

## Sauvegarde et restauration de la recette SQLite

La commande crée une copie cohérente, y compris si le serveur est actif. Elle vérifie l’intégrité de la copie et exige un nouveau chemin, dans un répertoire existant sur un système de fichiers qui prend en charge les liens physiques.

```sh
node server/backup-db.mjs chemin/vers/tunisie.sqlite sauvegardes/tunisie.sqlite
node server/backup-db.mjs sauvegardes/tunisie.sqlite restauration/tunisie.sqlite
DB_PATH=restauration/tunisie.sqlite node server/index.mjs
```

Démarre la copie restaurée avec les mêmes paramètres de mode que la source. Les sauvegardes contiennent les annonces, les photos et les données de compte éventuelles. Conserve-les dans un emplacement privé.

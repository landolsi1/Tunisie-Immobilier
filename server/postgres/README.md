# Reprise SQLite vers PostgreSQL

Le schéma initialise PostgreSQL avec les comptes, les adhésions, les communes, les annonces, les photos, le journal de modération et les mesures. Les index couvrent la recherche publique, les espaces auteur et professionnel, et la file de modération.

Le serveur actuel utilise SQLite. Cette procédure sert à répéter la reprise des données dans une base de recette avant de raccorder le serveur à PostgreSQL.

1. Crée une sauvegarde cohérente de la source avec `server/backup-db.mjs`.
2. Produis l’export dans un nouveau fichier et applique le schéma et l’export sur une base PostgreSQL vide.

```sh
node server/postgres/export-sqlite.mjs sauvegarde.sqlite reprise.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f server/postgres/001-initial.sql -f reprise.sql
```

3. Compare les comptes, les annonces, les photos et le journal à la source. Vérifie les propriétaires des annonces historiques avant l’ouverture de la cible. Les identifiants fictifs de l’ancien mode de démonstration sont conservés dans le journal et peuvent nécessiter une attribution à un compte individuel.

La reprise conserve les annonces publiées et remet les annonces en attente au brouillon avec une trace dans le journal. Leurs auteurs doivent vérifier à nouveau leur téléphone puis les soumettre. Les sessions, défis SMS et clés de rejeu SQLite sont écartés. L’export SQL contient des données privées et les empreintes des mots de passe. Conserve-le dans un emplacement protégé.

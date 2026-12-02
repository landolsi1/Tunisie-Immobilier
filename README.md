# Tunisie Immobilier

Plateforme d’annonces immobilières pour la Tunisie. Le parcours de démonstration couvre la recherche, la fiche avec carte communale, le dépôt avec vérification SMS et la modération.

## Démarrer le web et l’API

Avec Node.js 24 ou une version ultérieure, lancer depuis la racine du dépôt.

```sh
node server/index.mjs
```

Ouvrir http://127.0.0.1:3000. Les annonces fictives couvrent Terrain, Terrain agricole et Maison d’hôtes. Le site propose les espaces particulier, professionnel et modération. Pour déposer une annonce, utiliser un numéro fictif au format `+21600000000` et le code de test `123456`. Une annonce soumise apparaît dans la file de modération. Après approbation, elle apparaît dans la recherche publique.

La démonstration utilise SQLite et des identités fixes. Le fichier de données est créé dans `server/` par défaut. Définir `DB_PATH` pour utiliser un autre fichier et `PORT` pour changer le port. Le serveur écoute sur l’interface de boucle locale par défaut. Les identités et le code SMS sont réservés au développement local.

## Applications mobiles

- [Android](android/README.md)
- [iOS](ios/README.md)

## Documentation

- [Mandats et critères du MVP](AGENTS.md)
- [Contrat API](docs/tunisie-contrat-api.md)
- [Prototype de conception](docs/prototype-immobilier.html)

## Vérifier l’API

```sh
node --test server/integration.test.mjs
```

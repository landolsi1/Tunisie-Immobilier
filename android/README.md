# Tunisie Immobilier pour Android

Client Android natif du MVP. Il utilise l’API de démonstration disponible sur le port 3000 de l’hôte et le compte fictif « particulier ». Le client permet de chercher par catégorie et commune, de consulter une annonce, d’ouvrir sa localisation communale dans l’application cartographique de l’appareil, et de déposer une annonce avec vérification SMS simulée et photo de couverture facultative.

## Démarrage

1. Lancez l’API depuis la racine du dépôt avec `node server/index.mjs`.
2. Ouvrez ce dossier dans Android Studio avec le SDK Android 35 et JDK 17 ou 21. Avec Gradle 8.9 installé, la commande équivalente est `gradle :app:assembleDebug`.
3. Exécutez la configuration `app` dans un émulateur Android 9 ou supérieur. L’adresse `10.0.2.2` est le nom de l’hôte vu depuis l’émulateur Android Studio.

## Recette

- Sélectionnez **Terrain agricole** puis ouvrez un résultat. La fiche conserve le nom de la commune si aucune application de cartographie ne peut ouvrir le point.
- Déposez une annonce avec le téléphone fictif `00000001`. Saisissez un code erroné, puis le code de démonstration `123456`. Ajoutez une image JPEG ou PNG de 2 Mio maximum. Vérifiez la photo dans l’aperçu, puis soumettez l’annonce à la modération.
- Vérifiez que l’annonce et sa photo publique apparaissent seulement après l’approbation par un administrateur.
- Après **Enregistrer et continuer**, fermez et relancez l’application avant la soumission. **Reprendre le dépôt** recharge les détails enregistrés depuis l’API.

Dans **Mes annonces**, ouvre une annonce pour consulter son historique et les motifs de modération. Après un refus, **Corriger cette annonce** rouvre le formulaire et permet de soumettre à nouveau la même annonce.

Le jeton de démonstration, l’adresse HTTP et le code SMS sont destinés à ce parcours local.

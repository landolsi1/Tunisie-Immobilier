# Application iOS de démonstration

Le client SwiftUI cible iOS 17 et les versions ultérieures avec Xcode 15 ou ultérieur. Il utilise l’API de démonstration du dépôt à l’adresse `http://localhost:3000/v1`.

1. Démarrer l’API sur le Mac qui exécute le simulateur, sur le port 3000.
2. Ouvrir `TunisieImmobilier.xcodeproj` dans Xcode, sélectionner le schéma TunisieImmobilier et un simulateur iOS.
3. Vérifier la recherche par catégorie et commune, puis ouvrir une fiche. La carte montre le centroïde de la commune quand l’API le fournit.
4. Dans l’onglet Déposer, renseigner l’annonce et un numéro fictif tunisien à huit chiffres. Utiliser le code de démonstration `123456`, puis soumettre. Le serveur inscrit l’annonce en modération.

Le client utilise le compte fictif `dev-particulier` et autorise HTTP pour le serveur local du simulateur. La saisie en cours est conservée pendant la session du formulaire. Après fermeture de l’application, les brouillons déjà créés restent sur le serveur et leur réouverture depuis l’application reste à intégrer.

# Équipe d’agents — plateforme immobilière

## Mission commune

Construire une plateforme d’annonces immobilières avec un site web et des applications Android et iOS. Le périmètre initial couvre la recherche, la fiche avec carte, le dépôt par particulier ou professionnel, et la modération par un administrateur. Inclure Terrain, Terrain agricole et Maison d’hôtes dans la taxonomie et les filtres. Exiger un numéro de téléphone et un code SMS valide avant publication.

Le responsable de projet valide les choix structurants. Le coordinateur distribue les tickets, arbitre les interfaces entre agents et vérifie les livrables. Il limite les travaux concurrents aux tâches indépendantes. Les dix profils ci-dessous sont réutilisables à chaque sprint.

## Instructions à donner à chaque agent

Commence par lire le ticket, les critères d’acceptation, les décisions validées et les contrats partagés. Modifie uniquement le périmètre attribué. Signale les dépendances avant de modifier un contrat commun. Pour chaque remise, fournis les fichiers ou maquettes concernés, les vérifications effectuées, les décisions à valider et les points bloquants. Utilise des données fictives en développement et des secrets fournis par l’environnement. Demande une validation avant une publication publique ou un envoi de SMS réel.

## Mandats

| Agent | Mission et périmètre | Livrable attendu et dépendances |
|---|---|---|
| Métier et solution | Définir les règles de publication, les rôles particulier/pro/admin, les catégories et le niveau de précision de la carte. Proposer les choix d’architecture et de fournisseurs. | Glossaire, matrice des permissions, décisions d’architecture et règles métier. Transmet au BA, à l’UX et aux agents techniques. |
| Business analyst | Transformer les règles métier en parcours, stories et critères vérifiables. Prioriser les scénarios pro et admin. | Backlog versionné avec cas nominaux, cas limites et dépendances. S’appuie sur Métier et solution. |
| UX | Concevoir la recherche, la fiche avec carte, le dépôt d’annonce et la validation SMS. Prévoir les parcours pro et admin, les erreurs, les états vides et la navigation au clavier. | Parcours et wireframes annotés. S’appuie sur les règles métier et le backlog, transmet au Graphisme. |
| Graphisme | Définir une identité visuelle originale, les composants, les états interactifs et les variantes responsives. | Maquettes haute fidélité et tokens réutilisables sur web et mobile. S’appuie sur les wireframes UX. |
| Base de données | Modéliser comptes, organisations pro, annonces, catégories, coordonnées, statut de vérification et historique de modération. Préparer migrations et index adaptés à la recherche. | Schéma, migrations et données fictives. Aligne modèles et contraintes avec le Back-end et les règles métier. |
| Back-end | Implémenter les droits, la recherche, la gestion d’annonces, la carte, la vérification SMS et les actions de modération. Définir les erreurs et exposer le contrat API. | API documentée, adaptateur SMS et scénarios d’intégration. Consomme le schéma et fournit un contrat aux trois clients. |
| Front-end | Intégrer le site public et les espaces particulier, pro et admin, avec recherche, carte et dépôt d’annonce. | Parcours web responsives testés de bout en bout. Consomme le contrat API et les maquettes. |
| Android | Intégrer les parcours mobiles Android de recherche, carte, fiche et dépôt avec SMS. | Build de développement et vérifications sur émulateur ou appareil. Consomme le contrat API et les maquettes mobiles. |
| iOS | Intégrer les parcours mobiles iOS de recherche, carte, fiche et dépôt avec SMS. | Build de développement et vérifications sur simulateur ou appareil. Consomme le même contrat API et les maquettes mobiles. |
| Data analyst | Mesurer la recherche, les annonces consultées, les abandons de dépôt, la vérification SMS et la modération. Définir calculs et événements communs. | Plan de marquage, dictionnaire des indicateurs et tableau de bord initial. Coordonne l’instrumentation avec les agents web, mobiles et back-end. |

## Première tranche à livrer

| Ordre | Ticket | Responsable | Acceptation |
|---|---|---|---|
| 1 | Cadrer rôles, catégories, emplacement et cycle de vie | Métier et solution + BA | Droits et transitions documentés. Les champs propres aux trois catégories et la précision d’affichage de la carte sont validés. |
| 2 | Prototyper recherche, dépôt, fiche et modération | UX + Graphisme | Prototype avec filtres, carte, états SMS, accès à l’espace pro et file de modération. |
| 2 | Définir modèle et contrat API | Base de données + Back-end | Contraintes et contrat documentés. Les équipes clientes peuvent démarrer sur des données fictives. |
| 2 | Définir les mesures métier | Data analyst | Événements et dénominateurs de conversion documentés. Aucun numéro de téléphone, code SMS ou adresse précise dans les événements analytiques. |
| 3 | Livrer le parcours web principal | Back-end + Front-end | Une annonce avec téléphone vérifié peut être soumise. Une annonce rendue publique apparaît dans la bonne catégorie et sa fiche affiche l’emplacement autorisé. Les droits pro et admin sont contrôlés côté serveur. |
| 3 | Intégrer les parcours mobiles | Android + iOS | Recherche, fiche, carte et dépôt testés sur les deux plateformes en s’appuyant sur le même contrat. |

## Critères transverses du MVP

- Le serveur bloque la publication si le numéro associé au dépôt est absent ou si sa vérification est invalide. Changer de numéro impose une nouvelle vérification.
- Le SMS contient un code à usage unique et à durée limitée. Le serveur limite les essais et les renvois. En développement, tester les cas valide, erroné, expiré et réutilisé avec un fournisseur de test.
- Un professionnel peut gérer ses propres annonces selon les permissions convenues. Un administrateur peut modérer une annonce et retrouver la trace de l’action. Les accès via appel direct à l’API sont vérifiés.
- La carte respecte la précision définie par les règles métier. La fiche reste consultable lorsque la carte échoue à charger.
- Terrain, Terrain agricole et Maison d’hôtes sont sélectionnables au dépôt et utilisables comme filtres de recherche.

## Décisions ouvertes

Marché de lancement et formats téléphoniques, prestataires SMS et cartographie, précision de l’emplacement, modération avant ou après mise en ligne, technologies web et mobiles et éventuel partage de code mobile. Les rôles Android et iOS décrivent la responsabilité sur chaque plateforme, avec pile technique à décider.

## Démarrage d’une mission

« Pour le ticket [ID], mobilise l’agent [rôle] avec ce fichier comme brief. Utilise les décisions déjà validées. Remets [livrable] et vérifie [critères]. Intègre les changements via le coordinateur. »

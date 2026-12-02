# Contrat API · Tunisie Immobilier

Version 0.1, proposition pour intégration web, Android et iOS. Exemples fictifs destinés aux clients simulés. Les chemins commencent par `/v1`. Échanges JSON UTF-8. Identifiants opaques, dates UTC ISO 8601, prix en millimes TND sous forme d’entier, surfaces en m² après conversion côté serveur. Les paramètres et corps inconnus sont rejetés avec `422`.

## Accès et routes

| Méthode et route | Accès | Comportement |
|---|---|---|
| `GET /communes?q=` | Public | Référentiel paginé avec `id`, `name`, `governorate`. |
| `GET /listings` | Public | Annonces publiées. Filtres `category`, `communeId`, `minPriceMillimes`, `maxPriceMillimes`, `minAreaM2`, `maxAreaM2`, `irrigation`, `minGuestCapacity`. Filtres spécifiques combinés avec leur catégorie. |
| `GET /listings/{id}` | Public | Fiche publique, `404` si absente ou non publiée. |
| `GET /me/listings?organizationId=&status=` | Authentifié | Sans organisation, annonces personnelles. Avec organisation, annonces de celle-ci pour un membre actif. |
| `POST /me/listings` | Authentifié | Crée un brouillon avec `category` et, pour une annonce pro, `organizationId`. Retour `201` avec `Location` et `ETag`. |
| `GET /me/listings/{id}/transitions` | Titulaire ou membre pro actif | Historique paginé avec date, transition et motif éventuel. Les identifiants des intervenants sont réservés à l’audit administrateur. |
| `GET /me/listings/{id}` | Titulaire ou membre pro actif | Détail privé, état téléphonique et dernier motif de refus. Retour avec `ETag`. |
| `PATCH /me/listings/{id}` | Titulaire ou membre pro actif | Met à jour les champs métier d’un brouillon, d’une annonce refusée ou retirée. Corps JSON avec les champs modifiés. |
| `PUT /me/listings/{id}/phone` | Titulaire ou membre pro actif | Corps `{"phone":"+21600000000"}`. Un nouveau numéro enregistré invalide la preuve, annule une revue en cours ou retire l’annonce publiée. Même numéro normalisé renvoie l’état existant. |
| `POST /me/listings/{id}/sms-challenges` | Titulaire ou membre pro actif | Crée une demande de SMS pour le téléphone enregistré. Retour `202` avec `challengeId`, `expiresAt`, `resendAt` et `maskedPhone`. |
| `POST /me/listings/{id}/sms-challenges/{challengeId}/verify` | Demandeur autorisé | Corps `{"code":"123456"}`. Retour `200` avec la fiche privée actualisée. |
| `POST /me/listings/{id}/submit` | Titulaire ou membre pro actif | Valide les champs de publication, la preuve SMS du demandeur et inscrit l’annonce en modération. |
| `POST /me/listings/{id}/withdraw` | Titulaire ou membre pro actif | Retire une annonce en modération ou publiée. |
| `GET /admin/moderation-journal` | Admin | Transitions de toutes les annonces, des plus récentes aux plus anciennes, filtrables par `state` (état après l’action). Chaque entrée inclut `listingId` et le titre actuel `currentTitle`. Utiliser `nextBefore` dans le paramètre `before` pour poursuivre. |
| `GET /admin/moderation-metrics?days=7` | Admin | Stock actuel et indicateurs agrégés sur 7 ou 30 jours glissants. |
| `GET /admin/listings?status=pending` | Admin | File filtrable par `category` et triable par date de soumission avec `sort=oldest` (par défaut) ou `sort=newest`. L’identifiant départage les dates identiques. Le paramètre `q` accepte jusqu’à 160 caractères et cherche un identifiant complet ou une partie du titre, sans distinction de casse ni d’accents pour le titre. |
| `GET /admin/listings/{id}` | Admin | Brouillon soumis à modération, tel que revu, avec statut, preuve SMS résumée et `ETag`. |
| `GET /admin/listings/{id}/transitions` | Admin | Historique paginé avec acteur, date, transition et motif le cas échéant. |
| `POST /admin/listings/{id}/decisions` | Admin | Corps `{"decision":"approve"}`, `{"decision":"refuse","reason":"…"}` ou `{"decision":"withdraw","reason":"…"}`. Refus et retrait admin exigent un motif de 1 à 500 caractères après suppression des espaces aux extrémités. |

Les routes privées utilisent une session authentifiée ou un jeton Bearer. Le serveur lit l’identité depuis la session et contrôle les droits sur chaque mutation. Un identifiant d’annonce hors périmètre donne `404`. Un rôle admin manquant pour une route admin donne `403`. Les clients ne choisissent ni le propriétaire, ni l’acteur d’audit, ni l’état de publication. Les listes renvoient `{"items":[],"nextCursor":null}`, avec `limit` de 20 par défaut et 100 maximum. Recherche triée par date de publication décroissante puis identifiant décroissant. Les tris alternatifs proposés `price_asc` et `price_desc` départagent par identifiant. Un curseur est opaque et lié aux filtres et au tri.

Le suivi de la modération renvoie `days`, `from`, `asOf`, le stock actuel `pending`, les nombres de décisions `approved` et `refused`, et les délais `medianMs`, `p90Ms` et `delaySamples`. Chaque délai part de la soumission du cycle courant et se termine à l’approbation ou au refus. Le retrait et l’expiration ne comptent pas comme décisions. Les délais valent `null` en l’absence de décisions chronométrables. Le taux d’approbation se calcule en divisant les approbations par le total des approbations et des refus.

L’objet `deposit` contient deux couples `eligible` et `completed`. Pour `drafts`, le point de départ est la création du brouillon et le délai est de 7 jours jusqu’à la première soumission. Pour `sms`, le point de départ est la première demande et le délai est de 24 h jusqu’à la première vérification. La période choisie sélectionne les points de départ pendant les 7 ou 30 jours précédant la fin du délai d’observation. Les dépôts trop récents sont exclus du dénominateur. Un dépôt est compté une seule fois par indicateur, même après un renvoi, un changement de téléphone ou une nouvelle soumission. Le suivi commence à l’installation de cette version.

L’objet `search` contient `searches`, `withoutResults` et `withDetail`. Le paramètre facultatif `platform` de la route d’administration filtre uniquement cet objet et accepte `web`, `android`, `ios` et `unknown`. Les clients envoient leur plateforme avec la recherche. Les recherches antérieures à ce suivi et celles sans plateforme reconnue sont classées dans `unknown`. Le total couvre toutes les plateformes. Le paramètre facultatif `category` filtre le même objet et se combine avec `platform`. Il accepte `land`, `agricultural_land`, `guesthouse`, `unfiltered` pour les recherches sans filtre de catégorie et `unknown` pour les données antérieures à ce suivi. La catégorie est celle du filtre de recherche, même si aucune annonce ne correspond. Les clients web, Android et iOS transmettent aux recherches explicites un `searchId` hexadécimal aléatoire de 32 caractères ainsi qu’aux pages suivantes et aux fiches ouvertes depuis ses résultats. Seules les premières pages chargées avec succès sont comptées, une fois par identifiant. Une fiche publique chargée au plus 30 minutes après une recherche avec résultats compte comme une conversion, une fois par recherche. Le suivi conserve l’identifiant aléatoire, l’horodatage, la plateforme déclarée, la catégorie filtrée et les deux états agrégés. Les autres filtres et les identifiants de fiche sont absents de ces enregistrements.

Le champ `webListingViews` compte les chargements réussis des fiches publiques sur le web pour la période choisie, toutes catégories confondues. Le client transmet un `webViewId` hexadécimal aléatoire de 32 caractères par ouverture. Un même identifiant est compté une seule fois. La mesure conserve seulement cet identifiant et son horodatage pendant la fenêtre de suivi de 30 jours. Les images, les fiches privées et les réponses 404 sont exclues.

En mode comptes web de recette (`WEB_ACCOUNTS=1`), la session utilise un cookie `HttpOnly` de 8 heures. `GET /auth/session` renvoie le mode et le compte courant. `POST /auth/login` prend les champs `email` et `password`. `POST /auth/logout` révoque la session. Les modifications requièrent l’en-tête `Origin` configuré par `WEB_ORIGIN`. Les jetons de démonstration sont uniquement acceptés dans le mode de démonstration. Les adhésions professionnelles sont vérifiées à chaque demande, y compris pour les sessions déjà ouvertes.

## Représentations

Fiche publique minimale après publication d’une annonce fictive.

```json
{
  "id": "l_100",
  "category": "agricultural_land",
  "title": "Parcelle agricole",
  "description": "Exemple pour le client de démonstration.",
  "priceMillimes": 125000000,
  "attributes": {"areaM2": 15000, "farmingType": "oliveraie", "irrigation": "unknown"},
  "commune": {"id": "c_10", "name": "Testour", "governorate": "Béja"},
  "map": {"precision": "commune", "latitude": 36.55, "longitude": 9.44},
  "photos": [],
  "publishedAt": "2026-12-02T10:00:00Z"
}
```

La carte utilise exclusivement le centroïde du référentiel communal, avec `map: null` si ce référentiel ne fournit pas de coordonnées. Les réponses publiques excluent les données SMS, le téléphone de vérification, l’adresse exacte et les coordonnées propres au bien. Le client conserve la commune lisible si la carte ne charge pas.

Le détail privé ajoute `status`, `organizationId` nullable, `submittedAt` nullable, `updatedAt`, `phone` sous la forme `{"masked":"+216 •• ••• ••0","verified":true}` ainsi que `lastRefusalReason` et `returnReason`, tous deux nullables. Le premier décrit le refus en cours. Le second indique pourquoi une annonce a été retirée ou renvoyée au brouillon, par exemple `SMS_PROOF_EXPIRED`, `PHONE_CHANGED` ou le motif saisi par l’administrateur. Le booléen `verified` décrit la capacité du demandeur courant à soumettre la version courante. Sur la vue admin, `verified` indique l’état de la preuve utilisée lors de la soumission. Les brouillons acceptent les détails métier incomplets. La soumission exige catégorie, titre, description, prix positif, commune et attributs de la catégorie.

| Catégorie | Attributs requis à la soumission |
|---|---|
| `land` · Terrain | `areaM2` > 0, `usage` non vide, `buildability` parmi `yes`, `no`, `unknown`. |
| `agricultural_land` · Terrain agricole | `areaM2` > 0, `farmingType` non vide, `irrigation` parmi `yes`, `no`, `unknown`. L’écriture accepte l’alternative `areaHectares` et convertit par multiplication par 10 000. |
| `guesthouse` · Maison d’hôtes | `rooms` et `guestCapacity`, entiers positifs, `amenities`, tableau de chaînes non dupliquées pouvant être vide. |

Une écriture fournit les attributs de la catégorie courante. Au changement de catégorie, le serveur remplace les attributs antérieurs et rejette les champs incompatibles. Les états `unknown` peuvent être représentés par `NULL` en SQL. Les URL de photos en sortie proviennent de références média gérées par le serveur. Les clients peuvent joindre une photo de couverture facultative en passant `photo` dans le corps du PATCH auteur. Ce champ accepte les octets d’un JPEG ou PNG en Base64 standard, jusqu’à 2 Mio avant encodage. Une valeur `null` supprime la photo et un champ omis conserve la photo existante. Les mêmes droits, états éditables et conditions ETag que pour les autres champs s’appliquent.

Les URL renvoyées dans `photos` sont relatives à l’origine du serveur. Le suffixe `/photo` renvoie les octets et le type MIME de l’image, à partir de la fiche publique lorsque l’annonce est publiée ou à partir de la fiche privée avec les droits de cette fiche. Sans photo, le tableau est vide et la route répond `404`.

## Transitions, SMS et concurrence

- Brouillon, refusée ou retirée → en modération via `submit` avec une preuve valide pour le compte, l’annonce et la version du numéro. En modération → publiée ou refusée par décision admin. En modération ou publiée → retirée via `withdraw`. Les codes JSON sont `draft`, `pending`, `published`, `refused`, `withdrawn`.
- Une modification de numéro verrouille l’annonce, incrémente sa version téléphonique, invalide les demandes et preuves anciennes et, si nécessaire, retire l’annonce et écrit l’audit dans la même transaction. Une annonce retirée disparaît immédiatement du détail public et de la recherche. Les lectures publiques revalident auprès de l’origine pour la tranche MVP. Revenir à un ancien numéro exige une nouvelle preuve.
- Toute mutation d’annonce existante exige `If-Match` avec le dernier `ETag` privé. Le serveur verrouille l’annonce et contrôle version, état et habilitation dans la même transaction. Une décision concurrente renvoie `412` au second admin. Un en-tête absent renvoie `428`. Une preuve courante et valide est revérifiée au moment de publier.
- Les POST de mutation acceptent `Idempotency-Key`. Une répétition exacte authentifiée rejoue le résultat après contrôle des droits, avant le contrôle de version. Réutilisation avec un corps, une ressource ou une opération différents donne `409`. Le serveur persiste ensemble opération et résultat. Une demande SMS journalise un message à expédier en transaction et utilise la référence de demande pour dédupliquer l’envoi selon les capacités du fournisseur.
- Proposition configurable pour simulateur et recette. Code à six chiffres, durée cinq minutes, cinq essais par demande, renvoi après 60 secondes, trois demandes par heure et par annonce, compte ou numéro, preuve de soumission de 24 heures. À l’expiration de la preuve en cours de modération, une tâche ramène l’annonce en brouillon sous verrou, avec un motif d’audit. Une approbation concurrente revérifie l’expiration au moment de la décision. Le titulaire peut ensuite demander un nouveau code et soumettre de nouveau. Le serveur consomme le code dans la transaction de vérification, stocke une empreinte protégée et lie la preuve à la demande. Un renvoi invalide l’ancien code sans réinitialiser les limites glissantes. Les demandes de test ne sortent pas du simulateur.

Le schéma PostgreSQL doit inclure `price_millimes`, `submitted_at`, `updated_at` et une version de ligne distincte de la version de téléphone, plus le lien vers la preuve utilisée lors de la soumission. Les contraintes métier complètes s’appliquent aux états en modération et publié. Les compteurs de tentatives infructueuses sont validés en base même si la réponse HTTP signale une erreur.

## Erreurs

Format JSON commun. Les champs sont ciblés par de courts chemins JSON. `requestId` facilite le diagnostic et ne contient aucune donnée personnelle.

```json
{"error":{"code":"VALIDATION_FAILED","message":"Vérifiez les champs.","fields":{"attributes.areaM2":"POSITIVE_VALUE_REQUIRED"},"requestId":"req_demo"}}
```

| HTTP | Codes principaux |
|---|---|
| `401`, `403`, `404` | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND` |
| `409` | `INVALID_TRANSITION`, `PHONE_VERIFICATION_REQUIRED`, `SMS_CODE_USED`, `CHALLENGE_SUPERSEDED`, `IDEMPOTENCY_CONFLICT` |
| `410` | `SMS_CODE_EXPIRED` |
| `412`, `428` | `STALE_VERSION`, `VERSION_REQUIRED` |
| `422` | `VALIDATION_FAILED`, `SMS_CODE_INVALID` |
| `429` | `SMS_RATE_LIMIT`, `SMS_ATTEMPTS_EXHAUSTED`, avec `Retry-After` pour une limite temporaire |
| `503` | `SMS_SERVICE_UNAVAILABLE` si le système ne peut pas accepter la demande |

Vérifications de recette à automatiser lors de l’implémentation. Approbation après SMS fictif valide, rejets après code erroné, expiré ou consommé, annonce devenue invisible au changement de numéro, refus avec motif, refus d’un accès inter-organisation ou révoqué, concurrence de deux admins, filtres sur les trois catégories et affichage de la fiche en panne de carte. L’intégration SMS réelle et les paramètres de production restent à valider avant activation.

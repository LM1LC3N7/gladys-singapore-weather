# Singapore – Weather

> **Pas encore testée dans un vrai Gladys.** L’API data.gov.sg a été appelée
> en direct depuis la machine de développement (2026-12-20) ; le reste est
> couvert par des tests sur des réponses synthétiques construites d’après les
> formats documentés.

Fournisseur météo pour Gladys Assistant (Gladys 5.3 ou plus) à partir des
données ouvertes de l’agence de l’environnement de Singapour (NEA), servies
par data.gov.sg. Il répond au widget météo de Gladys, au chat et au
déclencheur de scène « alerte météo », et ajoute un widget de tableau de bord.

Intégration non officielle : non affiliée à la NEA, à GovTech ni au
gouvernement de Singapour, et non approuvée par eux. NEA, data.gov.sg et
leurs logos sont des noms et marques du gouvernement de Singapour ; aucun
n’est utilisé ici comme nom ni comme logo.

**Attribution** (Singapore Open Data Licence) : contient des informations
des jeux de données météo et qualité de l’air de la NEA (température de
l’air, humidité relative, vitesse et direction du vent, pluie, prévisions à
2 h, 24 h et 4 jours, PSI, PM2.5, indice UV, WBGT) obtenues sur data.gov.sg,
mises à disposition selon les termes de la
[Singapore Open Data Licence version 1.0](https://data.gov.sg/open-data-licence).
Les données sont fournies « en l’état », sans garantie.

## Ce que vous obtenez

- **Météo actuelle** de votre maison : température, humidité, vent (vitesse
  et direction) de la **station NEA la plus proche qui a une mesure
  récente** (30 km au plus), le ciel de la **prévision à deux heures du
  secteur le plus proche** (ou, hors de sa période, la prévision 24 h de
  votre région), l’indice UV de la dernière heure, lever et coucher du soleil
  (calculés).
- **Jours** : aujourd’hui (prévision 24 h, de 6 h à 6 h) et la tendance à
  quatre jours : températures minimale et maximale, ciel, direction du vent
  et borne haute de la plage de vent donnée par la NEA.
- **Pas de prévision heure par heure** : la NEA n’en publie pas avec des
  températures, que Gladys exige pour chaque heure.
- **Alertes** (chacune peut être désactivée dans la configuration) :
  - _Air mauvais pour la santé (PSI)_ : le PSI sur 24 h de votre région
    (nord, sud, est, ouest, centre) au-dessus de 100. Gravité : 101-200
    modérée, 201-300 sévère, au-delà de 300 extrême. Sans type, un texte
    d’évènement stable.
  - _Stress thermique élevé_ : la catégorie de stress thermique « High »
    (WBGT de 33 °C ou plus) à la station WBGT la plus proche. Type `heat`,
    gravité modérée.
    Ces alertes alimentent le déclencheur « alerte météo » du cœur. Quand la
    tranche de PSI d’une région ou le stress thermique change, l’intégration
    demande à Gladys de relire la météo tout de suite (au lieu de sous 30 min).
- **Widget « Air, UV et chaleur »** : PSI (24 h), PM2.5 (1 h), indice UV,
  stress thermique et pluie des 5 dernières minutes près de la maison, avec
  les tranches officielles et l’attribution. Réglage : le nom de la maison
  (vide : la première maison localisée à Singapour).
- **Bouton « Tester les sources de données »** : quand chaque source a donné
  sa dernière donnée, ou sa dernière erreur. Il ne demande rien lui-même.

## Configuration

| Champ                              | Défaut | Rôle                                                                                                                                                               |
| ---------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Clé d’API (facultative)            | vide   | Une clé gratuite data.gov.sg augmente le débit autorisé. Gardée par Gladys dans sa base, jamais réaffichée, envoyée seulement à data.gov.sg (en-tête `x-api-key`). |
| Alertes d’air mauvais (PSI)        | oui    | Alerte PSI ci-dessus.                                                                                                                                              |
| Alertes de stress thermique (WBGT) | oui    | Alerte chaleur ci-dessus.                                                                                                                                          |

Placez votre maison sur la carte dans Gladys : la météo est calculée pour
ses coordonnées. Une maison hors de Singapour reçoit une erreur claire.

**La clé d’API est facultative** : l’intégration fonctionne sans. Si
data.gov.sg répond un jour 401 ou 403 à un appel qui portait votre clé, la
clé est mise de côté et l’intégration continue **sans** clé (débit réduit) ;
le statut le dit. Une autre clé est toujours essayée (après un redémarrage, seules les
empreintes restent : une clé sur 65 536 passe pour la refusée, appuyez
alors sur le bouton). La même clé n’est
réessayée qu’après un appui sur « Tester les sources de données ». Seules
deux empreintes salées de 8 bits d’une clé refusée sont gardées dans
`/data`, jamais la clé. Une clé avec des espaces ou des caractères de
contrôle est ignorée (message de statut).

## À quel rythme data.gov.sg est interrogé

- Un appel à la fois, **à 2 secondes d’écart sans clé** (5 appels par
  10 secondes ; data.gov.sg en autorise 6), 1 seconde avec une clé (sa
  limite est 12).
- Chaque source est redemandée quand la NEA doit avoir publié sa valeur
  suivante : son heure plus sa période (stations : 5 min ; prévision à deux
  heures : 30 min ; PSI, PM2.5, UV : 1 h ; stress thermique : 15 min ;
  prévisions 24 h et 4 jours : 6 h) plus 2 minutes, et **jamais moins de
  5 minutes** après son appel précédent, redémarrages compris (l’heure de
  l’appel est écrite dans `/data` avant l’appel). Deux exceptions, pour un
  appel qui n’a rien rapporté : après une pause 429, la source qui l’a reçue
  passe en premier, et après une clé refusée, la source est redemandée tout
  de suite sans la clé. Une mise à jour en retard
  est revérifiée après 5 min (stations), 10 min (deux heures), 15 min
  (horaires) ou 1 h (prévisions).
- **429** (limite de débit) : tous les appels font une pause, 60 s, puis le
  double jusqu’à 6 heures, plus si `Retry-After` le demande ; gardée après
  un redémarrage. **5xx**, panne réseau, réponse qui n’est pas le service
  météo : seule cette source attend (5 min, puis le double jusqu’à 6 h).
- Les appels s’arrêtent quand Gladys est déconnecté ; une reconnexion ne
  demande rien plus tôt que prévu.

## Ce qui est inconnu, et le reste

- Une valeur plus vieille que sa limite (stations : 20 min ; PSI et PM2.5 :
  3 h ; UV : 2 h ; stress thermique : 1 h) est inconnue : aucune dernière
  valeur n’est montrée comme actuelle. Les âges sont mesurés sur l’horloge
  de data.gov.sg (en-tête `Date`).
- Sans température récente, la demande de météo échoue (le statut dit que
  data.gov.sg n’envoie pas de température récente) ; Gladys passe à un autre
  fournisseur s’il en a un.
- Une réponse vide, une page HTML, une enveloppe d’erreur ou une unité
  inconnue est un échec de la source, jamais « pas de pluie » ni 0.
- Un ciel décrit avec des mots que l’intégration ne connaît pas est
  `unknown`. La brume sèche (« Hazy », « Slightly Hazy ») est montrée comme
  du brouillard, l’icône la plus proche dont Gladys dispose.

## Statut

- Connecté, avec l’attribution : tout va bien.
- Connecté, « a refusé la clé d’API » ou « caractères invalides » :
  fonctionnement sans clé.
- Non connecté, « en pause jusqu’à … » : data.gov.sg a demandé de ralentir
  (429).
- Non connecté, « ne répond pas » : 3 appels en échec d’affilée, ou aucune
  température récente 5 minutes après le démarrage.
- Non connecté, « la configuration n’a pas pu être lue » : nouvel essai
  toutes les 5 s, puis le double jusqu’à 5 min.

## Données gardées dans `/data`

`state.json` : par source, l’heure du dernier appel, le prochain appel
prévu, la dernière réponse (la météo est servie tout de suite après un
redémarrage, jugée sur l’heure de ses propres données), la pause 429, les
empreintes salées d’une clé refusée. Un fichier illisible (droits, erreur
d’entrée-sortie) n’est jamais écrasé et est relu toutes les 10 secondes ;
en attendant, chaque source attend 5 minutes.

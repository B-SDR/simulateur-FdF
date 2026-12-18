# Simulateur de feux de forêt — 3D

Simulateur interactif de propagation de feux de forêt : terrain 3D procédural, feu animé
(particules de flammes et de fumée, lueur dynamique), et pilotage des conditions météo
et de l'état de la végétation en temps réel.

![three.js](https://img.shields.io/badge/three.js-r160-blue) ![node](https://img.shields.io/badge/tests-node--test-green)

## Lancement

Le projet n'a **aucune dépendance à installer** (Three.js est chargé via CDN, une connexion
internet est nécessaire au premier chargement).

```bash
python3 -m http.server 8000
# ou
npx serve .
```

Puis ouvrir <http://localhost:8000>.

**Lancer les tests du modèle de propagation :**

```bash
npm test
```

## Cartes réelles (MNT + orthophotos + occupation du sol)

Le panneau **« Carte réelle »** permet de simuler sur un site réel, sans aucune clé API, avec les données disponibles sur cartes.gouv.fr / `data.geopf.fr` :

- **Relief** : MNT global [Mapzen Terrarium](https://registry.opendata.aws/terrain-tiles/) (tuiles PNG, décodage `R×256 + G + B/256 − 32768`), jusqu'au zoom 14 (~10 m/px).
- **Occupation du sol** : **CORINE Land Cover 2018** (WMS `data.geopf.fr`, couche `LANDCOVER.CLC18`) — chaque cellule est classée par plus proche couleur dans la palette officielle en 44 postes :
  - forêts de feuillus (311, combustible 0,85), de conifères (312, 0,95 — résineux très inflammables), mélangées (313, 0,9) ;
  - végétation sclérophylle / garrigue (323, 0,6), landes et broussailles (322, 0,55), forêt en mutation (324, 0,5) ;
  - vignobles (221, 0,12), cultures (211/24x, 0,18-0,3), prairies (231, 0,25) ;
  - urbain (11x/12x/13x, ≤ 0,05), plages/roches (331/332, 0,02), zones brûlées (333/334, 0,06 — coupe-feu) ;
  - eau (511/512/521, 0 — incombustible).
- **Végétation fine (repli + texture)** : orthophotos IGN (`ORTHOIMAGERY.ORTHOPHOTOS`) — indice de verdissement + luminance pour les cellules hors couverture CLC, et texture photo plaquée sur le relief. Requête WMS réessayée jusqu'à 3 fois (le service `data.geopf.fr` est parfois indisponible) ; si ortho et CLC échouent, végétation par défaut uniforme.
- **Rendus** : « Photo satellite » ou « Occupation du sol (CLC) » (couleurs officielles par type de couvert) ; flamme et sol brûlé se superposent au fond dans les deux cas. Arbres 3D positionnés et colorés par classe d'occupation du sol : forêts très denses, garrigue clairsemée (arbustes bas), quelques sujets en prairies et cultures ; absents de l'eau, des zones urbaines et des surfaces rocheuses ou déjà brûlées.

Présets : Massif de la Clape, Massif de Fontfroide, Corbières (Peyrepertuse), Cévennes (Mont Aigoual), Sainte-Victoire — ou zone personnalisée (latitude/longitude/taille). Le chargement télécharge ~30–70 tuiles de relief + 2 requêtes WMS.

La physique (vent, pente issue du vrai relief en mètres/mètres, hygrométrie) s'applique à l'identique sur terrain réel ou procédural.

## Utilisation

- **Clic gauche** sur le terrain : allumer un feu au point visé.
- **Clic gauche glissé** : orbiter, **molette** : zoom, **clic droit glissé** : déplacer la vue.
- Panneau de contrôle `Simulateur de feux de forêt` (en haut à droite) :
  - **Hygrométrie (%)** : humidité de l'air et des combustibles — au-delà de ~85 % le feu ne prend plus.
  - **Vent (km/h)** et **Direction du vent (°)** : étirent le front (0° = soufflant vers l'est, +x).
  - **Densité végétation (%)** : recharge en combustible de la forêt (appliquée en direct).
  - **Effet de la pente (%)** : accélération de la montée du feu sur les reliefs.
  - **Vitesse (ticks/s)** et **Pause** : contrôle du temps.
  - **Tisons (sauts de feu)** : des braises portées par le vent peuvent franchir routes et coupures et allumer un feu de l'autre côté.
  - Boutons : réinitialiser le feu, générer un nouveau terrain, allumer au centre.

Indicateurs temps réel : surface brûlée, foyers actifs, temps simulé (1 tick ≈ 2 min). **Boussole** (le Nord suit l'orientation de la caméra) et **échelle** dynamique en bas à droite.

## Éditeur bac à sable

Le panneau **Éditeur** permet de dessiner le terrain de vos rêves (fonctionne sur le terrain procédural comme sur une carte réelle) :

- **Mode édition** : le glisser peint sur le terrain au lieu d'allumer un feu.
- **Outils** : végétation basse, végétation haute **feuillus** ou **conifères**, zone pyrotésistante, zone bâtie, **route** (incombustible : coupe-feu, mais les tisons peuvent la franchir), monter/abaisser le relief, effacer (retour au terrain d'origine).
- **Taille du pinceau** et **ampleur du relief** réglables ; bouton **Tout effacer** pour restaurer le terrain initial.
- Les arbres 3D et la vue « Occupation du sol » se mettent à jour à chaque trait.

## Modèle de propagation

Automate cellulaire stochastique sur une grille 128×128 superposée à un relief bruité (fBm).
Chaque cellule porte : altitude, combustible, humidité et un état
(`intact → en feu → brûlé`).

À chaque tick, une cellule voisine d'un foyer s'enflamme avec la probabilité :

```
P = P₀ × f(combustible) × sécheresse × effet_vent × effet_pente
```

- **Sécheresse** = `1.15 − 1.15 × humidité locale` (l'humidité locale décroît avec l'altitude).
- **Effet du vent** = `1 + (direction_feu → cellule ⋅ vecteur_vent) × 2.3 × v`, où
  `v = vitesse/80` : front étiré dans le sens du vent, freiné à contre-vent,
  borné à 5 % vers l'amont du vent.
- **Effet de la pente** = `1 + gain × Δh × échelle`, proportionnel à la dénivelée entre
  cellules : les flammes grimpent plus vite qu'elles ne descendent.
- Une cellule en feu consomme son combustible pendant `≈ 6 + 14 × combustible` ticks avant
  de passer à l'état « brûlé » (le sol brûlé est incombustible — coupe-feu naturel).

Le modèle est isolé dans [`src/simulation.js`](src/simulation.js), sans dépendance au rendu ;
les tests (`test/*.test.js`, 22 au total) vérifient la propagation nominale, l'anisotropie due
au vent, l'extinction à forte hygrométrie et la réinitialisation.

## Structure

```
├── index.html              page unique + styles + import map Three.js (CDN)
├── src/
│   ├── main.js             rendu 3D, particules, interface, interactions
│   ├── simulation.js       modèle de propagation (pur, testable)
│   └── realMap.js          cartes réelles : MNT Terrarium + orthophotos IGN
└── test/
    ├── simulation.test.js  tests du modèle (node --test)
    ├── realMap.test.js     tests de la chaîne cartographique
    ├── clc.test.js        tests classification occupation du sol
    └── editor.test.js     tests éditeur : coupure-feu, tisons, restauration
```

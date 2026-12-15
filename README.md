# Table JDR tactile

Une carte de JDR sur une TV équipée d'un cadre infrarouge USB, avec fog of war, pions virtuels et physiques, dessin, pings et sons spatialisés. Le MJ pilote tout depuis son téléphone.

```
 [Téléphone MJ] --Wi-Fi--> [Raspberry Pi : server.js] --HDMI--> [TV]
                                    ^
                     [Cadre IR] --USB (tactile standard)
```

- **Serveur** (`server.js`, Node) : fichiers, upload des cartes et des sons, synchro en temps réel (WebSocket), sauvegarde dans `data/state.json`.
- **Table** (`/table`) : Chromium en plein écran sur la TV. Il lit le cadre IR, applique les réglages et affiche le tout.
- **MJ** (`/mj`) : interface mobile pour piloter la table.

## Installation

### Test sur un PC
```bash
npm install
node server.js
# TV : http://localhost:8080/table   MJ : http://<ip-du-pc>:8080/mj
```

### Raspberry Pi (4 ou 5, Raspberry Pi OS avec bureau)
```bash
git clone https://github.com/E-Paroxysme/table-jdr.git ~/table-jdr
cd ~/table-jdr
bash install-pi.sh   # serveur en service systemd + Chromium en kiosque au démarrage
```
Le script vise le bureau labwc ou wayfire par défaut. Si ton image est différente, il suffit de lancer Chromium en kiosque sur `http://localhost:8080/table` (les options sont dans le script).

## Premier réglage du cadre

1. Sur le téléphone : ⚙ › Cadre tactile › Calibration et orientation, puis activer **Afficher les contacts (debug)**.
2. Toucher la TV. Si le cercle apparaît en miroir, cocher **Inverser X / Y** ou **Permuter X / Y**.
3. Lancer la calibration : 4 croix s'affichent sur la TV, les toucher dans l'ordre. Une transformation affine est calculée par moindres carrés. Elle corrige le décalage, l'échelle, une légère rotation et l'inversion.
4. Ajuster le filtrage :
   - **Zone morte** : ignore les bords (mains posées sur le cadre).
   - **Tolérance d'immobilité** et **délai de détection** : quand un contact immobile devient-il un pion ?
   - **Taille min./max.** : utile seulement si le cadre remonte la taille des contacts. Le mode debug l'affiche ; si elle reste à « 1 », ton cadre ne la fournit pas.
   - **Lissage** : réduit les tremblements.

## Préparation en étapes (PC : /prep)

En haut de l'écran, six étapes pour la scène sélectionnée. Chaque étape est cochée quand elle est faite.
1. **Carte** : image, ou **PDF de cartes**. Le Pi extrait les images, vous cochez celles à garder, et une scène est créée par carte, grille détectée comprise. Type combat ou lieu.
2. **Grille** : détection automatique, vérification en rouge, ½ / ×2, ajustement fin, mesure à la main.
3. **Murs** : « Détecter les murs », calculé par le Pi, puis correction : tracer point par point (aimanté aux coins des cases), changer le type (mur → porte → porte secrète), effacer.
4. **Pions** : monstres (cachés) et PNJ.
5. **Brouillard** : état de départ.
6. **Ambiance & TV** : sons, cadrage de départ, widgets, projection.

Les étapes Grille et Murs sont grisées pour une scène de type lieu.

**Outils nécessaires sur le Pi** (installés par `install-pi.sh`, sinon) :
```bash
sudo apt install poppler-utils python3-opencv python3-numpy
```

## Vision automatique (PF2e)

Étape 5 de la préparation (ou Brouillard › ⋯ sur le téléphone) : mode **Vision auto**.
- **Lumière ambiante** : Jour (tout est éclairé), Pénombre (lumière faible partout), Obscurité (seules les lumières éclairent).
- **Lumières fixes** : « + Lumière fixe », puis touchez la carte. Préréglages bougie, torche, brasero, grand feu. Déplacez le soleil en le glissant dans l'outil Brouillard.
- **Fiche d'un pion** : « Personnage joueur », vision Normale / Vision nocturne / Vision dans le noir, lumière portée Aucune / Torche (4 + 4 cases) / Grande (12 + 12).
- La TV calcule ce que voient les PJ à travers les murs et les portes fermées :
  - clair = vu en lumière vive ;
  - légèrement assombri = pénombre (pour les PJ sans vision nocturne) ;
  - assombri = déjà exploré mais hors de vue ;
  - noir = jamais vu.
- Les monstres n'apparaissent sur la TV que s'ils sont vus.
- **Portes en jeu** : sur le téléphone (outil Jeu), les portes s'affichent en bleu. Un toucher les ouvre ou les ferme, et la vue se met à jour.
- L'exploration est mémorisée (et sauvegardée). « Oublier l'exploration » remet la carte dans le noir.

## Scènes et préparation sur PC

Sur un PC du même réseau, ouvrez `http://table-jdr.local:8080/prep`. La liste des scènes est à gauche, la carte au centre, les outils en bas.
- Chaque scène garde sa carte, sa grille, son brouillard, ses pions (monstres cachés compris), ses dessins, ses sons et son cadrage TV.
- Vous modifiez la scène sélectionnée **sans qu'elle apparaisse sur la TV**. « ▶ Projeter sur la TV » l'affiche.
- Renommer, dupliquer, réordonner, supprimer.
- **Export** d'une scène ou de toute la campagne en un fichier `.json` qui contient aussi les images et les sons. **Import** du même fichier, par exemple pour transférer d'une installation à une autre ou pour sauvegarder.
- Souris : molette pour zoomer, Maj + glisser ou clic milieu pour déplacer la vue.

Sur le téléphone, ⚙ › Scènes permet de changer la scène projetée en cours de partie.

## Mise à jour sur le Pi

Depuis le PC (PowerShell) :
```bash
ssh -t elie@table-jdr.local "cd ~/table-jdr && git pull && sudo systemctl restart table-jdr && sleep 3 && sudo reboot"
```
Les données (`data/` : scènes, cartes, sons, `state.json`) ne sont pas suivies par git : elles restent sur le Pi et ne sont jamais publiées.

Mesures de performance de la TV et du Pi : `http://table-jdr.local:8080/api/perf`.

## Résolution de l'écran et performances

Réglages › Écran de la table › **Résolution de la TV** : *Native* (le plus net), *1080p* (bien plus fluide sur un Pi 4), ou *Selon la carte* (1080p quand la carte n'a pas besoin de plus). Le serveur règle l'écran du Pi lui-même (wlr-randr) ; changer coupe l'image une ou deux secondes.

Le brouillard exploré est compacté automatiquement : au-delà de 200 opérations, la TV en fait une image qui les remplace (sauvegardes et chargements plus légers).

## Grille automatique, type de scène, vue par défaut

- Au chargement d'une carte, la grille dessinée est détectée automatiquement, puis affichée en rouge pour vérification : « C'est bon », ½, ×2, « Ajuster à la main » ou « Pas de grille ».
- Sans grille détectée, la scène est de type **lieu** (carte entière). Avec une grille, elle est de type **combat** (vue 1:1 : une case = un socle de 25 mm). Le type se change dans ⚙ › Carte et échelle.
- Les cartes de plus de 4096 px sont réduites avant l'envoi.
- Outil Table › **Défaut** revient à la vue par défaut de la scène.

## Initiative, règle, suivi caméra

- **Initiative** (icône liste numérotée dans l'outil Jeu) : vous ordonnez les pions. La TV affiche un encadré avec les pions **visibles** uniquement.
- **Règle** : icône règle sur la TV, ou dans l'outil Jeu sur le téléphone. Le geste suivant mesure, de centre de case à centre de case, avec la règle PF2e des diagonales (1 puis 2 en alternance). Le résultat reste affiché 5 s sur la TV. Pendant la mesure, ni pion physique ni ping n'est créé.
- **Widgets** (outil Table › Widgets) : afficher ou masquer, réduire, taille −/+, rotation par quart de tour pour être lisible depuis un autre côté de la table. Dans l'outil Table, glissez les cadres bleus pour les placer. Sur la TV, un toucher sur le titre « Initiative » réduit ou agrandit l'encadré.
- **Suivi caméra** : dans la fiche d'un pion, « Suivi par la caméra de la TV ». Outil Table › « Suivre le groupe » suit les joueurs visibles. La vue ne se recentre que lorsqu'un pion approche du bord (marge de 20 %), et glisse en douceur. Tout déplacement manuel de la vue arrête le suivi.

## Exploration / Tactique (pion Groupe)

Outil Jeu › **Exploration** : les PJ membres du groupe se rejoignent et fusionnent en un seul pion Groupe (cerclé d'or, une pastille par personnage). Il voit avec les meilleurs sens du groupe (vision dans le noir > nocturne > normale) et la meilleure lumière portée, et la caméra de la TV le suit. **Tactique** : le groupe se sépare, chaque PJ réapparaît sur une case libre autour, du bon côté des murs. Sur la TV, le regroupement et la séparation sont animés.

- Fiche d'un PJ › « Membre du groupe » (coché par défaut) : décocher pour un familier, un éclaireur parti devant, etc.
- En exploration, la détection des figurines physiques est coupée (rien à poser à ce moment-là). Repassez en Tactique avant de poser les figurines pour un combat.

## Lumières : halo et flamme

En pénombre ou obscurité, chaque source de lumière vue a un léger halo sur la TV, arrêté par les murs, qui vacille doucement pour le feu. Teinte au choix dans la fiche d'une lumière fixe : Feu, Magique (bleu), Étrange (vert). Un pion qui porte une torche a une petite flamme sur son bord.

## Orientation de la carte sur la TV

Une carte plus haute que large est automatiquement tournée d'un quart de tour au chargement, pour remplir la TV. Préparation › étape 6 : 0°, 90°, 180°, 270° ou « Orientation automatique » (pour les scènes créées avant). Sur le téléphone : outil Table › ↻. Le téléphone garde le nord en haut ; le cadre bleu de la TV tourne, et un trait plein avec une flèche indique le haut de l'écran de la TV. Murs, brouillard et vision ne changent pas ; les noms des pions et les widgets restent droits.

## Sons d'ambiance

Ils se placent en préparation (étape 6 · Ambiance & TV) : ajout, position, portée, volume. Un son ajouté joue en boucle. Sur le téléphone, ⚙ › « Sons d'ambiance » permet seulement de les couper ou relancer.

## Usage (téléphone)

Une barre d'outils en bas, des options qui apparaissent selon l'outil, et les réglages derrière ⚙. Deux doigts servent toujours à zoomer et déplacer votre propre vue.

| Outil | Geste |
|---|---|
| **Jeu** | Glisser un pion pour le déplacer, le toucher pour l'éditer (nom, couleur, taille en cases, vision, visibilité). Glisser le vide pour déplacer la vue, appui long pour un ping. |
| **Brouillard** | En vision auto : « + Lumière » pour poser une lumière fixe, « ✎ Corriger à la main » pour dévoiler/recouvrir au pinceau (« ✓ Fini » pour revenir). En mode manuel : Dévoiler / Recouvrir au pinceau ou en rectangle, annuler. ⋯ pour les réglages. |
| **Dessin** | Annotations visibles sur la TV, annuler, tout effacer. |
| **Table** | Glisser pour déplacer le cadre de la TV. Boutons zoom −/+, ajuster, **1:1** (une case = un socle de 25 mm sur la TV), et « TV = ma vue ». Le fog n'est pas touché. |

### Échelle des cartes
Chaque image a sa propre taille. Après chargement : **Échelle à définir**, puis tracer un rectangle sur quelques cases de la carte et indiquer combien il en contient. La grille en aperçu permet de vérifier. Ensuite, tailles de pions, visions, pinceau et portée des sons sont exprimées en cases, avec leur équivalent en mètres (« 1 case = 1,5 m », modifiable).

### Sans cadre tactile
⚙ › Cadre tactile › désactiver « Utiliser le cadre tactile ». La TV devient un simple écran et tout se pilote depuis le téléphone.

### Côté TV (si le cadre est actif)
- Glisser un pion virtuel le déplace.
- Un objet posé immobile devient un pion physique (désactivable).
- Un tap court envoie un ping.
- Le dessin au doigt est désactivé par défaut.

## Limites connues

- **Points fantômes du cadre IR** : avec plusieurs objets sur les mêmes lignes ou colonnes de faisceaux, le cadre peut inventer des intersections. C'est matériel, le logiciel ne peut pas le corriger. Les pions physiques marchent mieux en petit nombre et décalés.
- **Identité des pions physiques** : elle est devinée par proximité. Un pion déplacé loin d'un coup devient un nouveau pion, que le MJ supprime ou renomme.
- **Son spatialisé** : stéréo gauche/droite par rapport au centre de la vue, avec atténuation selon la distance. Pas de vrai surround avec les haut-parleurs d'une TV.
- **Sensibilité des faisceaux** : elle se règle dans le firmware du cadre, pas ici. Ici, on filtre ce que le cadre envoie.
- **Aucune authentification** : à utiliser sur le réseau local uniquement.
- **Charger une nouvelle carte dans une scène** remet son brouillard à zéro. Créez une nouvelle scène pour garder l'ancienne.

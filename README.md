# Alignements Soccer 7 — version 2.0

Application Web statique et hors ligne pour préparer six blocs de soccer à 7. Aucun serveur ni aucune installation Python n’est requis.

## Nouveautés

- nouvelles propositions réellement différentes, avec mesure du nombre d’affectations modifiées;
- préparation manuelle partielle ou complète du bloc 1;
- conservation du bloc 1 par défaut et avertissement si la solution est insatisfaisante;
- déplacement tactile ou à la souris directement sur les terrains;
- choix **échanger / envoyer au banc / annuler** lorsqu’une position est occupée;
- verrouillage automatique des déplacements manuels;
- réoptimisation du bloc, des blocs suivants ou du reste du match sans déplacer les joueuses verrouillées;
- conservation des blocs marqués comme joués;
- historique des propositions et bilan prévu/joué.

## Installation sur GitHub Pages

1. Faites une copie de sauvegarde du dépôt actuel.
2. Remplacez les fichiers de la racine par ceux de cette version.
3. Dans GitHub, validez avec **Commit changes** sur la branche `main`.
4. Ne modifiez pas **Settings → Pages** si la publication depuis `main` et `/ (root)` fonctionne déjà.
5. Attendez le redéploiement, puis rechargez la page. Sur une PWA déjà installée, fermez et rouvrez l’application; si nécessaire, supprimez puis réinstallez l’icône.

## Utilisation rapide

1. Créez l’effectif ou chargez l’exemple.
2. Dans **Match**, glissez les joueuses voulues sur le terrain du bloc 1.
3. Touchez **Calculer les 5 blocs restants**.
4. Déplacez ensuite une joueuse directement sur un terrain. Son placement devient verrouillé.
5. Utilisez **Réoptimiser** pour recalculer uniquement les joueuses libres.
6. Marquez chaque bloc terminé comme **joué** pour le préserver.

Le déplacement fonctionne aussi sans glisser : touchez une joueuse, puis touchez sa destination.

## Compatibilité

- GitHub Pages (chemins relatifs);
- iPhone/iPad avec Safari et ajout à l’écran d’accueil;
- Android avec Chrome;
- PC Windows/macOS avec les navigateurs modernes;
- fonctionnement hors ligne après une première ouverture réussie.

## Tests

```bash
npm test
```

Le problème d’importation CSV sur iPhone n’est pas l’objet de cette version. La fonction d’import/export existante est conservée sous une forme classique basée sur un champ de fichier HTML.

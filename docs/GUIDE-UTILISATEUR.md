# Guide d'utilisation — Suivi Projets IA 3.0

Tout ce que tu saisis reste sur ton ordinateur. Rien n'est envoyé sur Internet, sauf ce que tu tapes toi-même dans les pages Claude et ChatGPT intégrées.

## Se déplacer
- Le menu de gauche ouvre chaque page. **Ctrl+1 à Ctrl+9** (Cmd sur Mac) ouvrent directement les pages dans l'ordre du menu.
- **Ctrl+K** (Cmd+K sur Mac) ouvre la recherche, depuis n'importe quelle page.

## Tableau de bord et Statistiques
- Choisis la période en haut : 7 derniers jours, 30 derniers jours, 90 derniers jours ou Tout le temps. Le choix est mémorisé.
- Les cartes donnent les totaux réels : projets (en cours, terminés, en pause), tâches (terminées, restantes, en retard), sessions Claude et ChatGPT, documents, avancement moyen.
  Les projets archivés ne sont pas comptés.
- Les graphiques montrent les projets créés, les tâches terminées et la comparaison Claude / ChatGPT. Passe la souris sur un graphique pour lire les valeurs, ou clique sur la petite icône de tableau en haut à droite du graphique pour voir les chiffres.
- En dessous : l'avancement de chaque projet, l'activité récente, les dernières sessions et les échéances des 14 prochains jours. Clique sur un élément pour l'ouvrir.
- La page Statistiques affiche en plus un résumé de la période.

## Recherche (Ctrl+K)
- Tape un ou plusieurs mots : les majuscules et les accents ne comptent pas, et tous les mots doivent être présents.
- Les résultats sont groupés : projets, tâches, sessions Claude, sessions ChatGPT, notes, documents, événements. Chacun affiche son titre, son type et son projet.
- Filtre par type avec les boutons, ou par projet avec la liste.
- Flèches haut/bas pour choisir, **Entrée** pour ouvrir, **Échap** pour fermer.
- Sans texte, la fenêtre montre tes 10 dernières recherches. « Effacer l'historique » le vide.

## Paramètres
### Apparence
Thème Sombre, Clair ou Comme le système ; couleur d'accentuation ; affichage compact ; animations.
### Général
- Page au démarrage, ouverture au démarrage de l'ordinateur (Windows et macOS), raccourcis de navigation.
- **Dossier de stockage** : où sont la base et les fichiers. « Déplacer » copie tout vers un dossier vide, vérifie la copie, puis redémarre l'application. L'ancien dossier n'est pas effacé : tu peux le supprimer toi-même quand tu as vérifié que tout est là.
- Les notifications de rappel du calendrier ne fonctionnent que lorsque l'application est ouverte.
### Sauvegardes
- **Sauvegarder maintenant** crée un fichier ZIP qui contient toute la base et tous les fichiers importés. Une sauvegarde existante n'est jamais écrasée.
- **Sauvegarde automatique** : quotidienne, hebdomadaire ou désactivée. Elle se fait pendant que l'application est ouverte. Tu choisis combien de sauvegardes automatiques garder ; les sauvegardes manuelles ne sont jamais supprimées automatiquement.
- **Dossier de destination** : tu peux choisir un autre dossier, par exemple une clé USB ou un dossier synchronisé.
- **Vérifier** contrôle qu'une sauvegarde est complète et intacte.
- **Restaurer** : l'application vérifie d'abord la sauvegarde, te demande de confirmer, crée une sauvegarde de sécurité de l'état actuel, puis redémarre avec les données restaurées. Si l'ordinateur s'éteint pendant l'opération, elle est terminée ou annulée proprement au démarrage suivant.
- Les sauvegardes ne sont pas chiffrées : range-les dans un endroit sûr.
### Exporter
Choisis quoi exporter (projets, tâches, sessions, notes ou tout) et le format :
- **JSON** : toutes les données, lisible par un programme.
- **CSV** : un tableau, à ouvrir dans Excel ou LibreOffice (séparateur point-virgule).
- **ZIP** : sauvegarde complète avec les documents.
### Importer
1. **Choisir un fichier…** : une sauvegarde ZIP ou un export JSON de l'application.
2. L'application analyse le fichier et affiche ce qu'il contient : nouveaux éléments, doublons, doublons modifiés, éléments ignorés et pourquoi.
3. Choisis : **Ajouter seulement ce qui manque** (rien n'est modifié), **Ajouter et mettre à jour les doublons**, ou **Remplacer toutes mes données** (tes données actuelles sont remplacées par celles du fichier).
4. Confirme. Une sauvegarde de sécurité est créée avant toute modification.
### À propos
Version, emplacement de la base et du journal d'erreurs, feuille de route.

## En cas de problème
- Le journal d'erreurs se trouve dans `logs/main.log`, dans le dossier de l'application (Paramètres → À propos).
- Avant chaque mise à niveau de la base, l'application crée une copie de sécurité dans `backups/`.

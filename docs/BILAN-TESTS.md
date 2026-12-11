# Bilan des tests — v3.0.0 (11 décembre 2026)

Tous les tests ont été lancés sur Linux, dans la vraie application Electron compilée et sur de vraies bases SQLite.
Aucune donnée fictive n'est ajoutée à l'application : les jeux de données ne servent qu'aux tests, dans des dossiers temporaires.

## Résultats
| Test | Résultat |
|---|---|
| Vérification des types (`npm run typecheck`) | OK, 0 erreur (l'erreur d'origine dans `resume.ts` est corrigée) |
| Statistiques (`tests/stats.test.ts`) | 5/5 OK : chaque total comparé à un comptage SQL indépendant ; périodes, graphiques, avancement, activité, échéances |
| Recherche (`tests/search.test.ts`) | 6/6 OK : les 7 types de contenus trouvés, accents, plusieurs mots, filtres, mise à jour après modification, classement, historique |
| Sauvegardes et import (`tests/backup.test.ts`) | 8/8 OK : pas d'écrasement, aucun fichier partiel laissé, vérification, vraie restauration, refus des archives abîmées / tronquées / piégées (`../`) / trop récentes, reprise après restauration interrompue, CSV sûr, import fusion, orphelins et lignes invalides refusés |
| Performances (`tests/perf.test.ts`) | 3/3 OK avec 1 000 projets, 30 000 tâches, 3 000 sessions, 2 000 notes, 1 000 événements : statistiques 114 à 125 ms, recherche 7 à 19 ms par frappe (index : 0,9 s), sauvegarde 1,7 s pour 2,7 Mo |
| Application réelle (`tests/e2e/app.e2e.mjs`) | 27/27 OK : démarrage, totaux exacts, filtre de période, recherche groupée et navigation directe (dont un événement ouvert dans le calendrier), historique, thème clair et couleur, 6 exports (CSV projets/tâches/notes, JSON sessions/tout, ZIP), sauvegarde et vérification, vraie restauration (projet supprimé puis retrouvé après redémarrage, sauvegarde de sécurité créée), import JSON avec doublons sans écrasement, entrées invalides refusées, pas d'accès à Node depuis l'interface |
| Mise à jour depuis v2.5.0 (`tests/e2e/upgrade.e2e.mjs`) | OK : une base créée par la version d'origine est ouverte par la v3.0.0 sans perte (mêmes nombres d'éléments, même avancement) |
| Application empaquetée (Linux) | OK : démarre, crée un projet, fait et vérifie une sauvegarde, CSP active, version 3.0.0. Fusibles de sécurité vérifiés sur la version verrouillée |
| Captures de toutes les pages | Thèmes sombre et clair, fenêtre minimale (960 × 600) et grande (1440 × 900) : mise en page correcte, aucune erreur dans la console |

## Corrigé pendant les tests
- L'application installée ne pouvait pas démarrer (le moteur Prisma n'était pas embarqué). C'était déjà le cas dans la configuration d'origine. Corrigé dans `electron-builder.yml`.
- Cliquer sur la page déjà ouverte ne rafraîchissait pas les chiffres. Corrigé.
- Une recherche validée par Entrée avant l'arrivée des résultats n'ouvrait rien. Corrigé.
- Petits défauts visuels (fenêtre de recherche, interrupteurs, couleurs du texte en thème clair). Corrigés.

## Non testé ici, ou restant à faire
- **Installateurs .exe et .dmg non fabriqués** : ils doivent être construits sur Windows (`npm run dist:win`) et sur un Mac (`npm run dist:mac`). La configuration est prête mais n'a pas été essayée sur ces systèmes.
- **Applications non signées** : avertissement de Windows SmartScreen et de macOS Gatekeeper au premier lancement (contournement dans INSTALLATION.md). Une signature demande un certificat payant.
- **Sauvegardes non chiffrées** : elles contiennent toutes les données en clair.
- **Sauvegardes automatiques et rappels** : seulement quand l'application est ouverte.
- **Déplacement du dossier de stockage** : l'ancien dossier est gardé, à supprimer soi-même.
- **Vérification manuelle conseillée** : calendrier (glisser, rappels), éditeur de notes, pages Claude/ChatGPT intégrées (connexion), sur ton écran réel. Ces fonctions d'origine n'ont pas été modifiées, seulement parcourues par les tests et les captures.
- Sous Linux uniquement, le correcteur orthographique essaie de télécharger des dictionnaires (sans effet sur les données). Windows et macOS utilisent le correcteur du système.
- La feuille de route interne reste à « étape 10 » tant que les installateurs n'ont pas été testés sur Windows et macOS.

# Suivi Projets IA — v2

Electron + React + TypeScript + Tailwind + SQLite (Prisma). Données 100 % locales.

## Lancer
    npm install      (génère aussi le client Prisma)
    npm run dev

## Où sont les données ?
- Base : `<AppData>/SuiviProjetsIA/data/suivi-projets.db`
- Sauvegardes de sécurité avant migration : `.../backups/`
- Journal d'erreurs : `.../logs/main.log`

## Architecture IPC
`src/shared/ipc.ts` (contrat) → `src/preload/index.ts` (pont `window.api`) → `src/main/ipc/*` (gestionnaires validés).
Le renderer n'a jamais accès à Node, à Prisma ni à ipcRenderer.

## Modifier la base
1. Modifier `prisma/schema.prisma`
2. Ajouter une migration dans `src/main/db/migrations.ts` (ne jamais modifier une ancienne)
3. `npm run db:generate`

## Étape 3 : gestion des projets
- Projets : nom, description, catégorie, statut (En cours / En pause / Terminé), priorité (Faible / Normale / Élevée), icône ou image, dates de création et de modification.
- Archivage séparé du statut : un projet archivé garde son statut et peut être restauré.
- Catégories personnalisables (nom + couleur). Supprimer une catégorie ne supprime jamais les projets.
- Migration 2 appliquée automatiquement (sauvegarde de sécurité dans `backups/` avant).
- `npm run dev` régénère le client Prisma automatiquement (script `predev`).

## Étape 4 : tâches
- Statuts : À faire / En cours / En attente / Terminé. Priorités : Faible / Normale / Élevée / Urgente.
- Avancement d'un projet = tâches terminées ÷ tâches totales × 100 (arrondi), recalculé à chaque lecture depuis la base.
- Une tâche est en retard si sa date limite est passée et qu'elle n'est pas terminée.
- Vues Liste et Kanban (glisser-déposer pour changer de statut), filtres, tri, recherche.
- Migration 3 : reconstruction de la table Task (données conservées, sauvegarde automatique avant).

## Étape 5 : Claude et ChatGPT
- Deux onglets (Claude, ChatGPT) : vue intégrée, journal des conversations, résumé de reprise.
- Vues natives `WebContentsView`, une session persistante et isolée par service (`persist:ai-claude`, `persist:ai-chatgpt`).
  L'application ne lit pas les conversations et ne stocke aucun mot de passe : seuls les cookies du site sont conservés par le moteur de navigation.
- Navigation limitée aux domaines du service ; tout autre lien https s'ouvre dans le navigateur externe ; les autres protocoles sont refusés.
- Permissions du site (caméra, micro, localisation, notifications) refusées.
- « Se déconnecter » efface les données du service dans l'application.
- Résumé de reprise : 7 sections, construit uniquement depuis la base locale (projet, tâches, journal).
- Migration 4 : champs « modifications » (conversation), « objectif actuel » et « problèmes connus » (projet).

## Étape 6 : documents et notes
- Un seul modèle `Document` : note (Markdown), fichier importé ou lien https, avec dossiers, favoris, catégories et projet.
- Éditeur : barre d'outils (gras, italique, titres, listes, citation, code, lien), aperçu en direct, raccourcis, enregistrement automatique.
  L'aperçu n'interprète jamais de HTML ; seuls les liens https sont cliquables.
- Fichiers : copiés dans `<données>/files/<2 premiers caractères du hash>/<SHA-256>/<nom>`. Le même contenu n'est stocké qu'une fois ;
  la base ne garde que le chemin RELATIF (validé à chaque accès). Un fichier n'est effacé du disque que si plus aucun document ne l'utilise.
- Ouverture directe limitée à une liste blanche de types sûrs (PDF, images, Office…) ; scripts et exécutables ne sont jamais lancés : « Afficher dans le dossier ».
- Migration 5 : les anciennes notes et documents sont convertis (table `Note` supprimée).

## Étape 7 : calendrier
- Vues mois, semaine et jour ; événements avec projet, catégorie, description, début, fin facultative et rappel ; dates limites des tâches affichées.
- Temps : un événement avec heure est un INSTANT (UTC) affiché dans le fuseau de l'ordinateur ; un événement « toute la journée » et une date limite sont des DATES
  (jamais décalées par un fuseau). L'arithmétique de jours se fait en UTC pour rester juste lors des changements d'heure.
- Rappels locaux : notifications du système, vérifiées toutes les 30 s PAR L'APPLICATION (elle doit être ouverte). Journée entière : à 9 h.
  Un rappel manqué sur un événement déjà terminé est marqué comme traité sans notification. Aucune synchronisation en ligne.
- Migration 6 : catégorie, délai de rappel et état du rappel sur les événements.

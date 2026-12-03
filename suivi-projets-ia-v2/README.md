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

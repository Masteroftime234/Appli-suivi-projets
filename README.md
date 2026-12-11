# Suivi Projets IA — v3.0.0

Application de bureau (Windows, macOS) pour suivre des projets de développement et le travail fait avec Claude et ChatGPT.
Electron 33 + React 18 + TypeScript + Tailwind 3 + SQLite (Prisma 6). **Toutes les données restent sur l'ordinateur.**

- Installer l'application : voir [INSTALLATION.md](INSTALLATION.md)
- Utiliser l'application : voir [docs/GUIDE-UTILISATEUR.md](docs/GUIDE-UTILISATEUR.md)
- Ce qui a été testé, et ce qui reste à faire : voir [docs/BILAN-TESTS.md](docs/BILAN-TESTS.md)

## Prérequis
- Node.js 20 ou plus récent (avec npm)
- Pour fabriquer l'installateur Windows : un PC Windows. Pour le .dmg : un Mac.

## Commandes de développement
| Commande | Rôle |
|---|---|
| `npm install` | Installe les dépendances et génère le client Prisma |
| `npm run dev` | Lance l'application en mode développement (rechargement automatique) |
| `npm run build` | Compile l'application dans `out/` |
| `npm run typecheck` | Vérifie les types TypeScript |
| `npm test` | Tests automatiques (statistiques, recherche, sauvegardes, import, performances) sur une vraie base SQLite temporaire |
| `npm run test:e2e` | Lance la vraie application et la pilote (27 vérifications) ; captures dans `e2e-captures/` |
| `npm run test:upgrade -- <dossier-v2.5>` | Vérifie qu'une base créée par une ancienne version est conservée |

Sous Linux sans écran, préfixer les tests e2e par `xvfb-run -a`.

## Fabriquer les installateurs
| Système | Commande (à lancer SUR ce système) | Résultat |
|---|---|---|
| Windows | `npm run dist:win` | `dist/Suivi-Projets-IA-Setup-3.0.0.exe` (installateur NSIS, dossier d'installation au choix) |
| macOS | `npm run dist:mac` | `dist/Suivi-Projets-IA-3.0.0-<arm64 ou x64>.dmg` |

- Configuration : `electron-builder.yml`. Icônes : `build/icon.ico`, `build/icon.icns`, `build/icon.png`.
- Numéro de version : champ `version` de `package.json` (affiché dans l'application, Paramètres → À propos).
- `build/afterPack.cjs` verrouille l'exécutable (fusibles Electron : pas de mode Node, pas de NODE_OPTIONS, pas de débogueur distant).
- `asar: false` et `extraResources` sont nécessaires pour que le moteur Prisma soit bien embarqué (sans cela l'application empaquetée ne démarrait pas).
- Les applications ne sont pas signées : Windows SmartScreen et macOS Gatekeeper afficheront un avertissement (voir INSTALLATION.md).

## Dépendances
- Exécution : `@prisma/client` (base SQLite), `react`, `react-dom`, `lucide-react` (icônes), `fflate` (archives ZIP en flux).
- Développement : `electron`, `electron-vite`, `electron-builder`, `@electron/fuses`, `prisma`, `typescript`, `tailwindcss`, `vitest`, `playwright-core` (tests e2e).
- Aucune dépendance ne contacte Internet pendant l'utilisation (hors pages Claude et ChatGPT intégrées).

## Où sont les données ?
Dossier de l'application (`%APPDATA%\SuiviProjetsIA` sous Windows, `~/Library/Application Support/SuiviProjetsIA` sous macOS) :
- Base : `data/suivi-projets.db` ; fichiers importés : `files/` ; sauvegardes : `backups/` (dossier modifiable dans Paramètres)
- Journal d'erreurs : `logs/main.log`
- Le dossier des données peut être déplacé (Paramètres → Général) ; le choix est noté dans `location.json`.
- Désinstaller ou mettre à jour l'application ne supprime jamais ce dossier.

## Architecture IPC
`src/shared/ipc.ts` (contrat) → `src/preload/index.ts` (pont `window.api`) → `src/main/ipc/*` (gestionnaires validés).
Le renderer n'a jamais accès à Node, à Prisma ni à ipcRenderer. Chaque argument reçu est validé (`src/main/ipc/validate.ts`)
et l'expéditeur est vérifié (`src/main/ipc/handle.ts`).

Modules sans Electron (testables directement) : `src/main/core/stats.ts`, `search.ts`, `backup.ts`, `transfer.ts`,
avec leurs fonctions pures dans `src/shared/stats.ts`, `search.ts`, `backup.ts`.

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

## Étape 8 : tableau de bord et statistiques
- Chiffres calculés directement dans SQLite (`count`, `groupBy`, seules les colonnes de dates sont lues pour les graphiques). Rien d'inventé : une base vide affiche des zéros.
- Projets archivés et leurs tâches exclus des totaux (comptés à part). Retard = date limite passée et tâche non terminée.
- Période : 7 j, 30 j, 90 j, tout le temps (mémorisée). Graphiques : projets créés, tâches terminées, Claude vs ChatGPT ; avancement par projet, activité récente, dernières sessions, échéances à 14 jours.
- Graphiques SVG maison avec infobulle au survol et vue tableau.

## Étape 9 : recherche universelle
- Ctrl+K (Windows) / Cmd+K (macOS), aussi depuis les pages Claude/ChatGPT intégrées.
- Projets, tâches, sessions Claude, sessions ChatGPT, notes, documents, événements. Sans accents ni majuscules, tous les mots doivent correspondre.
- Index en mémoire dans le processus principal, reconstruit après chaque modification. Rien n'est envoyé sur Internet.
- Résultats groupés, filtres par type et par projet, historique des 10 dernières recherches, ouverture directe de l'élément.

## Étape 10 : paramètres, sauvegardes, export, import
- Apparence : thème sombre/clair/système, couleur d'accentuation, affichage compact, animations. Général : page de démarrage, lancement à l'ouverture de session, raccourcis, dossier de stockage.
- Sauvegarde = un fichier ZIP : copie cohérente de la base (`VACUUM INTO`), export JSON lisible, fichiers importés, `manifest.json` avec empreintes SHA-256.
  Écrite dans un `.part` puis renommée : une coupure ne laisse jamais une sauvegarde à moitié écrite. Jamais d'écrasement (suffixe -2, -3…).
- Sauvegardes automatiques (quotidiennes ou hebdomadaires) pendant que l'application est ouverte ; seules les automatiques sont supprimées au-delà du nombre gardé.
- Restauration : vérification complète (empreintes, `PRAGMA integrity_check`, version du schéma, chemins sûrs) puis sauvegarde de sécurité, puis échange des dossiers au redémarrage.
  Une restauration interrompue est terminée ou annulée au démarrage suivant (`restore-pending.json`).
- Export : projets, tâches, sessions, notes ou tout ; JSON, CSV (séparateur `;`, ouvrable dans Excel, formules neutralisées) ou ZIP complet.
- Import : sauvegarde ZIP ou JSON ; analyse avant (nouveaux, doublons, doublons modifiés, orphelins, lignes invalides) ; choix ignorer / remplacer les doublons / tout remplacer ; confirmation obligatoire ; sauvegarde de sécurité avant ; une seule transaction.

## Étape 11 : finalisation
- Sécurité : CSP stricte dans l'application compilée, toutes les permissions refusées par défaut, `<webview>` et nouvelles fenêtres bloqués, fusibles Electron, validation de chaque entrée IPC.
- Performances : listes longues affichées par tranches de 150 (Kanban : 100 par colonne), index de recherche préparé au démarrage. Testé avec 1 000 projets et 30 000 tâches.
- Installateurs : configuration Windows (NSIS) et macOS (dmg), icônes, version. Données conservées après mise à jour (testé avec une base v2.5.0).

## Second Brain — étape 1 : socle technique
- Electron 33 → 45 : nécessaire pour `node:sqlite` (index du Second Brain). Electron 33 ne l'a pas ; 45 est la version stable actuelle.
- Moteur `packages/second-brain-core/` : copie inchangée du module second-brain-core (v0.7.0). L'application l'importe uniquement via `src/main/secondbrain/core.ts`.
- `scripts/electron-node.mjs` : lance le Node.js intégré à Electron, pour le développement et les tests (dans l'application installée, ce mode est désactivé par les fusibles).
- Vérifier :
    npm run typecheck   (application + moteur)
    npm run test:sb     (136 tests du moteur, exécutés dans Electron)
    npm run sb:check    (compile, puis vérifie le moteur compilé dans un dossier temporaire supprimé à la fin)

## Second Brain — étapes 2 à 12
Rubrique « Second Brain » : base de connaissances en fichiers Markdown (compatibles Obsidian) dans un dossier choisi par l'utilisateur.

- **Source de vérité = les fichiers `.md`.** L'index SQLite (`<coffre>/.secondbrain/index.sqlite`) se reconstruit à partir d'eux.
  Le chemin du coffre est noté dans `<appHome>/secondbrain.json` ; la base Prisma n'est pas modifiée (aucune migration).
- Interface : explorateur (glisser-déposer pour déplacer), éditeur Markdown avec aperçu, suggestions `[[…]]`, propriétés YAML, tags,
  backlinks, recherche, note du jour, modèles (`06_Templates`), favoris, historique + restauration, graphe global/local, sauvegardes du coffre.
- Page projet : encart « Second Brain » (notes du projet, note d'accueil `01_Projets/<Projet>/<Projet>.md`, résumé intelligent + Copier).
  Une note appartient à un projet par `projet_id`, `projet` ou son dossier.
- **Serveur MCP** (`src/main/secondbrain/mcp.ts`) : l'exécutable lancé avec `--mcp` dialogue en stdio avec Claude Desktop (aucun port réseau).
  Les fusibles de sécurité restent intacts. Actions de Claude signées `ia:claude`, journalisées (`.secondbrain/claude-actions.log`) et annulables ;
  suppression, déplacement, validation et remplacement complet passent par une demande d'approbation (`.secondbrain/pending/`).
- Code : `src/main/secondbrain/` (moteur partagé app + MCP), `src/main/ipc/secondbrain.ts`, `src/shared/secondbrain.ts`, `src/preload/secondbrain.ts`,
  `src/renderer/src/pages/SecondBrainPage.tsx`, `src/renderer/src/components/secondbrain/`.
- Tests : `npm run test:sb` (moteur), `npm run test:sb:e2e` (interface, 32 vérifications), `npm run test:mcp` (serveur MCP, 24 vérifications).
  Sous Linux sans écran : préfixer par `xvfb-run -a`.

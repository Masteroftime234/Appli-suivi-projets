# second-brain-core — Étapes 1 à 7

Noyau indépendant du module Second Brain. Aucune dépendance à Electron, React ni Prisma, aucune dépendance npm d'exécution (l'index utilise le module `node:sqlite` intégré à Node ; il affiche un avertissement « experimental » que les scripts `npm` masquent).

## Contenu

- `src/paths.ts` : validation des chemins (anti `..`, chemins absolus, lecteurs Windows, noms réservés, éléments cachés, liens symboliques).
- `src/frontmatter.ts` : lecture/écriture de l'en-tête YAML sans perte. Les propriétés non modifiées (listes, objets imbriqués, commentaires, clés Obsidian) sont conservées telles quelles.
- `src/noteStore.ts` : lecture, écriture atomique, liste, création de dossier, détection de modification concurrente (hash SHA-256).
- `src/vault.ts` (étape 2) : `initVault`, `checkVault`, `openVault` — création de l'arborescence 00 à 99 et de `.secondbrain/` (`history`, `pending`, `backups`, `config.json`).
- `src/cli.ts` (étape 2) : commandes `init` et `check` pour essayer sans l'application.
- `src/history.ts` (étape 3) : `TrackedStore` — chaque création, modification, suppression et déplacement est journalisé (`.secondbrain/audit.log`) avec ses versions (`.secondbrain/history/objects/`), et peut être annulé.
- `NoteStore.delete()` et `NoteStore.move()` (étape 3) : suppression avec hash obligatoire, déplacement sans écrasement.
- `src/links.ts` (étape 4) : extraction des liens `[[...]]` (alias, sections, intégrations, chemins), des tags (`#tag`, `#a/b`, propriété `tags`), du titre et des alias. Le code, les commentaires et les intégrations de fichiers (images, PDF) sont ignorés.
- `src/vaultIndex.ts` (étape 4) : `VaultIndex` — index SQLite (`.secondbrain/index.sqlite`) avec recherche plein texte, liens, backlinks, tags, et détection des modifications faites hors du module.
- `test/` : 85 tests.

- `src/blobStore.ts` (étape 5) : magasin de contenus par empreinte SHA-256, copie en flux, vérification à l'écriture.
- `src/backup.ts` (étape 5) : `BackupManager` — sauvegardes complètes dédupliquées, rotation, vérification, restauration, sauvegardes automatiques.
- `TrackedStore.onBeforeBulk()` (étape 5) : crochet exécuté avant une annulation groupée (utilisé pour la sauvegarde préalable).

- `src/vocab.ts` (étape 6) : types, statuts et importances reconnus ; accents, majuscules et synonymes acceptés (`Decision`, `valide`, `fonction terminée`…).
- `src/memory.ts` (étape 6) : `Memory` — création de notes typées avec détection des doublons, ajout daté, changement de statut, remplacement, contrôle de cohérence (`lint`).
- Index (étape 6) : colonnes `type`, `statut`, `projet`, `importance` ; filtres de recherche ; `listNotes()` ; les notes obsolètes ou remplacées sont exclues des recherches par défaut.

- `src/similarity.ts` (étape 7) : comparaison de titres et de textes (mots significatifs, sans accents), partagée par les doublons et les contradictions.
- `src/conflicts.ts` (étape 7) : `detectConflicts` — repère les contradictions entre notes ; `rewriteWikilinks` — réécrit des liens `[[…]]` sans toucher au code ni aux alias.
- `Memory` (étape 7) : `conflicts()`, `keepBoth()`, `reject()`, `replaceWithValidation()`, `retargetLinks()`.

## Tester

Node 22.18 ou plus récent.

```
npm test
```

Résultat attendu : `# pass 136`, `# fail 0`.

## Essayer l'initialisation (étape 2)

```
npm run sb -- init "/chemin/vers/Second Brain" --create
npm run sb -- check "/chemin/vers/Second Brain"
```

- `init` ne supprime et n'écrase jamais rien : relancé, il ne crée que ce qui manque.
- Un dossier non vide qui n'est ni un coffre Obsidian ni un coffre Second Brain est refusé, sauf `--allow-non-empty`.
- La racine du disque, le dossier personnel et les dossiers système sont refusés.
- `check` renvoie le code 0 si le coffre est complet, 2 sinon.
- Le chemin du dossier racine est choisi par l'application (réglage). Le module le reçoit en paramètre et ne le stocke pas.

Vérification des types (nécessite `npm i -D typescript @types/node`, vérifiée sans erreur à l'étape 4) :

```
npm run typecheck
```

## Essayer le journal et l'annulation (étape 3)

```
npm run sb -- put "/chemin/Second Brain" "00_Inbox/idée.md" "Version 1" --actor user
npm run sb -- put "/chemin/Second Brain" "00_Inbox/idée.md" "Version 2" --actor ia:claude --session demo
npm run sb -- log "/chemin/Second Brain"
npm run sb -- undo "/chemin/Second Brain" <id affiché par log>
npm run sb -- undo-session "/chemin/Second Brain" demo
```

Principes :

- **Le journal ne contient jamais le texte des notes**, seulement des empreintes SHA-256. Les versions sont stockées à part, par contenu (un même texte n'est stocké qu'une fois).
- **Annuler = une nouvelle modification journalisée.** Annuler une annulation rétablit la modification (rétablissement).
- **Refus si la note a changé depuis** (`CONFLICT`) : on n'écrase jamais un travail plus récent par accident. L'option `force` existe pour une décision explicite de l'utilisateur (la version écrasée reste récupérable).
- **Annulation de session** : de la plus récente à la plus ancienne, arrêt au premier conflit, avec le détail de ce qui reste à annuler.
- Acteurs usuels : `user`, `ia:claude`, `ia:chatgpt`, `externe`, `systeme`.

## Essayer l'index (étape 4)

```
npm run sb -- index "/chemin/Second Brain"
npm run sb -- search "/chemin/Second Brain" "sauvegarde auto" --tag projet --folder 01_Projets
npm run sb -- backlinks "/chemin/Second Brain" "01_Projets/Alpha.md"
npm run sb -- links "/chemin/Second Brain" "01_Projets/Alpha.md"
npm run sb -- unresolved "/chemin/Second Brain"
npm run sb -- orphans "/chemin/Second Brain"
npm run sb -- tags "/chemin/Second Brain" [tag]
```

Principes :

- **L'index est jetable.** Il se reconstruit entièrement depuis les fichiers (`index --rebuild`). Un fichier d'index illisible ou d'une ancienne version est recréé automatiquement. Il sera exclu des sauvegardes (étape 5).
- **Recherche** : sans accents ni casse, dernier mot cherché comme début de mot, `"deux mots"` pour une expression exacte. Le titre, les alias et les tags pèsent plus que le texte. L'en-tête YAML n'est pas cherché. La saisie est toujours mise entre guillemets : aucun opérateur de recherche ne peut être injecté.
- **Liens résolus comme dans Obsidian** : par nom de fichier, ou par fin de chemin si le lien contient `/`. Si plusieurs notes portent le même nom, la plus proche de la racine l'emporte (signalé comme ambigu). Les liens sont résolus à la lecture : créer, déplacer ou supprimer une note met à jour les backlinks sans tout réindexer.
- **Première indexation = état de référence** : rien n'est journalisé (sinon un coffre Obsidian de 2 000 notes remplirait le journal).
- **Modifications externes** : aux synchronisations suivantes, toute note ajoutée, modifiée, supprimée ou déplacée hors du module est journalisée avec l'acteur `externe` (une note disparue et une note apparue avec le même contenu forment un déplacement). Ce qui a été fait par le module n'est jamais pris pour une modification externe, car l'index le compare au journal. Chaque modification externe peut ensuite être annulée comme les autres (`undo`).
- **Contenus conservés** : à l'indexation, le contenu de chaque note est aussi conservé comme version (stockage par contenu) pour que l'état d'avant une modification externe soit récupérable. Désactivable (`keepVersions: false`).
- **Avec l'application** : `VaultIndex.open(tracked)` écoute le journal et met l'index à jour après chaque écriture ; `await index.idle()` attend la fin. `sync()` sert au démarrage et à intervalle régulier pour rattraper ce qui a été fait hors de l'application.

## Essayer les sauvegardes (étape 5)

```
npm run sb -- backup "/chemin/Second Brain" --label "avant refonte"
npm run sb -- backups "/chemin/Second Brain"
npm run sb -- backup-verify "/chemin/Second Brain"
npm run sb -- restore "/chemin/Second Brain" <idSauvegarde> --to "/chemin/Restauration"
npm run sb -- restore "/chemin/Second Brain" <idSauvegarde> --in-place          # simulation seulement
npm run sb -- restore "/chemin/Second Brain" <idSauvegarde> --in-place --yes    # applique
npm run sb -- backup-prune "/chemin/Second Brain" --dry-run
npm run sb -- backup-settings "/chemin/Second Brain" --keep-last 10 --interval-hours 6
```

**Où sont les sauvegardes** : dans `.secondbrain/backups/` (le dossier fait partie du coffre mais n'est jamais sauvegardé lui-même). `objects/` contient les contenus (un même fichier n'est stocké qu'une fois, quel que soit le nombre de sauvegardes), `snapshots/` un petit fichier JSON par sauvegarde, `settings.json` les réglages.

**Ce qui est sauvegardé** : toutes les notes, les pièces jointes, `.obsidian`, le journal, les versions et la configuration du coffre, les dossiers vides. **Exclus** : l'index SQLite (reconstructible), `.git`, `node_modules` (réglable), les fichiers temporaires et le dossier des sauvegardes.

**Sauvegardes automatiques** (`startAuto()` à appeler au lancement de l'application, `stop()` à la fermeture) : une au démarrage si le coffre a changé, puis un contrôle régulier. Rien n'est créé si rien n'a changé. Valeurs par défaut : toutes les 6 heures, rotation « 10 dernières + 1 par jour pendant 7 jours + 1 par semaine pendant 4 semaines ». Les sauvegardes épinglées et les sauvegardes de sécurité de moins de 14 jours ne sont jamais supprimées, et la plus récente est toujours conservée.

**Avant une annulation groupée** (`undoSession` sur plus d'une modification), `backups.attach()` crée une sauvegarde `pre-bulk`. Si elle échoue, l'annulation est abandonnée sans rien modifier.

**Restaurer**

- `--to <dossier>` : copie complète dans un NOUVEAU dossier vide. C'est la méthode sans risque : le coffre actuel n'est pas touché, y compris le journal et les versions.
- `--in-place` : remet le coffre actuel dans l'état de la sauvegarde. Une sauvegarde de sécurité est TOUJOURS créée avant (elle sert à annuler la restauration). Fichiers modifiés remplacés, fichiers absents de la sauvegarde supprimés, éléments exclus jamais touchés. Le dossier `.secondbrain` (journal, versions, configuration) n'est pas modifié, sauf `--include-internal`. Les notes restaurées sont journalisées (acteur `systeme`) et peuvent être annulées une par une.
- Une sauvegarde incomplète, altérée ou dont un chemin sort du coffre est refusée AVANT toute modification.

## Essayer le cycle de vie de la mémoire (étape 6)

```
npm run sb -- new "<coffre>" "Système de sauvegarde des maisons" --type decision --projet "Les Royaumes oubliés" --body "Sauvegarde toutes les 5 minutes."
npm run sb -- new "<coffre>" "Système de sauvegarde" --type decision --projet "Les Royaumes oubliés" --actor ia:claude   # refusé : doublon probable
npm run sb -- append "<coffre>" "04_Décisions/Système de sauvegarde des maisons.md" "Ajout : version 2." --actor ia:claude
npm run sb -- validate "<coffre>" "04_Décisions/Système de sauvegarde des maisons.md"
npm run sb -- supersede "<coffre>" "<ancienne.md>" "<nouvelle.md>"
npm run sb -- search "<coffre>" "sauvegarde" --obsolete
npm run sb -- lint "<coffre>"
```

**Types** : `information`, `idée`, `hypothèse`, `décision`, `fonction-terminée`, `fonction-à-faire`, `bug`.
**Statuts** : `brouillon` → `proposé` → `validé` → `obsolète` ou `remplacé`. **Importance** : `critique`, `normale`, `faible`.
Les propriétés écrites par le module : `id`, `type`, `statut`, `importance`, `projet`, `sujet`, `tags`, `source`, `créé`, `modifié`, puis selon les cas `revue`, `obsolète_depuis`, `obsolète_raison`, `remplacé_par`, `remplace`. Les notes qui n'en ont pas (notes libres écrites dans Obsidian) restent valides et ne sont jamais modifiées par le cycle de vie.

**Règles pour les IA** (les acteurs `ia:*`) :

- Une IA crée en `proposé` (ou `brouillon`), jamais en `validé`.
- Seul l'utilisateur peut valider, déclarer une note obsolète, la remplacer ou la déclarer relue. Une IA qui essaie reçoit l'erreur `APPROVAL_REQUIRED` : à l'étape 8, cette erreur deviendra une demande d'approbation affichée dans l'application.
- Une IA ne modifie pas non plus une note déjà validée, obsolète ou remplacée sans approbation. Elle peut ajouter à une note `brouillon` ou `proposé`, ou à une note libre.
- Chaque ajout est daté, signé (`ia:claude`), journalisé et annulable.

**Anti-doublons** : avant de créer, `createNote` cherche une note qui a le même titre (accents, majuscules et ponctuation ignorés), un titre proche (mots communs), ou un contenu quasi identique. Si une note active ressemble à plus de 75 %, rien n'est créé : la réponse `duplicate` liste les notes proches pour que l'IA les mette à jour. Deux projets différents ne sont jamais considérés comme des doublons ; un type différent abaisse le score ; une note obsolète ne bloque pas. Pour passer outre : `force` avec une `justification` (10 caractères minimum), qui est enregistrée dans le journal.

**Notes obsolètes** : jamais supprimées, exclues des recherches et du compte par défaut. Pour les voir : `--obsolete`, ou `--statut obsolète`.

**Remplacement** (`supersede`) : l'ancienne note devient `remplacé` avec `remplacé_par: "[[Nouvelle]]"`, la nouvelle reçoit `remplace: ["[[Ancienne]]"]`. Les liens apparaissent dans le graphe. Les deux modifications forment une session : `undo-session` les annule ensemble.

**Contrôle** (`lint`) : valeurs inconnues ou mal écrites, remplacement incomplet ou cassé, identifiants en double, propositions oubliées (30 jours), notes validées à relire (180 jours), notes rangées dans le mauvais dossier. Code de sortie 2 s'il y a au moins une erreur. Rien n'est modifié.

## Essayer la détection des contradictions (étape 7)

```
npm run sb -- new "<coffre>" "Taxe sur les ventes" --type decision --projet "Les Royaumes oubliés" --sujet taxes --statut validé --body "La taxe est de 5 %."
npm run sb -- new "<coffre>" "Nouvelle taxe du marché" --type decision --projet "Les Royaumes oubliés" --sujet taxes --body "La taxe passe à 8 %." --actor ia:claude
npm run sb -- conflicts "<coffre>"
npm run sb -- supersede "<coffre>" "<ancienne.md>" "<nouvelle.md>" --validate-new
npm run sb -- keep-both "<coffre>" "<a.md>" "<b.md>" --reason "Deux marchés distincts, deux taux"
npm run sb -- reject "<coffre>" "<note.md>" --reason "Trop chère pour les joueurs"
npm run sb -- relink "<coffre>" "<source.md>" "<ancienne.md>" "<nouvelle.md>"
```

**Les trois signaux** (heuristique : le module compare des champs et des mots, il ne comprend pas le sens) :

1. `meme-sujet` : deux décisions actives du même projet ont le même `sujet` (comparé sans accents ni majuscules). Renseigner `sujet` à la création d'une décision est donc ce qui rend la détection fiable.
2. `quasi-doublon-actif` : deux notes actives du même type et du même projet ont des titres très proches (75 %) ou un contenu quasi identique (80 %).
3. `lien-vers-remplace` : une note active pointe, dans son texte, vers une note remplacée.

**Gravité** : `conflit` (deux notes validées), `a-arbitrer` (une validée, une en attente), `information` (rien n'est validé). Les notes obsolètes ou remplacées, les notes qui déclarent coexister et les notes dont l'une remplace l'autre ne sont jamais signalées.

**Automatique** : à la création d'une décision, et quand une note passe à « validé », les contradictions éventuelles sont renvoyées avec le résultat. La création n'est jamais bloquée par une contradiction (contrairement à un doublon).

**Résolutions proposées** (le module ne tranche jamais ; seul l'utilisateur applique) :

- **Remplacer** l'une par l'autre (`supersede`, avec `--validate-new` si la nouvelle n'est pas encore validée). Pour deux notes validées, les deux sens sont proposés ; le plus vraisemblable (ancienne → récente, d'après `créé`) vient en premier. C'est une suggestion : vérifiez avant d'appliquer.
- **Garder les deux** (`keep-both`) : raison obligatoire ; chaque note reçoit `coexiste_avec`, et le conflit n'est plus signalé. Annulable.
- **Rejeter** (`reject`) : la note devient obsolète avec la raison (jamais supprimée).
- **Mettre à jour les liens** (`relink`) : dans le texte uniquement, en conservant `#titre`, `|alias` et `![[…]]` ; le code n'est pas modifié.

Toutes les résolutions sont réservées à l'utilisateur (une IA reçoit `APPROVAL_REQUIRED`), sauf `relink` sur une note qui n'est ni validée, ni obsolète, ni remplacée. Chaque résolution est journalisée et annulable ; celles qui touchent deux notes forment une session (`undo-session`).

## Règles d'écriture

`write()` exige l'une de ces options, sinon erreur `MISSING_PRECONDITION` :

- `createOnly` : création seulement, refuse si la note existe.
- `expectedHash` : modification seulement si le contenu n'a pas changé depuis la lecture.
- `overwrite` : écrasement volontaire (actions explicites de l'utilisateur uniquement).

## Limites connues

- Contradictions : sans `sujet`, une décision n'est comparée aux autres que par la ressemblance des titres et des contenus. Deux décisions contradictoires aux titres très différents et sans `sujet` commun ne sont pas repérées.
- Contradictions : le module ne détecte pas les contradictions de fond à l'intérieur de notes de sujets ou de formulations différents (ex. « 5 % » dans une note et « 8 % » dans une autre qui n'ont ni sujet ni titre en commun).
- Contradictions : un lien vers une note remplacée placé dans les propriétés d'une note est signalé mais doit être corrigé à la main.
- Contradictions : l'ancienneté d'une note est estimée par sa date `créé` (au jour près), puis par sa date de dernière modification : elle peut se tromper quand deux notes sont créées le même jour.

- Cycle de vie : la détection de doublons est approximative (comparaison de mots, sans compréhension du sens). Elle peut laisser passer deux notes formulées très différemment, ou bloquer à tort deux notes proches : dans ce cas `force` avec justification.
- Cycle de vie : les notes écrites dans Obsidian ne sont pas vérifiées au moment de l'écriture ; leurs statuts ne sont contrôlés que par `lint`.
- Index : passer à cette version reconstruit l'index automatiquement (version 2). Rien d'irremplaçable n'y est stocké.

- Sauvegardes : les fichiers exclus ou non pris en charge (liens symboliques, noms interdits par le module, fichiers plus gros que la limite réglée, 500 Mo par défaut) ne sont pas sauvegardés ; la liste est affichée à la création et conservée dans la sauvegarde.
- Sauvegardes : pour aller vite, un fichier dont la taille et la date n'ont pas changé n'est pas relu. Une modification de même taille ET de même date (très rare) n'est détectée qu'avec `backup --deep`.
- Sauvegardes : elles sont stockées dans le coffre lui-même, donc elles protègent d'une erreur ou d'une mauvaise manipulation mais pas de la perte du disque. Pour cela, copiez régulièrement `.secondbrain/backups/` (ou une restauration `--to`) sur un autre disque ou un service de stockage.
- Restauration en place : ne modifiez pas le coffre (Obsidian, IA, MCP) pendant son déroulement. Une interruption en cours de route laisse un état mixte, mais le message d'erreur donne la sauvegarde de sécurité qui ramène à l'état d'avant.
- Restauration : sur macOS et Windows, deux fichiers qui ne diffèrent que par la casse bloquent la restauration (message explicite).
- Le verrou entre processus (application et serveur MCP) ne protège que les opérations de sauvegarde entre elles, pas les écritures de notes.

- Les modifications externes sont détectées à la synchronisation, pas en temps réel (l'observation des fichiers viendra avec l'interface). Entre deux synchronisations, une édition externe n'est pas encore journalisée.
- La synchronisation rapide compare taille et date : une édition externe de même taille ET de même date n'est vue qu'avec `index --deep`.
- Si une note change pendant la synchronisation, elle est reportée à la suivante (`deferred`) plutôt que journalisée de travers. Une modification faite par le module au tout même instant qu'une synchronisation peut rester ambiguë ; dans ce cas la note est reportée, jamais perdue.
- Une modification externe n'est annulable que si son contenu précédent a été conservé : c'est le cas pour toute note indexée avec `keepVersions` (par défaut). Une note modifiée avant sa première indexation n'a pas d'état antérieur.
- Les intégrations de fichiers (`![[image.png]]`, PDF, etc.) ne sont pas retenues comme liens ; les pièces jointes seront traitées avec les sauvegardes.
- La synchronisation garde en mémoire le contenu des notes nouvelles ou modifiées : sans souci pour un coffre personnel, à surveiller pour une première indexation de plusieurs dizaines de milliers de notes.
- Les écritures sans espaces (chinois, japonais) ne sont pas découpées finement par la recherche.
- Un lien dont la cible a une extension de fichier absente de la liste connue (images, PDF, audio, vidéo, bureautique) est traité comme un lien vers une note.
- Si l'écriture de la note réussit mais que l'écriture du journal échoue, l'erreur le dit explicitement (la modification est faite mais non journalisée).
- Les versions ne sont jamais supprimées pour l'instant : la rotation et le nettoyage viendront avec les sauvegardes (étape 5).
- Un renommage qui ne change que la casse (`a.md` vers `A.md`) est refusé sur les systèmes insensibles à la casse.
- La suppression est définitive côté disque (pas de corbeille système) : la récupération passe par `undo` ou `restoreVersion`.

- Le YAML n'est pas interprété en entier : seuls les textes, nombres, booléens, null et listes de textes sont lus. Les structures complexes sont conservées mais `get()` renvoie `undefined`.
- Un lien symbolique remplacé entre la vérification et l'écriture (TOCTOU) n'est pas couvert. Risque jugé acceptable en usage local mono-utilisateur.
- `createOnly` vérifie l'existence avant d'écrire : deux écritures simultanées exactement au même instant ne sont pas arbitrées.
- Les liens symboliques et jonctions sont refusés, y compris ceux qui pointent à l'intérieur du coffre.
- La détection des dossiers existants ignore la casse et la forme Unicode (macOS), mais ce comportement n'a été vérifié que sous Linux.
- Les dossiers `01_Projets/<projet>` ne sont pas encore créés : ils viendront avec la liaison aux projets existants.
- Tests exécutés sous Linux uniquement ; Windows et macOS restent à vérifier.

import { SecondBrainError } from './errors.ts';
import { BackupManager } from './backup.ts';
import { TrackedStore } from './history.ts';
import type { Conflict } from './conflicts.ts';
import { Memory } from './memory.ts';
import { checkVault, initVault } from './vault.ts';
import { VaultIndex } from './vaultIndex.ts';

const USAGE = `Usage :
  node src/cli.ts init <dossier> [--create] [--allow-non-empty]
  node src/cli.ts check <dossier>
  node src/cli.ts put <dossier> <chemin.md> <texte> [--actor X] [--session X]
  node src/cli.ts rm <dossier> <chemin.md> [--actor X] [--session X]
  node src/cli.ts log <dossier> [chemin.md] [--limit N]
  node src/cli.ts undo <dossier> <idModification> [--force] [--actor X]
  node src/cli.ts undo-session <dossier> <session> [--force] [--actor X]
  node src/cli.ts index <dossier> [--deep] [--rebuild] [--no-journal]
  node src/cli.ts search <dossier> <requête> [--limit N] [--tag X] [--folder X]
  node src/cli.ts backlinks <dossier> <chemin.md>
  node src/cli.ts links <dossier> <chemin.md>
  node src/cli.ts unresolved <dossier>
  node src/cli.ts orphans <dossier>
  node src/cli.ts tags <dossier> [tag]
  node src/cli.ts backup <dossier> [--label X] [--force] [--deep]
  node src/cli.ts backups <dossier>
  node src/cli.ts backup-verify <dossier> [idSauvegarde] [--quick]
  node src/cli.ts restore <dossier> <idSauvegarde> --to <nouveauDossier>
  node src/cli.ts restore <dossier> <idSauvegarde> --in-place [--yes] [--include-internal]
  node src/cli.ts backup-prune <dossier> [--dry-run]
  node src/cli.ts backup-pin <dossier> <idSauvegarde> [--unpin]
  node src/cli.ts backup-settings <dossier> [--auto on|off] [--on-startup on|off] [--interval-hours N] [--keep-last N] [--keep-daily N] [--keep-weekly N] [--keep-monthly N]
  node src/cli.ts backup-auto <dossier> [--startup]
  node src/cli.ts new <dossier> <titre> --type T [--projet P] [--body TEXTE] [--tags a,b] [--statut S] [--importance I] [--sujet S] [--folder F] [--force --justification TEXTE] [--actor X]
  node src/cli.ts similar <dossier> <titre> [--body TEXTE] [--type T] [--projet P]
  node src/cli.ts append <dossier> <chemin.md> <texte> [--actor X]
  node src/cli.ts status <dossier> <chemin.md> <statut> [--reason TEXTE] [--actor X]
  node src/cli.ts validate <dossier> <chemin.md>
  node src/cli.ts obsolete <dossier> <chemin.md> --reason TEXTE
  node src/cli.ts supersede <dossier> <ancienne.md> <nouvelle.md>
  node src/cli.ts review <dossier> <chemin.md>
  node src/cli.ts lint <dossier>
  node src/cli.ts conflicts <dossier> [chemin.md] [--projet P]
  node src/cli.ts keep-both <dossier> <a.md> <b.md> --reason TEXTE
  node src/cli.ts reject <dossier> <chemin.md> --reason TEXTE
  node src/cli.ts relink <dossier> <source.md> <ancienne.md> <nouvelle.md>
  node src/cli.ts supersede <dossier> <ancienne.md> <nouvelle.md> [--validate-new]

  init          crée les dossiers 00 à 99 et .secondbrain (n'écrase jamais rien)
  check         affiche l'état du coffre sans rien modifier
  put           crée la note, ou la met à jour si elle existe (journalisé)
  rm            supprime la note (journalisé, récupérable par undo)
  log           affiche le journal des modifications
  undo          annule une modification (refusé si la note a changé depuis, sauf --force)
  undo-session  annule toutes les modifications d'une session
  index         met à jour l'index (recherche, liens, tags) et journalise les modifications faites hors du module
  search        recherche plein texte (sans accents ni casse ; "deux mots" pour une expression)
  backlinks     notes qui pointent vers cette note
  links         liens sortants d'une note (les liens sans cible sont signalés)
  unresolved    liens qui ne mènent à aucune note
  orphans       notes sans lien entrant ni sortant
  tags          tags et nombre de notes ; avec un tag, la liste des notes (sous-tags inclus)
  backup        crée une sauvegarde complète du coffre (rien n'est créé si rien n'a changé)
  backups       liste les sauvegardes et la place utilisée
  backup-verify contrôle les sauvegardes (relecture complète, ou --quick : présence et taille)
  restore       --to : restaure dans un NOUVEAU dossier vide (sans risque) ;
                --in-place : remet le coffre actuel dans l'état de la sauvegarde. Sans --yes, affiche seulement
                ce qui serait fait. Une sauvegarde de sécurité est toujours créée avant.
  backup-prune  applique la rotation (dernières, quotidiennes, hebdomadaires) ; --dry-run : simulation
  backup-pin    épingle une sauvegarde (jamais supprimée par la rotation)
  backup-settings affiche ou modifie les réglages des sauvegardes automatiques
  backup-auto   exécute une passe de sauvegarde automatique (comme le ferait l'application)
  new           crée une note typée ; refuse (et liste les notes proches) s'il existe déjà un doublon probable
  similar       cherche les notes qui ressemblent à un titre ou à un texte, sans rien créer
  append        ajoute un paragraphe daté à une note existante (sans effet si le texte y est déjà)
  status        change le statut (brouillon, proposé, validé, obsolète) ; validé et obsolète : utilisateur seulement
  validate      passe la note à « validé »
  obsolete      passe la note à « obsolète » (jamais supprimée) avec la raison
  supersede     remplace une note par une autre (ancienne « remplacé », nouvelle « remplace »)
  review        note qu'une connaissance validée a été relue aujourd'hui
  lint          contrôle la cohérence des types, statuts, remplacements et dates de revue
  search        accepte aussi --type, --projet, --statut et --obsolete (inclure les notes obsolètes ou remplacées)
  conflicts     repère les contradictions : décisions de même sujet, notes actives quasi identiques, liens vers une note remplacée
                (code de sortie 2 s'il y a au moins un conflit entre deux notes validées)
  keep-both     « garder les deux » : les deux notes déclarent qu'elles coexistent (raison obligatoire)
  reject        « rejeter » : la note devient obsolète avec la raison
  relink        met à jour, dans le texte d'une note, les liens vers une note remplacée
  supersede     avec --validate-new : valide d'abord la nouvelle note, puis remplace l'ancienne`;

const BOOLEAN_FLAGS = new Set([
  '--create', '--allow-non-empty', '--force', '--deep', '--rebuild', '--no-journal',
  '--in-place', '--yes', '--dry-run', '--quick', '--include-internal', '--unpin', '--startup', '--obsolete', '--validate-new',
]);
const VALUE_FLAGS = new Set([
  '--actor', '--session', '--limit', '--tag', '--folder',
  '--label', '--to', '--auto', '--on-startup', '--interval-hours', '--keep-last', '--keep-daily', '--keep-weekly', '--keep-monthly',
  '--type', '--projet', '--statut', '--importance', '--sujet', '--body', '--tags', '--justification', '--reason',
]);

function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  const units = ['Ko', 'Mo', 'Go', 'To'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}

interface Parsed {
  positional: string[];
  flags: Map<string, string | true>;
}

function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      if (BOOLEAN_FLAGS.has(arg)) flags.set(arg, true);
      else if (VALUE_FLAGS.has(arg)) {
        const value = argv[++i];
        if (value === undefined) throw new Error(`Valeur manquante pour ${arg}`);
        flags.set(arg, value);
      } else throw new Error(`Option inconnue : ${arg}`);
    } else positional.push(arg);
  }
  return { positional, flags };
}

const text = (v: string | true | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

function printConflicts(conflicts: Conflict[]): void {
  for (const c of conflicts) {
    console.log(`${c.level.toUpperCase()} | ${c.kind} | ${c.paths.join('  <->  ')}`);
    console.log(`    ${c.message}`);
    if (c.reasons.length > 0) console.log(`    Raisons : ${c.reasons.join(' ; ')}`);
    c.resolutions.forEach((r) => console.log(`    - ${r.action} : ${r.label}`));
  }
  if (conflicts.length === 0) console.log('Aucune contradiction repérée.');
}

async function main(argv: string[]): Promise<number> {
  let parsed: Parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${USAGE}`);
    return 1;
  }
  const { positional, flags } = parsed;
  const [command, dir, ...rest] = positional;
  const need = (n: number): boolean => rest.length === n;
  const ctx = { actor: text(flags.get('--actor')), sessionId: text(flags.get('--session')) };

  if (!command || !dir) {
    console.error(USAGE);
    return 1;
  }

  switch (command) {
    case 'init': {
      if (!need(0)) break;
      const report = await initVault(dir, {
        createRoot: flags.has('--create'),
        allowNonEmpty: flags.has('--allow-non-empty'),
      });
      console.log(`Coffre : ${report.root}`);
      console.log(`Identifiant : ${report.vaultId}${report.configCreated ? ' (nouveau)' : ''}`);
      console.log(`Dossiers créés (${report.createdFolders.length}) : ${report.createdFolders.join(', ') || 'aucun'}`);
      console.log(`Dossiers déjà présents (${report.existingFolders.length}) : ${report.existingFolders.join(', ') || 'aucun'}`);
      if (report.isObsidianVault) console.log('Un dossier .obsidian existe : coffre Obsidian détecté, rien n\'y a été modifié.');
      return 0;
    }
    case 'check': {
      if (!need(0)) break;
      const status = await checkVault(dir);
      console.log(`Coffre : ${status.root}`);
      console.log(`Dossier existant : ${status.exists ? 'oui' : 'non'}`);
      console.log(`Dossiers manquants : ${status.missingFolders.join(', ') || 'aucun'}`);
      console.log(`Configuration : ${status.configValid ? 'valide' : status.hasConfig ? 'INVALIDE' : 'absente'}`);
      console.log(`Coffre Obsidian : ${status.isObsidianVault ? 'oui' : 'non'}`);
      console.log(status.complete ? 'État : complet' : 'État : incomplet');
      return status.complete ? 0 : 2;
    }
    case 'put': {
      if (!need(2)) break;
      const tracked = await TrackedStore.open(dir);
      const existing = await tracked.store.readIfExists(rest[0]);
      const result = existing
        ? await tracked.update(rest[0], rest[1], existing.hash, ctx)
        : await tracked.create(rest[0], rest[1], ctx);
      console.log(result.entry ? `${result.entry.action} ${result.entry.path} (${result.entry.id})` : 'Aucun changement.');
      return 0;
    }
    case 'rm': {
      if (!need(1)) break;
      const tracked = await TrackedStore.open(dir);
      const current = await tracked.store.read(rest[0]);
      const result = await tracked.remove(rest[0], current.hash, ctx);
      console.log(`delete ${current.path} (${result.entry?.id})`);
      return 0;
    }
    case 'log': {
      if (rest.length > 1) break;
      const tracked = await TrackedStore.open(dir);
      const limit = text(flags.get('--limit'));
      const { changes, skippedLines } = await tracked.changes({ path: rest[0], limit: limit ? Number(limit) : undefined });
      for (const c of changes) {
        const where = c.fromPath ? `${c.fromPath} -> ${c.path}` : c.path;
        const tags = [c.undoes ? `annule ${c.undoes}` : '', c.undone ? 'ANNULÉE' : ''].filter(Boolean).join(' ');
        console.log(`${c.id} | ${c.ts} | ${c.actor} | ${c.action} | ${where}${tags ? ` | ${tags}` : ''}`);
      }
      if (changes.length === 0) console.log('Journal vide.');
      if (skippedLines > 0) console.log(`(${skippedLines} ligne(s) illisible(s) ignorée(s))`);
      return 0;
    }
    case 'index': {
      if (!need(0)) break;
      const tracked = await TrackedStore.open(dir);
      const index = await VaultIndex.open(tracked, { attach: false });
      try {
        const r = flags.has('--rebuild')
          ? await index.rebuild()
          : await index.sync({ deep: flags.has('--deep'), journalExternal: !flags.has('--no-journal') });
        console.log(r.baseline ? 'Première indexation (état de référence : rien n\'est journalisé).' : 'Synchronisation terminée.');
        console.log(`Ajoutées ${r.added}, modifiées ${r.updated}, supprimées ${r.removed}, déplacées ${r.moved}, inchangées ${r.unchanged}.`);
        console.log(`Modifications externes journalisées : ${r.journaled}${r.deferred ? ` ; reportées (en cours de modification) : ${r.deferred}` : ''}.`);
        for (const e of r.errors) console.log(`Ignorée : ${e.path} — ${e.message}`);
        return r.errors.length > 0 ? 2 : 0;
      } finally {
        index.close();
      }
    }
    case 'search': {
      if (!need(1)) break;
      const index = await VaultIndex.open(await TrackedStore.open(dir), { attach: false });
      try {
        const limit = text(flags.get('--limit'));
        const hits = index.search(rest[0], {
          limit: limit ? Number(limit) : undefined, tag: text(flags.get('--tag')), folder: text(flags.get('--folder')),
          type: text(flags.get('--type')), projet: text(flags.get('--projet')), statut: text(flags.get('--statut')),
          includeObsolete: flags.has('--obsolete'),
        });
        for (const h of hits) console.log(`${h.path} | ${h.title}${h.statut ? ` | ${h.statut}` : ''}${h.tags.length ? ` | #${h.tags.join(' #')}` : ''}\n    ${h.snippet.replace(/\s+/g, ' ')}`);
        if (hits.length === 0) console.log(index.stats().notes === 0 ? 'Aucun résultat (l\'index est vide : lancez d\'abord « index »).' : 'Aucun résultat.');
        return 0;
      } finally {
        index.close();
      }
    }
    case 'backlinks':
    case 'links': {
      if (!need(1)) break;
      const index = await VaultIndex.open(await TrackedStore.open(dir), { attach: false });
      try {
        if (command === 'backlinks') {
          const list = index.backlinks(rest[0]);
          for (const b of list) console.log(`${b.path} (ligne ${b.line}) | ${b.title}`);
          if (list.length === 0) console.log('Aucun lien entrant.');
        } else {
          const list = index.outlinks(rest[0]);
          for (const l of list) console.log(`ligne ${l.line} | [[${l.raw}]] -> ${l.target ?? 'SANS CIBLE'}${l.ambiguous ? ' (plusieurs notes portent ce nom)' : ''}`);
          if (list.length === 0) console.log('Aucun lien sortant.');
        }
        return 0;
      } finally {
        index.close();
      }
    }
    case 'unresolved':
    case 'orphans':
    case 'tags': {
      if (command === 'tags' ? rest.length > 1 : rest.length !== 0) break;
      const index = await VaultIndex.open(await TrackedStore.open(dir), { attach: false });
      try {
        if (command === 'unresolved') {
          const list = index.unresolved();
          for (const u of list) console.log(`${u.path} (ligne ${u.line}) | [[${u.raw}]]`);
          if (list.length === 0) console.log('Aucun lien sans cible.');
        } else if (command === 'orphans') {
          const list = index.orphans();
          for (const p of list) console.log(p);
          if (list.length === 0) console.log('Aucune note orpheline.');
        } else if (rest[0]) {
          for (const p of index.notesByTag(rest[0])) console.log(p);
        } else {
          for (const t of index.tags()) console.log(`#${t.tag} | ${t.count}`);
        }
        return 0;
      } finally {
        index.close();
      }
    }
    case 'undo': {
      if (!need(1)) break;
      const tracked = await TrackedStore.open(dir);
      const result = await tracked.undo(rest[0], ctx, { force: flags.has('--force') });
      console.log(`Annulé : ${result.entry?.action} ${result.entry?.path} (${result.entry?.id})`);
      return 0;
    }
    case 'undo-session': {
      if (!need(1)) break;
      const tracked = await TrackedStore.open(dir);
      (await BackupManager.open(tracked)).attach(); // sauvegarde préalable automatique avant une annulation groupée
      const result = await tracked.undoSession(rest[0], ctx, { force: flags.has('--force') });
      console.log(`Annulées : ${result.undone.length}`);
      if (result.failed) {
        console.log(`Arrêt sur ${result.failed.id} [${result.failed.code}] ${result.failed.message}`);
        console.log(`Restantes : ${result.remaining.length + 1}`);
        return 2;
      }
      return 0;
    }
    case 'backup': {
      if (!need(0)) break;
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const r = await backups.createSnapshot({
        reason: 'manual', label: text(flags.get('--label')), force: flags.has('--force'), full: flags.has('--deep'),
      });
      if (r.created) console.log(`Sauvegarde créée : ${r.snapshot.id} (${r.snapshot.files} fichier(s), ${formatBytes(r.snapshot.bytes)})`);
      else console.log(`Aucun changement depuis la dernière sauvegarde (${r.snapshot.id}).`);
      for (const w of r.warnings) console.log(`Attention : ${w}`);
      if (r.skipped.length > 0) {
        console.log(`Ignorés (${r.skipped.length}) :`);
        for (const sk of r.skipped.slice(0, 20)) console.log(`  ${sk.path} — ${sk.reason}`);
      }
      return 0;
    }
    case 'backups': {
      if (!need(0)) break;
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const { snapshots, invalid } = await backups.list();
      for (const sn of snapshots) {
        const tags = [sn.pinned ? 'ÉPINGLÉE' : '', sn.label ?? '', sn.skipped ? `${sn.skipped} ignoré(s)` : ''].filter(Boolean).join(' ');
        console.log(`${sn.id} | ${sn.createdAt} | ${sn.reason} | ${sn.files} fichier(s) | ${formatBytes(sn.bytes)}${tags ? ` | ${tags}` : ''}`);
      }
      if (snapshots.length === 0) console.log('Aucune sauvegarde.');
      for (const id of invalid) console.log(`ILLISIBLE : ${id}`);
      const usage = await backups.usage();
      console.log(`Place utilisée : ${formatBytes(usage.bytes)} (${usage.blobs} contenu(s) distinct(s))`);
      return invalid.length > 0 ? 2 : 0;
    }
    case 'backup-verify': {
      if (rest.length > 1) break;
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const ids = rest[0] ? [rest[0]] : (await backups.list()).snapshots.map((x) => x.id);
      let bad = 0;
      for (const id of ids) {
        const v = await backups.verify(id, { deep: !flags.has('--quick') });
        console.log(`${id} | ${v.ok ? 'OK' : 'PROBLÈME'} | ${v.checked} fichier(s) contrôlé(s)`);
        for (const m of v.missing) console.log(`  manquant : ${m.path}`);
        for (const c of v.corrupt) console.log(`  altéré : ${c.path}`);
        if (!v.ok) bad++;
      }
      if (ids.length === 0) console.log('Aucune sauvegarde.');
      return bad > 0 ? 2 : 0;
    }
    case 'restore': {
      if (!need(1)) break;
      const to = text(flags.get('--to'));
      const inPlace = flags.has('--in-place');
      if ((to === undefined) === !inPlace) {
        console.error('Choisissez --to <nouveauDossier> ou --in-place.');
        return 1;
      }
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const options = { to, inPlace, includeInternal: flags.has('--include-internal') };
      if (inPlace && !flags.has('--yes')) {
        const plan = await backups.planRestore(rest[0], options);
        console.log(`Simulation de la restauration de ${plan.snapshotId} dans le coffre actuel :`);
        console.log(`  à écrire : ${plan.toWrite.length} fichier(s) (${formatBytes(plan.bytesToWrite)})`);
        for (const w of plan.toWrite.slice(0, 20)) console.log(`    ${w.reason === 'missing' ? '+' : '~'} ${w.path}`);
        console.log(`  à supprimer : ${plan.toDelete.length} fichier(s)`);
        for (const d of plan.toDelete.slice(0, 20)) console.log(`    - ${d}`);
        console.log(`  inchangés : ${plan.unchanged}`);
        if (plan.missingBlobs.length > 0) console.log(`  SAUVEGARDE INCOMPLÈTE : ${plan.missingBlobs.length} contenu(s) manquant(s)`);
        console.log('Rien n\'a été modifié. Ajoutez --yes pour appliquer (une sauvegarde de sécurité sera créée avant).');
        return 2;
      }
      const report = await backups.restore(rest[0], options);
      if (report.restoredTo) console.log(`Restauré dans : ${report.restoredTo} (${report.written} fichier(s))`);
      else {
        console.log(`Coffre restauré : ${report.written} écrit(s), ${report.deleted} supprimé(s), ${report.unchanged} inchangé(s).`);
        console.log(`Sauvegarde de sécurité : ${report.safetySnapshotId} (pour annuler cette restauration)`);
      }
      for (const w of report.warnings) console.log(`Attention : ${w}`);
      return 0;
    }
    case 'backup-prune': {
      if (!need(0)) break;
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const r = await backups.prune({ dryRun: flags.has('--dry-run') });
      console.log(`${flags.has('--dry-run') ? 'Simulation : ' : ''}${r.removed.length} sauvegarde(s) supprimée(s), ${r.kept.length} conservée(s), ${formatBytes(r.freedBytes)} libéré(s).`);
      for (const id of r.removed) console.log(`  - ${id}`);
      return 0;
    }
    case 'backup-pin': {
      if (!need(1)) break;
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const r = await backups.pin(rest[0], !flags.has('--unpin'));
      console.log(`${r.id} : ${r.pinned ? 'épinglée' : 'dépinglée'}`);
      return 0;
    }
    case 'backup-settings': {
      if (!need(0)) break;
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const onOff = (name: string): boolean | undefined => {
        const v = text(flags.get(name));
        if (v === undefined) return undefined;
        if (v !== 'on' && v !== 'off') throw new Error(`${name} attend on ou off`);
        return v === 'on';
      };
      const num = (name: string): number | undefined => {
        const v = text(flags.get(name));
        return v === undefined ? undefined : Number(v);
      };
      const patch = {
        autoEnabled: onOff('--auto'),
        onStartup: onOff('--on-startup'),
        intervalHours: num('--interval-hours'),
        retention: {
          keepLast: num('--keep-last'), keepDaily: num('--keep-daily'),
          keepWeekly: num('--keep-weekly'), keepMonthly: num('--keep-monthly'),
        },
      };
      const clean = JSON.parse(JSON.stringify(patch)) as typeof patch;
      const changed = Object.keys(clean).length > 0 && JSON.stringify(clean) !== '{"retention":{}}';
      const settings = changed ? await backups.setSettings(clean) : await backups.getSettings();
      console.log(JSON.stringify(settings, null, 2));
      return 0;
    }
    case 'backup-auto': {
      if (!need(0)) break;
      const backups = await BackupManager.open(await TrackedStore.open(dir));
      const r = await backups.autoSnapshot(flags.has('--startup') ? 'startup' : 'interval');
      if (r.action === 'created') console.log(`Sauvegarde automatique créée : ${r.snapshot.id}${r.pruned.length ? ` (${r.pruned.length} ancienne(s) supprimée(s))` : ''}`);
      else if (r.action === 'skipped-unchanged') console.log('Rien n\'a changé depuis la dernière sauvegarde.');
      else if (r.action === 'skipped-recent') console.log('Dernière sauvegarde trop récente : rien à faire.');
      else console.log('Sauvegardes automatiques désactivées.');
      return 0;
    }
    case 'new':
    case 'similar':
    case 'append':
    case 'status':
    case 'validate':
    case 'obsolete':
    case 'supersede':
    case 'review':
    case 'lint':
    case 'conflicts':
    case 'keep-both':
    case 'reject':
    case 'relink': {
      const expected: Record<string, number> = { new: 1, similar: 1, append: 2, status: 2, validate: 1, obsolete: 1, supersede: 2, review: 1, lint: 0, 'keep-both': 2, reject: 1, relink: 3 };
      if (command === 'conflicts' ? rest.length > 1 : !need(expected[command])) break;
      const tracked = await TrackedStore.open(dir);
      const index = await VaultIndex.open(tracked);
      try {
        await index.sync();
        const memory = Memory.open(tracked, index);
        const reason = text(flags.get('--reason'));
        switch (command) {
          case 'new': {
            const tags = text(flags.get('--tags'));
            const r = await memory.createNote(
              {
                title: rest[0], type: text(flags.get('--type')) ?? '', body: text(flags.get('--body')), projet: text(flags.get('--projet')),
                statut: text(flags.get('--statut')), importance: text(flags.get('--importance')), sujet: text(flags.get('--sujet')),
                folder: text(flags.get('--folder')), tags: tags ? tags.split(',') : undefined,
                force: flags.has('--force'), justification: text(flags.get('--justification')),
              },
              ctx,
            );
            if (r.status === 'created') {
              console.log(`Créée : ${r.path} (${r.statut}, ${r.id})`);
              for (const w of r.warnings) console.log(`Attention : ${w}`);
              printConflicts(r.conflicts);
              return 0;
            }
            console.log('DOUBLON PROBABLE : rien n\'a été créé.');
            for (const c of r.blocking) console.log(`  ${c.path} | ${c.reasons.join(', ')} | ${Math.round(c.score * 100)} %${c.statut ? ` | ${c.statut}` : ''}`);
            for (const c of r.related) console.log(`  (proche) ${c.path} | ${c.reasons.join(', ')} | ${Math.round(c.score * 100)} %${c.obsolete ? ' | obsolète' : ''}`);
            console.log(r.hint);
            return 2;
          }
          case 'similar': {
            const list = await memory.findSimilar({ title: rest[0], body: text(flags.get('--body')), type: text(flags.get('--type')), projet: text(flags.get('--projet')) });
            for (const c of list) console.log(`${c.path} | ${c.reasons.join(', ')} | ${Math.round(c.score * 100)} %${c.statut ? ` | ${c.statut}` : ''}`);
            if (list.length === 0) console.log('Aucune note proche.');
            return 0;
          }
          case 'append': {
            const r = await memory.appendToNote(rest[0], rest[1], ctx);
            console.log(r.status === 'updated' ? `Ajouté à ${r.path} (${r.entry?.id})` : `Déjà présent dans ${r.path} : rien à faire.`);
            return 0;
          }
          case 'status':
          case 'validate':
          case 'obsolete': {
            const target = command === 'status' ? rest[1] : command === 'validate' ? 'validé' : 'obsolète';
            const r = await memory.setStatus(rest[0], target, ctx, { reason });
            console.log(r.status === 'updated' ? `${r.path} : statut « ${target} » (${r.entry?.id})` : `${r.path} : déjà « ${target} ».`);
            if (r.conflicts) printConflicts(r.conflicts);
            return 0;
          }
          case 'supersede': {
            const r = flags.has('--validate-new') ? await memory.replaceWithValidation(rest[0], rest[1], ctx) : await memory.supersede(rest[0], rest[1], ctx);
            console.log(`${rest[0]} est maintenant « remplacé » par ${rest[1]} (session ${r.sessionId}).`);
            for (const w of r.warnings) console.log(`Attention : ${w}`);
            return 0;
          }
          case 'review': {
            const r = await memory.markReviewed(rest[0], ctx);
            console.log(`${r.path} : revue enregistrée.`);
            return 0;
          }
          case 'conflicts': {
            const report = await memory.conflicts({ path: rest[0], projet: text(flags.get('--projet')) });
            printConflicts(report.conflicts);
            console.log(`${report.notes} note(s) analysée(s) : ${report.counts.conflit} conflit(s), ${report.counts['a-arbitrer']} à arbitrer, ${report.counts.information} information(s).`);
            return report.counts.conflit > 0 ? 2 : 0;
          }
          case 'keep-both': {
            const r = await memory.keepBoth(rest[0], rest[1], reason ?? '', ctx);
            console.log(`${rest[0]} et ${rest[1]} coexistent (session ${r.sessionId}).`);
            return 0;
          }
          case 'reject': {
            const r = await memory.reject(rest[0], reason ?? '', ctx);
            console.log(`${r.path} : rejetée, devenue obsolète (${r.entry?.id}).`);
            return 0;
          }
          case 'relink': {
            const r = await memory.retargetLinks(rest[0], rest[1], rest[2], ctx);
            console.log(r.replaced > 0 ? `${r.replaced} lien(s) mis à jour dans ${r.path}.` : `Aucun lien vers ${rest[1]} dans le texte de ${r.path}.`);
            return 0;
          }
          default: {
            const report = await memory.lint();
            for (const i of report.issues) console.log(`${i.severity.toUpperCase()} | ${i.path} | ${i.code} | ${i.message}${i.suggestion ? ` (${i.suggestion})` : ''}`);
            console.log(`${report.notes} note(s) contrôlée(s) : ${report.counts.error} erreur(s), ${report.counts.warning} avertissement(s), ${report.counts.info} remarque(s).`);
            return report.counts.error > 0 ? 2 : 0;
          }
        }
      } finally {
        index.close();
      }
    }
  }
  console.error(USAGE);
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    if (error instanceof SecondBrainError) console.error(`Erreur [${error.code}] ${error.message}`);
    else console.error(error);
    process.exitCode = 1;
  },
);

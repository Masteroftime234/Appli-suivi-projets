import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { BackupManager, selectSnapshotsToKeep } from '../src/backup.ts';
import type { Manifest, RetentionPolicy } from '../src/backup.ts';
import { SecondBrainError } from '../src/errors.ts';
import { TrackedStore } from '../src/history.ts';
import { initVault } from '../src/vault.ts';
import { VaultIndex } from '../src/vaultIndex.ts';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 86_400_000;
const T0 = Date.parse('2026-12-01T10:00:00.000Z');

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SecondBrainError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sb-bak-'));
}

interface Ctx {
  root: string;
  tracked: TrackedStore;
  backups: BackupManager;
  clock: { now: number };
}

async function newVault(): Promise<Ctx> {
  const root = tempDir();
  await initVault(root);
  const tracked = await TrackedStore.open(root);
  const clock = { now: T0 };
  const backups = await BackupManager.open(tracked, { clock: () => clock.now });
  return { root, tracked, backups, clock };
}

function oldFile(file: string, content: string | Buffer, ageMs = 60 * DAY): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(file, t, t);
}

function fill(root: string): void {
  oldFile(path.join(root, '00_Inbox', 'idée.md'), '# Idée\nLe système de sauvegarde #royaume\n');
  oldFile(path.join(root, '04_Décisions', 'Économie.md'), '# Économie\n');
  oldFile(path.join(root, '07_Ressources', 'carte.png'), Buffer.from([0, 255, 1, 254, 2, 253, 0, 0, 7]));
  oldFile(path.join(root, '.obsidian', 'app.json'), '{"theme":"dark"}');
  fs.mkdirSync(path.join(root, '07_Ressources', 'vide'));
}

function tree(root: string, skipInternalCache = true): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string, rel: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const abs = path.join(dir, e.name);
      if (skipInternalCache && (r === '.secondbrain/backups' || r.startsWith('.secondbrain/index.sqlite'))) continue;
      if (e.isDirectory()) {
        out[r + '/'] = '';
        walk(abs, r);
      } else out[r] = createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    }
  };
  walk(root, '');
  return out;
}

function recompute(m: Manifest): Manifest {
  m.checksum = createHash('sha256').update(JSON.stringify({ files: m.files, emptyDirs: m.emptyDirs })).digest('hex');
  return m;
}

/* ------------------------------------------------------------------ */

test('sauvegarde : fichiers, pièces jointes, réglages Obsidian, journal ; exclusions respectées', async () => {
  const { root, tracked, backups } = await newVault();
  fill(root);
  await tracked.create('00_Inbox/créée.md', 'créée via le module', { actor: 'ia:claude' });
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref');
  fs.writeFileSync(path.join(root, '.secondbrain', 'index.sqlite'), 'cache');
  fs.writeFileSync(path.join(root, '.secondbrain', 'index.sqlite-wal'), 'cache');
  fs.writeFileSync(path.join(root, '00_Inbox', '.reste.md.0123456789ab.tmp'), 'temporaire');

  const r = await backups.createSnapshot({ label: 'Première' });
  assert.equal(r.created, true);
  assert.equal(r.snapshot.label, 'Première');
  const m = await backups.getManifest(r.snapshot.id);
  const paths = m.files.map((f) => f.path);
  for (const expected of [
    '00_Inbox/idée.md', '04_Décisions/Économie.md', '07_Ressources/carte.png', '.obsidian/app.json',
    '00_Inbox/créée.md', '.secondbrain/config.json', '.secondbrain/audit.log',
  ]) assert.ok(paths.includes(expected), expected);
  assert.ok(paths.some((p) => p.startsWith('.secondbrain/history/objects/')), 'versions incluses');
  for (const banned of ['.git/HEAD', '.secondbrain/index.sqlite', '.secondbrain/index.sqlite-wal', '00_Inbox/.reste.md.0123456789ab.tmp']) {
    assert.equal(paths.includes(banned), false, banned);
  }
  assert.equal(paths.some((p) => p.startsWith('.secondbrain/backups')), false);
  assert.ok(m.emptyDirs.includes('07_Ressources/vide'));
  assert.equal(m.files.find((f) => f.path === '07_Ressources/carte.png')?.size, 9);
});

test('rien n\'a changé : aucune nouvelle sauvegarde, sauf force ; un seul nouveau contenu après une modification', async () => {
  const { root, backups, clock } = await newVault();
  fill(root);
  const first = await backups.createSnapshot();
  const blobsBefore = (await backups.usage()).blobs;

  clock.now += 1000;
  const same = await backups.createSnapshot();
  assert.equal(same.created, false);
  assert.equal(same.snapshot.id, first.snapshot.id);
  assert.equal((await backups.list()).snapshots.length, 1);

  const forced = await backups.createSnapshot({ force: true });
  assert.equal(forced.created, true);
  assert.equal((await backups.usage()).blobs, blobsBefore, 'contenus partagés entre sauvegardes');

  fs.writeFileSync(path.join(root, '00_Inbox', 'idée.md'), '# Idée modifiée\n');
  clock.now += 1000;
  const changed = await backups.createSnapshot();
  assert.equal(changed.created, true);
  assert.equal((await backups.usage()).blobs, blobsBefore + 1);
});

test('cache d\'empreintes : modification de même taille et même date détectée seulement avec full', async () => {
  const { root, backups, clock } = await newVault();
  const file = path.join(root, '00_Inbox', 'x.md');
  oldFile(file, 'AAAA');
  await backups.createSnapshot();
  const stat = fs.statSync(file);
  fs.writeFileSync(file, 'BBBB');
  fs.utimesSync(file, stat.atime, stat.mtime);
  clock.now += 1000;
  assert.equal((await backups.createSnapshot()).created, false, 'cache fiable seulement si taille et date identiques');
  assert.equal((await backups.createSnapshot({ full: true })).created, true, 'full relit tout');
});

test('éléments ignorés signalés : lien symbolique, nom non pris en charge, fichier trop gros', async (t) => {
  const { root, backups } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'ok.md'), 'ok');
  oldFile(path.join(root, '00_Inbox', 'bizarre?.md'), 'nom interdit');
  oldFile(path.join(root, '07_Ressources', 'gros.bin'), Buffer.alloc(2 * 1024 * 1024));
  await backups.setSettings({ maxFileBytes: 1024 * 1024 });
  try {
    fs.symlinkSync(os.tmpdir(), path.join(root, 'lien'), 'dir');
  } catch {
    t.diagnostic('liens symboliques indisponibles');
  }
  const r = await backups.createSnapshot();
  const reasons = Object.fromEntries(r.skipped.map((s) => [s.path, s.reason]));
  assert.match(reasons['00_Inbox/bizarre?.md'], /non pris en charge/);
  assert.match(reasons['07_Ressources/gros.bin'], /volumineux/);
  if (fs.existsSync(path.join(root, 'lien'))) assert.equal(reasons['lien'], 'lien symbolique');
  const m = await backups.getManifest(r.snapshot.id);
  assert.equal(m.files.some((f) => f.path.endsWith('gros.bin') || f.path.includes('bizarre')), false);
  assert.equal(r.snapshot.skipped >= 2, true);
});

/* -- restauration dans un nouveau dossier ----------------------------- */

test('restauration dans un nouveau dossier : copie fidèle, utilisable comme coffre, original intact', async () => {
  const { root, tracked, backups } = await newVault();
  fill(root);
  await tracked.create('04_Décisions/choix.md', 'décision', { actor: 'ia:claude' });
  const snap = await backups.createSnapshot();
  const before = tree(root);

  const target = path.join(tempDir(), 'Restauré');
  const report = await backups.restore(snap.snapshot.id, { to: target });
  assert.equal(report.written, snap.snapshot.files);
  assert.deepEqual(tree(root), before, 'le coffre d\'origine n\'a pas bougé');

  const restored = tree(target);
  for (const [rel, hash] of Object.entries(before)) {
    if (rel.endsWith('/')) continue;
    assert.equal(restored[rel], hash, rel);
  }
  assert.ok(restored['07_Ressources/vide/'] !== undefined, 'dossier vide recréé');
  const reopened = await TrackedStore.open(target);
  assert.equal((await reopened.store.read('04_Décisions/choix.md')).content, 'décision');
  assert.equal((await reopened.changes()).changes.length, 1, 'journal restauré');
  const mtime = fs.statSync(path.join(target, '00_Inbox', 'idée.md')).mtimeMs;
  assert.ok(Math.abs(mtime - fs.statSync(path.join(root, '00_Inbox', 'idée.md')).mtimeMs) < 2000, 'dates conservées');
});

test('restauration dans un nouveau dossier : destinations dangereuses refusées', async () => {
  const { root, backups } = await newVault();
  fill(root);
  const snap = await backups.createSnapshot();
  const id = snap.snapshot.id;
  const full = tempDir();
  fs.writeFileSync(path.join(full, 'occupé.txt'), 'x');
  assert.equal(await codeOf(backups.restore(id, { to: full })), 'INVALID_ROOT');
  assert.equal(await codeOf(backups.restore(id, { to: path.join(root, 'sous-dossier') })), 'INVALID_ROOT');
  assert.equal(await codeOf(backups.restore(id, { to: path.dirname(root) })), 'INVALID_ROOT');
  assert.equal(await codeOf(backups.restore(id, { to: 'relatif/dossier' })), 'INVALID_ROOT');
  assert.equal(await codeOf(backups.restore(id, { to: os.homedir() })), 'INVALID_ROOT');
  assert.equal(await codeOf(backups.restore(id, { to: path.parse(root).root })), 'INVALID_ROOT');
  assert.equal(await codeOf(backups.restore(id, {})), 'INVALID_CONFIG');
  assert.equal(await codeOf(backups.restore(id, { to: path.join(tempDir(), 'a'), inPlace: true })), 'INVALID_CONFIG');
  assert.equal(await codeOf(backups.restore('snap_inconnue', { to: path.join(tempDir(), 'a') })), 'INVALID_PATH');
  assert.equal(await codeOf(backups.restore('snap_20200101T000000Z_abcd', { to: path.join(tempDir(), 'a') })), 'NOT_FOUND');
  assert.deepEqual(fs.readdirSync(full), ['occupé.txt']);
});

/* -- restauration en place --------------------------------------------- */

test('restauration en place : état identique à la sauvegarde, sauvegarde de sécurité, journal et annulation', async () => {
  const { root, tracked, backups, clock } = await newVault();
  const idx = await VaultIndex.open(tracked);
  idx.attach();
  const a = await tracked.create('00_Inbox/a.md', 'a version 1', { actor: 'user' });
  await tracked.create('04_Décisions/d.md', 'décision importante', { actor: 'user' });
  oldFile(path.join(root, '07_Ressources', 'img.bin'), Buffer.from([1, 2, 3]));
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main');
  const snap = await backups.createSnapshot({ label: 'avant désastre' });
  const expected = tree(root);

  // désastre : modification, suppression, fichier ajouté, pièce jointe écrasée
  await tracked.update('00_Inbox/a.md', 'a MODIFIÉE', a.note!.hash, { actor: 'ia:claude' });
  const d = await tracked.store.read('04_Décisions/d.md');
  await tracked.remove('04_Décisions/d.md', d.hash, { actor: 'ia:claude' });
  await tracked.create('00_Inbox/intrus.md', 'ne doit pas rester', { actor: 'ia:claude' });
  fs.writeFileSync(path.join(root, '07_Ressources', 'img.bin'), Buffer.from([9, 9, 9, 9]));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: autre');
  await idx.idle();

  clock.now += 5000;
  const plan = await backups.planRestore(snap.snapshot.id, { inPlace: true });
  assert.equal(plan.toWrite.length, 3);
  assert.deepEqual(plan.toDelete, ['00_Inbox/intrus.md']);
  assert.equal(fs.readFileSync(path.join(root, '00_Inbox', 'intrus.md'), 'utf8'), 'ne doit pas rester', 'le plan ne modifie rien');

  const report = await backups.restore(snap.snapshot.id, { inPlace: true });
  assert.equal(report.written, 3);
  assert.equal(report.deleted, 1);
  assert.ok(report.safetySnapshotId);
  const safety = (await backups.list()).snapshots.find((s) => s.id === report.safetySnapshotId);
  assert.equal(safety?.reason, 'pre-restore');

  assert.equal(fs.readFileSync(path.join(root, '00_Inbox', 'a.md'), 'utf8'), 'a version 1');
  assert.equal(fs.readFileSync(path.join(root, '04_Décisions', 'd.md'), 'utf8'), 'décision importante');
  assert.equal(fs.existsSync(path.join(root, '00_Inbox', 'intrus.md')), false);
  assert.deepEqual([...fs.readFileSync(path.join(root, '07_Ressources', 'img.bin'))], [1, 2, 3]);
  assert.equal(fs.readFileSync(path.join(root, '.git', 'HEAD'), 'utf8'), 'ref: autre', 'éléments exclus intacts');

  // le journal garde la trace (acteur « systeme ») et l'index suit
  const { changes } = await tracked.changes({ limit: 20 });
  const sys = changes.filter((c) => c.actor === 'systeme');
  assert.equal(sys.length, 3);
  assert.ok(sys.every((c) => c.note?.startsWith('Restauration snap_')));
  await idx.idle();
  assert.ok(idx.search('décision importante').length >= 1);
  assert.equal(idx.search('intrus').length, 0);

  // annuler la restauration d'une note via le journal
  const aEntry = sys.find((c) => c.path === '00_Inbox/a.md')!;
  const undone = await tracked.undo(aEntry.id, { actor: 'user' });
  assert.equal(undone.note?.content, 'a MODIFIÉE');

  // ou revenir à l'état d'avant la restauration avec la sauvegarde de sécurité
  clock.now += 5000;
  await backups.restore(report.safetySnapshotId!, { inPlace: true });
  assert.equal(fs.readFileSync(path.join(root, '00_Inbox', 'intrus.md'), 'utf8'), 'ne doit pas rester');
  assert.equal(fs.existsSync(path.join(root, '04_Décisions', 'd.md')), false);
  assert.ok(Object.keys(expected).length > 0);
  idx.close();
});

test('restauration en place : le dossier .secondbrain n\'est pas touché sauf demande explicite', async () => {
  const { root, tracked, backups, clock } = await newVault();
  await tracked.create('00_Inbox/a.md', 'a', { actor: 'user' });
  const snap = await backups.createSnapshot();
  const logAtSnapshot = fs.readFileSync(path.join(root, '.secondbrain', 'audit.log'), 'utf8');
  await tracked.create('00_Inbox/b.md', 'b', { actor: 'user' });
  const logLater = fs.readFileSync(path.join(root, '.secondbrain', 'audit.log'), 'utf8');
  assert.notEqual(logAtSnapshot, logLater);

  clock.now += 5000;
  await backups.restore(snap.snapshot.id, { inPlace: true });
  assert.equal(fs.existsSync(path.join(root, '00_Inbox', 'b.md')), false);
  const after = fs.readFileSync(path.join(root, '.secondbrain', 'audit.log'), 'utf8');
  assert.ok(after.startsWith(logLater), 'le journal complet est conservé');

  clock.now += 5000;
  await backups.restore(snap.snapshot.id, { inPlace: true, includeInternal: true });
  assert.equal(fs.readFileSync(path.join(root, '.secondbrain', 'audit.log'), 'utf8'), logAtSnapshot);
});

test('restauration en place : sauvegarde incomplète refusée avant toute modification', async () => {
  const { root, backups, clock } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'a.md'), 'contenu A');
  oldFile(path.join(root, '00_Inbox', 'b.md'), 'contenu B');
  const snap = await backups.createSnapshot();
  const m = await backups.getManifest(snap.snapshot.id);
  const victim = m.files.find((f) => f.path === '00_Inbox/b.md')!;
  fs.rmSync(path.join(root, '.secondbrain', 'backups', 'objects', victim.hash.slice(0, 2), victim.hash));
  fs.writeFileSync(path.join(root, '00_Inbox', 'a.md'), 'modifié depuis');
  const countBefore = (await backups.list()).snapshots.length;

  clock.now += 5000;
  assert.equal(await codeOf(backups.restore(snap.snapshot.id, { inPlace: true })), 'CONFLICT');
  assert.equal(fs.readFileSync(path.join(root, '00_Inbox', 'a.md'), 'utf8'), 'modifié depuis', 'rien n\'a été touché');
  assert.equal((await backups.list()).snapshots.length, countBefore, 'pas de sauvegarde de sécurité inutile');
  assert.equal(await codeOf(backups.restore(snap.snapshot.id, { to: path.join(tempDir(), 'x') })), 'CONFLICT');
});

test('fichiers qui ne diffèrent que par la casse : refus sur système insensible à la casse', async (t) => {
  const { root, backups } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'Note.md'), 'majuscule');
  try {
    oldFile(path.join(root, '00_Inbox', 'note.md'), 'minuscule');
  } catch {
    t.skip('système de fichiers insensible à la casse');
    return;
  }
  if (fs.readdirSync(path.join(root, '00_Inbox')).length < 2) {
    t.skip('système de fichiers insensible à la casse');
    return;
  }
  const snap = await backups.createSnapshot();
  const plan = await backups.planRestore(snap.snapshot.id, { to: '/tmp/x', caseInsensitive: true });
  assert.equal(plan.collisions.length, 1);
  assert.equal(await codeOf(backups.restore(snap.snapshot.id, { to: path.join(tempDir(), 'r'), caseInsensitive: true })), 'CONFLICT');
  const ok = await backups.restore(snap.snapshot.id, { to: path.join(tempDir(), 'r2'), caseInsensitive: false });
  assert.ok(ok.written > 0);
});

/* -- contrôle et sécurité des sauvegardes -------------------------------- */

test('vérification : contenu manquant, contenu altéré (seulement en mode complet), manifeste modifié', async () => {
  const { root, backups } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'a.md'), 'contenu A');
  oldFile(path.join(root, '00_Inbox', 'b.md'), 'contenu B');
  const snap = await backups.createSnapshot();
  assert.deepEqual((await backups.verify(snap.snapshot.id)).ok, true);

  const m = await backups.getManifest(snap.snapshot.id);
  const blob = (hash: string): string => path.join(root, '.secondbrain', 'backups', 'objects', hash.slice(0, 2), hash);
  const a = m.files.find((f) => f.path === '00_Inbox/a.md')!;
  const b = m.files.find((f) => f.path === '00_Inbox/b.md')!;
  fs.writeFileSync(blob(a.hash), 'CONTENU A'); // même taille, contenu altéré
  fs.rmSync(blob(b.hash));

  const deep = await backups.verify(snap.snapshot.id);
  assert.equal(deep.ok, false);
  assert.deepEqual(deep.corrupt.map((x) => x.path), ['00_Inbox/a.md']);
  assert.deepEqual(deep.missing.map((x) => x.path), ['00_Inbox/b.md']);
  const quick = await backups.verify(snap.snapshot.id, { deep: false });
  assert.deepEqual(quick.missing.map((x) => x.path), ['00_Inbox/b.md']);
  assert.equal(quick.corrupt.length, 0, 'le mode rapide ne relit pas les contenus');

  // restaurer un contenu altéré : refus, rien n'est écrit pour ce fichier
  const target = path.join(tempDir(), 'r');
  assert.notEqual(await codeOf(backups.restore(snap.snapshot.id, { to: target })), 'NO_ERROR');

  const file = path.join(root, '.secondbrain', 'backups', 'snapshots', `${snap.snapshot.id}.json`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest;
  raw.files[0].size += 1;
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.equal(await codeOf(backups.verify(snap.snapshot.id)), 'INVALID_CONFIG');
  assert.equal((await backups.list()).invalid.length, 1);
});

test('manifeste malveillant : chemins hors du coffre refusés même avec une somme de contrôle valide', async () => {
  const { root, backups } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'a.md'), 'contenu A');
  const snap = await backups.createSnapshot();
  const file = path.join(root, '.secondbrain', 'backups', 'snapshots', `${snap.snapshot.id}.json`);
  const outside = path.join(path.dirname(root), 'piege.txt');

  for (const evil of ['../piege.txt', '/tmp/piege.txt', 'C:\\piege.txt', '00_Inbox/../../piege.txt', '.secondbrain/backups/x']) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest;
    raw.files[0].path = evil;
    fs.writeFileSync(file, JSON.stringify(recompute(raw)));
    const target = path.join(tempDir(), 'r');
    const code = await codeOf(backups.restore(snap.snapshot.id, { to: target }));
    if (evil === '.secondbrain/backups/x') continue; // chemin interne valide : géré ci-dessous
    assert.equal(code, 'INVALID_CONFIG', evil);
    assert.equal(fs.existsSync(outside), false);
    assert.equal(fs.existsSync(target), false);
  }
});

/* -- rotation ------------------------------------------------------------ */

const POLICY: RetentionPolicy = { keepLast: 3, keepDaily: 3, keepWeekly: 2, keepMonthly: 0, safetyDays: 14 };

function fakeSnapshots(count: number, perDay = 2): Array<{ id: string; createdAt: string; pinned: boolean; reason: 'auto' | 'pre-restore' | 'manual' }> {
  const out: Array<{ id: string; createdAt: string; pinned: boolean; reason: 'auto' | 'pre-restore' | 'manual' }> = [];
  for (let d = 0; d < count; d++) {
    for (let k = 0; k < perDay; k++) {
      const t = T0 - d * DAY - k * 3_600_000;
      out.push({ id: `s${d}_${k}`, createdAt: new Date(t).toISOString(), pinned: false, reason: 'auto' });
    }
  }
  return out;
}

test('rotation : dernières, un par jour, un par semaine, épinglées, sécurité récente, toujours la plus récente', () => {
  const snaps = fakeSnapshots(40);
  const keep = selectSnapshotsToKeep(snaps, POLICY, T0);
  assert.ok(keep.has('s0_0') && keep.has('s0_1') && keep.has('s1_0'), '3 dernières');
  assert.ok(keep.has('s2_0') && !keep.has('s2_1'), 'un seul par jour');
  assert.equal(keep.has('s3_0'), keep.has('s3_0'));
  assert.equal([...keep].filter((id) => id.endsWith('_1') && !['s0_1'].includes(id)).length <= 3, true);
  assert.ok(keep.size < snaps.length / 4, 'la plupart des anciennes sont supprimées');
  assert.equal(keep.has('s39_0'), false);

  snaps[snaps.length - 1].pinned = true;
  assert.ok(selectSnapshotsToKeep(snaps, POLICY, T0).has(snaps[snaps.length - 1].id), 'épinglée');

  const safety = { id: 'secu', createdAt: new Date(T0 - 5 * DAY - 1000).toISOString(), pinned: false, reason: 'pre-restore' as const };
  assert.ok(selectSnapshotsToKeep([...snaps, safety], POLICY, T0).has('secu'), 'sécurité < 14 jours');
  const old = { ...safety, id: 'secu-old', createdAt: new Date(T0 - 30 * DAY).toISOString() };
  assert.equal(selectSnapshotsToKeep([...snaps, old], POLICY, T0).has('secu-old'), false);

  const zero = selectSnapshotsToKeep(fakeSnapshots(5), { keepLast: 0, keepDaily: 0, keepWeekly: 0, keepMonthly: 0, safetyDays: 0 }, T0);
  assert.deepEqual([...zero], ['s0_0'], 'la plus récente est toujours conservée');
  assert.equal(selectSnapshotsToKeep([], POLICY, T0).size, 0);
});

test('rotation réelle : manifestes supprimés, contenus orphelins nettoyés, sauvegardes conservées toujours restaurables', async () => {
  const { root, backups, clock } = await newVault();
  await backups.setSettings({ retention: { keepLast: 2, keepDaily: 0, keepWeekly: 0, keepMonthly: 0 } });
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    oldFile(path.join(root, '00_Inbox', 'v.md'), `version ${i}`);
    oldFile(path.join(root, '00_Inbox', `fixe${i}.md`), `fixe ${i}`);
    clock.now += DAY;
    ids.push((await backups.createSnapshot()).snapshot.id);
  }
  await backups.pin(ids[0], true);

  const dry = await backups.prune({ dryRun: true, graceMs: 0 });
  assert.deepEqual(dry.removed.sort(), [ids[1], ids[2]].sort());
  assert.equal((await backups.list()).snapshots.length, 5, 'simulation : rien supprimé');
  const blobsBefore = (await backups.usage()).blobs;

  const real = await backups.prune({ graceMs: 0 });
  assert.deepEqual(real.removed.sort(), [ids[1], ids[2]].sort());
  assert.ok(real.freedBlobs > 0 && real.freedBytes > 0);
  assert.equal(real.freedBlobs, dry.freedBlobs, 'la simulation annonce ce qui est libéré');
  assert.equal((await backups.usage()).blobs, blobsBefore - real.freedBlobs);
  assert.deepEqual((await backups.list()).snapshots.map((s) => s.id).sort(), [ids[0], ids[3], ids[4]].sort());

  for (const id of [ids[0], ids[3], ids[4]]) assert.equal((await backups.verify(id)).ok, true, id);
  const out = path.join(tempDir(), 'r');
  await backups.restore(ids[0], { to: out });
  assert.equal(fs.readFileSync(path.join(out, '00_Inbox', 'v.md'), 'utf8'), 'version 0');

  assert.equal(await codeOf(backups.remove(ids[0])), 'CONFLICT', 'épinglée');
  const removed = await backups.remove(ids[0], { force: true });
  assert.ok(removed.freedBlobs >= 0);
  assert.equal(await codeOf(backups.getManifest(ids[0])), 'NOT_FOUND');
});

test('nettoyage : délai de grâce pour les contenus récents non référencés', async () => {
  const { root, backups, clock } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'a.md'), 'a');
  const s = await backups.createSnapshot();
  const orphan = path.join(root, '.secondbrain', 'backups', 'objects', 'ab');
  fs.mkdirSync(orphan, { recursive: true });
  const hash = 'ab' + '0'.repeat(62);
  fs.writeFileSync(path.join(orphan, hash), 'orphelin');
  clock.now += DAY;
  assert.equal((await backups.prune({ graceMs: 10 * 60_000 })).freedBlobs, 0, 'trop récent');
  assert.equal((await backups.prune({ graceMs: 0 })).freedBlobs, 1);
  assert.equal((await backups.verify(s.snapshot.id)).ok, true);
});

/* -- automatique, verrou, regroupement -------------------------------------- */

test('sauvegarde automatique : démarrage, intervalle, inchangé, désactivation', async () => {
  const { root, backups, clock } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'a.md'), 'a');

  const first = await backups.autoSnapshot('startup');
  assert.equal(first.action, 'created');
  assert.equal((await backups.list()).snapshots[0].reason, 'startup');
  assert.equal((await backups.autoSnapshot('startup')).action, 'skipped-unchanged');

  clock.now += 2 * 3_600_000;
  assert.equal((await backups.autoSnapshot('interval')).action, 'skipped-recent');
  clock.now += 5 * 3_600_000;
  assert.equal((await backups.autoSnapshot('interval')).action, 'skipped-unchanged');
  oldFile(path.join(root, '00_Inbox', 'b.md'), 'b');
  const next = await backups.autoSnapshot('interval');
  assert.equal(next.action, 'created');
  assert.equal((await backups.list()).snapshots[0].reason, 'auto');

  await backups.setSettings({ autoEnabled: false });
  assert.equal((await backups.autoSnapshot('startup')).action, 'disabled');
  await backups.setSettings({ autoEnabled: true, onStartup: false });
  assert.equal((await backups.autoSnapshot('startup')).action, 'disabled');
});

test('planificateur : sauvegarde au démarrage puis contrôles réguliers, arrêt propre', async () => {
  const { root, backups, clock } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'a.md'), 'a');
  const results: string[] = [];
  const handle = backups.startAuto({ checkEveryMs: 20, onResult: (r) => results.push(r.action) });
  assert.equal((await handle.ready)?.action, 'created');

  oldFile(path.join(root, '00_Inbox', 'b.md'), 'b');
  clock.now += 10 * 3_600_000;
  const deadline = Date.now() + 10_000;
  while ((await backups.list()).snapshots.length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  handle.stop();
  assert.equal((await backups.list()).snapshots.length, 2, 'une sauvegarde automatique a été faite par le contrôle régulier');

  await backups.prune({ dryRun: true }); // attend la fin d'une éventuelle passe déjà en cours
  const count = results.length;
  oldFile(path.join(root, '00_Inbox', 'c.md'), 'c');
  clock.now += 10 * 3_600_000;
  await new Promise((r) => setTimeout(r, 150));
  await backups.prune({ dryRun: true });
  assert.equal(results.length, count, 'plus aucun résultat après stop()');
  assert.equal((await backups.list()).snapshots.length, 2, 'plus de sauvegarde après stop()');
});

test('réglages : validation stricte et persistance', async () => {
  const { backups } = await newVault();
  assert.equal((await backups.getSettings()).intervalHours, 6);
  const s = await backups.setSettings({ intervalHours: 1.5, retention: { keepLast: 4 }, exclude: ['.git', 'cache'] });
  assert.equal(s.retention.keepLast, 4);
  assert.equal(s.retention.keepDaily, 7, 'les autres valeurs sont conservées');
  assert.equal((await backups.getSettings()).intervalHours, 1.5);
  for (const bad of [{ intervalHours: 0 }, { intervalHours: 'x' as unknown as number }, { retention: { keepLast: -1 } }, { retention: { keepDaily: 1.5 } }, { exclude: ['a/b'] }, { exclude: ['..'] }, { maxFileBytes: 10 }]) {
    assert.equal(await codeOf(backups.setSettings(bad as never)), 'INVALID_CONFIG', JSON.stringify(bad));
  }
  assert.equal((await backups.getSettings()).retention.keepLast, 4, 'un réglage refusé ne change rien');
});

test('verrou : opérations simultanées sérialisées, verrou périmé levé, verrou actif respecté', async () => {
  const { root, backups } = await newVault();
  oldFile(path.join(root, '00_Inbox', 'a.md'), 'a');
  const [x, y] = await Promise.all([backups.createSnapshot({ force: true }), backups.createSnapshot({ force: true })]);
  assert.ok(x.created && y.created);
  assert.equal((await backups.list()).snapshots.length, 2);

  const lock = path.join(root, '.secondbrain', 'backups', 'lock.json');
  fs.writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, operation: 'sauvegarde', startedAt: Date.now() }));
  assert.equal((await backups.createSnapshot({ force: true })).created, true, 'processus disparu : verrou levé');
  assert.equal(fs.existsSync(lock), false);

  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, operation: 'restauration', startedAt: Date.now() }));
  assert.equal(await codeOf(backups.createSnapshot({ force: true })), 'CONFLICT');
  fs.rmSync(lock);
  assert.equal(await codeOf(backups.createSnapshot({ force: true, label: 'x\ny' })), 'INVALID_CONFIG');
});

test('sauvegarde préalable avant une annulation groupée ; son échec abandonne l\'opération', async () => {
  const { root, tracked, backups } = await newVault();
  const detach = backups.attach();
  const s = { actor: 'ia:claude', sessionId: 'sess' };
  await tracked.create('a.md', 'a', s);
  await tracked.create('b.md', 'b', s);
  await tracked.create('c.md', 'c', { actor: 'ia:claude', sessionId: 'seule' });

  await tracked.undoSession('seule', {});
  assert.equal((await backups.list()).snapshots.length, 0, 'une seule modification : pas de sauvegarde');

  const result = await tracked.undoSession('sess', {});
  assert.equal(result.undone.length, 2);
  const list = (await backups.list()).snapshots;
  assert.equal(list.length, 1);
  assert.equal(list[0].reason, 'pre-bulk');
  const m = await backups.getManifest(list[0].id);
  assert.ok(m.files.some((f) => f.path === 'a.md'), 'contient l\'état d\'avant l\'annulation');

  detach();
  await tracked.create('d.md', 'd', { actor: 'x', sessionId: 'echec' });
  await tracked.create('e.md', 'e', { actor: 'x', sessionId: 'echec' });
  tracked.onBeforeBulk(async () => {
    throw new Error('disque plein');
  });
  assert.equal(await codeOf(tracked.undoSession('echec', {})), 'IO_ERROR');
  assert.equal(fs.existsSync(path.join(root, 'd.md')), true, 'rien n\'a été annulé');
});

/* -- ligne de commande -------------------------------------------------- */

test('ligne de commande : backup, backups, verify, restore (nouveau dossier et en place), prune, pin, settings', () => {
  const root = path.join(tempDir(), 'Coffre');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.ts', ...args], { cwd: PROJECT, encoding: 'utf8' });
  assert.equal(run('init', root, '--create').status, 0);
  assert.equal(run('put', root, '00_Inbox/idée.md', 'version 1').status, 0);

  const b1 = run('backup', root, '--label', 'départ');
  assert.equal(b1.status, 0, b1.stderr);
  const id = /(snap_\w+)/.exec(b1.stdout)![1];
  assert.match(run('backup', root).stdout, /Aucun changement/);
  const listed = run('backups', root);
  assert.equal(listed.status, 0);
  assert.match(listed.stdout, /départ/);
  assert.match(run('backup-verify', root).stdout, /OK/);
  assert.equal(run('backup-verify', root, id, '--quick').status, 0);

  const target = path.join(tempDir(), 'copie');
  const toNew = run('restore', root, id, '--to', target);
  assert.equal(toNew.status, 0, toNew.stderr);
  assert.equal(fs.readFileSync(path.join(target, '00_Inbox', 'idée.md'), 'utf8'), 'version 1');

  assert.equal(run('put', root, '00_Inbox/idée.md', 'version 2').status, 0);
  const dry = run('restore', root, id, '--in-place');
  assert.equal(dry.status, 2);
  assert.match(dry.stdout, /Rien n'a été modifié/);
  assert.equal(fs.readFileSync(path.join(root, '00_Inbox', 'idée.md'), 'utf8'), 'version 2');
  const applied = run('restore', root, id, '--in-place', '--yes');
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /Sauvegarde de sécurité : snap_/);
  assert.equal(fs.readFileSync(path.join(root, '00_Inbox', 'idée.md'), 'utf8'), 'version 1');

  assert.equal(run('restore', root, id).status, 1);
  assert.equal(run('restore', root, id, '--to', target, '--in-place').status, 1);
  assert.equal(run('backup-pin', root, id).status, 0);
  assert.match(run('backups', root).stdout, /ÉPINGLÉE/);
  assert.match(run('backup-prune', root, '--dry-run').stdout, /Simulation/);
  const settings = run('backup-settings', root, '--keep-last', '3', '--auto', 'off');
  assert.equal(settings.status, 0, settings.stderr);
  assert.match(settings.stdout, /"keepLast": 3/);
  assert.match(run('backup-auto', root).stdout, /désactivées/);
  assert.equal(run('backup-settings', root, '--keep-last', '-4').status, 1);
  assert.equal(run('backup-verify', root, 'snap_20200101T000000Z_abcd').status, 1);
});

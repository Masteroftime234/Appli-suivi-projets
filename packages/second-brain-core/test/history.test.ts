import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SecondBrainError } from '../src/errors.ts';
import { ChangeLog, TrackedStore, VersionStore, computeUndone } from '../src/history.ts';
import type { ChangeEntry } from '../src/history.ts';
import { hashContent } from '../src/noteStore.ts';
import { initVault } from '../src/vault.ts';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function newVault(): Promise<{ root: string; tracked: TrackedStore }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-hist-'));
  await initVault(root);
  return { root, tracked: await TrackedStore.open(root) };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SecondBrainError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

const IA = { actor: 'ia:claude', sessionId: 'session-1' };

test('création : note, version et entrée de journal (sans contenu dans le journal)', async () => {
  const { root, tracked } = await newVault();
  const secret = 'texte très confidentiel';
  const { note, entry } = await tracked.create('00_Inbox/idée.md', secret, IA);
  assert.ok(note && entry);
  assert.equal(entry.action, 'create');
  assert.equal(entry.beforeHash, null);
  assert.equal(entry.afterHash, hashContent(secret));
  assert.equal(entry.actor, 'ia:claude');
  assert.equal(await tracked.getVersion(entry.afterHash as string), secret);

  const logText = fs.readFileSync(path.join(root, '.secondbrain', 'audit.log'), 'utf8');
  assert.equal(logText.trim().split('\n').length, 1);
  assert.equal(logText.includes(secret), false, 'le journal ne contient que des empreintes');
  assert.equal(JSON.parse(logText).id, entry.id);
});

test('mise à jour puis annulation puis rétablissement', async () => {
  const { tracked } = await newVault();
  const created = await tracked.create('a.md', 'v1', IA);
  const updated = await tracked.update('a.md', 'v2', created.note!.hash, IA);
  assert.equal(updated.entry?.beforeHash, hashContent('v1'));

  const undo = await tracked.undo(updated.entry!.id, { actor: 'user' });
  assert.equal(undo.note?.content, 'v1');
  assert.equal(undo.entry?.undoes, updated.entry!.id);
  assert.equal((await tracked.store.read('a.md')).content, 'v1');
  let list = (await tracked.changes()).changes;
  assert.equal(list.find((c) => c.id === updated.entry!.id)?.undone, true);

  assert.equal(await codeOf(tracked.undo(updated.entry!.id)), 'CONFLICT', 'déjà annulée');

  const redo = await tracked.undo(undo.entry!.id);
  assert.equal(redo.note?.content, 'v2');
  list = (await tracked.changes()).changes;
  assert.equal(list.find((c) => c.id === updated.entry!.id)?.undone, false, 'rétablie');
  assert.equal(list.find((c) => c.id === undo.entry!.id)?.undone, true);
});

test('mise à jour identique : rien n\'est journalisé ; hash périmé : refus', async () => {
  const { tracked } = await newVault();
  const { note } = await tracked.create('a.md', 'v1');
  const same = await tracked.update('a.md', 'v1', note!.hash);
  assert.equal(same.entry, null);
  assert.equal((await tracked.changes()).changes.length, 1);

  await tracked.update('a.md', 'v2', note!.hash);
  assert.equal(await codeOf(tracked.update('a.md', 'v3', note!.hash)), 'CONFLICT');
  assert.equal((await tracked.store.read('a.md')).content, 'v2');
  assert.equal((await tracked.changes()).changes.length, 2, 'l\'échec n\'est pas journalisé');
});

test('annulation refusée si la note a changé depuis, acceptée avec force (et annulable)', async () => {
  const { tracked } = await newVault();
  const created = await tracked.create('a.md', 'v1', IA);
  const u1 = await tracked.update('a.md', 'v2', created.note!.hash, IA);
  const manual = tracked.store.read('a.md').then((n) => tracked.update('a.md', 'v3 humain', n.hash, { actor: 'user' }));
  await manual;

  assert.equal(await codeOf(tracked.undo(u1.entry!.id)), 'CONFLICT');
  assert.equal((await tracked.store.read('a.md')).content, 'v3 humain');

  const forced = await tracked.undo(u1.entry!.id, {}, { force: true });
  assert.equal(forced.note?.content, 'v1');
  assert.equal(forced.entry?.beforeHash, hashContent('v3 humain'), 'la version écrasée est conservée');
  const back = await tracked.undo(forced.entry!.id);
  assert.equal(back.note?.content, 'v3 humain');
});

test('annulation d\'une suppression, d\'une création et d\'un déplacement', async () => {
  const { tracked } = await newVault();
  const c = await tracked.create('04_Décisions/choix.md', 'décision', IA);

  const del = await tracked.remove('04_Décisions/choix.md', c.note!.hash, IA);
  assert.equal(await tracked.store.exists('04_Décisions/choix.md'), false);
  const restored = await tracked.undo(del.entry!.id);
  assert.equal(restored.note?.content, 'décision');

  const mv = await tracked.move('04_Décisions/choix.md', '99_Archives/choix.md', IA);
  assert.equal(await tracked.store.exists('04_Décisions/choix.md'), false);
  assert.equal(mv.entry?.fromPath, '04_Décisions/choix.md');
  await tracked.undo(mv.entry!.id);
  assert.equal(await tracked.store.exists('04_Décisions/choix.md'), true);
  assert.equal(await tracked.store.exists('99_Archives/choix.md'), false);

  const created = await tracked.create('00_Inbox/x.md', 'x', IA);
  await tracked.undo(created.entry!.id);
  assert.equal(await tracked.store.exists('00_Inbox/x.md'), false);
});

test('annulation de suppression refusée si l\'emplacement est réoccupé', async () => {
  const { tracked } = await newVault();
  const c = await tracked.create('a.md', 'ancien');
  const del = await tracked.remove('a.md', c.note!.hash);
  await tracked.create('a.md', 'nouveau');
  assert.equal(await codeOf(tracked.undo(del.entry!.id)), 'CONFLICT');
  assert.equal((await tracked.store.read('a.md')).content, 'nouveau');
});

test('annulation d\'une session entière, dans l\'ordre inverse', async () => {
  const { tracked } = await newVault();
  const base = await tracked.create('base.md', 'base humaine', { actor: 'user' });
  const s = { actor: 'ia:claude', sessionId: 'sess-A' };
  const n1 = await tracked.create('n1.md', 'un', s);
  await tracked.update('base.md', 'base + ajout IA', base.note!.hash, s);
  await tracked.move('n1.md', '02_Connaissances/n1.md', s);
  await tracked.create('autre.md', 'autre session', { actor: 'ia:claude', sessionId: 'sess-B' });

  const result = await tracked.undoSession('sess-A', { actor: 'user' });
  assert.equal(result.undone.length, 3);
  assert.equal(result.failed, null);
  assert.equal((await tracked.store.read('base.md')).content, 'base humaine');
  assert.equal(await tracked.store.exists('n1.md'), false);
  assert.equal(await tracked.store.exists('02_Connaissances/n1.md'), false);
  assert.equal(await tracked.store.exists('autre.md'), true, 'l\'autre session est intacte');
  assert.ok(n1.entry);

  const again = await tracked.undoSession('sess-A');
  assert.deepEqual(again, { undone: [], remaining: [], failed: null });
});

test('annulation de session : arrêt au premier conflit, sans état incohérent', async () => {
  const { tracked } = await newVault();
  const s = { actor: 'ia:claude', sessionId: 'sess-C' };
  const a = await tracked.create('a.md', 'a1', s);
  await tracked.create('b.md', 'b1', s);
  await tracked.update('a.md', 'a2', a.note!.hash, s);
  const cur = await tracked.store.read('a.md');
  await tracked.update('a.md', 'a3 humain', cur.hash, { actor: 'user' });

  const result = await tracked.undoSession('sess-C');
  assert.equal(result.undone.length, 0);
  assert.equal(result.failed?.code, 'CONFLICT');
  assert.equal(result.remaining.length, 2);
  assert.equal((await tracked.store.read('a.md')).content, 'a3 humain');
  assert.equal(await tracked.store.exists('b.md'), true);
});

test('restauration d\'une ancienne version, y compris pour une note supprimée', async () => {
  const { tracked } = await newVault();
  const c = await tracked.create('a.md', 'v1');
  const u = await tracked.update('a.md', 'v2', c.note!.hash);
  const restored = await tracked.restoreVersion('a.md', c.entry!.afterHash as string, { actor: 'user' });
  assert.equal(restored.note?.content, 'v1');
  assert.equal((await tracked.restoreVersion('a.md', c.entry!.afterHash as string)).entry, null, 'déjà dans cet état');

  await tracked.remove('a.md', restored.note!.hash);
  const back = await tracked.restoreVersion('a.md', u.entry!.afterHash as string);
  assert.equal(back.note?.content, 'v2');
  assert.equal(back.entry?.action, 'create');
});

test('identifiants de version : aucune traversée de dossier, version inconnue ou corrompue', async () => {
  const { root, tracked } = await newVault();
  for (const bad of ['../../audit.log', '../config.json', 'abc', '', 'G'.repeat(64), 'a'.repeat(63) + '/']) {
    assert.equal(await codeOf(tracked.getVersion(bad)), 'INVALID_PATH', bad);
  }
  assert.equal(await codeOf(tracked.getVersion('0'.repeat(64))), 'NOT_FOUND');

  const c = await tracked.create('a.md', 'contenu');
  const hash = c.entry!.afterHash as string;
  fs.writeFileSync(path.join(root, '.secondbrain', 'history', 'objects', hash.slice(0, 2), hash), 'altéré');
  assert.equal(await codeOf(tracked.getVersion(hash)), 'IO_ERROR');
});

test('journal : ligne tronquée ignorée, ajouts suivants intacts', async () => {
  const { root, tracked } = await newVault();
  await tracked.create('a.md', 'a');
  const logFile = path.join(root, '.secondbrain', 'audit.log');
  fs.appendFileSync(logFile, '{"id":"chg_cassé","ts":"2026');
  await tracked.create('b.md', 'b');
  const { entries, skipped } = await new ChangeLog(logFile).readAll();
  assert.equal(entries.length, 2);
  assert.equal(skipped, 1);
  const { changes, skippedLines } = await tracked.changes();
  assert.equal(changes.length, 2);
  assert.equal(skippedLines, 1);
});

test('historique par note et filtres', async () => {
  const { tracked } = await newVault();
  const a = await tracked.create('a.md', 'a1', { actor: 'user' });
  await tracked.create('b.md', 'b1', { actor: 'ia:claude', sessionId: 's' });
  await tracked.update('a.md', 'a2', a.note!.hash, { actor: 'ia:claude', sessionId: 's', note: 'mise à jour' });
  await tracked.move('a.md', 'c.md', { actor: 'user' });

  assert.equal((await tracked.changes({ path: 'a.md' })).changes.length, 3, 'création, mise à jour, déplacement (source)');
  assert.equal((await tracked.changes({ path: 'c.md' })).changes.length, 1);
  assert.equal((await tracked.changes({ actor: 'ia:claude' })).changes.length, 2);
  assert.equal((await tracked.changes({ sessionId: 's' })).changes.length, 2);
  assert.equal((await tracked.changes({ limit: 1 })).changes.length, 1);
  assert.equal((await tracked.changes()).changes[0].action, 'move', 'plus récent d\'abord');
  assert.equal((await tracked.changes({ actor: 'ia:claude' })).changes[0].note, 'mise à jour');
});

test('acteur, session et commentaire invalides refusés avant toute écriture', async () => {
  const { root, tracked } = await newVault();
  assert.equal(await codeOf(tracked.create('a.md', 'x', { actor: 'mauvais acteur !' })), 'INVALID_PATH');
  assert.equal(await codeOf(tracked.create('a.md', 'x', { sessionId: '../x' })), 'INVALID_PATH');
  assert.equal(await codeOf(tracked.create('a.md', 'x', { note: 'z'.repeat(501) })), 'TOO_LARGE');
  assert.equal(fs.existsSync(path.join(root, 'a.md')), false);
});

test('sécurité : chemins interdits refusés, rien n\'est journalisé', async () => {
  const { tracked } = await newVault();
  assert.equal(await codeOf(tracked.create('../dehors.md', 'x')), 'OUTSIDE_ROOT');
  assert.equal(await codeOf(tracked.create('.secondbrain/audit.log.md', 'x')), 'FORBIDDEN_PATH');
  assert.equal(await codeOf(tracked.move('absente.md', 'b.md')), 'NOT_FOUND');
  assert.equal((await tracked.changes()).changes.length, 0);
});

test('suppression et déplacement : préconditions du NoteStore', async () => {
  const { tracked } = await newVault();
  const a = await tracked.create('a.md', 'a');
  await tracked.create('b.md', 'b');
  assert.equal(await codeOf(tracked.store.delete('a.md')), 'MISSING_PRECONDITION');
  assert.equal(await codeOf(tracked.store.delete('a.md', { expectedHash: 'x'.repeat(64) })), 'CONFLICT');
  assert.equal(await codeOf(tracked.move('a.md', 'b.md')), 'ALREADY_EXISTS');
  assert.equal((await tracked.store.read('b.md')).content, 'b', 'pas d\'écrasement');
  assert.equal(await codeOf(tracked.move('a.md', 'a.md')), 'INVALID_PATH');
  assert.equal(await codeOf(tracked.remove('a.md', 'x'.repeat(64))), 'CONFLICT');
  assert.equal(await tracked.store.exists('a.md'), true);
  assert.ok(a.note);
});

test('un coffre non initialisé ne peut pas être ouvert', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-hist-'));
  assert.equal(await codeOf(TrackedStore.open(root)), 'NOT_FOUND');
});

test('computeUndone : chaîne annulation / rétablissement', () => {
  const mk = (id: string, undoes?: string): ChangeEntry => ({
    id, ts: '2026-01-01T00:00:00.000Z', actor: 'user', action: 'update', path: 'a.md',
    beforeHash: null, afterHash: null, ...(undoes ? { undoes } : {}),
  });
  assert.deepEqual([...computeUndone([mk('E')])], []);
  assert.deepEqual([...computeUndone([mk('E'), mk('U', 'E')])], ['E']);
  assert.deepEqual([...computeUndone([mk('E'), mk('U', 'E'), mk('R', 'U')])].sort(), ['U']);
  assert.deepEqual([...computeUndone([mk('E'), mk('U', 'E'), mk('R', 'U'), mk('X', 'R')])].sort(), ['E', 'R']);
});

test('VersionStore : même contenu = un seul fichier', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-ver-'));
  const store = new VersionStore(dir);
  const h1 = await store.put('même contenu');
  const h2 = await store.put('même contenu');
  assert.equal(h1, h2);
  const files = fs.readdirSync(path.join(dir, h1.slice(0, 2)));
  assert.deepEqual(files, [h1]);
});

test('ligne de commande : put, log, undo, rm, undo-session', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cli-'));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['src/cli.ts', ...args], { cwd: PROJECT, encoding: 'utf8' });
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  assert.equal(run('init', root).status, 0);
  const p1 = run('put', root, '00_Inbox/idée.md', 'version 1', '--actor', 'ia:claude', '--session', 'demo');
  assert.equal(p1.status, 0, p1.stderr);
  const p2 = run('put', root, '00_Inbox/idée.md', 'version 2', '--actor', 'ia:claude', '--session', 'demo');
  assert.equal(p2.status, 0, p2.stderr);
  assert.match(p2.stdout, /^update 00_Inbox\/idée\.md \(chg_/);
  assert.equal(read('00_Inbox/idée.md'), 'version 2');

  const id = /\((chg_[^)]+)\)/.exec(p2.stdout)![1];
  const log = run('log', root);
  assert.equal(log.stdout.trim().split('\n').length, 2);
  assert.match(log.stdout, /ia:claude \| update/);

  const undo = run('undo', root, id);
  assert.equal(undo.status, 0, undo.stderr);
  assert.equal(read('00_Inbox/idée.md'), 'version 1');
  assert.match(run('log', root).stdout, /ANNULÉE/);
  assert.equal(run('undo', root, id).status, 1, 'déjà annulée');

  assert.equal(run('rm', root, '00_Inbox/idée.md').status, 0);
  assert.equal(fs.existsSync(path.join(root, '00_Inbox', 'idée.md')), false);
  // La note a été supprimée par l'utilisateur après la session : annuler la création est impossible tant qu'elle n'est pas restaurée.
  const blocked = run('undo-session', root, 'demo');
  assert.equal(blocked.status, 2);
  assert.match(blocked.stdout, /CONFLICT/);
  const rmId = /\((chg_[^)]+)\)/.exec(run('rm', root, '00_Inbox/idée.md').stdout);
  assert.equal(rmId, null, 'la note n\'existe plus, rm échoue');

  const rmLine = run('log', root).stdout.split('\n').find((l) => l.includes('| delete |'))!;
  assert.equal(run('undo', root, rmLine.split(' | ')[0]).status, 0);
  assert.equal(read('00_Inbox/idée.md'), 'version 1');
  const us = run('undo-session', root, 'demo');
  assert.equal(us.status, 0, us.stderr + us.stdout);
  assert.equal(fs.existsSync(path.join(root, '00_Inbox', 'idée.md')), false, 'la création de la session est annulée');
  assert.equal(run('put', root, '../hors.md', 'x').status, 1);
  assert.equal(run('bidon', root).status, 1);
});

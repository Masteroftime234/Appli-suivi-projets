import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SecondBrainError } from '../src/errors.ts';
import { MAX_NOTE_BYTES, NoteStore, hashContent } from '../src/noteStore.ts';

function tempVault(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sb-store-'));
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

test('création, lecture et hash', async () => {
  const store = await NoteStore.open(tempVault());
  const created = await store.write('01_Projets/Royaumes/Vue d\'ensemble.md', '# Salut\n', { createOnly: true });
  assert.equal(created.content, '# Salut\n');
  assert.equal(created.hash, hashContent('# Salut\n'));
  assert.equal((await store.read('01_Projets/Royaumes/Vue d\'ensemble.md')).hash, created.hash);
  assert.equal(await store.exists('01_Projets/Royaumes/Vue d\'ensemble.md'), true);
  assert.equal(await store.exists('absente.md'), false);
});

test('écriture : précondition obligatoire', async () => {
  const store = await NoteStore.open(tempVault());
  assert.equal(await codeOf(store.write('a.md', 'x')), 'MISSING_PRECONDITION');
  await store.write('a.md', 'x', { createOnly: true });
  assert.equal(await codeOf(store.write('a.md', 'y', { createOnly: true })), 'ALREADY_EXISTS');
});

test('détection de modification concurrente', async () => {
  const store = await NoteStore.open(tempVault());
  const v1 = await store.write('a.md', 'un', { createOnly: true });
  const v2 = await store.write('a.md', 'deux', { expectedHash: v1.hash });
  assert.equal(v2.content, 'deux');
  assert.equal(await codeOf(store.write('a.md', 'trois', { expectedHash: v1.hash })), 'CONFLICT');
  assert.equal((await store.read('a.md')).content, 'deux');
  assert.equal(await codeOf(store.write('absente.md', 'x', { expectedHash: v1.hash })), 'NOT_FOUND');
  const v3 = await store.write('a.md', 'quatre', { overwrite: true });
  assert.equal(v3.content, 'quatre');
});

test('aucun fichier temporaire résiduel et accents/Unicode conservés', async () => {
  const root = tempVault();
  const store = await NoteStore.open(root);
  await store.write('04_Décisions/Économie ⚔️.md', 'contenu é à ü 🏰\n', { createOnly: true });
  const files = fs.readdirSync(path.join(root, '04_Décisions'));
  assert.deepEqual(files, ['Économie ⚔️.md']);
  assert.equal((await store.read('04_Décisions/Économie ⚔️.md')).content, 'contenu é à ü 🏰\n');
});

test('accès hors du coffre refusés', async () => {
  const root = tempVault();
  const store = await NoteStore.open(root);
  fs.writeFileSync(path.join(path.dirname(root), 'secret.md'), 'secret');
  assert.equal(await codeOf(store.read('../secret.md')), 'OUTSIDE_ROOT');
  assert.equal(await codeOf(store.write('../x.md', 'x', { createOnly: true })), 'OUTSIDE_ROOT');
  assert.equal(await codeOf(store.read(path.join(path.dirname(root), 'secret.md'))), 'OUTSIDE_ROOT');
  assert.equal(await codeOf(store.write('.secondbrain/x.md', 'x', { createOnly: true })), 'FORBIDDEN_PATH');
  assert.equal(await codeOf(store.write('a.txt', 'x', { createOnly: true })), 'INVALID_PATH');
  assert.equal(await codeOf(store.createFolder('../dehors')), 'OUTSIDE_ROOT');
  assert.equal(fs.existsSync(path.join(path.dirname(root), 'dehors')), false);
});

test('lien symbolique vers l\'extérieur refusé', async (t) => {
  const root = tempVault();
  const outside = tempVault();
  const store = await NoteStore.open(root);
  try {
    fs.symlinkSync(outside, path.join(root, 'lien'), 'dir');
  } catch {
    t.skip('création de lien symbolique impossible sur cette machine');
    return;
  }
  assert.equal(await codeOf(store.write('lien/x.md', 'x', { createOnly: true })), 'OUTSIDE_ROOT');
  assert.equal(fs.readdirSync(outside).length, 0);
  assert.deepEqual(await store.list(), []);
});

test('liste : notes .md uniquement, sans éléments cachés', async () => {
  const root = tempVault();
  const store = await NoteStore.open(root);
  await store.write('b.md', '1', { createOnly: true });
  await store.write('dossier/a.md', '2', { createOnly: true });
  fs.writeFileSync(path.join(root, 'image.png'), 'x');
  fs.mkdirSync(path.join(root, '.secondbrain'));
  fs.writeFileSync(path.join(root, '.secondbrain', 'cache.md'), 'x');
  assert.deepEqual(await store.list(), ['b.md', 'dossier/a.md']);
});

test('dossiers et taille maximale', async () => {
  const store = await NoteStore.open(tempVault());
  assert.equal(await store.createFolder('01_Projets\\Nouveau'), '01_Projets/Nouveau');
  assert.equal(await store.createFolder('01_Projets/Nouveau'), '01_Projets/Nouveau');
  assert.equal(await codeOf(store.write('gros.md', 'x'.repeat(MAX_NOTE_BYTES + 1), { createOnly: true })), 'TOO_LARGE');
  assert.equal(await codeOf(NoteStore.open(path.join(os.tmpdir(), 'inexistant-sb-xyz'))), 'NOT_FOUND');
});

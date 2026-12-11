import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SecondBrainError } from '../src/errors.ts';
import { CONFIG_FILE, INTERNAL_SUBFOLDERS, VAULT_FOLDERS, checkVault, initVault, openVault } from '../src/vault.ts';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sb-vault-'));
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

test('initialisation d\'un dossier vide : 9 dossiers, .secondbrain et configuration', async () => {
  const root = tempDir();
  const report = await initVault(root);
  assert.deepEqual(report.createdFolders, [...VAULT_FOLDERS]);
  assert.deepEqual(report.existingFolders, []);
  assert.equal(report.configCreated, true);
  for (const name of VAULT_FOLDERS) assert.ok(fs.statSync(path.join(root, name)).isDirectory(), name);
  for (const sub of INTERNAL_SUBFOLDERS) assert.ok(fs.statSync(path.join(root, '.secondbrain', sub)).isDirectory(), sub);

  const config = JSON.parse(fs.readFileSync(path.join(root, '.secondbrain', CONFIG_FILE), 'utf8'));
  assert.equal(config.schemaVersion, 1);
  assert.equal(config.vaultId, report.vaultId);
  assert.deepEqual(config.folders, [...VAULT_FOLDERS]);
  assert.equal(fs.readdirSync(path.join(root, '.secondbrain')).some((f) => f.endsWith('.tmp')), false);
});

test('deuxième initialisation : rien ne change', async () => {
  const root = tempDir();
  const first = await initVault(root);
  const configBefore = fs.readFileSync(path.join(root, '.secondbrain', CONFIG_FILE), 'utf8');
  fs.writeFileSync(path.join(root, '00_Inbox', 'ma note.md'), 'contenu');

  const second = await initVault(root);
  assert.deepEqual(second.createdFolders, []);
  assert.deepEqual(second.createdInternal, []);
  assert.equal(second.configCreated, false);
  assert.equal(second.vaultId, first.vaultId);
  assert.equal(fs.readFileSync(path.join(root, '.secondbrain', CONFIG_FILE), 'utf8'), configBefore);
  assert.equal(fs.readFileSync(path.join(root, '00_Inbox', 'ma note.md'), 'utf8'), 'contenu');
});

test('coffre Obsidian existant : contenu conservé, seuls les dossiers manquants sont créés', async () => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, '.obsidian'));
  fs.writeFileSync(path.join(root, '.obsidian', 'app.json'), '{"a":1}');
  fs.mkdirSync(path.join(root, '02_Connaissances'));
  fs.writeFileSync(path.join(root, '02_Connaissances', 'savoir.md'), 'x');
  fs.writeFileSync(path.join(root, 'Accueil.md'), 'bienvenue');

  const report = await initVault(root);
  assert.equal(report.isObsidianVault, true);
  assert.deepEqual(report.existingFolders, ['02_Connaissances']);
  assert.equal(report.createdFolders.length, 8);
  assert.equal(fs.readFileSync(path.join(root, '.obsidian', 'app.json'), 'utf8'), '{"a":1}');
  assert.equal(fs.readFileSync(path.join(root, 'Accueil.md'), 'utf8'), 'bienvenue');
  assert.equal(fs.readFileSync(path.join(root, '02_Connaissances', 'savoir.md'), 'utf8'), 'x');
});

test('dossier existant avec une casse différente : pas de doublon', async () => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, '00_inbox'));
  fs.mkdirSync(path.join(root, '04_Décisions'.normalize('NFD')));
  const report = await initVault(root);
  assert.ok(report.existingFolders.includes('00_inbox'));
  assert.equal(report.createdFolders.includes('00_Inbox'), false);
  assert.equal(report.createdFolders.includes('04_Décisions'), false);
  const names = fs.readdirSync(root).map((n) => n.normalize('NFC').toLowerCase());
  assert.equal(names.filter((n) => n === '00_inbox').length, 1);
  assert.equal(names.filter((n) => n === '04_décisions').length, 1);
});

test('dossier non vide et inconnu : refusé sauf confirmation explicite', async () => {
  const root = tempDir();
  fs.writeFileSync(path.join(root, 'photo.jpg'), 'x');
  assert.equal(await codeOf(initVault(root)), 'INVALID_ROOT');
  assert.equal(fs.readdirSync(root).length, 1, 'rien n\'a été créé');
  const report = await initVault(root, { allowNonEmpty: true });
  assert.equal(report.createdFolders.length, 9);
  assert.equal(fs.readFileSync(path.join(root, 'photo.jpg'), 'utf8'), 'x');
});

test('racines dangereuses ou invalides refusées', async () => {
  assert.equal(await codeOf(initVault('relatif/dossier')), 'INVALID_ROOT');
  assert.equal(await codeOf(initVault('')), 'INVALID_ROOT');
  assert.equal(await codeOf(initVault(path.parse(os.tmpdir()).root)), 'INVALID_ROOT');
  assert.equal(await codeOf(initVault(os.homedir())), 'INVALID_ROOT');
  assert.equal(await codeOf(initVault('/etc/second-brain')), 'INVALID_ROOT');
  const file = path.join(tempDir(), 'fichier.txt');
  fs.writeFileSync(file, 'x');
  assert.equal(await codeOf(initVault(file)), 'INVALID_ROOT');
  assert.equal(await codeOf(initVault(path.join(tempDir(), 'absent'))), 'NOT_FOUND');
});

test('createRoot crée le dossier manquant', async () => {
  const root = path.join(tempDir(), 'profond', 'Second Brain');
  const report = await initVault(root, { createRoot: true });
  assert.equal(report.createdFolders.length, 9);
  assert.ok(fs.statSync(path.join(root, '99_Archives')).isDirectory());
});

test('un élément existant qui n\'est pas un dossier est refusé sans rien créer', async () => {
  const root = tempDir();
  fs.writeFileSync(path.join(root, '00_Inbox'), 'je suis un fichier');
  assert.equal(await codeOf(initVault(root, { allowNonEmpty: true })), 'INVALID_ROOT');
  assert.equal(fs.existsSync(path.join(root, '.secondbrain')), false);
});

test('lien symbolique à la place d\'un dossier du coffre refusé', async (t) => {
  const root = tempDir();
  const outside = tempDir();
  try {
    fs.symlinkSync(outside, path.join(root, '01_Projets'), 'dir');
  } catch {
    t.skip('création de lien symbolique impossible sur cette machine');
    return;
  }
  assert.equal(await codeOf(initVault(root, { allowNonEmpty: true })), 'INVALID_ROOT');
  assert.equal(fs.readdirSync(outside).length, 0);
});

test('configuration corrompue ou trop récente : refus sans écrasement', async () => {
  const root = tempDir();
  await initVault(root);
  const file = path.join(root, '.secondbrain', CONFIG_FILE);

  fs.writeFileSync(file, '{pas du json');
  assert.equal(await codeOf(initVault(root)), 'INVALID_CONFIG');
  assert.equal(fs.readFileSync(file, 'utf8'), '{pas du json', 'fichier laissé intact');
  const status = await checkVault(root);
  assert.equal(status.hasConfig, true);
  assert.equal(status.configValid, false);
  assert.equal(status.complete, false);

  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 99, vaultId: 'x', createdAt: 'x', folders: [] }));
  assert.equal(await codeOf(initVault(root)), 'INVALID_CONFIG');
  assert.equal(await codeOf(openVault(root)), 'NOT_FOUND');
});

test('checkVault ne modifie rien', async () => {
  const root = tempDir();
  const status = await checkVault(root);
  assert.equal(status.exists, true);
  assert.equal(status.complete, false);
  assert.equal(status.hasConfig, false);
  assert.equal(status.missingFolders.length, 9);
  assert.deepEqual(fs.readdirSync(root), []);

  const absent = await checkVault(path.join(root, 'absent'));
  assert.equal(absent.exists, false);
  assert.equal(fs.existsSync(path.join(root, 'absent')), false);

  await initVault(root);
  const done = await checkVault(root);
  assert.equal(done.complete, true);
  assert.deepEqual(done.missingFolders, []);
  fs.rmSync(path.join(root, '07_Ressources'), { recursive: true });
  assert.deepEqual((await checkVault(root)).missingFolders, ['07_Ressources']);
});

test('openVault : le NoteStore fonctionne dans le coffre et ignore .secondbrain', async () => {
  const root = tempDir();
  assert.equal(await codeOf(openVault(root)), 'NOT_FOUND');
  const report = await initVault(root);
  const { store, config } = await openVault(root);
  assert.equal(config.vaultId, report.vaultId);
  await store.write('00_Inbox/première idée.md', '# Idée\n', { createOnly: true });
  await store.write('04_Décisions/Choix économie.md', '# Décision\n', { createOnly: true });
  assert.deepEqual(await store.list(), ['00_Inbox/première idée.md', '04_Décisions/Choix économie.md']);
  assert.equal(await codeOf(store.read('.secondbrain/config.json')), 'FORBIDDEN_PATH');
  assert.equal(await codeOf(store.write('.secondbrain/x.md', 'x', { createOnly: true })), 'FORBIDDEN_PATH');
});

test('ligne de commande : init, check, codes de sortie', () => {
  const root = path.join(tempDir(), 'Mon Coffre');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['src/cli.ts', ...args], { cwd: PROJECT, encoding: 'utf8' });

  const missing = run('init', root);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /NOT_FOUND/);

  const created = run('init', root, '--create');
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /Dossiers créés \(9\)/);

  const again = run('init', root);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Dossiers créés \(0\)/);

  const check = run('check', root);
  assert.equal(check.status, 0);
  assert.match(check.stdout, /État : complet/);

  fs.rmSync(path.join(root, '06_Templates'), { recursive: true });
  const incomplete = run('check', root);
  assert.equal(incomplete.status, 2);
  assert.match(incomplete.stdout, /06_Templates/);

  assert.equal(run().status, 1);
  assert.equal(run('init', root, '--bizarre').status, 1);
});

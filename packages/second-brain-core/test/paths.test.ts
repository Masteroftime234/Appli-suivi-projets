import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SecondBrainError } from '../src/errors.ts';
import { normalizeNotePath, normalizeRelPath, resolveInside } from '../src/paths.ts';

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof SecondBrainError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

test('chemins valides normalisés', () => {
  assert.equal(
    normalizeRelPath("01_Projets/Les Royaumes oubliés/Vue d'ensemble.md"),
    "01_Projets/Les Royaumes oubliés/Vue d'ensemble.md",
  );
  assert.equal(normalizeRelPath('a\\b\\c.md'), 'a/b/c.md');
  assert.equal(normalizeRelPath('./a//b.md'), 'a/b.md');
  assert.equal(normalizeRelPath('04_Décisions/Économie.md'), '04_Décisions/Économie.md');
});

test('chemins dangereux refusés', () => {
  const cases: Array<[string, string]> = [
    ['../x.md', 'OUTSIDE_ROOT'],
    ['a/../../b.md', 'OUTSIDE_ROOT'],
    ['a\\..\\..\\b.md', 'OUTSIDE_ROOT'],
    ['/etc/passwd', 'OUTSIDE_ROOT'],
    ['C:\\Windows\\x.md', 'OUTSIDE_ROOT'],
    ['c:x.md', 'OUTSIDE_ROOT'],
    ['\\\\serveur\\partage\\x.md', 'OUTSIDE_ROOT'],
    ['.secondbrain/audit.log', 'FORBIDDEN_PATH'],
    ['.SecondBrain/x.md', 'FORBIDDEN_PATH'],
    ['a/.hidden.md', 'FORBIDDEN_PATH'],
    ['.obsidian/app.json', 'FORBIDDEN_PATH'],
    ['con.md', 'INVALID_PATH'],
    ['dossier/NUL', 'INVALID_PATH'],
    ['a/b.md ', 'INVALID_PATH'],
    ['a/b.', 'INVALID_PATH'],
    ['a<b>.md', 'INVALID_PATH'],
    ['a\u0000b.md', 'INVALID_PATH'],
    ['', 'INVALID_PATH'],
    ['   ', 'INVALID_PATH'],
    ['///', 'OUTSIDE_ROOT'],
    ['x/'.repeat(250) + 'a.md', 'INVALID_PATH'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(codeOf(() => normalizeRelPath(input)), expected, `entrée : ${JSON.stringify(input)}`);
  }
  assert.equal(codeOf(() => normalizeRelPath(42 as unknown as string)), 'INVALID_PATH');
});

test('le dossier interne n\'est accessible qu\'avec allowInternal', () => {
  assert.equal(normalizeRelPath('.secondbrain/audit.log', { allowInternal: true }), '.secondbrain/audit.log');
  assert.equal(codeOf(() => normalizeRelPath('.obsidian/x', { allowInternal: true })), 'FORBIDDEN_PATH');
});

test('une note doit finir par .md', () => {
  assert.equal(normalizeNotePath('a/b.md'), 'a/b.md');
  assert.equal(codeOf(() => normalizeNotePath('a/b.txt')), 'INVALID_PATH');
  assert.equal(codeOf(() => normalizeNotePath('a/b')), 'INVALID_PATH');
});

test('resolveInside reste dans la racine et refuse les liens symboliques', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-paths-'));
  const root = fs.realpathSync(fs.mkdirSync(path.join(base, 'coffre'), { recursive: true }) ?? path.join(base, 'coffre'));
  const outside = path.join(base, 'dehors');
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(root, 'ok'));

  const resolved = resolveInside(root, 'ok/note.md');
  assert.equal(resolved.abs, path.join(root, 'ok', 'note.md'));
  assert.ok(resolved.abs.startsWith(root + path.sep));

  try {
    fs.symlinkSync(outside, path.join(root, 'lien'), 'dir');
  } catch {
    t.skip('création de lien symbolique impossible sur cette machine');
    return;
  }
  assert.equal(codeOf(() => resolveInside(root, 'lien/secret.md')), 'OUTSIDE_ROOT');
  assert.equal(codeOf(() => resolveInside(root, 'lien')), 'OUTSIDE_ROOT');
});

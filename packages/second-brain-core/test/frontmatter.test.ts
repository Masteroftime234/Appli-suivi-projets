import assert from 'node:assert/strict';
import test from 'node:test';
import { SecondBrainError } from '../src/errors.ts';
import { parseNote, patchFrontmatter, serializeNote } from '../src/frontmatter.ts';

const SAMPLE = [
  '---',
  '# commentaire conservé',
  'tags: [royaume, économie]',
  'statut: validé',
  'importance: 2',
  '"clé entre guillemets": x',
  'nested:',
  '  a: 1',
  '  b: 2',
  'aliases:',
  '  - Eco',
  '  - Économie',
  'date created: 2026-12-07T10:00:00.000Z',
  'actif: true',
  '---',
  '# Titre',
  '',
  'Texte avec [[Autre note]].',
  '',
].join('\n');

test('lecture des propriétés', () => {
  const note = parseNote(SAMPLE);
  assert.equal(note.hasFrontmatter, true);
  assert.deepEqual(note.fm.get('tags'), ['royaume', 'économie']);
  assert.equal(note.fm.get('statut'), 'validé');
  assert.equal(note.fm.get('importance'), 2);
  assert.deepEqual(note.fm.get('aliases'), ['Eco', 'Économie']);
  assert.equal(note.fm.get('date created'), '2026-12-07T10:00:00.000Z');
  assert.equal(note.fm.get('actif'), true);
  assert.equal(note.fm.has('nested'), true);
  assert.equal(note.fm.get('nested'), undefined, 'les structures complexes ne sont pas interprétées');
  assert.equal(note.body, '# Titre\n\nTexte avec [[Autre note]].\n');
});

test('aller-retour sans modification = texte identique (LF, CRLF, BOM)', () => {
  for (const raw of [SAMPLE, SAMPLE.replace(/\n/g, '\r\n'), '\ufeff' + SAMPLE]) {
    assert.equal(serializeNote(parseNote(raw)), raw);
  }
});

test('modifier une propriété ne touche pas au reste', () => {
  const out = patchFrontmatter(SAMPLE, { statut: 'obsolète' });
  assert.equal(out, SAMPLE.replace('statut: validé', 'statut: obsolète'));
  const crlf = SAMPLE.replace(/\n/g, '\r\n');
  assert.equal(patchFrontmatter(crlf, { statut: 'obsolète' }), crlf.replace('statut: validé', 'statut: obsolète'));
});

test('valeur identique = aucune réécriture', () => {
  assert.equal(patchFrontmatter(SAMPLE, { statut: 'validé', tags: ['royaume', 'économie'] }), SAMPLE);
});

test('ajout et suppression de propriétés', () => {
  const added = patchFrontmatter(SAMPLE, { projet: 'Les Royaumes oubliés' });
  assert.ok(added.includes('actif: true\nprojet: Les Royaumes oubliés\n---\n# Titre'));
  const removed = patchFrontmatter(SAMPLE, { importance: undefined });
  assert.equal(removed, SAMPLE.replace('importance: 2\n', ''));
  assert.equal(patchFrontmatter(SAMPLE, { absente: undefined }), SAMPLE);
});

test('valeurs ambiguës correctement entre guillemets et relues à l\'identique', () => {
  const values = ['Décision: économie', 'true', '12', 'null', '#tag', ' espace', '- tiret', 'a #b', '', "l'apostrophe", 'dit "oui"', 'ligne\nsuivante'];
  for (const value of values) {
    const out = patchFrontmatter('Corps\n', { v: value });
    assert.equal(parseNote(out).fm.get('v'), value, `valeur : ${JSON.stringify(value)}`);
  }
  assert.ok(patchFrontmatter('x', { v: 'true' }).includes('v: "true"'));
  assert.ok(patchFrontmatter('x', { v: 'simple' }).includes('v: simple'));
  assert.ok(patchFrontmatter('x', { v: '2026-12-07' }).includes('v: 2026-12-07'));
});

test('listes, nombres, booléens et null', () => {
  const out = patchFrontmatter('Corps\n', { tags: ['a, b', 'c'], vide: [], n: 3.5, ok: false, rien: null });
  const note = parseNote(out);
  assert.deepEqual(note.fm.get('tags'), ['a, b', 'c']);
  assert.deepEqual(note.fm.get('vide'), []);
  assert.equal(note.fm.get('n'), 3.5);
  assert.equal(note.fm.get('ok'), false);
  assert.equal(note.fm.get('rien'), null);
  assert.equal(note.body, 'Corps\n');
});

test('note sans en-tête : création puis suppression', () => {
  const plain = '# Juste du texte\n';
  assert.equal(serializeNote(parseNote(plain)), plain);
  const withFm = patchFrontmatter(plain, { type: 'idée' });
  assert.equal(withFm, '---\ntype: idée\n---\n# Juste du texte\n');
  assert.equal(patchFrontmatter(withFm, { type: undefined }), '---\n---\n# Juste du texte\n');
  assert.equal(patchFrontmatter(plain, { x: 1, y: undefined }).endsWith('# Juste du texte\n'), true);
});

test('en-tête non fermé ou séparateur dans le corps : rien n\'est interprété à tort', () => {
  const unclosed = '---\nfoo: bar\nPas de fermeture\n';
  const a = parseNote(unclosed);
  assert.equal(a.hasFrontmatter, false);
  assert.equal(a.body, unclosed);

  const hr = 'Intro\n\n---\n\nSuite\n';
  const b = parseNote(hr);
  assert.equal(b.hasFrontmatter, false);
  assert.equal(patchFrontmatter(hr, { a: '1' }), '---\na: "1"\n---\n' + hr);

  const hrAfter = '---\na: 1\n---\nTexte\n\n---\n\nFin\n';
  assert.equal(parseNote(hrAfter).body, 'Texte\n\n---\n\nFin\n');
});

test('noms de propriétés invalides refusés', () => {
  for (const key of ['', 'a: b', '#x', '- x', 'x\ny']) {
    assert.throws(() => patchFrontmatter('x', { [key]: '1' }), (e) => e instanceof SecondBrainError && e.code === 'INVALID_FRONTMATTER');
  }
});

test('commentaires et lignes vides conservés après modification', () => {
  const raw = '---\na: 1\n\n# bloc 2\nb: 2\n---\ncorps\n';
  assert.equal(patchFrontmatter(raw, { a: 5 }), '---\na: 5\n\n# bloc 2\nb: 2\n---\ncorps\n');
  assert.equal(patchFrontmatter(raw, { b: undefined }), '---\na: 1\n\n# bloc 2\n---\ncorps\n');
});

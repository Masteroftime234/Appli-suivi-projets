import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFtsQuery } from '../src/vaultIndex.ts';
import { extractLinks, extractTags, parseForIndex } from '../src/links.ts';

test('liens : formes courantes (alias, section, bloc, intégration, extension .md, chemin)', () => {
  const links = extractLinks(
    'a [[Note A]] b [[Note B|le texte]] c [[Note C#Titre]] d [[Note D#^bloc|x]] e ![[Note E]] f [[dossier/Note F.md]]',
  );
  assert.deepEqual(
    links.map((l) => [l.raw, l.alias, l.section, l.embed]),
    [
      ['Note A', null, null, false],
      ['Note B', 'le texte', null, false],
      ['Note C', null, 'Titre', false],
      ['Note D', 'x', '^bloc', false],
      ['Note E', null, null, true],
      ['dossier/Note F', null, null, false],
    ],
  );
  assert.equal(links[0].key, 'note a');
  assert.equal(links[5].key, 'dossier/note f');
  assert.equal(links[5].base, 'note f');
});

test('liens : ignorés dans le code, les commentaires, et quand ils ne visent pas une note', () => {
  const text = [
    'vrai [[Vrai]]',
    '```js',
    'const x = "[[Dans bloc]]";',
    '```',
    'inline `[[Dans inline]]` puis [[Après]]',
    '%% [[Commentaire]] %%',
    '<!-- [[Html]] -->',
    '[[#Section locale]]',
    '![[photo.png]] ![[doc.pdf]]',
    '~~~',
    '[[Tilde]]',
    '~~~',
    '[[Fin]]',
  ].join('\n');
  assert.deepEqual(extractLinks(text).map((l) => l.raw), ['Vrai', 'Après', 'Fin']);
});

test('liens : numéros de ligne, y compris dans l\'en-tête YAML', () => {
  const links = extractLinks('---\nprojet: "[[Alpha]]"\n---\n\nTexte\n[[Beta]]\n');
  assert.deepEqual(links.map((l) => [l.raw, l.line]), [['Alpha', 2], ['Beta', 6]]);
});

test('liens : Unicode normalisé et casse ignorée dans la clé', () => {
  const nfd = 'Ide\u0301e'; // « Idée » décomposé
  const [l] = extractLinks(`[[${nfd}]]`);
  assert.equal(l.key, 'idée');
  assert.equal(l.raw, 'Idée');
});

test('tags : corps, hiérarchie, minuscules ; pas de titres, nombres, ancres ni code', () => {
  const body = [
    '# Titre',
    '## Autre titre',
    'Un #Projet/Alpha et #urgent ici, mais pas le numéro #123 ni http://x.org/page#ancre.',
    'Ni `#code` ni',
    '```',
    '#bloc',
    '```',
    '#été',
  ].join('\n');
  assert.deepEqual(extractTags(body, undefined), ['projet/alpha', 'urgent', 'été']);
});

test('tags : propriété YAML (liste ou texte) fusionnée avec ceux du corps', () => {
  assert.deepEqual(extractTags('#c', ['a', '#b']), ['a', 'b', 'c']);
  assert.deepEqual(extractTags('', 'x, y z'), ['x', 'y', 'z']);
});

test('parseForIndex : titre (YAML, puis premier titre, puis nom de fichier) et alias', () => {
  const a = parseForIndex('01_Projets/A.md', '---\ntitre: Mon titre\naliases: [Un, Deux]\nalias: Trois\n---\n# H1\n');
  assert.equal(a.title, 'Mon titre');
  assert.deepEqual(a.aliases, ['Un', 'Deux', 'Trois']);
  assert.equal(parseForIndex('x/B.md', '\n# Vrai titre\ntexte').title, 'Vrai titre');
  assert.equal(parseForIndex('x/Sans titre.md', 'juste du texte').title, 'Sans titre');
  assert.equal(parseForIndex('x/C.md', '```\n# pas un titre\n```\n').title, 'C');
});

test('parseForIndex : le corps indexé exclut l\'en-tête YAML', () => {
  const p = parseForIndex('a.md', '---\nsecret: valeur\n---\nCorps');
  assert.equal(p.body, 'Corps');
  assert.deepEqual(p.props, { secret: 'valeur' });
});

test('requête FTS : mots, expression, préfixe sur le dernier mot', () => {
  assert.equal(buildFtsQuery('sauvegarde auto'), '"sauvegarde" "auto" *');
  assert.equal(buildFtsQuery('sauvegarde auto', false), '"sauvegarde" "auto"');
  assert.equal(buildFtsQuery('"plan de sauvegarde" v2'), '"plan de sauvegarde" "v2" *');
  assert.equal(buildFtsQuery('"plan de"'), '"plan de"');
  assert.equal(buildFtsQuery('co-op'), '"co op" *');
  assert.equal(buildFtsQuery('   '), null);
  assert.equal(buildFtsQuery('*** --- ""'), null);
});

test('requête FTS : aucun opérateur ne peut être injecté', () => {
  for (const input of ['a OR b', 'NEAR(a b)', 'title:secret', 'a" OR "b', '^start', 'a AND NOT b', '(a', 'a*']) {
    const q = buildFtsQuery(input);
    assert.ok(q !== null);
    assert.ok(!/(^|\s)(OR|AND|NOT|NEAR)(\s|\()/.test(q.replace(/"[^"]*"/g, '')), `opérateur dans ${q}`);
    assert.ok(!q.replace(/"[^"]*"/g, '').replace(/\s|\*/g, ''), `reste hors guillemets : ${q}`);
  }
});

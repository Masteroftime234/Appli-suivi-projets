import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { TrackedStore } from '../src/history.ts';
import { initVault } from '../src/vault.ts';
import { INDEX_FILE, VaultIndex } from '../src/vaultIndex.ts';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function newVault(): Promise<{ root: string; tracked: TrackedStore; index: VaultIndex }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-idx-'));
  await initVault(root);
  const tracked = await TrackedStore.open(root);
  const index = await VaultIndex.open(tracked);
  return { root, tracked, index };
}

const abs = (root: string, rel: string): string => path.join(root, ...rel.split('/'));
const journal = async (tracked: TrackedStore) => (await tracked.log.readAll()).entries;

test('première indexation : état de référence, rien n\'est journalisé (coffre Obsidian existant)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-idx-'));
  fs.mkdirSync(path.join(root, '.obsidian'));
  fs.mkdirSync(path.join(root, 'Vrac'));
  fs.writeFileSync(path.join(root, 'Vrac', 'Ancienne.md'), 'Une vieille note [[Autre]]');
  fs.writeFileSync(path.join(root, 'Vrac', 'Autre.md'), 'Autre');
  fs.writeFileSync(path.join(root, '.obsidian', 'cache.md'), 'caché');
  await initVault(root, { allowNonEmpty: true });
  const tracked = await TrackedStore.open(root);
  const index = await VaultIndex.open(tracked);
  const r = await index.sync();
  assert.equal(r.baseline, true);
  assert.equal(r.added, 2);
  assert.equal(r.journaled, 0);
  assert.equal((await journal(tracked)).length, 0);
  assert.equal(index.stats().notes, 2);
  assert.equal(index.stats().baselineDone, true);
  const second = await index.sync();
  assert.equal(second.baseline, false);
  assert.equal(second.unchanged, 2);
  index.close();
});

test('recherche : accents, casse, début de mot, expression, dossier, tag', async () => {
  const { tracked, index } = await newVault();
  await tracked.create('01_Projets/Alpha.md', '---\ntags: [projet]\n---\n# Alpha\nLe système de sauvegarde automatique.');
  await tracked.create('02_Connaissances/Café.md', 'Une note sur le café et la sauvegarde manuelle. #boisson');
  await tracked.create('00_Inbox/Autre.md', 'Rien à voir. Une idée sur la sauvegarde.');
  await index.idle();
  const paths = (q: string, o = {}): string[] => index.search(q, o).map((h) => h.path).sort();

  assert.deepEqual(paths('cafe'), ['02_Connaissances/Café.md']);
  assert.deepEqual(paths('CAFÉ'), ['02_Connaissances/Café.md']);
  assert.deepEqual(paths('systeme sauveg'), ['01_Projets/Alpha.md']);
  assert.equal(paths('sauvegarde').length, 3);
  assert.deepEqual(paths('"sauvegarde automatique"'), ['01_Projets/Alpha.md']);
  assert.deepEqual(paths('"automatique sauvegarde"'), []);
  assert.deepEqual(paths('sauvegarde', { folder: '02_Connaissances' }), ['02_Connaissances/Café.md']);
  assert.deepEqual(paths('sauvegarde', { tag: 'projet' }), ['01_Projets/Alpha.md']);
  assert.deepEqual(paths('sauvegarde', { tag: '#boisson' }), ['02_Connaissances/Café.md']);
  assert.deepEqual(paths('sauvegarde', { limit: 2 }).length, 2);
  assert.deepEqual(paths(''), []);
  const hit = index.search('alpha')[0];
  assert.equal(hit.title, 'Alpha');
  assert.deepEqual(hit.tags, ['projet']);
  index.close();
});

test('recherche : un mot du titre passe avant un mot du corps ; le YAML n\'est pas cherché', async () => {
  const { tracked, index } = await newVault();
  await tracked.create('00_Inbox/Corps.md', 'Texte qui parle de migration parmi beaucoup d\'autres mots.');
  await tracked.create('00_Inbox/Migration.md', 'Court.');
  await tracked.create('00_Inbox/Yaml.md', '---\nsecret: zébulon\n---\nCorps.');
  await index.idle();
  assert.equal(index.search('migration')[0].path, '00_Inbox/Migration.md');
  assert.deepEqual(index.search('zébulon'), []);
  index.close();
});

test('recherche : des saisies pièges ne provoquent aucune erreur', async () => {
  const { tracked, index } = await newVault();
  await tracked.create('00_Inbox/N.md', 'contenu a b');
  await index.idle();
  for (const q of ['a" OR "b', 'NEAR(', '*', '-', '"', 'title:x', '(((', "a'b", '\\', 'a AND']) {
    assert.doesNotThrow(() => index.search(q), q);
  }
  index.close();
});

test('liens : sortants, entrants, alias, chemin, ambiguïté, sans cible, orphelines', async () => {
  const { tracked, index } = await newVault();
  await tracked.create('01_Projets/Alpha.md', 'Voir [[Idée]], [[Inconnue]] et [[Doublon]].');
  await tracked.create('00_Inbox/Idée.md', 'Retour vers [[01_Projets/Alpha|le projet]] et [[Alpha#Section]].');
  await tracked.create('00_Inbox/Doublon.md', 'a');
  await tracked.create('02_Connaissances/Sous/Doublon.md', 'b');
  await tracked.create('07_Ressources/Seule.md', 'rien');
  await index.idle();

  const out = index.outlinks('01_Projets/Alpha.md');
  assert.deepEqual(out.map((l) => [l.raw, l.target, l.ambiguous]), [
    ['Idée', '00_Inbox/Idée.md', false],
    ['Inconnue', null, false],
    ['Doublon', '00_Inbox/Doublon.md', true], // la plus proche de la racine
  ]);

  const back = index.backlinks('01_Projets/Alpha.md');
  assert.deepEqual(back.map((b) => [b.path, b.raw, b.alias, b.section]), [
    ['00_Inbox/Idée.md', '01_Projets/Alpha', 'le projet', null],
    ['00_Inbox/Idée.md', 'Alpha', null, 'Section'],
  ]);
  assert.deepEqual(index.backlinks('02_Connaissances/Sous/Doublon.md'), []); // le lien vise l'autre
  assert.deepEqual(index.backlinks('00_Inbox/Doublon.md').map((b) => b.path), ['01_Projets/Alpha.md']);

  assert.deepEqual(index.unresolved(), [{ path: '01_Projets/Alpha.md', raw: 'Inconnue', line: 1 }]);
  assert.deepEqual(index.orphans(), ['02_Connaissances/Sous/Doublon.md', '07_Ressources/Seule.md']);
  assert.throws(() => index.backlinks('00_Inbox/Absente.md'), /absente de l'index/);
  assert.throws(() => index.backlinks('../hors.md'));
  index.close();
});

test('un lien vers un chemin ne résout que la note qui se termine par ce chemin', async () => {
  const { tracked, index } = await newVault();
  await tracked.create('00_Inbox/Cible.md', 'x');
  await tracked.create('01_Projets/Cible.md', 'y');
  await tracked.create('00_Inbox/Source.md', '[[01_Projets/Cible]] [[Projets/Cible]] [[Absent/Cible]]');
  await index.idle();
  assert.deepEqual(index.outlinks('00_Inbox/Source.md').map((l) => l.target), ['01_Projets/Cible.md', null, null]);
  index.close();
});

test('tags : comptage, hiérarchie, recherche par tag', async () => {
  const { tracked, index } = await newVault();
  await tracked.create('00_Inbox/A.md', '#projet/alpha #urgent');
  await tracked.create('00_Inbox/B.md', '---\ntags: [projet]\n---\ntexte');
  await index.idle();
  assert.deepEqual(index.tags().map((t) => [t.tag, t.count]), [['projet', 1], ['projet/alpha', 1], ['urgent', 1]]);
  assert.deepEqual(index.notesByTag('projet'), ['00_Inbox/A.md', '00_Inbox/B.md']);
  assert.deepEqual(index.notesByTag('#projet/alpha'), ['00_Inbox/A.md']);
  assert.deepEqual(index.notesByTag('proj'), []);
  index.close();
});

test('mises à jour incrémentales : création, modification, déplacement, suppression, annulation', async () => {
  const { tracked, index } = await newVault();
  const { note, entry } = await tracked.create('00_Inbox/N.md', 'premier [[Cible]]');
  await index.idle();
  assert.equal(index.getNote('00_Inbox/N.md')?.hash, note?.hash);
  assert.equal(index.search('premier').length, 1);

  const upd = await tracked.update('00_Inbox/N.md', 'second', note!.hash);
  await index.idle();
  assert.equal(index.search('premier').length, 0);
  assert.equal(index.search('second').length, 1);
  assert.equal(index.outlinks('00_Inbox/N.md').length, 0);

  await tracked.move('00_Inbox/N.md', '02_Connaissances/N.md');
  await index.idle();
  assert.equal(index.getNote('00_Inbox/N.md'), null);
  assert.equal(index.getNote('02_Connaissances/N.md')?.hash, upd.note?.hash);

  await tracked.remove('02_Connaissances/N.md', upd.note!.hash);
  await index.idle();
  assert.equal(index.stats().notes, 0);
  assert.equal(index.search('second').length, 0);

  const undone = await tracked.undo(entry!.id, {}, { force: true }).catch(() => null);
  void undone;
  await index.idle();
  // tout reste cohérent avec le disque
  const sync = await index.sync();
  assert.equal(sync.journaled, 0);
  index.close();
});

test('modification externe : journalisée comme « externe », une seule fois, et annulable', async () => {
  const { root, tracked, index } = await newVault();
  const { note } = await tracked.create('00_Inbox/N.md', 'version un');
  await index.sync(); // état de référence
  fs.writeFileSync(abs(root, '00_Inbox/N.md'), 'version deux modifiée dans Obsidian');

  const r = await index.sync();
  assert.equal(r.updated, 1);
  assert.equal(r.journaled, 1);
  const entries = await journal(tracked);
  const ext = entries.at(-1)!;
  assert.equal(ext.actor, 'externe');
  assert.equal(ext.action, 'update');
  assert.equal(ext.beforeHash, note!.hash);
  assert.notEqual(ext.afterHash, note!.hash);
  assert.ok(!JSON.stringify(entries).includes('Obsidian'), 'le journal ne contient jamais le texte');
  assert.equal(index.search('Obsidian').length, 1);

  const again = await index.sync();
  assert.equal(again.journaled, 0);
  assert.equal((await journal(tracked)).length, entries.length);

  await tracked.undo(ext.id, { actor: 'user' });
  assert.equal(fs.readFileSync(abs(root, '00_Inbox/N.md'), 'utf8'), 'version un');
  await index.idle();
  assert.equal(index.search('Obsidian').length, 0);
  index.close();
});

test('modification externe : création, suppression et déplacement', async () => {
  const { root, tracked, index } = await newVault();
  await tracked.create('00_Inbox/Supprimée.md', 'sera supprimée');
  await tracked.create('00_Inbox/Déplacée.md', 'sera déplacée');
  await index.sync();
  const before = (await journal(tracked)).length;

  fs.writeFileSync(abs(root, '00_Inbox/Nouvelle.md'), 'créée dehors');
  fs.rmSync(abs(root, '00_Inbox/Supprimée.md'));
  fs.renameSync(abs(root, '00_Inbox/Déplacée.md'), abs(root, '07_Ressources/Déplacée.md'));

  const r = await index.sync();
  assert.deepEqual([r.added, r.removed, r.moved, r.journaled], [1, 1, 1, 3]);
  const fresh = (await journal(tracked)).slice(before);
  assert.deepEqual(fresh.map((e) => e.actor), ['externe', 'externe', 'externe']);
  const byAction = Object.fromEntries(fresh.map((e) => [e.action, e]));
  assert.equal(byAction.create.path, '00_Inbox/Nouvelle.md');
  assert.equal(byAction.delete.path, '00_Inbox/Supprimée.md');
  assert.equal(byAction.move.fromPath, '00_Inbox/Déplacée.md');
  assert.equal(byAction.move.path, '07_Ressources/Déplacée.md');
  assert.equal(index.getNote('00_Inbox/Déplacée.md'), null);
  assert.ok(index.getNote('07_Ressources/Déplacée.md'));

  // la suppression externe peut être annulée : le contenu avait été conservé à l'indexation
  await tracked.undo(byAction.delete.id);
  assert.equal(fs.readFileSync(abs(root, '00_Inbox/Supprimée.md'), 'utf8'), 'sera supprimée');
  index.close();
});

test('les modifications faites par le module ne sont jamais prises pour des modifications externes', async () => {
  const { tracked } = await newVault();
  // index SANS écoute : les changements ne sont vus qu'à la synchronisation
  const index = await VaultIndex.open(tracked, { attach: false });
  await index.sync();
  const { note } = await tracked.create('00_Inbox/A.md', 'a');
  const upd = await tracked.update('00_Inbox/A.md', 'a2', note!.hash);
  await tracked.create('00_Inbox/B.md', 'b');
  await tracked.move('00_Inbox/B.md', '07_Ressources/B.md');
  await tracked.create('00_Inbox/C.md', 'c');
  const c = await tracked.store.read('00_Inbox/C.md');
  await tracked.remove('00_Inbox/C.md', c.hash);
  const before = (await journal(tracked)).length;
  const r = await index.sync();
  assert.equal(r.journaled, 0);
  assert.equal((await journal(tracked)).length, before);
  assert.equal(index.getNote('00_Inbox/A.md')?.hash, upd.note?.hash);
  assert.ok(index.getNote('07_Ressources/B.md'));
  assert.equal(index.getNote('00_Inbox/C.md'), null);
  index.close();
});

test('option journalExternal: false : l\'index est mis à jour sans écrire dans le journal', async () => {
  const { root, tracked, index } = await newVault();
  await tracked.create('00_Inbox/A.md', 'un');
  await index.sync();
  const before = (await journal(tracked)).length;
  fs.writeFileSync(abs(root, '00_Inbox/A.md'), 'deux');
  const r = await index.sync({ journalExternal: false });
  assert.equal(r.updated, 1);
  assert.equal(r.journaled, 0);
  assert.equal((await journal(tracked)).length, before);
  index.close();
});

test('taille et date inchangées : la note n\'est pas relue ; --deep la relit', async () => {
  const { root, tracked, index } = await newVault();
  await tracked.create('00_Inbox/A.md', 'aaaa');
  const file = abs(root, '00_Inbox/A.md');
  const fixed = Math.floor(Date.now() / 1000) - 3600; // secondes entières : date exactement reproductible
  fs.utimesSync(file, fixed, fixed);
  await index.sync();
  fs.writeFileSync(file, 'bbbb'); // même taille
  fs.utimesSync(file, fixed, fixed); // même date
  const fast = await index.sync();
  assert.equal(fast.unchanged, 1);
  assert.equal(index.search('bbbb').length, 0);
  const deep = await index.sync({ deep: true });
  assert.equal(deep.updated, 1);
  assert.equal(deep.journaled, 1);
  assert.equal(index.search('bbbb').length, 1);
  index.close();
});

test('un simple changement de date sans changement de contenu ne journalise rien', async () => {
  const { root, tracked, index } = await newVault();
  await tracked.create('00_Inbox/A.md', 'contenu');
  await index.sync();
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(abs(root, '00_Inbox/A.md'), future, future);
  const r = await index.sync();
  assert.equal(r.journaled, 0);
  assert.equal(r.updated, 0);
  assert.equal(r.unchanged, 1);
  index.close();
});

test('note illisible (trop volumineuse) : signalée, les autres notes sont indexées', async () => {
  const { root, tracked, index } = await newVault();
  await tracked.create('00_Inbox/Bonne.md', 'bonne');
  fs.writeFileSync(abs(root, '00_Inbox/Énorme.md'), 'x'.repeat(5 * 1024 * 1024 + 1));
  const r = await index.sync();
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].path, '00_Inbox/Énorme.md');
  assert.ok(index.getNote('00_Inbox/Bonne.md'));
  index.close();
});

test('index illisible ou d\'une ancienne version : recréé automatiquement', async () => {
  const { root, tracked, index } = await newVault();
  await tracked.create('00_Inbox/A.md', 'bonjour');
  await index.sync();
  index.close();
  const file = path.join(root, '.secondbrain', INDEX_FILE);

  fs.writeFileSync(file, 'ceci n\'est pas une base SQLite');
  const reopened = await VaultIndex.open(tracked);
  assert.equal(reopened.stats().notes, 0);
  assert.equal(reopened.stats().baselineDone, false);
  const r = await reopened.sync();
  assert.equal(r.baseline, true);
  assert.equal(r.journaled, 0);
  assert.equal(reopened.search('bonjour').length, 1);
  reopened.close();

  fs.rmSync(file);
  const fresh = await VaultIndex.open(tracked);
  assert.equal(fresh.stats().notes, 0);
  fresh.close();
});

test('rebuild : reconstruit tout depuis les fichiers sans rien journaliser', async () => {
  const { root, tracked, index } = await newVault();
  await tracked.create('00_Inbox/A.md', 'alpha [[B]]');
  await index.sync();
  fs.writeFileSync(abs(root, '00_Inbox/B.md'), 'ajoutée dehors, jamais synchronisée');
  const before = (await journal(tracked)).length;
  const r = await index.rebuild();
  assert.equal(r.baseline, true);
  assert.equal(r.added, 2);
  assert.equal(r.journaled, 0);
  assert.equal((await journal(tracked)).length, before);
  assert.equal(index.backlinks('00_Inbox/B.md').length, 1);
  index.close();
});

test('l\'index ne contient et ne lit que le coffre : .secondbrain et éléments cachés sont ignorés', async () => {
  const { root, tracked, index } = await newVault();
  fs.writeFileSync(abs(root, '.secondbrain/pending/x.md'), 'interne');
  fs.mkdirSync(abs(root, '.obsidian'), { recursive: true });
  fs.writeFileSync(abs(root, '.obsidian/y.md'), 'caché');
  await tracked.create('00_Inbox/A.md', 'visible');
  await index.sync();
  assert.deepEqual(index.search('interne'), []);
  assert.deepEqual(index.search('caché'), []);
  assert.equal(index.stats().notes, 1);
  index.close();
});

test('ligne de commande : index, search, backlinks, links, unresolved, tags, orphans', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-idx-cli-'));
  await initVault(root);
  const sb = (...args: string[]): { code: number | null; out: string } => {
    const r = spawnSync(process.execPath, ['--no-warnings', path.join(PROJECT, 'src', 'cli.ts'), ...args], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  assert.equal(sb('put', root, '01_Projets/Alpha.md', '# Alpha\nVoir [[Idée]] et [[Inconnue]] #projet').code, 0);
  assert.equal(sb('put', root, '00_Inbox/Idée.md', 'Une idée sur la sauvegarde [[Alpha]]').code, 0);

  const first = sb('index', root);
  assert.equal(first.code, 0);
  assert.match(first.out, /Première indexation/);

  const hit = sb('search', root, 'sauveg');
  assert.match(hit.out, /00_Inbox\/Idée\.md/);
  assert.match(sb('search', root, 'zzz').out, /Aucun résultat/);
  assert.match(sb('backlinks', root, '01_Projets/Alpha.md').out, /00_Inbox\/Idée\.md/);
  assert.match(sb('links', root, '01_Projets/Alpha.md').out, /\[\[Inconnue\]\] -> SANS CIBLE/);
  assert.match(sb('unresolved', root).out, /Inconnue/);
  assert.match(sb('tags', root).out, /#projet \| 1/);
  assert.match(sb('tags', root, 'projet').out, /01_Projets\/Alpha\.md/);
  assert.match(sb('orphans', root).out, /Aucune note orpheline/);

  fs.writeFileSync(abs(root, '00_Inbox/Idée.md'), 'modifiée dehors');
  const second = sb('index', root);
  assert.match(second.out, /externes journalisées : 1/);
  assert.match(sb('log', root).out, /externe \| update \| 00_Inbox\/Idée\.md/);
});

test('graphe : arêtes résolues, sans doublon ni boucle, comptées', async () => {
  const { tracked, index } = await newVault();
  await tracked.create('01_Projets/Alpha.md', '# Alpha\n[[Beta]] et encore [[Beta|alias]], [[Alpha]] (boucle), [[Inconnue]], ![[image.png]]');
  await tracked.create('02_Connaissances/Beta.md', '# Beta\nRetour vers [[Alpha]].');
  await tracked.create('00_Inbox/Seule.md', 'Aucun lien.');
  await index.idle();
  const edges = index.graphEdges().sort((a, b) => a.source.localeCompare(b.source));
  assert.deepEqual(edges, [
    { source: '01_Projets/Alpha.md', target: '02_Connaissances/Beta.md', count: 2 },
    { source: '02_Connaissances/Beta.md', target: '01_Projets/Alpha.md', count: 1 },
  ]);
  index.close();
});

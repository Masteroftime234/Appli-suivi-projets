import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { SecondBrainError } from '../src/errors.ts';
import { TrackedStore } from '../src/history.ts';
import { Memory, sanitizeFileName, significantTokens } from '../src/memory.ts';
import { initVault } from '../src/vault.ts';
import { VaultIndex } from '../src/vaultIndex.ts';
import {
  canonicalImportance, canonicalStatut, canonicalType, fold, lifecycleOf, stripWiki,
} from '../src/vocab.ts';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const DAY = 86_400_000;
const PROJET = 'Les Royaumes oubliés';
const IA = { actor: 'ia:claude', sessionId: 'sess-ia' };

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SecondBrainError) return error.code;
    throw error;
  }
  return 'NO_ERROR';
}

interface Ctx {
  root: string;
  tracked: TrackedStore;
  index: VaultIndex;
  memory: Memory;
  clock: { now: number };
}

async function newMemory(): Promise<Ctx> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-mem-'));
  await initVault(root);
  const tracked = await TrackedStore.open(root);
  const index = await VaultIndex.open(tracked);
  await index.sync();
  const clock = { now: T0 };
  return { root, tracked, index, memory: Memory.open(tracked, index, { clock: () => clock.now }), clock };
}

const read = (root: string, rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

async function created(memory: Memory, input: Parameters<Memory['createNote']>[0], ctx = {}): Promise<{ path: string; id: string }> {
  const r = await memory.createNote(input, ctx);
  assert.equal(r.status, 'created', JSON.stringify(r));
  return r as { path: string; id: string; status: 'created' };
}

/* ------------------------------------------------------------------ */
/* Vocabulaire                                                         */
/* ------------------------------------------------------------------ */

test('vocabulaire : écritures sans accent, majuscules et synonymes reconnus', () => {
  assert.equal(canonicalType('Decision'), 'décision');
  assert.equal(canonicalType('IDEE'), 'idée');
  assert.equal(canonicalType('hypothese'), 'hypothèse');
  assert.equal(canonicalType('Fonction terminée'), 'fonction-terminée');
  assert.equal(canonicalType('fonctionnalité à développer'), 'fonction-à-faire');
  assert.equal(canonicalType('Bug connu'), 'bug');
  assert.equal(canonicalType('Information validée'), 'information');
  assert.equal(canonicalType('meeting'), null);
  assert.equal(canonicalType(42), null);
  assert.equal(canonicalStatut('Valide'), 'validé');
  assert.equal(canonicalStatut('OBSOLETE'), 'obsolète');
  assert.equal(canonicalStatut('proposee'), 'proposé');
  assert.equal(canonicalStatut('remplacé'), 'remplacé');
  assert.equal(canonicalStatut('terminé'), null);
  assert.equal(canonicalImportance('Critique'), 'critique');
  assert.equal(canonicalImportance('basse'), 'faible');
  assert.equal(fold('  Système de   sauvegarde_v2 '), 'systeme-de-sauvegarde-v2');
  assert.equal(stripWiki('[[Les Royaumes oubliés]]'), 'Les Royaumes oubliés');
  assert.equal(stripWiki('[[Dossier/Note#Titre|alias]]'), 'Dossier/Note');
  assert.equal(stripWiki('Texte simple'), 'Texte simple');
  assert.deepEqual(
    lifecycleOf({ type: 'Decision', statut: 'Valide', projet: '[[Les Royaumes Oubliés]]', importance: 'CRITIQUE' }),
    { type: 'décision', statut: 'validé', projet: 'les royaumes oublies', importance: 'critique' },
  );
  assert.deepEqual(lifecycleOf({}), { type: null, statut: null, projet: null, importance: null });
  assert.equal(lifecycleOf({ type: 'meeting' }).type, 'meeting', 'valeur inconnue conservée en forme simple');
});

test('noms de fichiers et mots significatifs', () => {
  assert.equal(sanitizeFileName('Plan A/B : "version" ?'), 'Plan A B version');
  assert.equal(sanitizeFileName('  ...Titre. '), 'Titre');
  assert.equal(sanitizeFileName('CON'), '_CON');
  assert.equal(sanitizeFileName('///'), 'Sans titre');
  assert.ok(sanitizeFileName('x'.repeat(300)).length <= 120);
  assert.deepEqual(significantTokens('Le Système de sauvegarde des maisons'), ['systeme', 'sauvegarde', 'maison']);
  assert.deepEqual(significantTokens('Taxe à 5 % et 12 PNJ'), ['taxe', '5', '12', 'pnj']);
});

/* ------------------------------------------------------------------ */
/* Index : cycle de vie                                                */
/* ------------------------------------------------------------------ */

test('index : filtres type, statut, projet ; notes obsolètes exclues par défaut', async () => {
  const { tracked, index } = await newMemory();
  const make = async (rel: string, props: string, body: string): Promise<void> => {
    await tracked.create(rel, `---\n${props}\n---\n${body}\n`, { actor: 'user' });
  };
  await make('a.md', 'type: Decision\nstatut: Valide\nprojet: Les Royaumes oubliés', 'dragon rouge');
  await make('b.md', 'type: bug\nstatut: obsolète\nprojet: "[[Les Royaumes Oubliés]]"', 'dragon vert');
  await make('c.md', 'type: idée\nstatut: remplacé', 'dragon bleu');
  await make('d.md', 'type: idée\nprojet: Autre', 'dragon noir');
  await index.idle();

  const paths = (hits: { path: string }[]): string[] => hits.map((h) => h.path).sort();
  assert.deepEqual(paths(index.search('dragon')), ['a.md', 'd.md'], 'obsolète et remplacé exclus');
  assert.deepEqual(paths(index.search('dragon', { includeObsolete: true })), ['a.md', 'b.md', 'c.md', 'd.md']);
  assert.deepEqual(paths(index.search('dragon', { statut: 'obsolete' })), ['b.md'], 'demander un statut l\'inclut');
  assert.deepEqual(paths(index.search('dragon', { statut: 'valide' })), ['a.md']);
  assert.deepEqual(paths(index.search('dragon', { type: 'decision' })), ['a.md']);
  assert.deepEqual(paths(index.search('dragon', { projet: 'les royaumes oublies', includeObsolete: true })), ['a.md', 'b.md']);
  assert.equal(index.search('dragon', { type: 'décision' })[0].statut, 'validé');
  assert.equal(index.getNote('a.md')?.type, 'décision');
  assert.equal(index.getNote('d.md')?.statut, null);

  assert.deepEqual(index.listNotes().map((n) => n.path), ['a.md', 'd.md']);
  const all = index.listNotes({ includeObsolete: true });
  assert.deepEqual(all.map((n) => n.path), ['a.md', 'b.md', 'c.md', 'd.md']);
  assert.equal(all[1].projet, 'Les Royaumes Oubliés', 'nom du projet tel qu\'écrit, lien retiré');
  assert.deepEqual(index.listNotes({ statut: 'remplacé' }).map((n) => n.path), ['c.md']);
  assert.deepEqual(index.listNotes({ type: 'idee' }).map((n) => n.path), ['d.md']);
});

test('index : un index d\'ancienne version est reconstruit automatiquement', async () => {
  const { root, tracked, index } = await newMemory();
  await tracked.create('a.md', '---\nstatut: validé\n---\nmot', { actor: 'user' });
  await index.idle();
  index.close();
  const file = path.join(root, '.secondbrain', 'index.sqlite');
  const db = new DatabaseSync(file);
  db.exec("UPDATE meta SET value = '1' WHERE key = 'schema_version'");
  db.close();
  const reopened = await VaultIndex.open(tracked);
  await reopened.sync();
  assert.equal(reopened.getNote('a.md')?.statut, 'validé');
  assert.equal(reopened.stats().schemaVersion, 2);
  reopened.close();
});

/* ------------------------------------------------------------------ */
/* Création                                                            */
/* ------------------------------------------------------------------ */

test('création : métadonnées, emplacement et statut par défaut selon l\'auteur', async () => {
  const { root, memory } = await newMemory();
  const dec = await created(memory, { title: 'Choix du moteur de sauvegarde', type: 'Decision', projet: PROJET, body: 'Nous utilisons DataStore.', tags: ['#Technique', 'Roblox'], sujet: 'Système sauvegarde', importance: 'Critique' }, { actor: 'user' });
  assert.equal(dec.path, '04_Décisions/Choix du moteur de sauvegarde.md');
  const raw = read(root, dec.path);
  assert.match(raw, /^---\nid: sb-20261201-[0-9a-f]{6}\ntype: décision\nstatut: brouillon\nimportance: critique\nprojet: Les Royaumes oubliés\nsujet: systeme-sauvegarde\ntags:\n {2}- roblox\n {2}- technique\nsource: utilisateur\ncréé: 2026-12-01\nmodifié: 2026-12-01\n---\n# Choix du moteur de sauvegarde\n\nNous utilisons DataStore\.\n$/);

  const bug = await created(memory, { title: 'Les maisons disparaissent: crash ?', type: 'bug', projet: PROJET }, IA);
  assert.equal(bug.path, '01_Projets/Les Royaumes oubliés/Les maisons disparaissent crash.md');
  assert.match(read(root, bug.path), /statut: proposé\n/);
  assert.match(read(root, bug.path), /source: ia:claude\n/);
  assert.equal((await memory.tracked.changes({ limit: 5 })).changes[0].actor, 'ia:claude');

  const idea = await created(memory, { title: 'Ajouter des dragons', type: 'idée' }, { actor: 'user' });
  assert.equal(idea.path, '00_Inbox/Ajouter des dragons.md');
  const custom = await created(memory, { title: 'Carte du monde', type: 'information', folder: '07_Ressources/Cartes' }, { actor: 'user' });
  assert.equal(custom.path, '07_Ressources/Cartes/Carte du monde.md');
  assert.equal(parse(read(root, custom.path)).includes('statut: brouillon'), true);
});

function parse(s: string): string {
  return s;
}

test('création : valeurs invalides et règles pour les IA', async () => {
  const { root, memory } = await newMemory();
  const msg = async (input: Parameters<Memory['createNote']>[0], ctx = {}): Promise<string> => {
    try {
      await memory.createNote(input, ctx);
    } catch (error) {
      if (error instanceof SecondBrainError) return `${error.code}: ${error.message}`;
      throw error;
    }
    return 'OK';
  };
  assert.match(await msg({ title: 'X', type: 'météo' }), /^INVALID_METADATA: Type « météo » inconnu\. Valeurs possibles : information, idée/);
  assert.match(await msg({ title: 'X', type: 'bug', statut: 'fini' }), /^INVALID_METADATA: Statut/);
  assert.match(await msg({ title: 'X', type: 'bug', importance: 'urgente' }), /^INVALID_METADATA: Importance/);
  assert.match(await msg({ title: '  ', type: 'bug' }), /^INVALID_METADATA/);
  assert.match(await msg({ title: 'a\nb', type: 'bug' }), /^INVALID_METADATA/);
  assert.match(await msg({ title: 'X', type: 'bug', tags: ['123'] }), /^INVALID_METADATA: Tag invalide/);
  assert.match(await msg({ title: 'X', type: 'bug', tags: ['a b'] }), /^INVALID_METADATA: Tag invalide/);
  assert.match(await msg({ title: 'X', type: 'bug', statut: 'remplacé' }), /^INVALID_METADATA/);
  assert.match(await msg({ title: 'X', type: 'bug', folder: '../dehors' }), /^INVALID_METADATA: Emplacement invalide/);
  assert.match(await msg({ title: 'X', type: 'bug', folder: '.secondbrain' }), /^INVALID_METADATA: Emplacement invalide/);
  assert.match(await msg({ title: 'Y', type: 'bug', statut: 'validé' }, IA), /^APPROVAL_REQUIRED/);
  assert.match(await msg({ title: 'Y', type: 'bug', statut: 'obsolète' }, IA), /^APPROVAL_REQUIRED/);
  assert.equal(await msg({ title: 'Y', type: 'bug', statut: 'brouillon' }, IA), 'OK');
  assert.equal(await msg({ title: 'Z', type: 'bug', statut: 'validé' }, { actor: 'user' }), 'OK', 'l\'utilisateur peut créer une note déjà validée');
  assert.equal(fs.existsSync(path.join(root, '..', 'dehors')), false);
});

/* ------------------------------------------------------------------ */
/* Doublons                                                            */
/* ------------------------------------------------------------------ */

test('doublons : même titre, titre proche, contenu quasi identique ; projets et types distincts épargnés', async () => {
  const { memory, tracked } = await newMemory();
  const original = await created(memory, { title: 'Système de sauvegarde des maisons', type: 'décision', projet: PROJET, body: 'Les maisons sont sauvegardées toutes les cinq minutes dans le DataStore principal.' }, { actor: 'user' });

  const same = await memory.createNote({ title: 'SYSTEME de sauvegarde, des maisons !', type: 'décision', projet: PROJET }, IA);
  assert.equal(same.status, 'duplicate');
  if (same.status === 'duplicate') {
    assert.equal(same.blocking[0].path, original.path);
    assert.deepEqual(same.blocking[0].reasons, ['même titre']);
    assert.match(same.hint, /mettez-la à jour/);
  }
  const close = await memory.createNote({ title: 'Système de sauvegarde', type: 'décision', projet: PROJET }, IA);
  assert.equal(close.status, 'duplicate');
  if (close.status === 'duplicate') assert.ok(close.blocking[0].score >= 0.75 && close.blocking[0].reasons.includes('titre proche'));

  const body = await memory.createNote({ title: 'Persistance des habitations', type: 'décision', projet: PROJET, folder: '02_Connaissances', body: 'Les maisons sont sauvegardées toutes les cinq minutes dans le DataStore principal.' }, IA);
  assert.equal(body.status, 'duplicate');
  if (body.status === 'duplicate') assert.ok(body.blocking[0].reasons.includes('contenu quasi identique'));

  const otherType = await memory.createNote({ title: 'Système de sauvegarde', type: 'bug', projet: PROJET }, IA);
  assert.equal(otherType.status, 'created', 'même thème mais type différent : pas bloquant');
  const otherProject = await memory.createNote({ title: 'Système de sauvegarde des maisons', type: 'bug', projet: 'Autre jeu' }, IA);
  assert.equal(otherProject.status, 'created', 'projet différent : jamais un doublon');
  const unrelated = await memory.createNote({ title: 'Économie du royaume', type: 'idée', projet: PROJET }, IA);
  assert.equal(unrelated.status, 'created');
  const oneWord = await memory.createNote({ title: 'Économie', type: 'idée', projet: PROJET }, IA);
  assert.equal(oneWord.status, 'created', 'un mot en commun ne suffit pas à bloquer');
  if (oneWord.status === 'created') assert.ok((await memory.findSimilar({ title: 'Économie', projet: PROJET, type: 'idée', excludePath: oneWord.path })).some((c) => c.path.includes('Économie du royaume')), 'mais la note proche est signalée');

  const before = (await tracked.changes()).changes.length;
  await memory.createNote({ title: 'Système de sauvegarde des maisons', type: 'décision', projet: PROJET }, IA);
  assert.equal((await tracked.changes()).changes.length, before, 'un doublon refusé ne crée rien');
});

test('doublons : une note obsolète ne bloque pas ; force exige une justification et la journalise', async () => {
  const { memory, tracked } = await newMemory();
  const old = await created(memory, { title: 'Règle des taxes', type: 'décision', projet: PROJET }, { actor: 'user' });
  await memory.markObsolete(old.path, 'Économie refondue', { actor: 'user' });

  const r = await memory.createNote({ title: 'Règle des taxes', type: 'décision', projet: PROJET, folder: '02_Connaissances' }, IA);
  assert.equal(r.status, 'created', 'l\'ancienne version obsolète ne bloque pas');
  const similar = await memory.findSimilar({ title: 'Règle des taxes', projet: PROJET });
  assert.ok(similar.some((c) => c.path === old.path && c.obsolete));

  const live = await created(memory, { title: 'Quêtes quotidiennes', type: 'idée' }, { actor: 'user' });
  assert.equal((await memory.createNote({ title: 'Quêtes quotidiennes', type: 'idée', folder: '02_Connaissances' }, IA)).status, 'duplicate');
  assert.equal(await codeOf(memory.createNote({ title: 'Quêtes quotidiennes', type: 'idée', folder: '02_Connaissances', force: true }, IA)), 'INVALID_METADATA');
  assert.equal(await codeOf(memory.createNote({ title: 'Quêtes quotidiennes', type: 'idée', folder: '02_Connaissances', force: true, justification: 'court' }, IA)), 'INVALID_METADATA');
  const forced = await memory.createNote({ title: 'Quêtes quotidiennes', type: 'idée', folder: '02_Connaissances', force: true, justification: 'Quêtes des joueurs, pas des PNJ' }, IA);
  assert.equal(forced.status, 'created');
  assert.match((await tracked.changes({ limit: 1 })).changes[0].note ?? '', /^Doublon ignoré : Quêtes des joueurs/);
  assert.ok(live.path);

  // même emplacement : jamais écrasé, même avec force
  const again = await memory.createNote({ title: 'Quêtes quotidiennes', type: 'idée', force: true, justification: 'Je sais ce que je fais' }, IA);
  assert.equal(again.status, 'duplicate');
  if (again.status === 'duplicate') assert.deepEqual(again.blocking[0].reasons, ['même emplacement']);
});

/* ------------------------------------------------------------------ */
/* Mise à jour                                                         */
/* ------------------------------------------------------------------ */

test('ajout daté : idempotent, journalisé, annulable ; règles pour les IA', async () => {
  const { root, memory, tracked, clock } = await newMemory();
  const n = await created(memory, { title: 'Inventaire', type: 'information', body: 'Version initiale.' }, { actor: 'user' });
  clock.now += 3 * DAY;
  const r = await memory.appendToNote(n.path, 'Les sacs ont 20 emplacements.', IA);
  assert.equal(r.status, 'updated');
  const raw = read(root, n.path);
  assert.match(raw, /\n## Mise à jour du 2026-12-04 \(ia:claude\)\n\nLes sacs ont 20 emplacements\.\n$/);
  assert.match(raw, /modifié: 2026-12-04\n/);
  assert.equal((await memory.appendToNote(n.path, '  les sacs ont 20   emplacements. ', IA)).status, 'unchanged');
  assert.equal(await codeOf(memory.appendToNote(n.path, '   ', IA)), 'INVALID_METADATA');

  await tracked.undo(r.entry!.id, { actor: 'user' });
  assert.doesNotMatch(read(root, n.path), /sacs ont 20/);

  // statut validé : une IA doit demander l'approbation, l'utilisateur non
  await memory.validate(n.path, { actor: 'user' });
  assert.equal(await codeOf(memory.appendToNote(n.path, 'Nouveauté.', IA)), 'APPROVAL_REQUIRED');
  assert.equal((await memory.appendToNote(n.path, 'Nouveauté.', { actor: 'user' })).status, 'updated');

  // note sans en-tête : aucun en-tête n'est ajouté
  await tracked.create('00_Inbox/libre.md', '# Libre\n\nTexte.\n', { actor: 'user' });
  await memory.appendToNote('00_Inbox/libre.md', 'Ajout.', IA);
  assert.ok(read(root, '00_Inbox/libre.md').startsWith('# Libre\n'));
});

test('remplacement d\'une section', async () => {
  const { root, memory } = await newMemory();
  await memory.tracked.create(
    '02_Connaissances/guide.md',
    ['---', 'type: information', 'statut: proposé', '---', '# Guide', '', '## Étapes', '', 'ancienne étape', '', '### Détail', '', 'sous-section', '', '## Notes', '', '```', '## Étapes', '```', '', 'fin', ''].join('\n'),
    { actor: 'user' },
  );
  const r = await memory.replaceSection('02_Connaissances/guide.md', 'étapes', 'nouvelle étape', IA);
  assert.equal(r.status, 'updated');
  const raw = read(root, '02_Connaissances/guide.md');
  assert.match(raw, /## Étapes\n\nnouvelle étape\n\n## Notes/);
  assert.doesNotMatch(raw, /ancienne étape|sous-section/);
  assert.match(raw, /```\n## Étapes\n```/, 'le bloc de code n\'est pas pris pour un titre');
  assert.equal(await codeOf(memory.replaceSection('02_Connaissances/guide.md', 'Inconnue', 'x', IA)), 'NOT_FOUND');
});

/* ------------------------------------------------------------------ */
/* Statuts                                                             */
/* ------------------------------------------------------------------ */

test('statuts : transitions, raison d\'obsolescence, réactivation, réservé à l\'utilisateur pour valider', async () => {
  const { root, memory, index, clock } = await newMemory();
  const n = await created(memory, { title: 'Règle de mort', type: 'décision', projet: PROJET, body: 'Les joueurs perdent 10 % de leur or.' }, IA);
  assert.match(read(root, n.path), /statut: proposé/);

  assert.equal(await codeOf(memory.validate(n.path, IA)), 'APPROVAL_REQUIRED');
  assert.equal(await codeOf(memory.markObsolete(n.path, 'trop dur', IA)), 'APPROVAL_REQUIRED');
  assert.equal((await memory.setStatus(n.path, 'brouillon', IA)).status, 'updated', 'une IA peut rester dans brouillon/proposé');
  assert.equal((await memory.setStatus(n.path, 'brouillon', IA)).status, 'unchanged');
  assert.equal(await codeOf(memory.setStatus(n.path, 'remplacé', { actor: 'user' })), 'INVALID_METADATA');
  assert.equal(await codeOf(memory.setStatus(n.path, 'fini', { actor: 'user' })), 'INVALID_METADATA');

  clock.now += DAY;
  const v = await memory.validate(n.path, { actor: 'user' });
  assert.equal(v.status, 'updated');
  assert.match(read(root, n.path), /statut: validé\n[\s\S]*modifié: 2026-12-02\nrevue: 2026-12-02\n/);
  assert.equal(await codeOf(memory.setStatus(n.path, 'brouillon', { actor: 'user' })), 'INVALID_METADATA', 'validé → brouillon interdit');
  assert.equal(await codeOf(memory.setStatus(n.path, 'proposé', IA)), 'APPROVAL_REQUIRED', 'une IA ne rouvre pas une note validée');

  assert.equal(await codeOf(memory.markObsolete(n.path, '', { actor: 'user' })), 'INVALID_METADATA');
  await memory.markObsolete(n.path, 'Règle abandonnée au profit du coffre', { actor: 'user' });
  const raw = read(root, n.path);
  assert.match(raw, /statut: obsolète\n/);
  assert.match(raw, /obsolète_depuis: 2026-12-02\n/);
  assert.match(raw, /obsolète_raison: Règle abandonnée au profit du coffre\n/);
  assert.match(raw, /Les joueurs perdent 10 % de leur or\./, 'la note n\'est jamais supprimée');
  assert.equal((await memory.tracked.changes({ limit: 1 })).changes[0].note, 'Statut validé → obsolète : Règle abandonnée au profit du coffre');

  await index.idle();
  assert.equal(index.search('joueurs perdent').length, 0, 'exclue des recherches par défaut');
  assert.equal(index.search('joueurs perdent', { includeObsolete: true }).length, 1);

  await memory.setStatus(n.path, 'validé', { actor: 'user' });
  assert.doesNotMatch(read(root, n.path), /obsolète_/, 'réactivation : les marques d\'obsolescence disparaissent');
  await index.idle();
  assert.equal(index.search('joueurs perdent').length, 1);
});

test('relecture : réservée à l\'utilisateur', async () => {
  const { root, memory, clock } = await newMemory();
  const n = await created(memory, { title: 'Carte', type: 'information', statut: 'validé' }, { actor: 'user' });
  clock.now += 10 * DAY;
  assert.equal(await codeOf(memory.markReviewed(n.path, IA)), 'APPROVAL_REQUIRED');
  await memory.markReviewed(n.path, { actor: 'user' });
  assert.match(read(root, n.path), /revue: 2026-12-11\n/);
});

/* ------------------------------------------------------------------ */
/* Remplacement                                                        */
/* ------------------------------------------------------------------ */

test('remplacement : les deux notes sont liées, annulable en une fois', async () => {
  const { root, memory, tracked, index } = await newMemory();
  const a = await created(memory, { title: 'Taxe à 5 %', type: 'décision', projet: PROJET, statut: 'validé', sujet: 'taxes' }, { actor: 'user' });
  const b = await created(memory, { title: 'Taxe à 8 %', type: 'décision', projet: PROJET, statut: 'validé', sujet: 'taxes', folder: '02_Connaissances' }, { actor: 'user' });
  const before = { a: read(root, a.path), b: read(root, b.path) };

  assert.equal(await codeOf(memory.supersede(a.path, b.path, IA)), 'APPROVAL_REQUIRED');
  const r = await memory.supersede(a.path, b.path, { actor: 'user' });
  assert.equal(r.old.status, 'updated');
  assert.deepEqual(r.warnings, []);

  const oldRaw = read(root, a.path);
  assert.match(oldRaw, /statut: remplacé\n/);
  assert.match(oldRaw, /remplacé_par: "\[\[Taxe à 8 %\]\]"\n/);
  assert.match(oldRaw, /obsolète_raison: Remplacée par \[\[Taxe à 8 %\]\]\n/);
  assert.match(read(root, b.path), /remplace:\n {2}- "\[\[Taxe à 5 %\]\]"\n/);

  await index.idle();
  assert.deepEqual(index.search('taxe').map((h) => h.path), [b.path], 'l\'ancienne est exclue par défaut');
  assert.ok(index.backlinks(b.path).some((l) => l.path === a.path), 'le lien apparaît dans le graphe');

  // conditions refusées
  assert.equal(await codeOf(memory.supersede(a.path, a.path, { actor: 'user' })), 'INVALID_METADATA');
  assert.equal(await codeOf(memory.supersede(a.path, b.path, { actor: 'user' })), 'INVALID_METADATA', 'déjà remplacée');
  assert.equal(await codeOf(memory.supersede(b.path, a.path, { actor: 'user' })), 'INVALID_METADATA', 'on ne remplace pas par une note remplacée');

  const undone = await tracked.undoSession(r.sessionId, { actor: 'user' });
  assert.equal(undone.undone.length, 2);
  assert.equal(read(root, a.path), before.a);
  assert.equal(read(root, b.path), before.b);
});

test('remplacement : avertissements, doublon de nom de fichier, chaîne, échec à mi-parcours', async () => {
  const { root, memory, tracked } = await newMemory();
  const a = await created(memory, { title: 'Quête du dragon', type: 'idée', projet: PROJET }, { actor: 'user' });
  const b = await created(memory, { title: 'Quête du dragon v2', type: 'décision', projet: PROJET }, { actor: 'user' });
  const r = await memory.supersede(a.path, b.path, { actor: 'user' });
  assert.ok(r.warnings.some((w) => w.startsWith('Les types diffèrent')));
  assert.ok(r.warnings.some((w) => w.includes('pas encore validée')));

  // chaîne : c remplace b
  const c = await created(memory, { title: 'Quête du dragon v3', type: 'décision', projet: PROJET, folder: '02_Connaissances' }, { actor: 'user' });
  await memory.supersede(b.path, c.path, { actor: 'user' });
  assert.match(read(root, b.path), /statut: remplacé\n/);
  assert.match(read(root, b.path), /remplace:\n {2}- "\[\[Quête du dragon\]\]"/, 'b garde la trace de ce qu\'elle remplaçait');

  // deux notes de même nom dans des dossiers différents : le lien utilise le chemin complet
  const x1 = await created(memory, { title: 'Plan', type: 'information', folder: '02_Connaissances' }, { actor: 'user' });
  const x2 = await created(memory, { title: 'Plan', type: 'information', folder: '07_Ressources', force: true, justification: 'Autre contexte (ressource)' }, { actor: 'user' });
  await memory.supersede(x1.path, x2.path, { actor: 'user' });
  assert.match(read(root, x1.path), /remplacé_par: "\[\[07_Ressources\/Plan\]\]"|remplacé_par: "\[\[Plan\]\]"/);
  assert.match(read(root, x2.path), /remplace:\n {2}- "\[\[(02_Connaissances\/Plan|Plan)\]\]"/);

  // échec pendant la seconde écriture : la première est annulée
  const d = await created(memory, { title: 'Ancienne règle', type: 'décision', projet: PROJET, statut: 'validé' }, { actor: 'user' });
  const e = await created(memory, { title: 'Nouvelle règle de combat', type: 'décision', projet: PROJET, statut: 'validé', folder: '02_Connaissances' }, { actor: 'user' });
  const original = read(root, d.path);
  const real = tracked.update.bind(tracked);
  let calls = 0;
  (tracked as unknown as { update: unknown }).update = async (...args: Parameters<typeof real>) => {
    if (++calls === 2) throw new SecondBrainError('IO_ERROR', 'panne simulée');
    return real(...args);
  };
  assert.equal(await codeOf(memory.supersede(d.path, e.path, { actor: 'user' })), 'IO_ERROR');
  assert.equal(read(root, d.path), original, 'la première modification a été annulée');
});

/* ------------------------------------------------------------------ */
/* Contrôle                                                            */
/* ------------------------------------------------------------------ */

test('lint : incohérences détectées, coffre sain sans remarque', async () => {
  const { memory, tracked, clock } = await newMemory();
  const put = (rel: string, props: string): Promise<unknown> =>
    tracked.create(rel, `---\n${props}\n---\n# ${rel}\n`, { actor: 'user' });
  const old = new Date(T0 - 60 * DAY).toISOString().slice(0, 10);

  await put('a.md', 'type: meeting\nstatut: Valide\nimportance: urgente\nrevue: 2026-12-01');
  await put('b.md', 'type: décision\nstatut: remplacé');
  await put('c.md', `type: décision\nstatut: remplacé\nremplacé_par: "[[Introuvable]]"`);
  await put('d.md', 'type: décision\nstatut: remplacé\nremplacé_par: "[[e]]"');
  await put('e.md', 'type: décision\nstatut: validé\nrevue: 2026-12-01');
  await put('f.md', 'type: décision\nstatut: validé\nrevue: 2026-12-01\nremplace: "[[e]]"');
  await put('g.md', `type: idée\nstatut: proposé\ncréé: ${old}`);
  await put('h.md', `type: idée\nstatut: validé\nrevue: ${old.replace('2026-10', '2025-01')}`);
  await put('04_Décisions/i.md', 'type: bug\nstatut: validé\nrevue: 2026-12-01');
  await put('j1.md', 'id: sb-20261201-aaaaaa\ntype: idée\nstatut: validé\nrevue: 2026-12-01');
  await put('j2.md', 'id: sb-20261201-aaaaaa\ntype: idée\nstatut: validé\nrevue: 2026-12-01');
  await put('k.md', 'type: idée\nstatut: validé');
  clock.now += 0;

  const report = await memory.lint();
  const codes = (p: string): string[] => report.issues.filter((i) => i.path === p).map((i) => i.code).sort();
  assert.deepEqual(codes('a.md'), ['importance-inconnu', 'type-inconnu', 'valeur-non-canonique'].sort());
  assert.deepEqual(codes('b.md'), ['remplacant-manquant']);
  assert.deepEqual(codes('c.md'), ['lien-cassé']);
  assert.deepEqual(codes('d.md'), ['remplacement-sans-retour']);
  assert.deepEqual(codes('f.md'), ['remplacement-incomplet'], 'e est cité mais n\'est pas « remplacé »');
  assert.deepEqual(codes('g.md'), ['proposition-ancienne']);
  assert.deepEqual(codes('h.md'), ['a-revoir']);
  assert.deepEqual(codes('04_Décisions/i.md'), ['type-incohérent']);
  assert.deepEqual(codes('j1.md'), ['id-en-double']);
  assert.deepEqual(codes('j2.md'), ['id-en-double']);
  assert.deepEqual(codes('k.md'), ['sans-revue']);
  assert.deepEqual(codes('e.md'), []);
  assert.equal(report.notes, 12);
  assert.equal(report.counts.error, report.issues.filter((i) => i.severity === 'error').length);
  assert.deepEqual(report.counts, { error: 4, warning: 7, info: 2 });
  assert.equal(report.issues.find((i) => i.code === 'valeur-non-canonique')?.suggestion, 'validé');

  const clean = await newMemory();
  const n = await created(clean.memory, { title: 'Propre', type: 'idée' }, { actor: 'user' });
  assert.ok(n.id);
  assert.deepEqual((await clean.memory.lint()).issues, []);
});

/* ------------------------------------------------------------------ */
/* Ligne de commande                                                   */
/* ------------------------------------------------------------------ */

test('ligne de commande : doublon, règles IA, validation, obsolescence, remplacement, lint', () => {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cli-')), 'Coffre');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.ts', ...args], { cwd: PROJECT, encoding: 'utf8' });
  const note = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

  assert.equal(run('init', root, '--create').status, 0);
  const a = run('new', root, 'Gestion de l\'inventaire', '--type', 'decision', '--projet', PROJET, '--body', 'Les sacs ont vingt emplacements.', '--tags', 'jeu,sacs');
  assert.equal(a.status, 0, a.stderr);
  const pathA = '04_Décisions/Gestion de l\'inventaire.md';
  assert.match(a.stdout, /Créée : 04_Décisions\/Gestion de l'inventaire\.md \(brouillon/);

  const dup = run('new', root, 'Gestion inventaire', '--type', 'décision', '--projet', PROJET, '--actor', 'ia:claude');
  assert.equal(dup.status, 2);
  assert.match(dup.stdout, /DOUBLON PROBABLE/);
  assert.match(dup.stdout, new RegExp(pathA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(run('similar', root, 'Gestion de l\'inventaire').stdout.includes(pathA), true);
  const forced = run('new', root, 'Gestion inventaire', '--type', 'décision', '--projet', PROJET, '--folder', '02_Connaissances', '--force', '--justification', 'Version pour les marchands', '--actor', 'ia:claude');
  assert.equal(forced.status, 0, forced.stderr + forced.stdout);

  assert.equal(run('append', root, pathA, 'Ajout : les sacs peuvent être améliorés.', '--actor', 'ia:claude').status, 0);
  assert.match(note(pathA), /## Mise à jour du \d{4}-\d{2}-\d{2} \(ia:claude\)/);
  assert.match(run('append', root, pathA, 'Ajout : les sacs peuvent être améliorés.').stdout, /Déjà présent/);

  const refused = run('validate', root, '02_Connaissances/Gestion inventaire.md', '--actor', 'ia:claude');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /APPROVAL_REQUIRED/);
  assert.equal(run('validate', root, pathA).status, 0);
  assert.match(note(pathA), /statut: validé/);
  assert.equal(run('status', root, pathA, 'obsolète').status, 1, 'raison obligatoire');
  assert.equal(run('review', root, pathA).status, 0);

  const second = run('new', root, 'Inventaire des sacs v2', '--type', 'décision', '--projet', PROJET, '--folder', '02_Connaissances');
  assert.equal(second.status, 0, second.stderr + second.stdout);
  const sup = run('supersede', root, pathA, '02_Connaissances/Inventaire des sacs v2.md');
  assert.equal(sup.status, 0, sup.stderr);
  assert.match(sup.stdout, /Attention : La nouvelle note n'est pas encore validée/);
  assert.match(note(pathA), /statut: remplacé/);

  assert.equal(run('search', root, 'sacs').stdout.includes(pathA), false, 'remplacée : exclue par défaut');
  assert.equal(run('search', root, 'sacs', '--obsolete').stdout.includes(pathA), true);
  assert.equal(run('search', root, 'sacs', '--statut', 'remplacé').stdout.includes(pathA), true);
  assert.equal(run('search', root, 'sacs', '--type', 'bug').stdout.includes('Aucun résultat'), true);

  const lint = run('lint', root);
  assert.equal(lint.status, 0, lint.stdout);
  assert.match(lint.stdout, /0 erreur/);
  fs.writeFileSync(path.join(root, '00_Inbox', 'cassée.md'), '---\nstatut: remplacé\n---\nx\n');
  const lint2 = run('lint', root);
  assert.equal(lint2.status, 2);
  assert.match(lint2.stdout, /ERROR \| 00_Inbox\/cassée\.md \| remplacant-manquant/);

  assert.equal(run('new', root, 'Sans type').status, 1);
  assert.match(run('new', root, 'Sans type', '--type', 'météo').stderr, /Valeurs possibles/);
  assert.equal(run('obsolete', root, '02_Connaissances/Gestion inventaire.md', '--reason', 'Remplacée par la v2', '--actor', 'ia:claude').status, 1);
});

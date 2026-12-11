import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { rewriteWikilinks } from '../src/conflicts.ts';
import { SecondBrainError } from '../src/errors.ts';
import { TrackedStore } from '../src/history.ts';
import { Memory } from '../src/memory.ts';
import { initVault } from '../src/vault.ts';
import { VaultIndex } from '../src/vaultIndex.ts';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const PROJET = 'Les Royaumes oubliés';
const IA = { actor: 'ia:claude', sessionId: 'sess-ia' };
const USER = { actor: 'user' };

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-conf-'));
  await initVault(root);
  const tracked = await TrackedStore.open(root);
  const index = await VaultIndex.open(tracked);
  await index.sync();
  const clock = { now: T0 };
  return { root, tracked, index, memory: Memory.open(tracked, index, { clock: () => clock.now }), clock };
}

const read = (root: string, rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

async function decision(memory: Memory, title: string, extra: Record<string, unknown> = {}, ctx = USER): Promise<string> {
  const r = await memory.createNote(
    { title, type: 'décision', projet: PROJET, sujet: 'taxes', body: `Texte propre à ${title}.`, force: true, justification: 'Cas de test : plusieurs décisions voulues', ...extra } as never,
    ctx,
  );
  assert.equal(r.status, 'created');
  return (r as { path: string }).path;
}

const kinds = (report: { conflicts: { kind: string }[] }): string[] => report.conflicts.map((c) => c.kind).sort();

/* ------------------------------------------------------------------ */

test('même sujet : validé contre validé = conflit, validé contre proposé = à arbitrer, en attente = information', async () => {
  const { memory, clock } = await newMemory();
  const a = await decision(memory, 'Taxe sur les ventes', { statut: 'validé' });
  clock.now += 86_400_000;
  const b = await decision(memory, 'Impôt du marché', { statut: 'validé' });
  const c = await decision(memory, 'Droits de douane', { statut: 'proposé' });
  const d = await decision(memory, 'Péage des ponts', { statut: 'brouillon', sujet: 'péages' });
  const e = await decision(memory, 'Péage des routes', { statut: 'brouillon', sujet: 'Péages' });

  const report = await memory.conflicts();
  const by = (x: string, y: string) => report.conflicts.find((cf) => cf.paths.includes(x) && cf.paths.includes(y));
  assert.equal(by(a, b)?.level, 'conflit');
  assert.equal(by(a, c)?.level, 'a-arbitrer');
  assert.equal(by(b, c)?.level, 'a-arbitrer');
  assert.equal(by(d, e)?.level, 'information', 'sujet comparé sans accents ni majuscules');
  assert.equal(by(a, d), undefined, 'sujets différents');
  assert.deepEqual(report.counts, { conflit: 1, 'a-arbitrer': 2, information: 1 });
  assert.equal(report.conflicts[0].level, 'conflit', 'les plus graves d\'abord');
  assert.equal(by(a, b)?.kind, 'meme-sujet');
  assert.equal(by(a, b)?.sujet, 'taxes');

  const cf = by(a, b)!;
  assert.deepEqual(cf.resolutions.map((r) => r.action), ['supersede', 'supersede', 'keep-both', 'reject', 'reject']);
  assert.deepEqual([cf.resolutions[0].params.old, cf.resolutions[0].params.new], [a, b], 'sens le plus vraisemblable en premier : ancienne → récente');
  assert.deepEqual([cf.resolutions[1].params.old, cf.resolutions[1].params.new], [b, a], 'sens inverse proposé aussi');
  assert.equal(cf.resolutions[0].needsValidation, false);
  assert.equal(cf.resolutions[3].params.path, b);
  assert.equal(cf.resolutions[4].params.path, a);
  const mixed = by(a, c)!;
  assert.equal(mixed.resolutions[0].params.old, a, 'la validée est l\'ancienne, la proposée la nouvelle');
  assert.equal(mixed.resolutions[0].params.new, c);
  assert.equal(mixed.resolutions[0].needsValidation, true);
  assert.deepEqual(mixed.resolutions.map((r) => r.action), ['supersede', 'keep-both', 'reject']);
  assert.equal(mixed.resolutions[2].params.path, c);

  const again = await memory.conflicts();
  assert.deepEqual(again.conflicts.map((x) => x.id), report.conflicts.map((x) => x.id), 'identifiants stables');
  assert.deepEqual((await memory.conflicts({ path: d })).conflicts.map((x) => x.id), [by(d, e)!.id]);
});

test('même sujet : projets différents, autres types, notes obsolètes ou sans sujet ne sont pas signalés', async () => {
  const { memory, tracked } = await newMemory();
  await decision(memory, 'Taxe sur les ventes', { statut: 'validé' });
  await decision(memory, 'Taxe des autres', { statut: 'validé', projet: 'Autre jeu' });
  const bug = await memory.createNote({ title: 'Bug de taxe', type: 'bug', projet: PROJET, sujet: 'taxes', statut: 'validé' }, USER);
  assert.equal(bug.status, 'created');
  await decision(memory, 'Sans sujet', { statut: 'validé', sujet: undefined });
  const old = await decision(memory, 'Vieille taxe', { statut: 'validé' });
  await memory.markObsolete(old, 'dépassée depuis la refonte', USER);
  const rep = await decision(memory, 'Taxe remplacée', { statut: 'validé' });
  const rep2 = await decision(memory, 'Taxe remplaçante', { statut: 'validé' });
  await memory.supersede(rep, rep2, USER);
  const report = await memory.conflicts();
  const flagged = new Set(report.conflicts.flatMap((c) => c.paths));
  assert.ok(!flagged.has(old) && !flagged.has(rep), 'obsolètes et remplacées exclues');
  assert.equal(report.conflicts.filter((c) => c.kind === 'meme-sujet').every((c) => !c.paths.some((p) => p.includes('Autre') || p.includes('Bug') || p.includes('Sans sujet'))), true);
  assert.ok(tracked);
});

test('détection automatique à la création et à la validation d\'une décision', async () => {
  const { memory } = await newMemory();
  const first = await memory.createNote({ title: 'Règle de mort', type: 'décision', projet: PROJET, sujet: 'mort', statut: 'validé', body: 'Perte de 10 % de l\'or.' }, USER);
  assert.equal(first.status, 'created');
  if (first.status === 'created') {
    assert.deepEqual(first.conflicts, []);
    assert.deepEqual(first.warnings, []);
  }
  const second = await memory.createNote({ title: 'Mort des joueurs', type: 'décision', projet: PROJET, sujet: 'mort', body: 'Perte de la moitié des objets.' }, IA);
  assert.equal(second.status, 'created');
  if (second.status === 'created') {
    assert.equal(second.conflicts.length, 1);
    assert.equal(second.conflicts[0].level, 'a-arbitrer');
    assert.equal(second.statut, 'proposé');
  }
  const noSujet = await memory.createNote({ title: 'Décision sans sujet', type: 'décision', projet: PROJET, body: 'Un texte tout à fait distinct.' }, IA);
  assert.equal(noSujet.status, 'created');
  if (noSujet.status === 'created') assert.match(noSujet.warnings[0], /pas de « sujet »/);

  const p = second.status === 'created' ? second.path : '';
  const validated = await memory.validate(p, USER);
  assert.equal(validated.conflicts?.[0].level, 'conflit', 'la validation révèle un vrai conflit');
  const other = await memory.setStatus(second.status === 'created' ? second.path : '', 'obsolète', USER, { reason: 'test' });
  assert.equal(other.conflicts, undefined, 'seule la validation signale les conflits');
});

test('notes quasi identiques actives : signalées sauf coexistence déclarée, type différent ou projet différent', async () => {
  const { memory, tracked } = await newMemory();
  const put = (rel: string, props: string, body: string): Promise<unknown> =>
    tracked.create(rel, `---\n${props}\n---\n${body}\n`, USER);
  const body = 'Les maisons sont sauvegardées toutes les cinq minutes dans le DataStore principal du jeu.';
  await put('a.md', `type: décision\nstatut: validé\nprojet: ${PROJET}`, `# Sauvegarde des maisons\n${body}`);
  await put('b.md', `type: décision\nstatut: proposé\nprojet: ${PROJET}`, `# Sauvegarde des maisons v2\n${body}`);
  await put('c.md', `type: bug\nstatut: validé\nprojet: ${PROJET}`, `# Sauvegarde des maisons\n${body}`);
  await put('d.md', 'type: décision\nstatut: validé\nprojet: Autre jeu', `# Sauvegarde des maisons\n${body}`);
  await put('e.md', `type: décision\nstatut: validé\nprojet: ${PROJET}`, `# Persistance des habitations\nTexte totalement différent sur autre chose.`);
  await put('f.md', 'statut: validé', `# Sauvegarde des maisons\n${body}`);

  const report = await memory.conflicts();
  assert.deepEqual(report.conflicts.map((c) => [c.kind, ...c.paths]), [['quasi-doublon-actif', 'a.md', 'b.md']]);
  const cf = report.conflicts[0];
  assert.equal(cf.level, 'a-arbitrer');
  assert.match(cf.reasons.join(' '), /titres très proches/);
  assert.match(cf.reasons.join(' '), /contenus quasi identiques/);

  await memory.keepBoth('a.md', 'b.md', 'Version actuelle et brouillon de refonte', USER);
  assert.deepEqual((await memory.conflicts()).conflicts, []);
});

test('performance : 600 notes sans lien entre elles analysées rapidement', async () => {
  const { root, tracked, index, memory } = await newMemory();
  for (let i = 0; i < 600; i++) {
    const dir = path.join(root, '02_Connaissances');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `Sujet ${i} commun ${i % 7}.md`), `---\ntype: information\nstatut: validé\nprojet: ${PROJET}\n---\n# Note ${i}\nContenu numéro ${i} ${'mot'.repeat(i % 5)} ${i * 7919}.\n`);
  }
  await index.sync();
  const start = Date.now();
  const report = await memory.conflicts();
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 8000, `analyse trop lente : ${elapsed} ms`);
  assert.equal(report.notes, 600);
  assert.ok(tracked);
});

/* -- résolutions --------------------------------------------------------- */

test('garder les deux : symétrique, raison obligatoire, réservé à l\'utilisateur, annulable', async () => {
  const { root, memory, tracked } = await newMemory();
  const a = await decision(memory, 'Taxe sur les ventes', { statut: 'validé' });
  const b = await decision(memory, 'Impôt du marché', { statut: 'validé' });
  assert.equal((await memory.conflicts()).counts.conflit, 1);

  assert.equal(await codeOf(memory.keepBoth(a, b, 'Deux marchés distincts', IA)), 'APPROVAL_REQUIRED');
  assert.equal(await codeOf(memory.keepBoth(a, b, 'court', USER)), 'INVALID_METADATA');
  assert.equal(await codeOf(memory.keepBoth(a, a, 'Une note avec elle-même', USER)), 'INVALID_METADATA');

  const r = await memory.keepBoth(a, b, 'Taxe des ventes et impôt du marché : deux marchés distincts', USER);
  assert.match(read(root, a), /coexiste_avec:\n {2}- "\[\[Impôt du marché\]\]"/);
  assert.match(read(root, b), /coexiste_avec:\n {2}- "\[\[Taxe sur les ventes\]\]"/);
  assert.deepEqual((await memory.conflicts()).conflicts, []);
  assert.match((await tracked.changes({ limit: 1 })).changes[0].note ?? '', /^Coexistence acceptée : Taxe des ventes/);

  const undone = await tracked.undoSession(r.sessionId, USER);
  assert.equal(undone.undone.length, 2);
  assert.equal((await memory.conflicts()).counts.conflit, 1, 'le conflit réapparaît');
});

test('garder les deux : échec à mi-parcours annulé', async () => {
  const { root, memory, tracked } = await newMemory();
  const a = await decision(memory, 'Taxe A', { statut: 'validé' });
  const b = await decision(memory, 'Taxe B', { statut: 'validé' });
  const before = read(root, a);
  const real = tracked.update.bind(tracked);
  let calls = 0;
  (tracked as unknown as { update: unknown }).update = async (...args: Parameters<typeof real>) => {
    if (++calls === 2) throw new SecondBrainError('IO_ERROR', 'panne simulée');
    return real(...args);
  };
  assert.equal(await codeOf(memory.keepBoth(a, b, 'Raison suffisamment longue', USER)), 'IO_ERROR');
  assert.equal(read(root, a), before);
});

test('rejeter : la plus récente devient obsolète avec sa raison, le conflit disparaît', async () => {
  const { root, memory, index } = await newMemory();
  const a = await decision(memory, 'Taxe sur les ventes', { statut: 'validé' });
  const b = await decision(memory, 'Nouvelle taxe', { statut: 'proposé' }, IA);
  const cf = (await memory.conflicts()).conflicts[0];
  assert.equal(cf.resolutions[2].params.path, b);
  assert.equal(await codeOf(memory.reject(b, 'Trop chère pour les joueurs', IA)), 'APPROVAL_REQUIRED');
  await memory.reject(b, 'Trop chère pour les joueurs', USER);
  assert.match(read(root, b), /statut: obsolète\n[\s\S]*obsolète_raison: "Rejetée : Trop chère pour les joueurs"\n/);
  assert.deepEqual((await memory.conflicts()).conflicts, []);
  await index.idle();
  assert.deepEqual(index.search('taxe').map((h) => h.path), [a]);
});

test('remplacer avec validation : validée puis remplace, une seule session annulable', async () => {
  const { root, memory, tracked } = await newMemory();
  const a = await decision(memory, 'Taxe sur les ventes', { statut: 'validé' });
  const b = await decision(memory, 'Nouvelle taxe', { statut: 'proposé' }, IA);
  const before = { a: read(root, a), b: read(root, b) };

  assert.equal(await codeOf(memory.replaceWithValidation(a, b, IA)), 'APPROVAL_REQUIRED');
  const r = await memory.replaceWithValidation(a, b, USER);
  assert.equal(r.validated, true);
  assert.deepEqual(r.warnings, []);
  assert.match(read(root, b), /statut: validé\n/);
  assert.match(read(root, a), /statut: remplacé\n/);
  assert.deepEqual((await memory.conflicts()).conflicts, []);

  const undone = await tracked.undoSession(r.sessionId, USER);
  assert.equal(undone.undone.length, 3);
  assert.equal(read(root, a), before.a);
  assert.equal(read(root, b), before.b);
  assert.equal((await memory.conflicts()).counts['a-arbitrer'], 1);
});

test('remplacer avec validation : si le remplacement échoue, la validation est annulée', async () => {
  const { root, memory } = await newMemory();
  const c = await decision(memory, 'Taxe C', { statut: 'proposé' }, IA);
  const before = read(root, c);
  assert.equal(await codeOf(memory.replaceWithValidation(c, c, USER)), 'INVALID_METADATA', 'une note ne se remplace pas elle-même');
  assert.equal(read(root, c), before, 'la note validée en cours de route est revenue à « proposé »');

  const a = await decision(memory, 'Taxe A', { statut: 'validé' });
  const b = await decision(memory, 'Taxe B', { statut: 'proposé' }, IA);
  await memory.replaceWithValidation(a, b, USER);
  const again = await decision(memory, 'Taxe D', { statut: 'proposé' }, IA);
  const beforeAgain = read(root, again);
  assert.equal(await codeOf(memory.replaceWithValidation(a, again, USER)), 'INVALID_METADATA', 'l\'ancienne est déjà remplacée');
  assert.equal(read(root, again), beforeAgain, 'la nouvelle n\'a pas été validée pour rien');
});

/* -- liens vers une note remplacée --------------------------------------- */

test('lien vers une note remplacée : signalé, corrigé en conservant titres et alias, code ignoré', async () => {
  const { root, memory, tracked } = await newMemory();
  const old = await decision(memory, 'Taxe sur les ventes', { statut: 'validé' });
  const neu = await decision(memory, 'Nouvelle taxe', { statut: 'validé' });
  await tracked.create('02_Connaissances/guide.md', [
    '---', 'type: information', 'statut: proposé', `projet: ${PROJET}`, '---', '# Guide', '',
    'Voir [[Taxe sur les ventes]] et [[Taxe sur les ventes#Détails|la taxe]].', '', '![[Taxe sur les ventes]]', '', '```', '[[Taxe sur les ventes]]', '```', '',
    'Texte avec `[[Taxe sur les ventes]]` en code.', '',
  ].join('\n'), USER);
  await tracked.create('02_Connaissances/validé.md', `---\ntype: information\nstatut: validé\nprojet: ${PROJET}\n---\nSource [[Taxe sur les ventes]].\n`, USER);
  await tracked.create('02_Connaissances/obsolète.md', `---\ntype: information\nstatut: obsolète\n---\nAncien lien [[Taxe sur les ventes]].\n`, USER);
  await memory.supersede(old, neu, USER);

  const report = await memory.conflicts();
  const links = report.conflicts.filter((c) => c.kind === 'lien-vers-remplace');
  assert.deepEqual(links.map((c) => c.paths.find((p) => p !== old)).sort(), ['02_Connaissances/guide.md', '02_Connaissances/validé.md']);
  const cf = links.find((c) => c.paths.includes('02_Connaissances/guide.md'))!;
  assert.equal(cf.level, 'a-arbitrer');
  assert.deepEqual(cf.resolutions[0].params, { source: '02_Connaissances/guide.md', from: old, to: neu });
  assert.equal(report.conflicts.some((c) => c.paths.includes(neu) && c.kind === 'lien-vers-remplace'), false, 'la déclaration « remplace » n\'est pas un lien périmé');

  const r = await memory.retargetLinks('02_Connaissances/guide.md', old, neu, IA);
  assert.equal(r.replaced, 3);
  const raw = read(root, '02_Connaissances/guide.md');
  assert.match(raw, /Voir \[\[Nouvelle taxe\]\] et \[\[Nouvelle taxe#Détails\|la taxe\]\]\./);
  assert.match(raw, /!\[\[Nouvelle taxe\]\]/);
  assert.match(raw, /```\n\[\[Taxe sur les ventes\]\]\n```/, 'bloc de code intact');
  assert.match(raw, /`\[\[Taxe sur les ventes\]\]`/, 'code en ligne intact');
  assert.equal((await memory.retargetLinks('02_Connaissances/guide.md', old, neu, IA)).status, 'unchanged');

  assert.equal(await codeOf(memory.retargetLinks('02_Connaissances/validé.md', old, neu, IA)), 'APPROVAL_REQUIRED');
  assert.equal((await memory.retargetLinks('02_Connaissances/validé.md', old, neu, USER)).replaced, 1);
  assert.deepEqual((await memory.conflicts()).conflicts.filter((c) => c.kind === 'lien-vers-remplace'), []);
  assert.equal(await codeOf(memory.retargetLinks('02_Connaissances/guide.md', old, old, USER)), 'INVALID_METADATA');
  assert.equal(await codeOf(memory.retargetLinks('02_Connaissances/guide.md', old, 'inconnue.md', USER)), 'NOT_FOUND');
});

test('lien dans les propriétés : signalé sans résolution automatique', async () => {
  const { memory, tracked } = await newMemory();
  const old = await decision(memory, 'Taxe sur les ventes', { statut: 'validé' });
  const neu = await decision(memory, 'Nouvelle taxe', { statut: 'validé' });
  await tracked.create('02_Connaissances/parent.md', `---\ntype: information\nstatut: validé\nparent: "[[Taxe sur les ventes]]"\n---\nTexte.\n`, USER);
  await memory.supersede(old, neu, USER);
  const cf = (await memory.conflicts()).conflicts.find((c) => c.kind === 'lien-vers-remplace');
  assert.ok(cf);
  assert.deepEqual(cf.resolutions, []);
  assert.match(cf.reasons.join(' '), /propriétés/);
});

test('réécriture de liens : cas limites', () => {
  const map = (name: string): string | null => (name === 'Ancienne' ? 'Nouvelle' : null);
  const r = rewriteWikilinks('[[Ancienne]] [[Ancienne.md]] [[Autre]] [[Ancienne#T]] [[Ancienne|a]] ![[Ancienne]] [[Ancienne#T|a]] [[#local]] %% [[Ancienne]] %%\n', map);
  assert.equal(r.text, '[[Nouvelle]] [[Nouvelle]] [[Autre]] [[Nouvelle#T]] [[Nouvelle|a]] ![[Nouvelle]] [[Nouvelle#T|a]] [[#local]] %% [[Ancienne]] %%\n');
  assert.equal(r.replaced, 6);
  assert.equal(rewriteWikilinks('aucun lien', map).replaced, 0);
});

/* -- ligne de commande ----------------------------------------------------- */

test('ligne de commande : détection, résolutions et codes de sortie', () => {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cli-')), 'Coffre');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.ts', ...args], { cwd: PROJECT, encoding: 'utf8' });
  const note = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');
  assert.equal(run('init', root, '--create').status, 0);

  const a = run('new', root, 'Taxe sur les ventes', '--type', 'decision', '--projet', PROJET, '--sujet', 'taxes', '--statut', 'validé', '--body', 'La taxe est de 5 %.');
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /Aucune contradiction/);
  const b = run('new', root, 'Nouvelle taxe du marché', '--type', 'decision', '--projet', PROJET, '--sujet', 'taxes', '--body', 'La taxe passe à 8 %.', '--actor', 'ia:claude');
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, /A-ARBITRER \| meme-sujet/);
  assert.match(b.stdout, /- supersede : Remplacer « Taxe sur les ventes » par « Nouvelle taxe du marché » \(et valider la nouvelle\)/);

  const pa = '04_Décisions/Taxe sur les ventes.md';
  const pb = '04_Décisions/Nouvelle taxe du marché.md';
  const v = run('validate', root, pb);
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /CONFLIT \| meme-sujet/);
  const c = run('conflicts', root);
  assert.equal(c.status, 2);
  assert.match(c.stdout, /1 conflit\(s\)/);
  assert.equal(run('conflicts', root, pa).status, 2);
  assert.equal(run('conflicts', root, 'inconnu.md').status, 0);

  assert.equal(run('keep-both', root, pa, pb, '--reason', 'court', '--actor', 'user').status, 1);
  assert.equal(run('keep-both', root, pa, pb, '--reason', 'Deux marchés distincts, deux taux', '--actor', 'ia:claude').status, 1);
  const keep = run('keep-both', root, pa, pb, '--reason', 'Deux marchés distincts, deux taux');
  assert.equal(keep.status, 0, keep.stderr);
  assert.match(note(pa), /coexiste_avec/);
  assert.equal(run('conflicts', root).status, 0);
  assert.match(run('conflicts', root).stdout, /Aucune contradiction/);

  const sess = /session (\S+)\)/.exec(keep.stdout)![1].replace(/\.$/, '');
  assert.equal(run('undo-session', root, sess).status, 0);
  assert.equal(run('conflicts', root).status, 2);

  const rep = run('supersede', root, pa, pb, '--validate-new');
  assert.equal(rep.status, 0, rep.stderr);
  assert.match(note(pa), /statut: remplacé/);
  assert.equal(run('conflicts', root).status, 0);
  assert.equal(run('reject', root, pb, '--reason', 'x').status, 0);
  const relink = run('relink', root, pa, pa, pb);
  assert.equal(relink.status, 0, relink.stderr);
  assert.match(relink.stdout, /Aucun lien vers/);
  assert.equal(run('relink', root, pa, pa, 'inconnue.md').status, 1);
});

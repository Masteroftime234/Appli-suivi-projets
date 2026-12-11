import { createHash } from 'node:crypto';
import { parseNote } from './frontmatter.ts';
import type { FmValue } from './frontmatter.ts';
import type { TrackedStore } from './history.ts';
import { stripNonContent } from './links.ts';
import { jaccard, significantTokens, titleScore } from './similarity.ts';
import type { NoteSummary, VaultIndex } from './vaultIndex.ts';
import { OBSOLETE_STATUTS, fold, foldText, stripWiki } from './vocab.ts';

export type ConflictKind = 'meme-sujet' | 'quasi-doublon-actif' | 'lien-vers-remplace';
/** `conflit` : deux notes validées se contredisent ; `a-arbitrer` : une note validée et une autre en attente ; `information` : rien n'est validé. */
export type ConflictLevel = 'conflit' | 'a-arbitrer' | 'information';
export type ResolutionAction = 'supersede' | 'keep-both' | 'reject' | 'update-link';

export interface Resolution {
  action: ResolutionAction;
  label: string;
  params: Record<string, string>;
  /** Vrai si la nouvelle note doit d'abord être validée. */
  needsValidation?: boolean;
}

export interface Conflict {
  /** Identifiant stable : le même conflit garde le même identifiant d'une analyse à l'autre. */
  id: string;
  kind: ConflictKind;
  level: ConflictLevel;
  paths: string[];
  projet: string | null;
  sujet?: string;
  message: string;
  reasons: string[];
  resolutions: Resolution[];
}

export interface ConflictReport {
  notes: number;
  conflicts: Conflict[];
  counts: Record<ConflictLevel, number>;
}

export interface DetectOptions {
  /** Ne garde que les conflits qui concernent cette note. */
  path?: string;
  /** Ne garde que les conflits de ce projet. */
  projet?: string;
}

const COMMON_TOKEN_LIMIT = 40;
const TITLE_BLOCKING = 0.75;
const TITLE_BODY_CHECK = 0.5;
const BODY_SIMILARITY = 0.8;

function asList(value: FmValue | undefined): string[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

const pairKey = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

function conflictId(kind: string, paths: string[], sujet?: string): string {
  return `cf_${createHash('sha1').update([kind, ...[...paths].sort(), sujet ?? ''].join('\u0000')).digest('hex').slice(0, 10)}`;
}

function createdMs(n: NoteSummary): number {
  const c = typeof n.props['créé'] === 'string' ? Date.parse(n.props['créé']) : Number.NaN;
  return Number.isNaN(c) ? n.mtimeMs : c;
}

/** Ordre « la plus ancienne d'abord » : date de création, puis date de dernière modification, puis chemin. Une suggestion, pas une certitude. */
function olderFirst(a: NoteSummary, b: NoteSummary): number {
  return createdMs(a) - createdMs(b) || a.mtimeMs - b.mtimeMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function levelOf(a: NoteSummary, b: NoteSummary): ConflictLevel {
  const validated = Number(a.statut === 'validé') + Number(b.statut === 'validé');
  return validated === 2 ? 'conflit' : validated === 1 ? 'a-arbitrer' : 'information';
}

function supersedeOption(older: NoteSummary, newer: NoteSummary): Resolution {
  const needsValidation = newer.statut !== 'validé';
  return {
    action: 'supersede',
    label: `Remplacer « ${older.title} » par « ${newer.title} »${needsValidation ? ' (et valider la nouvelle)' : ''}`,
    params: { old: older.path, new: newer.path },
    needsValidation,
  };
}

function rejectOption(note: NoteSummary): Resolution {
  return { action: 'reject', label: `Rejeter « ${note.title} » (elle devient obsolète)`, params: { path: note.path } };
}

function pairResolutions(a: NoteSummary, b: NoteSummary): Resolution[] {
  const keepBoth: Resolution = { action: 'keep-both', label: 'Garder les deux : elles coexistent (raison obligatoire)', params: { a: a.path, b: b.path } };
  const aValid = a.statut === 'validé';
  const bValid = b.statut === 'validé';
  if (aValid !== bValid) {
    // La note validée fait foi : la note en attente est la « nouvelle ».
    const [validated, pending] = aValid ? [a, b] : [b, a];
    return [supersedeOption(validated, pending), keepBoth, rejectOption(pending)];
  }
  // Symétrique : on propose les deux sens, le plus vraisemblable (ancienne → récente) en premier.
  const [older, newer] = olderFirst(a, b) <= 0 ? [a, b] : [b, a];
  return [supersedeOption(older, newer), supersedeOption(newer, older), keepBoth, rejectOption(newer), rejectOption(older)];
}

const isActive = (n: NoteSummary): boolean => !(n.statut !== null && OBSOLETE_STATUTS.includes(n.statut));

/**
 * Repère les contradictions entre notes. Heuristique : elle compare des champs et des mots, elle ne comprend pas le sens.
 * Elle ne tranche jamais : chaque conflit propose des résolutions que l'utilisateur (ou une IA, qui devra alors obtenir son approbation) applique.
 *
 * Trois signaux :
 * 1. `meme-sujet` : deux décisions actives du même projet portent le même `sujet`.
 * 2. `quasi-doublon-actif` : deux notes actives du même type et du même projet se ressemblent beaucoup (titre ou contenu).
 * 3. `lien-vers-remplace` : une note active pointe (dans son texte) vers une note remplacée.
 * Deux notes qui déclarent coexister (`coexiste_avec`) ou dont l'une remplace l'autre ne sont jamais signalées.
 */
export async function detectConflicts(deps: { tracked: TrackedStore; index: VaultIndex }, options: DetectOptions = {}): Promise<ConflictReport> {
  const { tracked, index } = deps;
  await index.idle();
  const notes = index.listNotes({ includeObsolete: true, limit: 100000 });
  const byPath = new Map(notes.map((n) => [n.path, n]));
  const resolvePath = (link: string): string | null => index.resolveLink(stripWiki(link))?.path ?? null;

  const coexist = new Set<string>();
  const related = new Set<string>();
  for (const n of notes) {
    for (const l of asList(n.props.coexiste_avec)) {
      const p = resolvePath(l);
      if (p) coexist.add(pairKey(n.path, p));
    }
    for (const l of [...asList(n.props.remplace), ...asList(n.props['remplacé_par'])]) {
      const p = resolvePath(l);
      if (p) related.add(pairKey(n.path, p));
    }
  }

  const found = new Map<string, Conflict>();
  const projetOf = (n: NoteSummary): string | null => (n.projet ? foldText(n.projet) : null);
  const sameProjet = (a: NoteSummary, b: NoteSummary): boolean => projetOf(a) === null || projetOf(b) === null || projetOf(a) === projetOf(b);

  /* 1. même sujet ------------------------------------------------------- */
  const groups = new Map<string, NoteSummary[]>();
  const sameSujet = new Set<string>();
  for (const n of notes) {
    if (n.type !== 'décision' || !isActive(n) || typeof n.props.sujet !== 'string' || n.props.sujet.trim() === '') continue;
    const key = `${projetOf(n) ?? ''}\u0000${fold(n.props.sujet)}`;
    groups.set(key, [...(groups.get(key) ?? []), n]);
  }
  for (const [key, members] of groups) {
    const sujet = key.split('\u0000')[1];
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const [a, b] = [members[i], members[j]];
        const k = pairKey(a.path, b.path);
        if (coexist.has(k) || related.has(k)) continue;
        sameSujet.add(k);
        const level = levelOf(a, b);
        const paths = [a.path, b.path].sort();
        found.set(conflictId('meme-sujet', paths, sujet), {
          id: conflictId('meme-sujet', paths, sujet),
          kind: 'meme-sujet',
          level,
          paths,
          projet: a.projet ?? b.projet,
          sujet,
          message:
            level === 'conflit'
              ? `Deux décisions validées portent sur le même sujet (« ${sujet} ») : l'une des deux est peut-être dépassée.`
              : level === 'a-arbitrer'
                ? `Une décision validée existe déjà sur ce sujet (« ${sujet} ») : la nouvelle doit la remplacer, la rejoindre ou être rejetée.`
                : `Deux décisions en attente portent sur le même sujet (« ${sujet} »).`,
          reasons: [`même projet`, `même sujet : ${sujet}`],
          resolutions: pairResolutions(a, b),
        });
      }
    }
  }

  /* 2. quasi-doublons actifs -------------------------------------------- */
  const active = notes.filter((n) => isActive(n) && n.type !== null);
  const tokens = active.map((n) => {
    const set = new Set([...significantTokens(n.title), ...significantTokens((n.path.split('/').pop() ?? '').replace(/\.md$/i, ''))]);
    return [...set];
  });
  const postings = new Map<string, number[]>();
  tokens.forEach((list, i) => list.forEach((t) => postings.set(t, [...(postings.get(t) ?? []), i])));
  const bodies = new Map<string, string[]>();
  const bodyTokens = async (n: NoteSummary): Promise<string[]> => {
    if (!bodies.has(n.path)) {
      try {
        bodies.set(n.path, significantTokens(parseNote((await tracked.store.read(n.path)).content).body.slice(0, 5000)));
      } catch {
        bodies.set(n.path, []);
      }
    }
    return bodies.get(n.path) ?? [];
  };
  for (let i = 0; i < active.length; i++) {
    const a = active[i];
    const candidates = new Set<number>();
    for (const t of tokens[i]) {
      const list = postings.get(t) ?? [];
      if (list.length > COMMON_TOKEN_LIMIT) continue;
      for (const j of list) if (j > i) candidates.add(j);
    }
    for (const j of candidates) {
      const b = active[j];
      if (a.type !== b.type || !sameProjet(a, b)) continue;
      const k = pairKey(a.path, b.path);
      if (coexist.has(k) || related.has(k) || sameSujet.has(k)) continue;
      const score = titleScore(tokens[i], tokens[j]);
      if (score < TITLE_BODY_CHECK) continue;
      const reasons: string[] = [];
      if (score >= TITLE_BLOCKING) reasons.push(`titres très proches (${Math.round(score * 100)} %)`);
      const similar = await jaccard(await bodyTokens(a), await bodyTokens(b));
      if (similar >= BODY_SIMILARITY) reasons.push(`contenus quasi identiques (${Math.round(similar * 100)} %)`);
      if (reasons.length === 0) continue;
      const paths = [a.path, b.path].sort();
      const id = conflictId('quasi-doublon-actif', paths);
      found.set(id, {
        id,
        kind: 'quasi-doublon-actif',
        level: levelOf(a, b),
        paths,
        projet: a.projet ?? b.projet,
        message: 'Deux notes actives disent presque la même chose : il y en a probablement une de trop, ou l\'une contredit l\'autre.',
        reasons,
        resolutions: pairResolutions(a, b),
      });
    }
  }

  /* 3. liens vers une note remplacée ------------------------------------ */
  for (const old of notes) {
    if (old.statut !== 'remplacé') continue;
    const replacement = asList(old.props['remplacé_par']).map(resolvePath).find((p): p is string => p !== null);
    if (!replacement) continue;
    const bySource = new Map<string, number[]>();
    for (const link of index.backlinks(old.path)) {
      const source = byPath.get(link.path);
      if (!source || !isActive(source)) continue;
      bySource.set(link.path, [...(bySource.get(link.path) ?? []), link.line]);
    }
    for (const [sourcePath, lines] of bySource) {
      const source = byPath.get(sourcePath) as NoteSummary;
      let headLines = 0;
      try {
        const head = parseNote((await tracked.store.read(sourcePath)).content).head;
        headLines = head === '' ? 0 : head.split('\n').length - 1;
      } catch {
        continue;
      }
      const declared = related.has(pairKey(sourcePath, old.path));
      const real = lines.filter((line) => !(declared && line <= headLines));
      if (real.length === 0) continue;
      const inBody = real.filter((line) => line > headLines);
      const paths = [sourcePath, old.path].sort();
      const id = conflictId('lien-vers-remplace', [sourcePath, old.path]);
      found.set(id, {
        id,
        kind: 'lien-vers-remplace',
        level: 'a-arbitrer',
        paths,
        projet: source.projet,
        message: `« ${source.title} » pointe vers « ${old.title} », qui a été remplacée par « ${byPath.get(replacement)?.title ?? replacement} ».`,
        reasons: [`ligne(s) ${real.join(', ')}${inBody.length < real.length ? ' (certains liens sont dans les propriétés : à corriger à la main)' : ''}`],
        resolutions: inBody.length === 0 ? [] : [
          {
            action: 'update-link',
            label: `Faire pointer « ${source.title} » vers « ${byPath.get(replacement)?.title ?? replacement} »`,
            params: { source: sourcePath, from: old.path, to: replacement },
          },
        ],
      });
    }
  }

  const wantedProjet = options.projet ? foldText(stripWiki(options.projet)) : null;
  const conflicts = [...found.values()]
    .filter((c) => (options.path === undefined ? true : c.paths.includes(options.path)))
    .filter((c) => (wantedProjet === null ? true : c.projet !== null && foldText(c.projet) === wantedProjet))
    .sort((a, b) => {
      const order: Record<ConflictLevel, number> = { conflit: 0, 'a-arbitrer': 1, information: 2 };
      return order[a.level] - order[b.level] || (a.id < b.id ? -1 : 1);
    });
  const counts: Record<ConflictLevel, number> = { conflit: 0, 'a-arbitrer': 0, information: 0 };
  for (const c of conflicts) counts[c.level]++;
  return { notes: notes.length, conflicts, counts };
}

/**
 * Remplace des cibles de liens `[[…]]` dans un texte. `mapper(nom)` renvoie le nouveau nom ou null pour laisser le lien.
 * Les titres (`#`), alias (`|`) et intégrations (`!`) sont conservés ; le code et les commentaires ne sont pas touchés.
 */
export function rewriteWikilinks(text: string, mapper: (name: string) => string | null): { text: string; replaced: number } {
  const masked = stripNonContent(text);
  const re = /(!?)\[\[([^[\]\n]+?)\]\]/g;
  let replaced = 0;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    const inner = text.slice(m.index + m[1].length + 2, m.index + m[0].length - 2);
    const pipe = inner.search(/(?<!\\)\|/);
    const target = pipe >= 0 ? inner.slice(0, pipe) : inner;
    const alias = pipe >= 0 ? inner.slice(pipe) : '';
    const hash = target.indexOf('#');
    const name = (hash >= 0 ? target.slice(0, hash) : target).trim();
    const section = hash >= 0 ? target.slice(hash) : '';
    if (name === '') continue;
    const replacement = mapper(name.replace(/\.md$/i, ''));
    if (replacement === null) continue;
    out += text.slice(last, m.index) + `${m[1]}[[${replacement}${section}${alias}]]`;
    last = m.index + m[0].length;
    replaced++;
  }
  return { text: out + text.slice(last), replaced };
}

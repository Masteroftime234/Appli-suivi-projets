import { randomBytes } from 'node:crypto';
import { parseNote, patchFrontmatter, serializeNote } from './frontmatter.ts';
import type { FmValue } from './frontmatter.ts';
import { SecondBrainError } from './errors.ts';
import type { ChangeContext, ChangeEntry, TrackedStore } from './history.ts';
import type { NoteFile } from './noteStore.ts';
import { normalizeNotePath } from './paths.ts';
import { isStopword, jaccard, significantTokens, titleScore } from './similarity.ts';
import type { NoteSummary, VaultIndex } from './vaultIndex.ts';
import { detectConflicts, rewriteWikilinks } from './conflicts.ts';
import type { Conflict, ConflictReport } from './conflicts.ts';
import {
  IMPORTANCES, NOTE_TYPES, OBSOLETE_STATUTS, STATUTS, canonicalImportance, canonicalStatut, canonicalType, fold,
  foldText, isAutomatedActor, stripWiki,
} from './vocab.ts';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface CreateInput {
  title: string;
  /** `information`, `idée`, `hypothèse`, `décision`, `fonction-terminée`, `fonction-à-faire` ou `bug` (les écritures sans accent sont acceptées). */
  type: string;
  body?: string;
  projet?: string;
  statut?: string;
  importance?: string;
  /** Thème de la connaissance (ex. `système-sauvegarde`) : sert à repérer deux décisions sur le même sujet. */
  sujet?: string;
  tags?: string[];
  aliases?: string[];
  /** Dossier de destination ; sinon `04_Décisions`, le dossier du projet, ou `00_Inbox`. */
  folder?: string;
  /** Crée la note malgré un doublon probable. Exige `justification`. */
  force?: boolean;
  justification?: string;
}

export interface DuplicateCandidate {
  path: string;
  title: string;
  type: string | null;
  statut: string | null;
  projet: string | null;
  /** De 0 à 1. */
  score: number;
  reasons: string[];
  obsolete: boolean;
}

export type CreateResult =
  | {
      status: 'created'; path: string; id: string; statut: string; note: NoteFile; entry: ChangeEntry | null;
      /** Notes dont le contenu entre en conflit avec la nouvelle (voir `conflicts`). La création n'est pas bloquée. */
      conflicts: Conflict[];
      warnings: string[];
    }
  | { status: 'duplicate'; blocking: DuplicateCandidate[]; related: DuplicateCandidate[]; hint: string };

export interface UpdateResult {
  status: 'updated' | 'unchanged';
  path: string;
  entry: ChangeEntry | null;
  /** Contradictions repérées après une validation (voir `conflicts`). */
  conflicts?: Conflict[];
}

export interface SupersedeResult {
  sessionId: string;
  old: UpdateResult;
  replacement: UpdateResult;
  warnings: string[];
}

export type LintSeverity = 'error' | 'warning' | 'info';

export interface LintIssue {
  path: string;
  code: string;
  severity: LintSeverity;
  message: string;
  suggestion?: string;
}

export interface LintReport {
  notes: number;
  issues: LintIssue[];
  counts: Record<LintSeverity, number>;
}

export { significantTokens } from './similarity.ts';

export interface MemoryOptions {
  clock?: () => number;
}

/* ------------------------------------------------------------------ */
/* Fonctions pures                                                     */
/* ------------------------------------------------------------------ */

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** Transforme un titre en nom de fichier accepté par le module (et par Windows). */
export function sanitizeFileName(title: string): string {
  let name = title
    .replace(/[<>:"|?*\\/\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '');
  if (name.length > 120) name = name.slice(0, 120).trim();
  if (name === '') return 'Sans titre';
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`;
  return name;
}

const isFinalStatut = (statut: string | null): boolean => statut === 'validé' || (statut !== null && OBSOLETE_STATUTS.includes(statut));

const TRANSITIONS: Record<string, readonly string[]> = {
  brouillon: ['proposé', 'validé', 'obsolète'],
  proposé: ['brouillon', 'validé', 'obsolète'],
  validé: ['proposé', 'obsolète'],
  obsolète: ['proposé', 'validé'],
  remplacé: ['proposé', 'validé', 'obsolète'],
};

function bad(message: string): SecondBrainError {
  return new SecondBrainError('INVALID_METADATA', message);
}

function approval(message: string): SecondBrainError {
  return new SecondBrainError('APPROVAL_REQUIRED', message);
}

function trimNote(text: string): string {
  return text.length > 500 ? `${text.slice(0, 497)}…` : text;
}

function oneOf<T extends string>(label: string, value: string, canonical: (v: unknown) => T | null, allowed: readonly T[]): T {
  const found = canonical(value);
  if (!found) throw bad(`${label} « ${value} » inconnu. Valeurs possibles : ${allowed.join(', ')}.`);
  return found;
}

const TAG_RE = /^[\p{L}\p{N}_/-]+$/u;

function cleanTags(tags: string[] | undefined): string[] | undefined {
  if (!tags || tags.length === 0) return undefined;
  const out = new Set<string>();
  for (const raw of tags) {
    const tag = raw.normalize('NFC').toLowerCase().trim().replace(/^#+/, '').replace(/[/-]+$/, '');
    if (!TAG_RE.test(tag) || !/[^0-9]/.test(tag)) throw bad(`Tag invalide : « ${raw} » (lettres, chiffres, _ - / ; pas uniquement des chiffres).`);
    out.add(tag);
  }
  return [...out].sort();
}

function stem(notePath: string): string {
  return (notePath.split('/').pop() ?? notePath).replace(/\.md$/i, '');
}

function asList(value: FmValue | undefined): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map(String);
  return [String(value)];
}

/* ------------------------------------------------------------------ */
/* Mémoire                                                             */
/* ------------------------------------------------------------------ */

export class Memory {
  readonly tracked: TrackedStore;
  readonly index: VaultIndex;
  private clock: () => number;

  private constructor(tracked: TrackedStore, index: VaultIndex, options: MemoryOptions) {
    this.tracked = tracked;
    this.index = index;
    this.clock = options.clock ?? Date.now;
  }

  /** L'index doit suivre le coffre : ouvrez-le avec `VaultIndex.open(tracked)` puis `sync()`. */
  static open(tracked: TrackedStore, index: VaultIndex, options: MemoryOptions = {}): Memory {
    return new Memory(tracked, index, options);
  }

  private today(): string {
    return new Date(this.clock()).toISOString().slice(0, 10);
  }

  private actorOf(ctx: ChangeContext): string {
    return ctx.actor ?? 'user';
  }

  private async load(rel: string): Promise<{ note: NoteFile; props: Record<string, FmValue>; statut: string | null }> {
    const note = await this.tracked.store.read(normalizeNotePath(rel));
    const props = parseNote(note.content).fm.toObject();
    const raw = props.statut;
    const statut = typeof raw === 'string' && raw.trim() !== '' ? (canonicalStatut(raw) ?? fold(raw)) : null;
    return { note, props, statut };
  }

  /** Une IA ne modifie jamais une note validée, obsolète ou remplacée sans approbation de l'utilisateur. */
  private assertMayModify(ctx: ChangeContext, statut: string | null, what: string): void {
    if (isAutomatedActor(this.actorOf(ctx)) && isFinalStatut(statut)) {
      throw approval(`${what} : la note est « ${statut} », une approbation de l'utilisateur est nécessaire.`);
    }
  }

  private async write(rel: string, content: string, hash: string, ctx: ChangeContext, note?: string): Promise<UpdateResult> {
    const result = await this.tracked.update(rel, content, hash, { ...ctx, note: note ? trimNote(note) : ctx.note });
    return { status: result.entry ? 'updated' : 'unchanged', path: normalizeNotePath(rel), entry: result.entry };
  }

  /* -- emplacement et doublons ----------------------------------------- */

  suggestPath(input: { title: string; type: string; projet?: string; folder?: string }): string {
    const type = canonicalType(input.type);
    const folder = input.folder
      ? input.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      : type === 'décision'
        ? '04_Décisions'
        : input.projet
          ? `01_Projets/${sanitizeFileName(stripWiki(input.projet))}`
          : '00_Inbox';
    return `${folder}/${sanitizeFileName(input.title)}.md`;
  }

  /**
   * Cherche les notes qui ressemblent à ce qu'on s'apprête à écrire : même titre, titre proche, ou contenu quasi identique.
   * Deux projets différents ne sont jamais considérés comme des doublons.
   */
  async findSimilar(input: { title: string; body?: string; type?: string; projet?: string; excludePath?: string }): Promise<DuplicateCandidate[]> {
    await this.index.idle();
    const wantProjet = input.projet ? foldText(stripWiki(input.projet)) : null;
    const wantType = input.type ? canonicalType(input.type) : null;
    const titleTokens = significantTokens(input.title);
    const titleKey = foldText(input.title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const found = new Map<string, DuplicateCandidate>();

    const compatible = (n: NoteSummary): boolean => {
      if (n.path === input.excludePath) return false;
      return !(wantProjet && n.projet && foldText(n.projet) !== wantProjet);
    };
    const add = (n: NoteSummary, score: number, reason: string): void => {
      if (score < 0.5) return;
      const existing = found.get(n.path);
      const obsolete = n.statut !== null && OBSOLETE_STATUTS.includes(n.statut);
      if (existing) {
        existing.score = Math.max(existing.score, score);
        if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      } else {
        found.set(n.path, { path: n.path, title: n.title, type: n.type, statut: n.statut, projet: n.projet, score, reasons: [reason], obsolete });
      }
    };

    const notes = this.index.listNotes({ includeObsolete: true, limit: 100000 });
    for (const n of notes) {
      if (!compatible(n)) continue;
      let best = 0;
      let exact = false;
      for (const name of [n.title, stem(n.path)]) {
        if (foldText(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === titleKey && titleKey !== '') exact = true;
        best = Math.max(best, titleScore(titleTokens, significantTokens(name)));
      }
      if (exact) add(n, 1, 'même titre');
      else {
        const penalty = wantType && n.type && n.type !== wantType ? 0.8 : 1;
        add(n, best * penalty, 'titre proche');
      }
    }

    const bodyTokens = input.body ? significantTokens(input.body.slice(0, 5000)) : [];
    if (bodyTokens.length >= 8) {
      // mots tels qu'ils sont indexés (sans simplification des pluriels), les plus longs d'abord
      const raw = [...new Set((foldText(input.body!.slice(0, 5000)).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !isStopword(w) && w.length > 3))];
      const probe = raw.sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).slice(0, 4).join(' ');
      for (const hit of this.index.search(probe, { limit: 8, includeObsolete: true, prefix: false })) {
        const summary = notes.find((n) => n.path === hit.path);
        if (!summary || !compatible(summary)) continue;
        try {
          const other = parseNote((await this.tracked.store.read(hit.path)).content).body;
          const sim = jaccard(bodyTokens, significantTokens(other.slice(0, 5000)));
          if (sim >= 0.8) add(summary, sim, 'contenu quasi identique');
        } catch {
          /* note illisible : ignorée */
        }
      }
    }
    return [...found.values()].sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
  }

  /* -- création --------------------------------------------------------- */

  async createNote(input: CreateInput, ctx: ChangeContext = {}): Promise<CreateResult> {
    const actor = this.actorOf(ctx);
    const title = (input.title ?? '').trim();
    if (title === '' || title.length > 120 || /[\n\r]/.test(title)) throw bad('Le titre est obligatoire (120 caractères maximum, une seule ligne).');
    if ((input.body ?? '').length > 200_000) throw bad('Texte trop long (200 000 caractères maximum).');
    const type = oneOf('Type', String(input.type ?? ''), canonicalType, NOTE_TYPES);
    const automated = isAutomatedActor(actor);
    const statut = input.statut === undefined
      ? automated ? 'proposé' : 'brouillon'
      : oneOf('Statut', input.statut, canonicalStatut, STATUTS);
    if (statut === 'remplacé') throw bad('Une nouvelle note ne peut pas être « remplacé » : utilisez le remplacement d\'une note existante.');
    if (automated && statut !== 'brouillon' && statut !== 'proposé') {
      throw approval(`Une IA ne peut créer une note qu'en « brouillon » ou « proposé » (demandé : ${statut}). L'utilisateur la validera.`);
    }
    const importance = input.importance === undefined ? 'normale' : oneOf('Importance', input.importance, canonicalImportance, IMPORTANCES);
    const projet = input.projet === undefined || input.projet.trim() === '' ? undefined : stripWiki(input.projet);
    if (projet !== undefined && projet.length > 120) throw bad('Nom de projet trop long.');
    const sujet = input.sujet === undefined || input.sujet.trim() === '' ? undefined : fold(input.sujet);
    if (sujet !== undefined && sujet.length > 100) throw bad('Sujet trop long.');

    let notePath: string;
    try {
      notePath = normalizeNotePath(this.suggestPath({ title, type, projet, folder: input.folder }));
    } catch (error) {
      throw bad(`Emplacement invalide : ${(error as Error).message}`);
    }

    if (input.force) {
      if (!input.justification || input.justification.trim().length < 10) {
        throw bad('Pour créer malgré un doublon probable, expliquez pourquoi dans « justification » (10 caractères minimum).');
      }
    } else {
      const similar = await this.findSimilar({ title, body: input.body, type, projet });
      const atPath = await this.tracked.store.readIfExists(notePath);
      if (atPath && !similar.some((c) => c.path === notePath)) {
        const row = this.index.getNote(notePath);
        similar.unshift({
          path: notePath, title: row?.title ?? stem(notePath), type: row?.type ?? null, statut: row?.statut ?? null,
          projet: null, score: 1, reasons: ['même emplacement'], obsolete: false,
        });
      }
      const blocking = similar.filter((c) => !c.obsolete && c.score >= 0.75);
      if (blocking.length > 0) {
        return {
          status: 'duplicate',
          blocking,
          related: similar.filter((c) => !blocking.includes(c)),
          hint: `Une note proche existe déjà : mettez-la à jour (ajout daté) plutôt que d'en créer une seconde. Si c'est vraiment un sujet différent, recommencez avec force et une justification.`,
        };
      }
    }

    const id = `sb-${this.today().replace(/-/g, '')}-${randomBytes(3).toString('hex')}`;
    const body = (input.body ?? '').trim();
    const raw = body === '' ? `# ${title}\n` : `# ${title}\n\n${body}\n`;
    const content = patchFrontmatter(raw, {
      id, type, statut, importance, projet, sujet,
      tags: cleanTags(input.tags),
      aliases: input.aliases && input.aliases.length > 0 ? input.aliases.map((a) => a.trim()).filter(Boolean) : undefined,
      source: actor === 'user' ? 'utilisateur' : actor,
      créé: this.today(),
      modifié: this.today(),
    });
    const note = input.force ? `Doublon ignoré : ${input.justification!.trim()}` : ctx.note;
    let result;
    try {
      result = await this.tracked.create(notePath, content, { ...ctx, note: note ? trimNote(note) : undefined });
    } catch (error) {
      if (error instanceof SecondBrainError && error.code === 'ALREADY_EXISTS') {
        return {
          status: 'duplicate',
          blocking: [{ path: notePath, title, type, statut: null, projet: projet ?? null, score: 1, reasons: ['même emplacement'], obsolete: false }],
          related: [],
          hint: 'Une note existe déjà à cet emplacement : mettez-la à jour ou choisissez un autre titre.',
        };
      }
      throw error;
    }
    await this.index.idle();
    const warnings: string[] = [];
    if (type === 'décision' && sujet === undefined) {
      warnings.push('Cette décision n\'a pas de « sujet » : sans lui, une contradiction avec une autre décision n\'est repérée que si les titres se ressemblent.');
    }
    const { conflicts } = await this.conflicts({ path: notePath });
    return { status: 'created', path: notePath, id, statut, note: result.note as NoteFile, entry: result.entry, conflicts, warnings };
  }

  /* -- mise à jour ------------------------------------------------------- */

  /** Ajoute un paragraphe daté à la fin de la note. Sans effet si le même texte y figure déjà. */
  async appendToNote(rel: string, text: string, ctx: ChangeContext = {}): Promise<UpdateResult> {
    const addition = (text ?? '').trim();
    if (addition === '' || addition.length > 20_000) throw bad('Le texte à ajouter est obligatoire (20 000 caractères maximum).');
    const { note, statut } = await this.load(rel);
    this.assertMayModify(ctx, statut, 'Ajout refusé');
    const parsed = parseNote(note.content);
    const squash = (s: string): string => foldText(s).replace(/\s+/g, ' ');
    if (squash(parsed.body).includes(squash(addition))) return { status: 'unchanged', path: note.path, entry: null };
    const who = this.actorOf(ctx) === 'user' ? 'utilisateur' : this.actorOf(ctx);
    parsed.body = `${parsed.body.replace(/\s+$/, '')}\n\n## Mise à jour du ${this.today()} (${who})\n\n${addition}\n`;
    if (parsed.fm.has('modifié')) parsed.fm.set('modifié', this.today());
    return this.write(rel, serializeNote(parsed), note.hash, ctx);
  }

  /** Remplace le contenu d'une section (jusqu'au titre suivant de même niveau ou supérieur). */
  async replaceSection(rel: string, heading: string, text: string, ctx: ChangeContext = {}): Promise<UpdateResult> {
    const { note, statut } = await this.load(rel);
    this.assertMayModify(ctx, statut, 'Modification refusée');
    const parsed = parseNote(note.content);
    const lines = parsed.body.split('\n');
    const wanted = foldText(heading.replace(/^#+\s*/, ''));
    let fenced = false;
    let start = -1;
    let level = 0;
    let end = lines.length;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s{0,3}(```|~~~)/.test(lines[i])) fenced = !fenced;
      const m = !fenced ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i]) : null;
      if (!m) continue;
      if (start === -1) {
        if (foldText(m[2]) === wanted) {
          start = i;
          level = m[1].length;
        }
      } else if (m[1].length <= level) {
        end = i;
        break;
      }
    }
    if (start === -1) throw new SecondBrainError('NOT_FOUND', `Section introuvable : « ${heading} ».`);
    const replacement = (text ?? '').trim();
    parsed.body = [...lines.slice(0, start + 1), '', ...(replacement === '' ? [] : [replacement, '']), ...lines.slice(end)].join('\n');
    if (parsed.fm.has('modifié')) parsed.fm.set('modifié', this.today());
    return this.write(rel, serializeNote(parsed), note.hash, ctx);
  }

  /* -- cycle de vie ------------------------------------------------------ */

  async setStatus(rel: string, target: string, ctx: ChangeContext = {}, options: { reason?: string } = {}): Promise<UpdateResult> {
    const to = oneOf('Statut', target, canonicalStatut, STATUTS);
    if (to === 'remplacé') throw bad('Le statut « remplacé » s\'obtient en remplaçant la note par une autre (supersede).');
    const { note, props, statut: current } = await this.load(rel);
    if (current === to) return { status: 'unchanged', path: note.path, entry: null };
    const automated = isAutomatedActor(this.actorOf(ctx));
    if (automated && (to === 'validé' || to === 'obsolète' || isFinalStatut(current))) {
      throw approval(`Passage « ${current ?? 'sans statut'} » → « ${to} » : seul l'utilisateur peut valider une connaissance ou la déclarer obsolète.`);
    }
    if (current !== null && !(TRANSITIONS[current] ?? []).includes(to)) {
      throw bad(`Passage de « ${current} » à « ${to} » impossible. Possibles : ${(TRANSITIONS[current] ?? []).join(', ') || 'aucun'}.`);
    }
    const reason = options.reason?.trim();
    if (to === 'obsolète' && (!reason || reason.length < 3)) throw bad('Indiquez la raison de l\'obsolescence (« reason »).');

    const patch: Record<string, FmValue | undefined> = { statut: to };
    if (to === 'obsolète') {
      patch['obsolète_depuis'] = this.today();
      patch['obsolète_raison'] = reason;
    } else {
      patch['obsolète_depuis'] = undefined;
      patch['obsolète_raison'] = undefined;
    }
    if (current === 'remplacé') patch['remplacé_par'] = undefined;
    if (to === 'validé') patch.revue = this.today();
    if ('modifié' in props) patch['modifié'] = this.today();
    const summary = `Statut ${current ?? 'aucun'} → ${to}${reason ? ` : ${reason}` : ''}`;
    const result = await this.write(rel, patchFrontmatter(note.content, patch), note.hash, ctx, summary);
    if (to === 'validé') {
      await this.index.idle();
      return { ...result, conflicts: (await this.conflicts({ path: result.path })).conflicts };
    }
    return result;
  }

  validate(rel: string, ctx: ChangeContext = {}): Promise<UpdateResult> {
    return this.setStatus(rel, 'validé', ctx);
  }

  markObsolete(rel: string, reason: string, ctx: ChangeContext = {}): Promise<UpdateResult> {
    return this.setStatus(rel, 'obsolète', ctx, { reason });
  }

  /** Enregistre qu'une connaissance validée a été relue aujourd'hui. Réservé à l'utilisateur. */
  async markReviewed(rel: string, ctx: ChangeContext = {}): Promise<UpdateResult> {
    if (isAutomatedActor(this.actorOf(ctx))) throw approval('Seul l\'utilisateur peut déclarer une note relue.');
    const { note } = await this.load(rel);
    return this.write(rel, patchFrontmatter(note.content, { revue: this.today() }), note.hash, ctx, 'Note relue');
  }

  private linkTo(notePath: string): string {
    const name = stem(notePath);
    const resolved = this.index.resolveLink(name);
    const unique = resolved !== null && resolved.path === notePath && !resolved.ambiguous;
    return `[[${unique ? name : notePath.replace(/\.md$/i, '')}]]`;
  }

  /**
   * L'ancienne note passe à « remplacé » (avec `remplacé_par`), la nouvelle reçoit `remplace`.
   * Les deux modifications forment une session : `undoSession` les annule ensemble. Réservé à l'utilisateur.
   */
  async supersede(oldRel: string, newRel: string, ctx: ChangeContext = {}): Promise<SupersedeResult> {
    if (isAutomatedActor(this.actorOf(ctx))) {
      throw approval('Remplacer une connaissance est une décision de l\'utilisateur : proposez la nouvelle note, il validera le remplacement.');
    }
    const oldPath = normalizeNotePath(oldRel);
    const newPath = normalizeNotePath(newRel);
    if (oldPath === newPath) throw bad('Une note ne peut pas se remplacer elle-même.');
    const oldNote = await this.load(oldPath);
    const newNote = await this.load(newPath);
    if (oldNote.statut === 'remplacé') throw bad(`« ${oldPath} » est déjà remplacée.`);
    if (newNote.statut !== null && OBSOLETE_STATUTS.includes(newNote.statut)) {
      throw bad(`« ${newPath} » est ${newNote.statut} : on ne peut pas remplacer une note par une note obsolète.`);
    }
    if (asList(newNote.props['remplacé_par']).length > 0) throw bad(`« ${newPath} » est elle-même remplacée.`);

    const warnings: string[] = [];
    const oldType = typeof oldNote.props.type === 'string' ? canonicalType(oldNote.props.type) : null;
    const newType = typeof newNote.props.type === 'string' ? canonicalType(newNote.props.type) : null;
    if (oldType && newType && oldType !== newType) warnings.push(`Les types diffèrent (${oldType} → ${newType}).`);
    if (newNote.statut !== 'validé') warnings.push(`La nouvelle note n'est pas encore validée (statut : ${newNote.statut ?? 'aucun'}).`);

    const sessionId = ctx.sessionId ?? `remplacement-${randomBytes(3).toString('hex')}`;
    const sessionCtx: ChangeContext = { ...ctx, sessionId };
    const oldLink = this.linkTo(oldPath);
    const newLink = this.linkTo(newPath);
    const message = `Remplacement : ${stem(oldPath)} → ${stem(newPath)}`;

    const oldPatch: Record<string, FmValue | undefined> = {
      statut: 'remplacé',
      'remplacé_par': newLink,
      'obsolète_depuis': this.today(),
      'obsolète_raison': `Remplacée par ${newLink}`,
    };
    if ('modifié' in oldNote.props) oldPatch['modifié'] = this.today();
    const old = await this.write(oldPath, patchFrontmatter(oldNote.note.content, oldPatch), oldNote.note.hash, sessionCtx, message);

    const replaces = [...new Set([...asList(newNote.props.remplace), oldLink])];
    const newPatch: Record<string, FmValue | undefined> = { remplace: replaces };
    if ('modifié' in newNote.props) newPatch['modifié'] = this.today();
    try {
      const replacement = await this.write(newPath, patchFrontmatter(newNote.note.content, newPatch), newNote.note.hash, sessionCtx, message);
      return { sessionId, old, replacement, warnings };
    } catch (error) {
      if (old.entry) await this.tracked.undo(old.entry.id, sessionCtx).catch(() => undefined);
      throw error;
    }
  }

  /* -- contradictions ---------------------------------------------------- */

  /** Détecte les contradictions entre notes (voir `detectConflicts`). Ne modifie rien. */
  conflicts(options: { path?: string; projet?: string } = {}): Promise<ConflictReport> {
    return detectConflicts({ tracked: this.tracked, index: this.index }, options);
  }

  private requireHuman(ctx: ChangeContext, what: string): void {
    if (isAutomatedActor(this.actorOf(ctx))) throw approval(`${what} : décision de l'utilisateur.`);
  }

  /**
   * « Garder les deux » : les deux notes déclarent qu'elles coexistent (`coexiste_avec`) et ne sont plus signalées.
   * Exige une raison. Réservé à l'utilisateur ; les deux modifications forment une session annulable.
   */
  async keepBoth(pathA: string, pathB: string, reason: string, ctx: ChangeContext = {}): Promise<{ sessionId: string; a: UpdateResult; b: UpdateResult }> {
    this.requireHuman(ctx, 'Déclarer que deux notes coexistent');
    const why = (reason ?? '').trim();
    if (why.length < 10) throw bad('Expliquez pourquoi les deux notes coexistent (10 caractères minimum).');
    const a = normalizeNotePath(pathA);
    const b = normalizeNotePath(pathB);
    if (a === b) throw bad('Il faut deux notes différentes.');
    const noteA = await this.load(a);
    const noteB = await this.load(b);
    const sessionId = ctx.sessionId ?? `coexistence-${randomBytes(3).toString('hex')}`;
    const sessionCtx: ChangeContext = { ...ctx, sessionId };
    const message = `Coexistence acceptée : ${why}`;
    const patchFor = (own: { props: Record<string, FmValue> }, otherLink: string): Record<string, FmValue | undefined> => {
      const patch: Record<string, FmValue | undefined> = { coexiste_avec: [...new Set([...asList(own.props.coexiste_avec), otherLink])] };
      if ('modifié' in own.props) patch['modifié'] = this.today();
      return patch;
    };
    const first = await this.write(a, patchFrontmatter(noteA.note.content, patchFor(noteA, this.linkTo(b))), noteA.note.hash, sessionCtx, message);
    try {
      const second = await this.write(b, patchFrontmatter(noteB.note.content, patchFor(noteB, this.linkTo(a))), noteB.note.hash, sessionCtx, message);
      return { sessionId, a: first, b: second };
    } catch (error) {
      if (first.entry) await this.tracked.undo(first.entry.id, sessionCtx).catch(() => undefined);
      throw error;
    }
  }

  /** « Rejeter » : la note devient obsolète (jamais supprimée) avec la raison. Réservé à l'utilisateur. */
  reject(rel: string, reason: string, ctx: ChangeContext = {}): Promise<UpdateResult> {
    return this.setStatus(rel, 'obsolète', ctx, { reason: `Rejetée : ${(reason ?? '').trim()}` });
  }

  /** « La nouvelle remplace l'ancienne » : valide la nouvelle si besoin, puis remplace. Une session, annulable en une fois. */
  async replaceWithValidation(oldRel: string, newRel: string, ctx: ChangeContext = {}): Promise<SupersedeResult & { validated: boolean }> {
    this.requireHuman(ctx, 'Valider et remplacer une connaissance');
    const sessionId = ctx.sessionId ?? `remplacement-${randomBytes(3).toString('hex')}`;
    const sessionCtx: ChangeContext = { ...ctx, sessionId };
    const target = await this.load(newRel);
    let validated: UpdateResult | null = null;
    if (target.statut !== 'validé') validated = await this.setStatus(newRel, 'validé', sessionCtx);
    try {
      const result = await this.supersede(oldRel, newRel, sessionCtx);
      return { ...result, validated: validated?.status === 'updated' };
    } catch (error) {
      if (validated?.entry) await this.tracked.undo(validated.entry.id, sessionCtx).catch(() => undefined);
      throw error;
    }
  }

  /** Remplace, dans le texte d'une note (pas dans ses propriétés), les liens vers `fromRel` par des liens vers `toRel`. */
  async retargetLinks(sourceRel: string, fromRel: string, toRel: string, ctx: ChangeContext = {}): Promise<UpdateResult & { replaced: number }> {
    const from = normalizeNotePath(fromRel);
    const to = normalizeNotePath(toRel);
    if (from === to) throw bad('Les deux notes visées sont identiques.');
    await this.tracked.store.read(from);
    await this.tracked.store.read(to);
    await this.index.idle();
    const { note, statut } = await this.load(sourceRel);
    this.assertMayModify(ctx, statut, 'Changement de lien refusé');
    const parsed = parseNote(note.content);
    const target = this.linkTo(to).slice(2, -2);
    const { text, replaced } = rewriteWikilinks(parsed.body, (name) => (this.index.resolveLink(name)?.path === from ? target : null));
    if (replaced === 0) return { status: 'unchanged', path: note.path, entry: null, replaced: 0 };
    parsed.body = text;
    if (parsed.fm.has('modifié')) parsed.fm.set('modifié', this.today());
    const result = await this.write(note.path, serializeNote(parsed), note.hash, ctx, `Liens mis à jour : ${stem(from)} → ${stem(to)}`);
    return { ...result, replaced };
  }

  /* -- contrôle ---------------------------------------------------------- */

  /** Vérifie la cohérence du cycle de vie de tout le coffre. Ne modifie rien. */
  async lint(options: { reviewDays?: number; staleProposalDays?: number } = {}): Promise<LintReport> {
    await this.index.idle();
    const reviewMs = (options.reviewDays ?? 180) * 86_400_000;
    const staleMs = (options.staleProposalDays ?? 30) * 86_400_000;
    const now = this.clock();
    const notes = this.index.listNotes({ includeObsolete: true, limit: 100000 });
    const byPath = new Map(notes.map((n) => [n.path, n]));
    const issues: LintIssue[] = [];
    const push = (path: string, code: string, severity: LintSeverity, message: string, suggestion?: string): void => {
      issues.push({ path, code, severity, message, ...(suggestion ? { suggestion } : {}) });
    };

    const checkValue = (n: NoteSummary, key: string, canonical: (v: unknown) => string | null, allowed: readonly string[]): void => {
      const raw = n.props[key];
      if (raw === undefined || raw === null || Array.isArray(raw) || String(raw).trim() === '') return;
      const text = String(raw).trim();
      const canon = canonical(text);
      if (canon === null) push(n.path, `${key}-inconnu`, 'warning', `${key} « ${text} » n'est pas reconnu.`, `Valeurs possibles : ${allowed.join(', ')}`);
      else if (canon !== text) push(n.path, 'valeur-non-canonique', 'info', `${key} « ${text} » devrait s'écrire « ${canon} ».`, canon);
    };

    const ids = new Map<string, string[]>();
    for (const n of notes) {
      checkValue(n, 'type', canonicalType, NOTE_TYPES);
      checkValue(n, 'statut', canonicalStatut, STATUTS);
      checkValue(n, 'importance', canonicalImportance, IMPORTANCES);

      if (typeof n.props.id === 'string' && n.props.id !== '') ids.set(n.props.id, [...(ids.get(n.props.id) ?? []), n.path]);
      if (n.path.startsWith('04_Décisions/') && n.type !== null && n.type !== 'décision') {
        push(n.path, 'type-incohérent', 'warning', `Note rangée dans 04_Décisions mais de type « ${n.type} ».`);
      }

      const created = typeof n.props['créé'] === 'string' ? Date.parse(n.props['créé']) : Number.NaN;
      const since = Number.isNaN(created) ? n.mtimeMs : created;
      if (n.statut === 'proposé' && now - since > staleMs) {
        push(n.path, 'proposition-ancienne', 'warning', `Proposée depuis plus de ${Math.round(staleMs / 86_400_000)} jours : à valider ou à abandonner.`);
      }
      if (n.statut === 'validé') {
        const reviewed = typeof n.props.revue === 'string' ? Date.parse(n.props.revue) : Number.NaN;
        if (Number.isNaN(reviewed)) push(n.path, 'sans-revue', 'info', 'Note validée sans date de revue.');
        else if (now - reviewed > reviewMs) push(n.path, 'a-revoir', 'warning', `Dernière revue il y a plus de ${Math.round(reviewMs / 86_400_000)} jours.`);
      }

      const replacedBy = asList(n.props['remplacé_par']);
      if (n.statut === 'remplacé' && replacedBy.length === 0) {
        push(n.path, 'remplacant-manquant', 'error', 'Note « remplacé » sans `remplacé_par`.');
      }
      for (const link of replacedBy) {
        const target = this.index.resolveLink(stripWiki(link));
        const found = target ? byPath.get(target.path) : undefined;
        if (!found) push(n.path, 'lien-cassé', 'error', `\`remplacé_par\` pointe vers « ${link} », introuvable.`);
        else if (!asList(found.props.remplace).some((l) => this.index.resolveLink(stripWiki(l))?.path === n.path)) {
          push(n.path, 'remplacement-sans-retour', 'warning', `« ${found.path} » ne déclare pas qu'elle remplace cette note.`);
        }
      }
      for (const link of asList(n.props.remplace)) {
        const target = this.index.resolveLink(stripWiki(link));
        const found = target ? byPath.get(target.path) : undefined;
        if (!found) push(n.path, 'lien-cassé', 'error', `\`remplace\` pointe vers « ${link} », introuvable.`);
        else if (found.statut !== 'remplacé') push(n.path, 'remplacement-incomplet', 'warning', `« ${found.path} » devrait être « remplacé » (statut actuel : ${found.statut ?? 'aucun'}).`);
      }
    }
    for (const [id, paths] of ids) {
      if (paths.length > 1) for (const p of paths) push(p, 'id-en-double', 'error', `L'identifiant ${id} est partagé par ${paths.length} notes (copie ?).`);
    }

    issues.sort((a, b) => (a.path === b.path ? (a.code < b.code ? -1 : 1) : a.path < b.path ? -1 : 1));
    const counts: Record<LintSeverity, number> = { error: 0, warning: 0, info: 0 };
    for (const i of issues) counts[i.severity]++;
    return { notes: notes.length, issues, counts };
  }
}

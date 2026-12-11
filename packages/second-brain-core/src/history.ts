import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SecondBrainError } from './errors.ts';
import { hashContent, NoteStore } from './noteStore.ts';
import type { NoteFile } from './noteStore.ts';
import { INTERNAL_DIR, normalizeNotePath } from './paths.ts';
import { openVault } from './vault.ts';

export type ChangeAction = 'create' | 'update' | 'delete' | 'move';
const ACTIONS: readonly string[] = ['create', 'update', 'delete', 'move'];

export interface ChangeEntry {
  id: string;
  ts: string;
  /** Qui a agi : `user`, `ia:claude`, `ia:chatgpt`, `externe`, `systeme`… */
  actor: string;
  action: ChangeAction;
  /** Chemin de la note (destination pour un déplacement). */
  path: string;
  /** Source d'un déplacement. */
  fromPath?: string;
  beforeHash: string | null;
  afterHash: string | null;
  sessionId?: string;
  /** Identifiant de la modification que celle-ci annule. */
  undoes?: string;
  note?: string;
}

export interface ChangeView extends ChangeEntry {
  undone: boolean;
}

export interface ChangeContext {
  actor?: string;
  sessionId?: string;
  note?: string;
}

export interface ChangeResult {
  /** La note après l'opération (null après une suppression). */
  note: NoteFile | null;
  /** L'entrée de journal créée (null si rien n'a changé). */
  entry: ChangeEntry | null;
}

export interface SessionUndoResult {
  undone: string[];
  remaining: string[];
  failed: { id: string; code: string; message: string } | null;
}

const ID_RE = /^[A-Za-z0-9:_-]{1,80}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

/* ------------------------------------------------------------------ */
/* Versions : stockage par contenu                                     */
/* ------------------------------------------------------------------ */

export class VersionStore {
  private dir: string;

  constructor(objectsDir: string) {
    this.dir = objectsDir;
  }

  static isHash(value: unknown): value is string {
    return typeof value === 'string' && HASH_RE.test(value);
  }

  private fileFor(hash: string): string {
    if (!VersionStore.isHash(hash)) throw new SecondBrainError('INVALID_PATH', 'Identifiant de version invalide.');
    return path.join(this.dir, hash.slice(0, 2), hash);
  }

  async has(hash: string): Promise<boolean> {
    try {
      return (await fs.stat(this.fileFor(hash))).isFile();
    } catch (error) {
      if (error instanceof SecondBrainError) throw error;
      return false;
    }
  }

  async put(content: string): Promise<string> {
    const hash = hashContent(content);
    const file = this.fileFor(hash);
    if (await this.has(hash)) return hash;
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const handle = await fs.open(tmp, 'wx');
      try {
        await handle.writeFile(content, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmp, file);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw new SecondBrainError('IO_ERROR', `Sauvegarde de version impossible : ${(error as Error).message}`);
    }
    return hash;
  }

  async get(hash: string): Promise<string> {
    const file = this.fileFor(hash);
    let content: string;
    try {
      content = await fs.readFile(file, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') throw new SecondBrainError('NOT_FOUND', 'Version introuvable.');
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
    if (hashContent(content) !== hash) {
      throw new SecondBrainError('IO_ERROR', 'Version corrompue : son contenu ne correspond plus à son empreinte.');
    }
    return content;
  }
}

/* ------------------------------------------------------------------ */
/* Journal                                                             */
/* ------------------------------------------------------------------ */

function parseEntry(line: string): ChangeEntry | null {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  const hashOrNull = (v: unknown): boolean => v === null || VersionStore.isHash(v);
  if (typeof d.id !== 'string' || typeof d.ts !== 'string' || typeof d.actor !== 'string') return null;
  if (typeof d.action !== 'string' || !ACTIONS.includes(d.action)) return null;
  if (typeof d.path !== 'string' || !hashOrNull(d.beforeHash) || !hashOrNull(d.afterHash)) return null;
  return d as unknown as ChangeEntry;
}

export class ChangeLog {
  private file: string;

  constructor(file: string) {
    this.file = file;
  }

  async append(entry: ChangeEntry): Promise<void> {
    const handle = await fs.open(this.file, 'a+');
    try {
      const { size } = await handle.stat();
      let prefix = '';
      if (size > 0) {
        const last = Buffer.alloc(1);
        await handle.read(last, 0, 1, size - 1);
        if (last[0] !== 0x0a) prefix = '\n'; // ligne précédente tronquée : on ne la fusionne pas
      }
      await handle.write(prefix + JSON.stringify(entry) + '\n');
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /** Lit tout le journal. Les lignes illisibles (écriture interrompue) sont ignorées et comptées. */
  async readAll(): Promise<{ entries: ChangeEntry[]; skipped: number }> {
    let text: string;
    try {
      text = await fs.readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { entries: [], skipped: 0 };
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
    const entries: ChangeEntry[] = [];
    let skipped = 0;
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      const entry = parseEntry(line);
      if (entry) entries.push(entry);
      else skipped++;
    }
    return { entries, skipped };
  }
}

/** Une modification est « annulée » si une modification ultérieure l'annule et n'a pas été annulée elle-même. */
export function computeUndone(entries: ChangeEntry[]): Set<string> {
  const undoersOf = new Map<string, string[]>();
  for (const e of entries) {
    if (e.undoes) undoersOf.set(e.undoes, [...(undoersOf.get(e.undoes) ?? []), e.id]);
  }
  const undone = new Set<string>();
  for (let i = entries.length - 1; i >= 0; i--) {
    const id = entries[i].id;
    if ((undoersOf.get(id) ?? []).some((u) => !undone.has(u))) undone.add(id);
  }
  return undone;
}

/**
 * Dernier état connu de chaque note d'après le journal : empreinte, ou null si la note a été supprimée ou déplacée.
 * Une note absente de la table n'a jamais été touchée par le module.
 */
export function journalState(entries: ChangeEntry[]): Map<string, string | null> {
  const state = new Map<string, string | null>();
  for (const e of entries) {
    if (e.action === 'move' && e.fromPath) state.set(e.fromPath, null);
    state.set(e.path, e.afterHash);
  }
  return state;
}

/* ------------------------------------------------------------------ */
/* Coffre avec historique                                              */
/* ------------------------------------------------------------------ */

function cleanContext(ctx: ChangeContext): Required<Pick<ChangeContext, 'actor'>> & ChangeContext {
  const actor = ctx.actor ?? 'user';
  if (!ID_RE.test(actor)) throw new SecondBrainError('INVALID_PATH', 'Identifiant d\'acteur invalide.');
  if (ctx.sessionId !== undefined && !ID_RE.test(ctx.sessionId)) {
    throw new SecondBrainError('INVALID_PATH', 'Identifiant de session invalide.');
  }
  if (ctx.note !== undefined && ctx.note.length > 500) {
    throw new SecondBrainError('TOO_LARGE', 'Commentaire de modification trop long (500 caractères maximum).');
  }
  return { ...ctx, actor };
}

export class TrackedStore {
  readonly store: NoteStore;
  readonly versions: VersionStore;
  readonly log: ChangeLog;

  private listeners = new Set<(entry: ChangeEntry) => void>();
  private bulkHooks = new Set<() => Promise<void>>();

  private constructor(store: NoteStore) {
    this.store = store;
    const internal = path.join(store.root, INTERNAL_DIR);
    this.versions = new VersionStore(path.join(internal, 'history', 'objects'));
    this.log = new ChangeLog(path.join(internal, 'audit.log'));
  }

  /** Ouvre un coffre déjà initialisé (étape 2). */
  static async open(rootDir: string): Promise<TrackedStore> {
    const { store } = await openVault(rootDir);
    return new TrackedStore(store);
  }

  private async record(
    fields: Pick<ChangeEntry, 'action' | 'path' | 'beforeHash' | 'afterHash'> & { fromPath?: string; undoes?: string },
    ctx: ChangeContext,
  ): Promise<ChangeEntry> {
    const c = cleanContext(ctx);
    const entry: ChangeEntry = {
      id: `chg_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`,
      ts: new Date().toISOString(),
      actor: c.actor,
      action: fields.action,
      path: fields.path,
      ...(fields.fromPath ? { fromPath: fields.fromPath } : {}),
      beforeHash: fields.beforeHash,
      afterHash: fields.afterHash,
      ...(c.sessionId ? { sessionId: c.sessionId } : {}),
      ...(fields.undoes ? { undoes: fields.undoes } : {}),
      ...(c.note ? { note: c.note } : {}),
    };
    try {
      await this.log.append(entry);
    } catch (error) {
      throw new SecondBrainError(
        'IO_ERROR',
        `La modification a été effectuée mais n'a pas pu être journalisée : ${(error as Error).message}`,
      );
    }
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // un écouteur défaillant ne doit jamais faire échouer une écriture déjà faite
      }
    }
    return entry;
  }

  /**
   * Enregistre une fonction exécutée AVANT toute opération groupée (annulation de plusieurs modifications).
   * Si elle échoue, l'opération groupée est abandonnée sans rien modifier. Sert aux sauvegardes préalables.
   */
  onBeforeBulk(hook: () => Promise<void>): () => void {
    this.bulkHooks.add(hook);
    return () => {
      this.bulkHooks.delete(hook);
    };
  }

  /** Appelle `listener` après chaque modification journalisée. Renvoie la fonction qui désabonne. */
  onChange(listener: (entry: ChangeEntry) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Journalise une modification faite hors du module (Obsidian, éditeur de texte…).
   * `content` est le nouveau contenu (null après une suppression) : il est conservé comme version.
   */
  async recordExternal(
    fields: Pick<ChangeEntry, 'action' | 'path' | 'beforeHash' | 'afterHash'> & { fromPath?: string },
    content: string | null,
    ctx: ChangeContext = {},
  ): Promise<ChangeEntry> {
    if (content !== null) await this.versions.put(content);
    return this.record(fields, { ...ctx, actor: ctx.actor ?? 'externe' });
  }

  /* -- opérations de base ------------------------------------------ */

  private async doCreate(rel: string, content: string, ctx: ChangeContext, undoes?: string): Promise<ChangeResult> {
    cleanContext(ctx);
    await this.versions.put(content);
    const note = await this.store.write(rel, content, { createOnly: true });
    const entry = await this.record({ action: 'create', path: note.path, beforeHash: null, afterHash: note.hash, undoes }, ctx);
    return { note, entry };
  }

  private async doUpdate(
    rel: string, content: string, expectedHash: string, ctx: ChangeContext, undoes?: string,
  ): Promise<ChangeResult> {
    cleanContext(ctx);
    const current = await this.store.read(rel);
    if (current.hash !== expectedHash) {
      throw new SecondBrainError('CONFLICT', `La note a été modifiée entre-temps : ${current.path}`);
    }
    if (content === current.content) return { note: current, entry: null };
    await this.versions.put(current.content);
    await this.versions.put(content);
    const note = await this.store.write(rel, content, { expectedHash });
    const entry = await this.record(
      { action: 'update', path: note.path, beforeHash: current.hash, afterHash: note.hash, undoes }, ctx,
    );
    return { note, entry };
  }

  private async doRemove(rel: string, expectedHash: string, ctx: ChangeContext, undoes?: string): Promise<ChangeResult> {
    cleanContext(ctx);
    const current = await this.store.read(rel);
    if (current.hash !== expectedHash) {
      throw new SecondBrainError('CONFLICT', `La note a été modifiée entre-temps : ${current.path}`);
    }
    await this.versions.put(current.content);
    await this.store.delete(rel, { expectedHash });
    const entry = await this.record({ action: 'delete', path: current.path, beforeHash: current.hash, afterHash: null, undoes }, ctx);
    return { note: null, entry };
  }

  private async doMove(from: string, to: string, ctx: ChangeContext, undoes?: string): Promise<ChangeResult> {
    cleanContext(ctx);
    const current = await this.store.read(from);
    await this.versions.put(current.content);
    const note = await this.store.move(from, to);
    const entry = await this.record(
      { action: 'move', path: note.path, fromPath: current.path, beforeHash: current.hash, afterHash: note.hash, undoes }, ctx,
    );
    return { note, entry };
  }

  /* -- API publique ------------------------------------------------- */

  create(rel: string, content: string, ctx: ChangeContext = {}): Promise<ChangeResult> {
    return this.doCreate(rel, content, ctx);
  }

  update(rel: string, content: string, expectedHash: string, ctx: ChangeContext = {}): Promise<ChangeResult> {
    return this.doUpdate(rel, content, expectedHash, ctx);
  }

  remove(rel: string, expectedHash: string, ctx: ChangeContext = {}): Promise<ChangeResult> {
    return this.doRemove(rel, expectedHash, ctx);
  }

  move(from: string, to: string, ctx: ChangeContext = {}): Promise<ChangeResult> {
    return this.doMove(from, to, ctx);
  }

  async getVersion(hash: string): Promise<string> {
    return this.versions.get(hash);
  }

  /** Remet une ancienne version d'une note (la note est recréée si elle a été supprimée). */
  async restoreVersion(rel: string, hash: string, ctx: ChangeContext = {}): Promise<ChangeResult> {
    const content = await this.versions.get(hash);
    const current = await this.store.readIfExists(rel);
    if (!current) return this.doCreate(rel, content, ctx);
    return this.doUpdate(rel, content, current.hash, ctx);
  }

  /** Annule une modification. Refuse si la note a changé depuis, sauf `force` (décision explicite de l'utilisateur). */
  async undo(changeId: string, ctx: ChangeContext = {}, options: { force?: boolean } = {}): Promise<ChangeResult> {
    cleanContext(ctx);
    const { entries } = await this.log.readAll();
    const target = entries.find((e) => e.id === changeId);
    if (!target) throw new SecondBrainError('NOT_FOUND', 'Modification introuvable dans le journal.');
    if (computeUndone(entries).has(target.id)) {
      throw new SecondBrainError('CONFLICT', 'Cette modification est déjà annulée.');
    }
    const force = options.force === true;
    const changed = (): SecondBrainError =>
      new SecondBrainError('CONFLICT', `La note « ${target.path} » a été modifiée depuis : annulation refusée (utilisez force pour écraser).`);

    switch (target.action) {
      case 'create': {
        const current = await this.store.readIfExists(target.path);
        if (!current) throw new SecondBrainError('CONFLICT', `La note « ${target.path} » n'existe plus.`);
        if (current.hash !== target.afterHash && !force) throw changed();
        return this.doRemove(target.path, current.hash, ctx, target.id);
      }
      case 'update': {
        const current = await this.store.readIfExists(target.path);
        if (!current) throw new SecondBrainError('CONFLICT', `La note « ${target.path} » n'existe plus.`);
        if (current.hash !== target.afterHash && !force) throw changed();
        const before = await this.versions.get(target.beforeHash as string);
        return this.doUpdate(target.path, before, current.hash, ctx, target.id);
      }
      case 'delete': {
        if (await this.store.exists(target.path)) {
          throw new SecondBrainError('CONFLICT', `Une note existe déjà à l'emplacement « ${target.path} ».`);
        }
        const before = await this.versions.get(target.beforeHash as string);
        return this.doCreate(target.path, before, ctx, target.id);
      }
      case 'move': {
        const from = target.fromPath as string;
        if (await this.store.exists(from)) {
          throw new SecondBrainError('CONFLICT', `Une note existe déjà à l'emplacement d'origine « ${from} ».`);
        }
        return this.doMove(target.path, from, ctx, target.id);
      }
    }
  }

  /** Annule toutes les modifications d'une session, de la plus récente à la plus ancienne. S'arrête au premier échec. */
  async undoSession(sessionId: string, ctx: ChangeContext = {}, options: { force?: boolean } = {}): Promise<SessionUndoResult> {
    cleanContext({ ...ctx, sessionId });
    const { entries } = await this.log.readAll();
    const undone = computeUndone(entries);
    const todo = entries
      .filter((e) => e.sessionId === sessionId && !e.undoes && !undone.has(e.id))
      .reverse()
      .map((e) => e.id);

    if (todo.length > 1) {
      for (const hook of this.bulkHooks) {
        try {
          await hook();
        } catch (error) {
          throw new SecondBrainError(
            'IO_ERROR',
            `Opération groupée abandonnée, rien n'a été modifié : la sauvegarde préalable a échoué (${(error as Error).message}).`,
          );
        }
      }
    }

    const done: string[] = [];
    for (let i = 0; i < todo.length; i++) {
      try {
        await this.undo(todo[i], ctx, options);
        done.push(todo[i]);
      } catch (error) {
        if (!(error instanceof SecondBrainError)) throw error;
        return { undone: done, remaining: todo.slice(i + 1), failed: { id: todo[i], code: error.code, message: error.message } };
      }
    }
    return { undone: done, remaining: [], failed: null };
  }

  /** Modifications récentes (les plus récentes d'abord), avec leur état « annulée ». */
  async changes(
    filter: { path?: string; actor?: string; sessionId?: string; since?: string; limit?: number } = {},
  ): Promise<{ changes: ChangeView[]; skippedLines: number }> {
    const { entries, skipped } = await this.log.readAll();
    const undone = computeUndone(entries);
    const rel = filter.path === undefined ? undefined : normalizeNotePath(filter.path);
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 500);
    const result = entries
      .filter((e) => (rel === undefined ? true : e.path === rel || e.fromPath === rel))
      .filter((e) => (filter.actor === undefined ? true : e.actor === filter.actor))
      .filter((e) => (filter.sessionId === undefined ? true : e.sessionId === filter.sessionId))
      .filter((e) => (filter.since === undefined ? true : e.ts >= filter.since))
      .reverse()
      .slice(0, limit)
      .map((e) => ({ ...e, undone: undone.has(e.id) }));
    return { changes: result, skippedLines: skipped };
  }
}

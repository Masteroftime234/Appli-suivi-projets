import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SecondBrainError } from './errors.ts';
import type { FmValue } from './frontmatter.ts';
import { journalState } from './history.ts';
import type { ChangeEntry, TrackedStore } from './history.ts';
import { baseOfKey, normalizeKey, parseForIndex } from './links.ts';
import type { NoteFile } from './noteStore.ts';
import { INTERNAL_DIR, normalizeNotePath, normalizeRelPath } from './paths.ts';
import { canonicalStatut, canonicalType, foldText, lifecycleOf, stripWiki } from './vocab.ts';

export const INDEX_FILE = 'index.sqlite';
/** À incrémenter quand la structure de l'index change : l'index est alors reconstruit automatiquement. */
export const INDEX_SCHEMA_VERSION = 2;

const SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE notes (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  base TEXT NOT NULL,
  pathkey TEXT NOT NULL,
  title TEXT NOT NULL,
  hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  props TEXT NOT NULL,
  indexed_at TEXT NOT NULL,
  type TEXT,
  statut TEXT,
  projet TEXT,
  importance TEXT
);
CREATE INDEX notes_base ON notes(base);
CREATE INDEX notes_statut ON notes(statut);
CREATE INDEX notes_projet ON notes(projet);
CREATE TABLE aliases (note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE, alias TEXT NOT NULL);
CREATE INDEX aliases_note ON aliases(note_id);
CREATE TABLE tags (note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE, tag TEXT NOT NULL);
CREATE INDEX tags_tag ON tags(tag);
CREATE INDEX tags_note ON tags(note_id);
CREATE TABLE links (
  src_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  target_base TEXT NOT NULL,
  raw TEXT NOT NULL,
  alias TEXT,
  section TEXT,
  embed INTEGER NOT NULL,
  line INTEGER NOT NULL
);
CREATE INDEX links_base ON links(target_base);
CREATE INDEX links_src ON links(src_id);
CREATE VIRTUAL TABLE notes_fts USING fts5(title, aliases, tags, body, tokenize = 'unicode61 remove_diacritics 2');
`;

/* ------------------------------------------------------------------ */
/* Types publics                                                       */
/* ------------------------------------------------------------------ */

export interface SyncOptions {
  /** Relit et recalcule l'empreinte de toutes les notes, même si taille et date n'ont pas changé. */
  deep?: boolean;
  /** Journalise les modifications faites hors du module (acteur `externe`). Vrai par défaut ; jamais à la première indexation. */
  journalExternal?: boolean;
  /** Conserve le contenu indexé comme version, pour pouvoir annuler plus tard une modification externe. Vrai par défaut. */
  keepVersions?: boolean;
}

export interface SyncReport {
  /** Vrai pour la toute première indexation : elle sert d'état de référence et n'écrit rien dans le journal. */
  baseline: boolean;
  added: number;
  updated: number;
  removed: number;
  moved: number;
  unchanged: number;
  /** Nombre d'entrées ajoutées au journal pour des modifications externes. */
  journaled: number;
  /** Notes modifiées pendant l'indexation : reportées à la prochaine synchronisation. */
  deferred: number;
  errors: { path: string; message: string }[];
  durationMs: number;
}

export interface SearchOptions {
  limit?: number;
  /** Dossier à explorer (ex. `01_Projets`). */
  folder?: string;
  /** Tag (sans `#`). Inclut les sous-tags : `projet` trouve aussi `projet/alpha`. */
  tag?: string;
  /** Le dernier mot est cherché comme début de mot (recherche pendant la frappe). Vrai par défaut. */
  prefix?: boolean;
  /** Type de connaissance (`décision`, `bug`…). Les écritures sans accent (`decision`) sont reconnues. */
  type?: string;
  /** Statut exact (`validé`, `proposé`…). Demander `obsolète` ou `remplacé` les inclut. */
  statut?: string;
  /** Projet (propriété `projet`). */
  projet?: string;
  /** Inclut les notes `obsolète` et `remplacé`, exclues par défaut. */
  includeObsolete?: boolean;
}

export interface ListOptions {
  folder?: string;
  tag?: string;
  type?: string;
  statut?: string;
  projet?: string;
  includeObsolete?: boolean;
  limit?: number;
}

export interface NoteSummary {
  path: string;
  title: string;
  type: string | null;
  statut: string | null;
  /** Nom du projet tel qu'écrit dans la note. */
  projet: string | null;
  importance: string | null;
  tags: string[];
  props: Record<string, FmValue>;
  mtimeMs: number;
}

export interface SearchHit {
  path: string;
  title: string;
  /** Plus grand = plus pertinent. */
  score: number;
  /** Extrait ; les mots trouvés sont entourés de « ». */
  snippet: string;
  tags: string[];
  type: string | null;
  statut: string | null;
}

export interface LinkInfo {
  raw: string;
  alias: string | null;
  section: string | null;
  embed: boolean;
  line: number;
  /** Note visée, ou null si le lien ne mène à aucune note. */
  target: string | null;
  /** Plusieurs notes portent ce nom : la plus proche de la racine est choisie. */
  ambiguous: boolean;
}

export interface BacklinkInfo {
  path: string;
  title: string;
  raw: string;
  alias: string | null;
  section: string | null;
  embed: boolean;
  line: number;
}

export interface IndexedNote {
  path: string;
  title: string;
  hash: string;
  size: number;
  mtimeMs: number;
  props: Record<string, FmValue>;
  aliases: string[];
  tags: string[];
  type: string | null;
  statut: string | null;
  projet: string | null;
  importance: string | null;
}

export interface IndexStats {
  notes: number;
  links: number;
  tags: number;
  lastSync: string | null;
  baselineDone: boolean;
  lastError: string | null;
  schemaVersion: number;
}

/* ------------------------------------------------------------------ */
/* Requête plein texte                                                 */
/* ------------------------------------------------------------------ */

const TOKEN_RE = /[\p{L}\p{N}\p{M}]+/gu;

/**
 * Transforme ce que tape l'utilisateur en requête FTS5 sûre : tout est mis entre guillemets,
 * donc aucun opérateur FTS ne peut être injecté. Les mots sont reliés par ET ; `"deux mots"` cherche l'expression.
 * Renvoie null si la saisie ne contient aucun mot.
 */
export function buildFtsQuery(input: string, prefix = true): string | null {
  const groups: { tokens: string[]; phrase: boolean }[] = [];
  const re = /"([^"]*)"|([^\s"]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const tokens = (m[1] ?? m[2]).match(TOKEN_RE) ?? [];
    if (tokens.length > 0) groups.push({ tokens, phrase: m[1] !== undefined });
  }
  if (groups.length === 0) return null;
  const parts = groups.map((g, i) => {
    const q = `"${g.tokens.join(' ')}"`;
    const last = i === groups.length - 1;
    return prefix && last && !g.phrase ? `${q} *` : q;
  });
  return parts.join(' ');
}

/* ------------------------------------------------------------------ */
/* Index                                                               */
/* ------------------------------------------------------------------ */

interface NoteRow {
  id: number;
  path: string;
  base: string;
  pathkey: string;
  title: string;
  hash: string;
  size: number;
  mtime_ms: number;
  props: string;
  type: string | null;
  statut: string | null;
  projet: string | null;
  importance: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cleanDbFiles(file: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + suffix, { force: true });
}

export class VaultIndex {
  readonly tracked: TrackedStore;
  private db: DatabaseSync;
  private file: string;
  private keepVersionsDefault: boolean;
  private queue: Promise<unknown> = Promise.resolve();
  private detach: (() => void) | null = null;
  private lastError: string | null = null;
  private closed = false;

  private constructor(tracked: TrackedStore, db: DatabaseSync, file: string, keepVersions: boolean) {
    this.tracked = tracked;
    this.db = db;
    this.file = file;
    this.keepVersionsDefault = keepVersions;
  }

  /**
   * Ouvre (ou crée) l'index du coffre. Un index illisible ou d'une ancienne version est supprimé puis recréé :
   * il ne contient rien d'irremplaçable. Appelez ensuite `sync()` pour l'alimenter.
   */
  static async open(tracked: TrackedStore, options: { attach?: boolean; keepVersions?: boolean } = {}): Promise<VaultIndex> {
    const file = path.join(tracked.store.root, INTERNAL_DIR, INDEX_FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = VaultIndex.openDatabase(file);
    const index = new VaultIndex(tracked, db, file, options.keepVersions !== false);
    if (options.attach !== false) index.attach();
    return index;
  }

  private static openDatabase(file: string): DatabaseSync {
    const attempt = (): DatabaseSync => {
      const db = new DatabaseSync(file);
      try {
        db.exec('PRAGMA busy_timeout = 5000');
        db.exec('PRAGMA journal_mode = WAL');
        db.exec('PRAGMA foreign_keys = ON');
        let version: string | null = null;
        const hasMeta = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
        if (hasMeta) {
          const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
          version = row?.value ?? null;
        }
        if (version === String(INDEX_SCHEMA_VERSION)) return db;
        if (hasMeta || db.prepare("SELECT 1 AS x FROM sqlite_master LIMIT 1").get()) {
          throw new Error('schéma obsolète');
        }
        db.exec(SCHEMA);
        db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?)").run(String(INDEX_SCHEMA_VERSION));
        return db;
      } catch (error) {
        try {
          db.close();
        } catch {
          // déjà fermée
        }
        throw error;
      }
    };
    try {
      return attempt();
    } catch {
      cleanDbFiles(file);
      return attempt();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.detach?.();
    this.detach = null;
    this.db.close();
  }

  /** Suit les modifications faites par le module (TrackedStore) pour garder l'index à jour sans relancer `sync()`. */
  attach(): void {
    if (this.detach) return;
    this.detach = this.tracked.onChange((entry) => {
      this.enqueue(() => this.applyEntry(entry)).catch((error) => {
        this.lastError = errorMessage(error);
      });
    });
  }

  /** Attend la fin des mises à jour en cours. */
  async idle(): Promise<void> {
    await this.queue;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /* -- métadonnées --------------------------------------------------- */

  private getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  private tx(fn: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // la transaction est déjà terminée
      }
      throw error;
    }
  }

  /* -- écriture dans l'index ----------------------------------------- */

  private removeRow(notePath: string): boolean {
    const row = this.db.prepare('SELECT id FROM notes WHERE path = ?').get(notePath) as { id: number } | undefined;
    if (!row) return false;
    this.db.prepare('DELETE FROM notes_fts WHERE rowid = ?').run(row.id);
    this.db.prepare('DELETE FROM notes WHERE id = ?').run(row.id); // liens, tags et alias partent en cascade
    return true;
  }

  private upsertRow(file: NoteFile): void {
    const parsed = parseForIndex(file.path, file.content);
    const life = lifecycleOf(parsed.props);
    this.removeRow(file.path);
    const pathkey = normalizeKey(file.path);
    const res = this.db
      .prepare(
        'INSERT INTO notes(path, base, pathkey, title, hash, size, mtime_ms, props, indexed_at, type, statut, projet, importance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        file.path, baseOfKey(pathkey), pathkey, parsed.title, file.hash, file.size, file.mtimeMs,
        JSON.stringify(parsed.props), new Date().toISOString(), life.type, life.statut, life.projet, life.importance,
      );
    const id = Number(res.lastInsertRowid);

    const insAlias = this.db.prepare('INSERT INTO aliases(note_id, alias) VALUES (?, ?)');
    for (const alias of parsed.aliases) insAlias.run(id, alias);
    const insTag = this.db.prepare('INSERT INTO tags(note_id, tag) VALUES (?, ?)');
    for (const tag of parsed.tags) insTag.run(id, tag);
    const insLink = this.db.prepare(
      'INSERT INTO links(src_id, target_key, target_base, raw, alias, section, embed, line) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const l of parsed.links) insLink.run(id, l.key, l.base, l.raw, l.alias, l.section, l.embed ? 1 : 0, l.line);
    this.db
      .prepare('INSERT INTO notes_fts(rowid, title, aliases, tags, body) VALUES (?, ?, ?, ?, ?)')
      .run(id, parsed.title, parsed.aliases.join(' '), parsed.tags.join(' '), parsed.body);
  }

  private async applyEntry(entry: ChangeEntry): Promise<void> {
    const reindex = async (p: string): Promise<void> => {
      const file = await this.tracked.store.readIfExists(p);
      this.tx(() => {
        if (file) this.upsertRow(file);
        else this.removeRow(p);
      });
    };
    if (entry.action === 'delete') {
      this.tx(() => void this.removeRow(entry.path));
    } else if (entry.action === 'move') {
      if (entry.fromPath) this.tx(() => void this.removeRow(entry.fromPath as string));
      await reindex(entry.path);
    } else {
      await reindex(entry.path);
    }
  }

  /* -- synchronisation avec le disque -------------------------------- */

  /**
   * Met l'index en accord avec les fichiers. Détecte ce qui a été ajouté, modifié, supprimé ou déplacé hors du module
   * (Obsidian, éditeur de texte…) et le journalise avec l'acteur `externe`, sauf à la toute première indexation.
   */
  sync(options: SyncOptions = {}): Promise<SyncReport> {
    return this.enqueue(() => this.doSync(options));
  }

  /** Supprime l'index et le reconstruit depuis les fichiers (rien n'est journalisé). */
  rebuild(options: Pick<SyncOptions, 'keepVersions'> = {}): Promise<SyncReport> {
    return this.enqueue(async () => {
      this.db.close();
      cleanDbFiles(this.file);
      this.db = VaultIndex.openDatabase(this.file);
      this.lastError = null;
      return this.doSync({ ...options, deep: true });
    });
  }

  private async doSync(options: SyncOptions): Promise<SyncReport> {
    const started = Date.now();
    const store = this.tracked.store;
    const keepVersions = options.keepVersions ?? this.keepVersionsDefault;
    const baseline = this.getMeta('baseline_done') !== '1';
    const journalOn = !baseline && options.journalExternal !== false;
    const report: SyncReport = {
      baseline, added: 0, updated: 0, removed: 0, moved: 0, unchanged: 0, journaled: 0, deferred: 0, errors: [], durationMs: 0,
    };

    const known = new Map<string, NoteRow>();
    for (const row of this.db.prepare('SELECT id, path, base, pathkey, title, hash, size, mtime_ms, props FROM notes').all() as unknown as NoteRow[]) {
      known.set(row.path, row);
    }

    // 1. Parcours du disque : on ne relit que ce dont la taille ou la date a changé.
    const onDisk = new Set<string>();
    const touch: { path: string; size: number; mtimeMs: number }[] = [];
    const changed: { file: NoteFile; row: NoteRow | null }[] = [];
    for (const listed of await store.list()) {
      const rel = listed.normalize('NFC');
      onDisk.add(rel);
      const row = known.get(rel) ?? null;
      try {
        if (row && !options.deep) {
          const st = await fsp.stat(path.join(store.root, ...rel.split('/')));
          if (st.size === row.size && st.mtimeMs === row.mtime_ms) {
            report.unchanged++;
            continue;
          }
        }
        const file = await store.read(rel);
        if (row && file.hash === row.hash) {
          touch.push({ path: row.path, size: file.size, mtimeMs: file.mtimeMs });
          report.unchanged++;
        } else {
          changed.push({ file, row });
        }
      } catch (error) {
        report.errors.push({ path: rel, message: errorMessage(error) });
      }
    }
    const missing = [...known.values()].filter((row) => !onDisk.has(row.path));

    // 2. Déplacements : une note disparue et une note apparue avec le même contenu (un seul candidat de chaque côté).
    const addedByHash = new Map<string, typeof changed>();
    for (const c of changed) if (!c.row) addedByHash.set(c.file.hash, [...(addedByHash.get(c.file.hash) ?? []), c]);
    const missingByHash = new Map<string, NoteRow[]>();
    for (const row of missing) missingByHash.set(row.hash, [...(missingByHash.get(row.hash) ?? []), row]);
    const moves: { from: NoteRow; to: NoteFile }[] = [];
    const movedFrom = new Set<string>();
    const movedTo = new Set<string>();
    for (const [hash, adds] of addedByHash) {
      const gone = missingByHash.get(hash);
      if (adds.length === 1 && gone && gone.length === 1) {
        moves.push({ from: gone[0], to: adds[0].file });
        movedFrom.add(gone[0].path);
        movedTo.add(adds[0].file.path);
      }
    }

    // 3. Journal des modifications externes.
    const deferred = new Set<string>();
    if (journalOn) {
      const { entries } = await this.tracked.log.readAll();
      const state = journalState(entries);
      const stillSame = async (p: string, hash: string): Promise<boolean> => (await store.readIfExists(p))?.hash === hash;
      const note = 'Détectée à l\'indexation (modification faite hors du module).';

      for (const mv of moves) {
        if (state.get(mv.from.path) === null && state.get(mv.to.path) === mv.to.hash) continue; // déjà journalisé
        if (!(await stillSame(mv.to.path, mv.to.hash))) {
          deferred.add(mv.to.path);
          continue;
        }
        await this.tracked.recordExternal(
          { action: 'move', path: mv.to.path, fromPath: mv.from.path, beforeHash: mv.from.hash, afterHash: mv.to.hash }, mv.to.content, { note },
        );
        report.journaled++;
      }
      for (const c of changed) {
        if (movedTo.has(c.file.path)) continue;
        if (state.get(c.file.path) === c.file.hash) continue; // fait par le module
        if (!(await stillSame(c.file.path, c.file.hash))) {
          deferred.add(c.file.path);
          continue;
        }
        await this.tracked.recordExternal(
          { action: c.row ? 'update' : 'create', path: c.file.path, beforeHash: c.row ? c.row.hash : null, afterHash: c.file.hash }, c.file.content, { note },
        );
        report.journaled++;
      }
      for (const row of missing) {
        if (movedFrom.has(row.path)) continue;
        if (state.get(row.path) === null) continue; // supprimée ou déplacée par le module
        if (await store.exists(row.path)) {
          deferred.add(row.path);
          continue;
        }
        await this.tracked.recordExternal({ action: 'delete', path: row.path, beforeHash: row.hash, afterHash: null }, null, { note });
        report.journaled++;
      }
    }

    // 4. Contenus conservés comme versions (permet d'annuler plus tard une modification externe).
    if (keepVersions) {
      for (const c of changed) await this.tracked.versions.put(c.file.content);
    }

    // 5. Mise à jour de l'index, en une seule transaction.
    this.tx(() => {
      const setStat = this.db.prepare('UPDATE notes SET size = ?, mtime_ms = ? WHERE path = ?');
      for (const t of touch) setStat.run(t.size, t.mtimeMs, t.path);
      for (const row of missing) {
        if (deferred.has(row.path)) continue;
        this.removeRow(row.path);
        if (!movedFrom.has(row.path)) report.removed++;
      }
      for (const c of changed) {
        if (deferred.has(c.file.path)) continue;
        this.upsertRow(c.file);
        if (movedTo.has(c.file.path)) report.moved++;
        else if (c.row) report.updated++;
        else report.added++;
      }
      this.setMeta('baseline_done', '1');
      this.setMeta('last_sync', new Date().toISOString());
    });
    report.deferred = deferred.size;
    report.durationMs = Date.now() - started;
    this.lastError = null;
    return report;
  }

  /* -- lecture : notes, recherche ------------------------------------ */

  private rowOf(notePath: string): NoteRow | null {
    const row = this.db.prepare('SELECT id, path, base, pathkey, title, hash, size, mtime_ms, props, type, statut, projet, importance FROM notes WHERE path = ?').get(notePath);
    return (row as unknown as NoteRow | undefined) ?? null;
  }

  getNote(rel: string): IndexedNote | null {
    const row = this.rowOf(normalizeNotePath(rel));
    if (!row) return null;
    const aliases = this.db.prepare('SELECT alias FROM aliases WHERE note_id = ? ORDER BY alias').all(row.id) as unknown as { alias: string }[];
    const tags = this.db.prepare('SELECT tag FROM tags WHERE note_id = ? ORDER BY tag').all(row.id) as unknown as { tag: string }[];
    let props: Record<string, FmValue> = {};
    try {
      props = JSON.parse(row.props) as Record<string, FmValue>;
    } catch {
      props = {};
    }
    return {
      path: row.path, title: row.title, hash: row.hash, size: row.size, mtimeMs: row.mtime_ms, props,
      aliases: aliases.map((a) => a.alias), tags: tags.map((t) => t.tag),
      type: row.type, statut: row.statut, projet: row.projet, importance: row.importance,
    };
  }

  /** Recherche plein texte (insensible aux accents et à la casse), triée par pertinence. Le titre, les alias et les tags pèsent plus que le texte. */
  search(query: string, options: SearchOptions = {}): SearchHit[] {
    const fts = buildFtsQuery(query, options.prefix !== false);
    if (!fts) return [];
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 20), 1), 100);
    const where: string[] = ['notes_fts MATCH ?'];
    const params: (string | number)[] = [fts];
    if (options.folder !== undefined) {
      const folder = normalizeRelPath(options.folder) + '/';
      where.push('substr(n.path, 1, ?) = ?');
      params.push(folder.length, folder);
    }
    if (options.tag !== undefined) {
      const tag = options.tag.normalize('NFC').replace(/^#/, '').toLowerCase();
      where.push('EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id AND (t.tag = ? OR substr(t.tag, 1, ?) = ?))');
      params.push(tag, tag.length + 1, tag + '/');
    }
    this.lifecycleFilters(options, where, params);
    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT n.id AS id, n.path AS path, n.title AS title, n.type AS type, n.statut AS statut,
                bm25(notes_fts, 10.0, 5.0, 4.0, 1.0) AS rank,
                snippet(notes_fts, -1, '«', '»', '…', 14) AS snip
         FROM notes_fts JOIN notes n ON n.id = notes_fts.rowid
         WHERE ${where.join(' AND ')}
         ORDER BY rank LIMIT ?`,
      )
      .all(...params) as unknown as { id: number; path: string; title: string; type: string | null; statut: string | null; rank: number; snip: string }[];
    const tagStmt = this.db.prepare('SELECT tag FROM tags WHERE note_id = ? ORDER BY tag');
    return rows.map((r) => ({
      path: r.path,
      title: r.title,
      score: -r.rank,
      snippet: r.snip,
      tags: (tagStmt.all(r.id) as unknown as { tag: string }[]).map((t) => t.tag),
      type: r.type,
      statut: r.statut,
    }));
  }

  /** Filtres de cycle de vie communs à `search` et `listNotes`. Les notes obsolètes ou remplacées sont exclues par défaut. */
  private lifecycleFilters(options: Pick<SearchOptions, 'type' | 'statut' | 'projet' | 'includeObsolete'>, where: string[], params: (string | number)[]): void {
    if (options.type !== undefined) {
      where.push('n.type = ?');
      params.push(canonicalType(options.type) ?? options.type.trim().toLowerCase());
    }
    if (options.projet !== undefined) {
      where.push('n.projet = ?');
      params.push(foldText(stripWiki(options.projet)));
    }
    if (options.statut !== undefined) {
      where.push('n.statut = ?');
      params.push(canonicalStatut(options.statut) ?? options.statut.trim().toLowerCase());
    } else if (options.includeObsolete !== true) {
      where.push("(n.statut IS NULL OR n.statut NOT IN ('obsolète', 'remplacé'))");
    }
  }

  /** Liste les notes (sans texte), triées par chemin, avec leur cycle de vie. Les notes obsolètes sont exclues par défaut. */
  listNotes(options: ListOptions = {}): NoteSummary[] {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 5000), 1), 100000);
    const where: string[] = ['1 = 1'];
    const params: (string | number)[] = [];
    if (options.folder !== undefined) {
      const folder = normalizeRelPath(options.folder) + '/';
      where.push('substr(n.path, 1, ?) = ?');
      params.push(folder.length, folder);
    }
    if (options.tag !== undefined) {
      const tag = options.tag.normalize('NFC').replace(/^#/, '').toLowerCase();
      where.push('EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id AND (t.tag = ? OR substr(t.tag, 1, ?) = ?))');
      params.push(tag, tag.length + 1, tag + '/');
    }
    this.lifecycleFilters(options, where, params);
    params.push(limit);
    const rows = this.db
      .prepare(`SELECT n.id AS id, n.path AS path, n.title AS title, n.type AS type, n.statut AS statut, n.importance AS importance, n.props AS props, n.mtime_ms AS mtime FROM notes n WHERE ${where.join(' AND ')} ORDER BY n.path LIMIT ?`)
      .all(...params) as unknown as { id: number; path: string; title: string; type: string | null; statut: string | null; importance: string | null; props: string; mtime: number }[];
    const tagStmt = this.db.prepare('SELECT tag FROM tags WHERE note_id = ? ORDER BY tag');
    return rows.map((r) => {
      let props: Record<string, FmValue> = {};
      try {
        props = JSON.parse(r.props) as Record<string, FmValue>;
      } catch {
        props = {};
      }
      const projet = typeof props.projet === 'string' && props.projet.trim() !== '' ? stripWiki(props.projet) : null;
      return {
        path: r.path, title: r.title, type: r.type, statut: r.statut, projet, importance: r.importance,
        tags: (tagStmt.all(r.id) as unknown as { tag: string }[]).map((t) => t.tag), props, mtimeMs: r.mtime,
      };
    });
  }

  /* -- lecture : liens ------------------------------------------------ */

  /**
   * Trouve la note visée par un lien, comme Obsidian : par nom de fichier, ou par fin de chemin si le lien contient `/`.
   * Si plusieurs notes conviennent, la plus proche de la racine l'emporte (`ambiguous` est alors vrai).
   */
  resolveLink(target: string): { path: string; ambiguous: boolean } | null {
    const key = normalizeKey(target);
    if (key === '') return null;
    let rows = this.db.prepare('SELECT path, pathkey FROM notes WHERE base = ?').all(baseOfKey(key)) as unknown as { path: string; pathkey: string }[];
    if (key.includes('/')) rows = rows.filter((r) => r.pathkey === key || r.pathkey.endsWith('/' + key));
    if (rows.length === 0) return null;
    rows.sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
    return { path: rows[0].path, ambiguous: rows.length > 1 };
  }

  private resolver(): (key: string) => { path: string; ambiguous: boolean } | null {
    const cache = new Map<string, { path: string; ambiguous: boolean } | null>();
    return (key) => {
      if (!cache.has(key)) cache.set(key, this.resolveLink(key));
      return cache.get(key) ?? null;
    };
  }

  /** Liens sortants d'une note. */
  outlinks(rel: string): LinkInfo[] {
    const row = this.rowOf(normalizeNotePath(rel));
    if (!row) throw new SecondBrainError('NOT_FOUND', `Note absente de l'index : ${rel}`);
    const resolve = this.resolver();
    const rows = this.db
      .prepare('SELECT target_key, raw, alias, section, embed, line FROM links WHERE src_id = ? ORDER BY line, rowid')
      .all(row.id) as unknown as { target_key: string; raw: string; alias: string | null; section: string | null; embed: number; line: number }[];
    return rows.map((l) => {
      const r = resolve(l.target_key);
      return { raw: l.raw, alias: l.alias, section: l.section, embed: l.embed === 1, line: l.line, target: r?.path ?? null, ambiguous: r?.ambiguous ?? false };
    });
  }

  /** Notes qui pointent vers cette note (hors elle-même). */
  backlinks(rel: string): BacklinkInfo[] {
    const row = this.rowOf(normalizeNotePath(rel));
    if (!row) throw new SecondBrainError('NOT_FOUND', `Note absente de l'index : ${rel}`);
    const resolve = this.resolver();
    const rows = this.db
      .prepare(
        `SELECT n.path AS path, n.title AS title, l.target_key AS target_key, l.raw AS raw, l.alias AS alias,
                l.section AS section, l.embed AS embed, l.line AS line
         FROM links l JOIN notes n ON n.id = l.src_id
         WHERE l.target_base = ? AND n.id != ?
         ORDER BY n.path, l.line`,
      )
      .all(row.base, row.id) as unknown as { path: string; title: string; target_key: string; raw: string; alias: string | null; section: string | null; embed: number; line: number }[];
    return rows
      .filter((l) => resolve(l.target_key)?.path === row.path)
      .map((l) => ({ path: l.path, title: l.title, raw: l.raw, alias: l.alias, section: l.section, embed: l.embed === 1, line: l.line }));
  }

  /** Liens qui ne mènent à aucune note. */
  unresolved(): { path: string; raw: string; line: number }[] {
    const resolve = this.resolver();
    const rows = this.db
      .prepare('SELECT n.path AS path, l.target_key AS target_key, l.raw AS raw, l.line AS line FROM links l JOIN notes n ON n.id = l.src_id ORDER BY n.path, l.line')
      .all() as unknown as { path: string; target_key: string; raw: string; line: number }[];
    return rows.filter((l) => resolve(l.target_key) === null).map((l) => ({ path: l.path, raw: l.raw, line: l.line }));
  }

  /**
   * Toutes les relations entre notes, pour le graphe : une arête par paire (source → cible) résolue,
   * sans doublon ni boucle. Les intégrations de fichiers (images, PDF) ne sont pas des liens (voir l'extraction).
   */
  graphEdges(): { source: string; target: string; count: number }[] {
    const resolve = this.resolver();
    const rows = this.db
      .prepare('SELECT n.path AS path, l.target_key AS target_key FROM links l JOIN notes n ON n.id = l.src_id')
      .all() as unknown as { path: string; target_key: string }[];
    const edges = new Map<string, { source: string; target: string; count: number }>();
    for (const l of rows) {
      const target = resolve(l.target_key);
      if (!target || target.path === l.path) continue;
      const key = `${l.path}\u0000${target.path}`;
      const found = edges.get(key);
      if (found) found.count++;
      else edges.set(key, { source: l.path, target: target.path, count: 1 });
    }
    return [...edges.values()];
  }

  /** Notes sans aucun lien entrant ni sortant vers une autre note. */
  orphans(): string[] {
    const resolve = this.resolver();
    const linked = new Set<string>();
    const rows = this.db
      .prepare('SELECT n.path AS path, l.target_key AS target_key FROM links l JOIN notes n ON n.id = l.src_id')
      .all() as unknown as { path: string; target_key: string }[];
    for (const l of rows) {
      const target = resolve(l.target_key);
      if (target && target.path !== l.path) {
        linked.add(l.path);
        linked.add(target.path);
      }
    }
    const all = this.db.prepare('SELECT path FROM notes ORDER BY path').all() as unknown as { path: string }[];
    return all.map((r) => r.path).filter((p) => !linked.has(p));
  }

  /* -- lecture : tags ------------------------------------------------- */

  tags(): { tag: string; count: number }[] {
    return this.db.prepare('SELECT tag, COUNT(*) AS count FROM tags GROUP BY tag ORDER BY count DESC, tag').all() as unknown as { tag: string; count: number }[];
  }

  /** Notes portant ce tag ou l'un de ses sous-tags. */
  notesByTag(tag: string): string[] {
    const t = tag.normalize('NFC').replace(/^#/, '').toLowerCase();
    const rows = this.db
      .prepare(
        `SELECT DISTINCT n.path AS path FROM tags g JOIN notes n ON n.id = g.note_id
         WHERE g.tag = ? OR substr(g.tag, 1, ?) = ? ORDER BY n.path`,
      )
      .all(t, t.length + 1, t + '/') as unknown as { path: string }[];
    return rows.map((r) => r.path);
  }

  stats(): IndexStats {
    const count = (sql: string): number => Number((this.db.prepare(sql).get() as { c: number }).c);
    return {
      notes: count('SELECT COUNT(*) AS c FROM notes'),
      links: count('SELECT COUNT(*) AS c FROM links'),
      tags: count('SELECT COUNT(DISTINCT tag) AS c FROM tags'),
      lastSync: this.getMeta('last_sync'),
      baselineDone: this.getMeta('baseline_done') === '1',
      lastError: this.lastError,
      schemaVersion: INDEX_SCHEMA_VERSION,
    };
  }
}

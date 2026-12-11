import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BlobStore } from './blobStore.ts';
import { SecondBrainError } from './errors.ts';
import type { TrackedStore } from './history.ts';
import { hashContent } from './noteStore.ts';
import { INTERNAL_DIR, normalizeNotePath, normalizeRelPath } from './paths.ts';
import { assertSafeRoot, initVault } from './vault.ts';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type SnapshotReason = 'manual' | 'startup' | 'auto' | 'pre-bulk' | 'pre-restore';
const REASONS: readonly string[] = ['manual', 'startup', 'auto', 'pre-bulk', 'pre-restore'];

export interface ManifestFile {
  path: string;
  size: number;
  mtimeMs: number;
  hash: string;
}

export interface SkippedFile {
  path: string;
  reason: string;
}

export interface Manifest {
  format: 1;
  id: string;
  createdAt: string;
  reason: SnapshotReason;
  label?: string;
  vaultId: string;
  pinned?: boolean;
  /** Noms exclus au moment de la sauvegarde (sert à ne jamais supprimer ces éléments lors d'une restauration). */
  exclude: string[];
  files: ManifestFile[];
  emptyDirs: string[];
  skipped: SkippedFile[];
  totalBytes: number;
  /** Empreinte de la liste des fichiers et dossiers vides : détecte un manifeste tronqué ou modifié. */
  checksum: string;
}

export interface SnapshotSummary {
  id: string;
  createdAt: string;
  reason: SnapshotReason;
  label?: string;
  pinned: boolean;
  files: number;
  bytes: number;
  skipped: number;
}

export interface RetentionPolicy {
  keepLast: number;
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  /** Les sauvegardes de sécurité créées avant une restauration sont conservées au moins ce nombre de jours. */
  safetyDays: number;
}

export interface BackupSettings {
  autoEnabled: boolean;
  onStartup: boolean;
  intervalHours: number;
  retention: RetentionPolicy;
  /** Noms de dossiers ou de fichiers ignorés à n'importe quelle profondeur. */
  exclude: string[];
  maxFileBytes: number;
}

export interface SnapshotResult {
  /** Faux si le coffre est identique à la dernière sauvegarde : aucune nouvelle sauvegarde n'est créée. */
  created: boolean;
  snapshot: SnapshotSummary;
  warnings: string[];
  skipped: SkippedFile[];
}

export interface PruneResult {
  kept: string[];
  removed: string[];
  freedBlobs: number;
  freedBytes: number;
}

export interface VerifyResult {
  ok: boolean;
  checked: number;
  missing: Array<{ path: string; hash: string }>;
  corrupt: Array<{ path: string; hash: string }>;
}

export interface RestoreOptions {
  /** Restaure dans un NOUVEAU dossier (vide ou inexistant) : aucun risque pour le coffre actuel. */
  to?: string;
  /** Remet le coffre actuel dans l'état de la sauvegarde, après une sauvegarde de sécurité. */
  inPlace?: boolean;
  /** En mode inPlace : restaure aussi `.secondbrain` (journal, versions, configuration). Désactivé par défaut. */
  includeInternal?: boolean;
  /** Pour les tests : force le comportement des systèmes de fichiers insensibles à la casse. */
  caseInsensitive?: boolean;
}

export interface RestorePlan {
  snapshotId: string;
  mode: 'new-folder' | 'in-place';
  toWrite: Array<{ path: string; reason: 'missing' | 'different' }>;
  toDelete: string[];
  unchanged: number;
  collisions: string[][];
  missingBlobs: Array<{ path: string; hash: string }>;
  bytesToWrite: number;
}

export interface RestoreReport {
  snapshotId: string;
  mode: 'new-folder' | 'in-place';
  restoredTo?: string;
  safetySnapshotId?: string;
  written: number;
  deleted: number;
  unchanged: number;
  warnings: string[];
}

export type AutoResult =
  | { action: 'disabled' }
  | { action: 'skipped-recent' }
  | { action: 'skipped-unchanged'; snapshot: SnapshotSummary }
  | { action: 'created'; snapshot: SnapshotSummary; pruned: string[] };

export interface BackupManagerOptions {
  /** Horloge (millisecondes). Sert aux tests. */
  clock?: () => number;
}

/* ------------------------------------------------------------------ */
/* Constantes et fonctions pures                                       */
/* ------------------------------------------------------------------ */

const BACKUP_DIR = 'backups';
const SNAPSHOT_ID_RE = /^snap_\d{8}T\d{6}Z_[0-9a-f]{4}$/;
const DAY_MS = 86_400_000;
const RACY_MS = 2_000;
const LOCK_STALE_MS = 6 * 3_600_000;
const MAX_SKIPPED_KEPT = 200;
const MAX_FILE_RETRIES = 2;
const TEMP_FILE_RE = /\.[0-9a-f]{12}\.tmp$/;
const INDEX_FILES = new Set(['index.sqlite', 'index.sqlite-wal', 'index.sqlite-shm', 'index.sqlite-journal']);

export const DEFAULT_SETTINGS: BackupSettings = {
  autoEnabled: true,
  onStartup: true,
  intervalHours: 6,
  retention: { keepLast: 10, keepDaily: 7, keepWeekly: 4, keepMonthly: 0, safetyDays: 14 },
  exclude: ['.git', 'node_modules'],
  maxFileBytes: 500 * 1024 * 1024,
};

const key = (s: string): string => s.normalize('NFC').toLowerCase();
const fail = (code: ConstructorParameters<typeof SecondBrainError>[0], message: string): SecondBrainError =>
  new SecondBrainError(code, message);

function checksumOf(files: ManifestFile[], emptyDirs: string[]): string {
  return createHash('sha256').update(JSON.stringify({ files, emptyDirs })).digest('hex');
}

function isoWeekKey(ts: number): string {
  const d = new Date(ts);
  const day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const weekday = (new Date(day0).getUTCDay() + 6) % 7; // lundi = 0
  const thursday = day0 + (3 - weekday) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * Décide quelles sauvegardes conserver : les N dernières, la plus récente de chacun des N derniers jours /
 * semaines / mois (UTC), les sauvegardes épinglées, les sauvegardes de sécurité récentes, et toujours la plus récente.
 */
export function selectSnapshotsToKeep(
  snapshots: Array<Pick<SnapshotSummary, 'id' | 'createdAt' | 'pinned' | 'reason'>>,
  policy: RetentionPolicy,
  nowMs: number,
): Set<string> {
  const sorted = [...snapshots].sort((a, b) =>
    a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1,
  );
  const keep = new Set<string>();
  if (sorted.length > 0) keep.add(sorted[0].id);
  sorted.slice(0, policy.keepLast).forEach((s) => keep.add(s.id));

  const perPeriod = (keyOf: (s: (typeof sorted)[number]) => string, count: number): void => {
    const seen = new Set<string>();
    for (const s of sorted) {
      const k = keyOf(s);
      if (seen.has(k)) continue;
      if (seen.size >= count) break;
      seen.add(k);
      keep.add(s.id);
    }
  };
  perPeriod((s) => s.createdAt.slice(0, 10), policy.keepDaily);
  perPeriod((s) => isoWeekKey(Date.parse(s.createdAt)), policy.keepWeekly);
  perPeriod((s) => s.createdAt.slice(0, 7), policy.keepMonthly);

  for (const s of sorted) {
    if (s.pinned) keep.add(s.id);
    if (s.reason === 'pre-restore' && nowMs - Date.parse(s.createdAt) < policy.safetyDays * DAY_MS) keep.add(s.id);
  }
  return keep;
}

function validateSettings(candidate: unknown): BackupSettings {
  const bad = (what: string): SecondBrainError => fail('INVALID_CONFIG', `Réglage de sauvegarde invalide : ${what}.`);
  if (typeof candidate !== 'object' || candidate === null) throw bad('objet attendu');
  const c = candidate as BackupSettings;
  const num = (v: unknown, name: string, min: number, max: number, integer = true): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
      throw bad(`${name} doit être ${integer ? 'un entier' : 'un nombre'} entre ${min} et ${max}`);
    }
    return v;
  };
  if (typeof c.autoEnabled !== 'boolean') throw bad('autoEnabled');
  if (typeof c.onStartup !== 'boolean') throw bad('onStartup');
  const r = c.retention;
  if (typeof r !== 'object' || r === null) throw bad('retention');
  if (!Array.isArray(c.exclude) || c.exclude.length > 50) throw bad('exclude');
  for (const name of c.exclude) {
    if (typeof name !== 'string' || !/^[^/\\\u0000]{1,100}$/.test(name) || name === '.' || name === '..') {
      throw bad('exclude (noms simples, sans « / »)');
    }
  }
  return {
    autoEnabled: c.autoEnabled,
    onStartup: c.onStartup,
    intervalHours: num(c.intervalHours, 'intervalHours', 0.01, 720, false),
    retention: {
      keepLast: num(r.keepLast, 'keepLast', 0, 1000),
      keepDaily: num(r.keepDaily, 'keepDaily', 0, 3650),
      keepWeekly: num(r.keepWeekly, 'keepWeekly', 0, 520),
      keepMonthly: num(r.keepMonthly, 'keepMonthly', 0, 240),
      safetyDays: num(r.safetyDays, 'safetyDays', 0, 3650),
    },
    exclude: [...c.exclude],
    maxFileBytes: num(c.maxFileBytes, 'maxFileBytes', 1024 * 1024, 100 * 1024 ** 3),
  };
}

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const handle = await fs.open(tmp, 'wx');
    try {
      await handle.writeFile(JSON.stringify(data, null, 2) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw fail('IO_ERROR', `Écriture impossible : ${(error as Error).message}`);
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function nearestRealpath(p: string): Promise<string> {
  let current = path.resolve(p);
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(await fs.realpath(current), ...tail.reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/* ------------------------------------------------------------------ */
/* Analyse du coffre                                                   */
/* ------------------------------------------------------------------ */

interface Scanned {
  rel: string;
  abs: string;
  size: number;
  mtimeMs: number;
}

interface ScanResult {
  files: Scanned[];
  emptyDirs: string[];
  skipped: SkippedFile[];
}

function safeRel(rel: string): string | null {
  try {
    return normalizeRelPath(rel, { allowHidden: true, allowInternal: true });
  } catch {
    return null;
  }
}

async function scanVault(root: string, exclude: Set<string>, maxFileBytes: number): Promise<ScanResult> {
  const files: Scanned[] = [];
  const emptyDirs: string[] = [];
  const skipped: SkippedFile[] = [];
  const internal = INTERNAL_DIR.toLowerCase();

  const excluded = (rel: string, name: string): boolean => {
    if (exclude.has(name)) return true;
    const k = key(rel);
    if (k === `${internal}/${BACKUP_DIR}`) return true;
    if (k.startsWith(`${internal}/`) && !k.slice(internal.length + 1).includes('/') && INDEX_FILES.has(k.slice(internal.length + 1))) {
      return true;
    }
    return TEMP_FILE_RE.test(name);
  };

  const walk = async (absDir: string, relDir: string): Promise<void> => {
    const entries = (await fs.readdir(absDir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
    if (entries.length === 0 && relDir !== '') {
      const clean = safeRel(relDir);
      if (clean) emptyDirs.push(clean);
      return;
    }
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      if (excluded(rel, entry.name)) continue;
      const abs = path.join(absDir, entry.name);
      if (entry.isSymbolicLink()) {
        skipped.push({ path: rel, reason: 'lien symbolique' });
        continue;
      }
      const clean = safeRel(rel);
      if (!clean) {
        skipped.push({ path: rel, reason: 'nom de fichier non pris en charge' });
        continue;
      }
      if (entry.isDirectory()) {
        await walk(abs, rel);
      } else if (entry.isFile()) {
        const stat = await fs.stat(abs);
        if (stat.size > maxFileBytes) skipped.push({ path: clean, reason: 'fichier trop volumineux' });
        else files.push({ rel: clean, abs, size: stat.size, mtimeMs: stat.mtimeMs });
      } else {
        skipped.push({ path: rel, reason: 'fichier spécial' });
      }
    }
  };

  await walk(root, '');
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files, emptyDirs: emptyDirs.sort(), skipped };
}

function summarize(m: Manifest): SnapshotSummary {
  return {
    id: m.id,
    createdAt: m.createdAt,
    reason: m.reason,
    ...(m.label ? { label: m.label } : {}),
    pinned: m.pinned === true,
    files: m.files.length,
    bytes: m.totalBytes,
    skipped: m.skipped.length,
  };
}

function parseManifest(text: string, expectedId: string): Manifest {
  const bad = (why: string): SecondBrainError => fail('INVALID_CONFIG', `Sauvegarde ${expectedId} invalide (${why}).`);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw bad('fichier illisible');
  }
  if (typeof data !== 'object' || data === null) throw bad('objet attendu');
  const m = data as Manifest;
  if (m.format !== 1) throw bad('format inconnu');
  if (m.id !== expectedId || !SNAPSHOT_ID_RE.test(m.id)) throw bad('identifiant');
  if (typeof m.createdAt !== 'string' || Number.isNaN(Date.parse(m.createdAt))) throw bad('date');
  if (!REASONS.includes(m.reason)) throw bad('motif');
  if (typeof m.vaultId !== 'string') throw bad('vaultId');
  if (!Array.isArray(m.files) || !Array.isArray(m.emptyDirs) || !Array.isArray(m.skipped) || !Array.isArray(m.exclude)) {
    throw bad('listes');
  }
  let total = 0;
  const seen = new Set<string>();
  for (const f of m.files) {
    if (typeof f !== 'object' || f === null || typeof f.path !== 'string') throw bad('fichier');
    if (safeRel(f.path) !== f.path) throw bad(`chemin refusé : ${String(f.path).slice(0, 80)}`);
    if (!BlobStore.isHash(f.hash) || !Number.isInteger(f.size) || f.size < 0 || typeof f.mtimeMs !== 'number') {
      throw bad(`entrée « ${f.path} »`);
    }
    if (seen.has(f.path)) throw bad('chemin en double');
    seen.add(f.path);
    total += f.size;
  }
  for (const d of m.emptyDirs) {
    if (typeof d !== 'string' || safeRel(d) !== d) throw bad('dossier vide refusé');
  }
  if (m.checksum !== checksumOf(m.files, m.emptyDirs)) throw bad('somme de contrôle différente : fichier modifié ou tronqué');
  m.totalBytes = total;
  return m;
}

/* ------------------------------------------------------------------ */
/* Gestionnaire de sauvegardes                                         */
/* ------------------------------------------------------------------ */

export class BackupManager {
  readonly tracked: TrackedStore;
  readonly root: string;
  private blobs: BlobStore;
  private clock: () => number;
  private backupDir: string;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(tracked: TrackedStore, options: BackupManagerOptions) {
    this.tracked = tracked;
    this.root = tracked.store.root;
    this.clock = options.clock ?? Date.now;
    this.backupDir = path.join(this.root, INTERNAL_DIR, BACKUP_DIR);
    this.blobs = new BlobStore(path.join(this.backupDir, 'objects'));
  }

  static async open(tracked: TrackedStore, options: BackupManagerOptions = {}): Promise<BackupManager> {
    const manager = new BackupManager(tracked, options);
    await fs.mkdir(path.join(manager.backupDir, 'snapshots'), { recursive: true });
    return manager;
  }

  /* -- réglages ------------------------------------------------------ */

  async getSettings(): Promise<BackupSettings> {
    let text: string;
    try {
      text = await fs.readFile(path.join(this.backupDir, 'settings.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(DEFAULT_SETTINGS);
      throw fail('IO_ERROR', (error as Error).message);
    }
    let data: Partial<BackupSettings>;
    try {
      data = JSON.parse(text) as Partial<BackupSettings>;
    } catch {
      throw fail('INVALID_CONFIG', 'settings.json des sauvegardes illisible : réparez-le ou supprimez-le.');
    }
    return validateSettings({
      ...DEFAULT_SETTINGS,
      ...data,
      retention: { ...DEFAULT_SETTINGS.retention, ...(data.retention ?? {}) },
    });
  }

  async setSettings(patch: Partial<Omit<BackupSettings, 'retention'>> & { retention?: Partial<RetentionPolicy> }): Promise<BackupSettings> {
    const current = await this.getSettings();
    const next = validateSettings({ ...current, ...patch, retention: { ...current.retention, ...(patch.retention ?? {}) } });
    await fs.mkdir(this.backupDir, { recursive: true });
    await writeJsonAtomic(path.join(this.backupDir, 'settings.json'), next);
    return next;
  }

  /* -- verrou -------------------------------------------------------- */

  private withLock<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const lockFile = path.join(this.backupDir, 'lock.json');
      await fs.mkdir(this.backupDir, { recursive: true });
      for (let attempt = 0; ; attempt++) {
        try {
          const handle = await fs.open(lockFile, 'wx');
          try {
            await handle.writeFile(JSON.stringify({ pid: process.pid, operation, startedAt: this.clock() }));
          } finally {
            await handle.close();
          }
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw fail('IO_ERROR', (error as Error).message);
          let info: { pid?: number; operation?: string; startedAt?: number } = {};
          try {
            info = JSON.parse(await fs.readFile(lockFile, 'utf8'));
          } catch {
            /* verrou illisible : considéré comme périmé */
          }
          const stale =
            typeof info.pid !== 'number' || !pidAlive(info.pid) || Date.now() - (info.startedAt ?? 0) > LOCK_STALE_MS;
          if (!stale || attempt > 0) {
            throw fail('CONFLICT', `Une opération de sauvegarde est déjà en cours (${info.operation ?? 'inconnue'}).`);
          }
          await fs.rm(lockFile, { force: true });
        }
      }
      try {
        return await fn();
      } finally {
        await fs.rm(lockFile, { force: true }).catch(() => undefined);
      }
    });
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  /* -- lecture des sauvegardes ---------------------------------------- */

  private snapshotFile(id: string): string {
    if (!SNAPSHOT_ID_RE.test(id)) throw fail('INVALID_PATH', 'Identifiant de sauvegarde invalide.');
    return path.join(this.backupDir, 'snapshots', `${id}.json`);
  }

  async getManifest(id: string): Promise<Manifest> {
    let text: string;
    try {
      text = await fs.readFile(this.snapshotFile(id), 'utf8');
    } catch (error) {
      if (error instanceof SecondBrainError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw fail('NOT_FOUND', `Sauvegarde introuvable : ${id}`);
      throw fail('IO_ERROR', (error as Error).message);
    }
    return parseManifest(text, id);
  }

  private async readAll(): Promise<{ manifests: Manifest[]; invalid: string[] }> {
    const dir = path.join(this.backupDir, 'snapshots');
    const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json'));
    const manifests: Manifest[] = [];
    const invalid: string[] = [];
    for (const name of names) {
      const id = name.slice(0, -5);
      try {
        manifests.push(await this.getManifest(id));
      } catch {
        invalid.push(id);
      }
    }
    manifests.sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
    return { manifests, invalid };
  }

  /** Sauvegardes existantes, la plus récente d'abord. Les sauvegardes illisibles sont signalées à part. */
  async list(): Promise<{ snapshots: SnapshotSummary[]; invalid: string[] }> {
    const { manifests, invalid } = await this.readAll();
    return { snapshots: manifests.map(summarize), invalid };
  }

  /* -- création -------------------------------------------------------- */

  createSnapshot(options: { reason?: SnapshotReason; label?: string; force?: boolean; full?: boolean } = {}): Promise<SnapshotResult> {
    return this.withLock('sauvegarde', () => this.snapshotCore(options));
  }

  private async snapshotCore(options: { reason?: SnapshotReason; label?: string; force?: boolean; full?: boolean }): Promise<SnapshotResult> {
    const reason = options.reason ?? 'manual';
    if (!REASONS.includes(reason)) throw fail('INVALID_CONFIG', 'Motif de sauvegarde invalide.');
    if (options.label !== undefined && (options.label.length > 200 || /[\u0000-\u001f]/.test(options.label))) {
      throw fail('INVALID_CONFIG', 'Libellé de sauvegarde invalide (200 caractères maximum, sans retour à la ligne).');
    }
    const settings = await this.getSettings();
    const scan = await scanVault(this.root, new Set(settings.exclude), settings.maxFileBytes);
    const { manifests } = await this.readAll();
    const previous = manifests[0] ?? null;
    const previousMs = previous ? Date.parse(previous.createdAt) : 0;
    const cache = new Map<string, ManifestFile>();
    if (previous && !options.full) previous.files.forEach((f) => cache.set(f.path, f));

    const warnings: string[] = [];
    const skipped: SkippedFile[] = [...scan.skipped];
    const files: ManifestFile[] = [];

    for (const file of scan.files) {
      const cached = cache.get(file.rel);
      if (
        cached && cached.size === file.size && cached.mtimeMs === file.mtimeMs &&
        file.mtimeMs + RACY_MS < previousMs && (await this.blobs.has(cached.hash))
      ) {
        files.push(cached);
        continue;
      }
      let stored: { hash: string; size: number; mtimeMs: number } | null = null;
      let stable = false;
      try {
        for (let attempt = 0; attempt <= MAX_FILE_RETRIES && !stable; attempt++) {
          const before = await fs.stat(file.abs);
          const result = await this.blobs.putFile(file.abs);
          const after = await fs.stat(file.abs);
          stored = { ...result, mtimeMs: after.mtimeMs };
          stable = before.size === after.size && before.mtimeMs === after.mtimeMs && result.size === after.size;
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        skipped.push({ path: file.rel, reason: code === 'ENOENT' ? 'disparu pendant la sauvegarde' : `illisible (${code ?? (error as Error).message})` });
        continue;
      }
      if (!stored) continue;
      if (!stable) warnings.push(`« ${file.rel} » a été modifié pendant la sauvegarde : version incertaine.`);
      files.push({ path: file.rel, size: stored.size, mtimeMs: stored.mtimeMs, hash: stored.hash });
    }

    const sameAsPrevious =
      previous !== null &&
      previous.files.length === files.length &&
      previous.emptyDirs.length === scan.emptyDirs.length &&
      previous.emptyDirs.every((d, i) => d === scan.emptyDirs[i]) &&
      previous.files.every((f, i) => f.path === files[i].path && f.hash === files[i].hash && f.size === files[i].size);
    if (sameAsPrevious && !options.force && reason !== 'pre-restore') {
      return { created: false, snapshot: summarize(previous), warnings, skipped };
    }

    const now = this.clock();
    const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const config = await this.readVaultId();
    const manifest: Manifest = {
      format: 1,
      id: `snap_${stamp}_${randomBytes(2).toString('hex')}`,
      createdAt: new Date(now).toISOString(),
      reason,
      ...(options.label ? { label: options.label } : {}),
      vaultId: config,
      exclude: [...settings.exclude],
      files,
      emptyDirs: scan.emptyDirs,
      skipped: skipped.slice(0, MAX_SKIPPED_KEPT),
      totalBytes: files.reduce((sum, f) => sum + f.size, 0),
      checksum: checksumOf(files, scan.emptyDirs),
    };
    await writeJsonAtomic(this.snapshotFile(manifest.id), manifest);
    return { created: true, snapshot: summarize(manifest), warnings, skipped };
  }

  private async readVaultId(): Promise<string> {
    try {
      const data = JSON.parse(await fs.readFile(path.join(this.root, INTERNAL_DIR, 'config.json'), 'utf8')) as { vaultId?: string };
      return typeof data.vaultId === 'string' ? data.vaultId : 'inconnu';
    } catch {
      return 'inconnu';
    }
  }

  /* -- vérification ---------------------------------------------------- */

  /** Contrôle une sauvegarde. `deep` relit chaque contenu et recalcule son empreinte (lent mais complet). */
  async verify(id: string, options: { deep?: boolean } = {}): Promise<VerifyResult> {
    const manifest = await this.getManifest(id);
    const result: VerifyResult = { ok: true, checked: 0, missing: [], corrupt: [] };
    for (const f of manifest.files) {
      result.checked++;
      if (options.deep === false) {
        if ((await this.blobs.size(f.hash)) !== f.size) result.missing.push({ path: f.path, hash: f.hash });
        continue;
      }
      const check = await this.blobs.verify(f.hash);
      if (check === 'missing') result.missing.push({ path: f.path, hash: f.hash });
      else if (check === 'corrupt') result.corrupt.push({ path: f.path, hash: f.hash });
    }
    result.ok = result.missing.length === 0 && result.corrupt.length === 0;
    return result;
  }

  /* -- épinglage, suppression, rotation --------------------------------- */

  pin(id: string, pinned = true): Promise<SnapshotSummary> {
    return this.withLock('épinglage', async () => {
      const manifest = await this.getManifest(id);
      if (pinned) manifest.pinned = true;
      else delete manifest.pinned;
      await writeJsonAtomic(this.snapshotFile(id), manifest);
      return summarize(manifest);
    });
  }

  /** Supprime une sauvegarde (refusé si elle est épinglée, sauf `force`). */
  remove(id: string, options: { force?: boolean } = {}): Promise<{ freedBlobs: number; freedBytes: number }> {
    return this.withLock('suppression', async () => {
      const manifest = await this.getManifest(id);
      if (manifest.pinned && !options.force) throw fail('CONFLICT', 'Cette sauvegarde est épinglée : dépinglez-la ou utilisez force.');
      await fs.rm(this.snapshotFile(id), { force: true });
      return this.collectGarbage(0, false);
    });
  }

  prune(options: { dryRun?: boolean; graceMs?: number; policy?: Partial<RetentionPolicy> } = {}): Promise<PruneResult> {
    return this.withLock('rotation', () => this.pruneCore(options));
  }

  private async pruneCore(options: { dryRun?: boolean; graceMs?: number; policy?: Partial<RetentionPolicy> }): Promise<PruneResult> {
    const settings = await this.getSettings();
    const policy = { ...settings.retention, ...(options.policy ?? {}) };
    const { manifests } = await this.readAll();
    const keep = selectSnapshotsToKeep(manifests.map(summarize), policy, this.clock());
    const removed = manifests.filter((m) => !keep.has(m.id)).map((m) => m.id);
    const graceMs = options.graceMs ?? 10 * 60_000;
    if (options.dryRun) {
      const keptHashes = new Set(manifests.filter((m) => keep.has(m.id)).flatMap((m) => m.files.map((f) => f.hash)));
      const gone = new Map<string, number>();
      for (const m of manifests) {
        if (keep.has(m.id)) continue;
        for (const f of m.files) if (!keptHashes.has(f.hash)) gone.set(f.hash, f.size);
      }
      return {
        kept: manifests.filter((m) => keep.has(m.id)).map((m) => m.id),
        removed,
        freedBlobs: gone.size,
        freedBytes: [...gone.values()].reduce((a, b) => a + b, 0),
      };
    }
    for (const id of removed) await fs.rm(this.snapshotFile(id), { force: true });
    const freed = await this.collectGarbage(graceMs, false);
    return { kept: manifests.filter((m) => keep.has(m.id)).map((m) => m.id), removed, ...freed };
  }

  /** Supprime les contenus que plus aucune sauvegarde ne référence (avec un délai de grâce pour les écritures en cours). */
  private async collectGarbage(graceMs: number, dryRun: boolean): Promise<{ freedBlobs: number; freedBytes: number }> {
    const { manifests, invalid } = await this.readAll();
    if (invalid.length > 0) {
      // Un manifeste illisible pourrait référencer des contenus : par prudence, rien n'est supprimé.
      return { freedBlobs: 0, freedBytes: 0 };
    }
    const referenced = new Set(manifests.flatMap((m) => m.files.map((f) => f.hash)));
    let freedBlobs = 0;
    let freedBytes = 0;
    const now = Date.now();
    for (const blob of await this.blobs.list()) {
      if (referenced.has(blob.hash) || now - blob.mtimeMs < graceMs) continue;
      if (!dryRun) await this.blobs.remove(blob.hash);
      freedBlobs++;
      freedBytes += blob.size;
    }
    return { freedBlobs, freedBytes };
  }

  /** Place occupée par les sauvegardes. */
  async usage(): Promise<{ snapshots: number; blobs: number; bytes: number }> {
    const { manifests } = await this.readAll();
    const blobs = await this.blobs.list();
    return { snapshots: manifests.length, blobs: blobs.length, bytes: blobs.reduce((s, b) => s + b.size, 0) };
  }

  /* -- sauvegardes automatiques ----------------------------------------- */

  autoSnapshot(trigger: 'startup' | 'interval' = 'interval'): Promise<AutoResult> {
    return this.withLock('sauvegarde automatique', async () => {
      const settings = await this.getSettings();
      if (!settings.autoEnabled || (trigger === 'startup' && !settings.onStartup)) return { action: 'disabled' };
      const { manifests } = await this.readAll();
      const latest = manifests[0];
      if (trigger === 'interval' && latest && this.clock() - Date.parse(latest.createdAt) < settings.intervalHours * 3_600_000) {
        return { action: 'skipped-recent' };
      }
      const result = await this.snapshotCore({ reason: trigger === 'startup' ? 'startup' : 'auto' });
      if (!result.created) return { action: 'skipped-unchanged', snapshot: result.snapshot };
      const pruned = await this.pruneCore({});
      return { action: 'created', snapshot: result.snapshot, pruned: pruned.removed };
    });
  }

  /**
   * Lance les sauvegardes automatiques : une au démarrage (si le coffre a changé), puis une vérification régulière.
   * Appeler `stop()` à la fermeture de l'application.
   */
  startAuto(options: { checkEveryMs?: number; onResult?: (r: AutoResult) => void; onError?: (e: Error) => void } = {}): { stop(): void; ready: Promise<AutoResult | null> } {
    let stopped = false;
    const run = async (trigger: 'startup' | 'interval'): Promise<AutoResult | null> => {
      if (stopped) return null;
      try {
        const result = await this.autoSnapshot(trigger);
        if (!stopped) options.onResult?.(result);
        return result;
      } catch (error) {
        if (!stopped) options.onError?.(error as Error);
        return null;
      }
    };
    const ready = run('startup');
    const every = options.checkEveryMs ?? 10 * 60_000;
    const timer = setInterval(() => void run('interval'), every);
    timer.unref();
    return {
      ready,
      stop(): void {
        stopped = true;
        clearInterval(timer);
      },
    };
  }

  /** Crée automatiquement une sauvegarde avant toute annulation de plusieurs modifications. */
  attach(): () => void {
    return this.tracked.onBeforeBulk(async () => {
      await this.createSnapshot({ reason: 'pre-bulk' });
    });
  }

  /* -- restauration ------------------------------------------------------ */

  private scoped(manifest: Manifest, mode: 'new-folder' | 'in-place', includeInternal: boolean): ManifestFile[] {
    if (mode === 'new-folder' || includeInternal) return manifest.files;
    const prefix = `${INTERNAL_DIR.toLowerCase()}/`;
    return manifest.files.filter((f) => !key(f.path).startsWith(prefix));
  }

  private findCollisions(paths: string[]): string[][] {
    const groups = new Map<string, string[]>();
    for (const p of paths) groups.set(key(p), [...(groups.get(key(p)) ?? []), p]);
    return [...groups.values()].filter((g) => g.length > 1);
  }

  private async livePlan(manifest: Manifest, options: RestoreOptions): Promise<RestorePlan> {
    const mode = options.inPlace ? 'in-place' : 'new-folder';
    const includeInternal = options.includeInternal === true;
    const settings = await this.getSettings();
    const inScope = this.scoped(manifest, mode, includeInternal);
    const wanted = new Map(inScope.map((f) => [f.path, f]));
    const toWrite: RestorePlan['toWrite'] = [];
    const toDelete: string[] = [];
    let unchanged = 0;
    let bytesToWrite = 0;

    const missingBlobs: RestorePlan['missingBlobs'] = [];
    for (const f of inScope) {
      if (!(await this.blobs.has(f.hash))) missingBlobs.push({ path: f.path, hash: f.hash });
    }

    if (mode === 'new-folder') {
      for (const f of inScope) {
        toWrite.push({ path: f.path, reason: 'missing' });
        bytesToWrite += f.size;
      }
    } else {
      const exclude = new Set([...settings.exclude, ...manifest.exclude]);
      const live = await scanVault(this.root, exclude, Number.MAX_SAFE_INTEGER);
      const internalPrefix = `${INTERNAL_DIR.toLowerCase()}/`;
      const liveByPath = new Map(live.files.map((f) => [f.rel, f]));
      for (const f of inScope) {
        const l = liveByPath.get(f.path);
        if (!l) {
          toWrite.push({ path: f.path, reason: 'missing' });
          bytesToWrite += f.size;
        } else if (l.size !== f.size || (await this.blobs.hashFile(l.abs)).hash !== f.hash) {
          toWrite.push({ path: f.path, reason: 'different' });
          bytesToWrite += f.size;
        } else {
          unchanged++;
        }
      }
      for (const l of live.files) {
        if (!includeInternal && key(l.rel).startsWith(internalPrefix)) continue;
        if (!wanted.has(l.rel)) toDelete.push(l.rel);
      }
    }

    const caseInsensitive = options.caseInsensitive ?? process.platform !== 'linux';
    const collisions = caseInsensitive ? this.findCollisions(inScope.map((f) => f.path)) : [];
    return { snapshotId: manifest.id, mode, toWrite, toDelete: toDelete.sort(), unchanged, collisions, missingBlobs, bytesToWrite };
  }

  /** Décrit ce qu'une restauration ferait, sans rien modifier. */
  async planRestore(id: string, options: RestoreOptions = {}): Promise<RestorePlan> {
    this.checkRestoreOptions(options);
    return this.livePlan(await this.getManifest(id), options);
  }

  private checkRestoreOptions(options: RestoreOptions): void {
    if ((options.to === undefined) === (options.inPlace !== true)) {
      throw fail('INVALID_CONFIG', 'Choisissez soit « to » (nouveau dossier), soit « inPlace ».');
    }
  }

  async restore(id: string, options: RestoreOptions): Promise<RestoreReport> {
    this.checkRestoreOptions(options);
    return this.withLock('restauration', async () => {
      const manifest = await this.getManifest(id);
      return options.inPlace ? this.restoreInPlace(manifest, options) : this.restoreToFolder(manifest, options);
    });
  }

  private refuseIfUnsafe(plan: RestorePlan): void {
    if (plan.missingBlobs.length > 0) {
      throw fail('CONFLICT', `Sauvegarde incomplète (${plan.missingBlobs.length} contenu(s) manquant(s), ex. « ${plan.missingBlobs[0].path} ») : restauration refusée, rien n'a été modifié.`);
    }
    if (plan.collisions.length > 0) {
      throw fail('CONFLICT', `Des fichiers ne diffèrent que par la casse (« ${plan.collisions[0].join('», «')} ») : impossible de les restaurer sur ce système de fichiers.`);
    }
  }

  private async restoreToFolder(manifest: Manifest, options: RestoreOptions): Promise<RestoreReport> {
    const target = options.to as string;
    if (typeof target !== 'string' || !path.isAbsolute(target)) throw fail('INVALID_ROOT', 'Le dossier de destination doit être un chemin absolu.');
    const resolved = path.resolve(target);
    assertSafeRoot(resolved);
    const realTarget = await nearestRealpath(resolved);
    const realRoot = await fs.realpath(this.root);
    if (isInside(realRoot, realTarget) || isInside(realTarget, realRoot)) {
      throw fail('INVALID_ROOT', 'Le dossier de destination ne peut pas contenir le coffre actuel ni se trouver dedans.');
    }
    try {
      const existing = await fs.readdir(resolved);
      if (existing.length > 0) throw fail('INVALID_ROOT', 'Le dossier de destination doit être vide.');
    } catch (error) {
      if (error instanceof SecondBrainError) throw error;
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw fail('INVALID_ROOT', `Dossier de destination inutilisable : ${(error as Error).message}`);
    }

    const plan = await this.livePlan(manifest, { ...options, inPlace: false });
    this.refuseIfUnsafe(plan);

    await fs.mkdir(resolved, { recursive: true });
    let written = 0;
    try {
      for (const dir of manifest.emptyDirs) await fs.mkdir(path.join(resolved, ...dir.split('/')), { recursive: true });
      for (const f of manifest.files) {
        const dest = path.join(resolved, ...f.path.split('/'));
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await this.blobs.copyTo(f.hash, dest, f.mtimeMs);
        written++;
      }
    } catch (error) {
      throw fail('IO_ERROR', `Restauration interrompue après ${written} fichier(s) dans « ${resolved} » : ${(error as Error).message}. Le coffre actuel n'a pas été touché.`);
    }
    await initVault(resolved, { allowNonEmpty: true });
    return { snapshotId: manifest.id, mode: 'new-folder', restoredTo: resolved, written, deleted: 0, unchanged: 0, warnings: [] };
  }

  private async restoreInPlace(manifest: Manifest, options: RestoreOptions): Promise<RestoreReport> {
    const includeInternal = options.includeInternal === true;
    // 1. Contrôles qui ne modifient rien : une sauvegarde incomplète est refusée avant tout.
    this.refuseIfUnsafe(await this.livePlan(manifest, options));

    // 2. Sauvegarde de sécurité de l'état actuel (toujours créée, jamais optionnelle).
    const safety = await this.snapshotCore({ reason: 'pre-restore', label: `Avant restauration de ${manifest.id}`, force: true });

    // 3. Plan frais, puis application.
    const plan = await this.livePlan(manifest, options);
    this.refuseIfUnsafe(plan);
    const byPath = new Map(manifest.files.map((f) => [f.path, f]));
    const warnings: string[] = [];
    let written = 0;
    let deleted = 0;
    const journal = async (rel: string, before: string | null, afterContent: string | null): Promise<void> => {
      try {
        normalizeNotePath(rel);
      } catch {
        return;
      }
      if (before === null && afterContent === null) return;
      const beforeHash = before === null ? null : hashContent(before);
      const afterHash = afterContent === null ? null : hashContent(afterContent);
      if (beforeHash === afterHash) return;
      try {
        if (before !== null) await this.tracked.versions.put(before);
        await this.tracked.recordExternal(
          { action: before === null ? 'create' : afterContent === null ? 'delete' : 'update', path: rel, beforeHash, afterHash },
          afterContent,
          { actor: 'systeme', note: `Restauration ${manifest.id}` },
        );
      } catch (error) {
        warnings.push(`Journal : « ${rel} » non journalisé (${(error as Error).message}).`);
      }
    };
    const readNote = async (abs: string): Promise<string | null> => {
      try {
        const stat = await fs.stat(abs);
        return stat.isFile() && stat.size <= 5 * 1024 * 1024 ? await fs.readFile(abs, 'utf8') : null;
      } catch {
        return null;
      }
    };

    try {
      for (const item of plan.toWrite) {
        const f = byPath.get(item.path) as ManifestFile;
        const abs = path.join(this.root, ...f.path.split('/'));
        const isNote = f.path.toLowerCase().endsWith('.md') && !key(f.path).startsWith(`${INTERNAL_DIR.toLowerCase()}/`);
        const before = isNote ? await readNote(abs) : null;
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await this.blobs.copyTo(f.hash, abs, f.mtimeMs);
        written++;
        if (isNote) await journal(f.path, before, await readNote(abs));
      }
      for (const rel of plan.toDelete) {
        const abs = path.join(this.root, ...rel.split('/'));
        const isNote = rel.toLowerCase().endsWith('.md') && !key(rel).startsWith(`${INTERNAL_DIR.toLowerCase()}/`);
        const before = isNote ? await readNote(abs) : null;
        await fs.rm(abs, { force: true });
        deleted++;
        if (isNote) await journal(rel, before, null);
      }
      for (const dir of manifest.emptyDirs) {
        if (!includeInternal && key(dir).startsWith(`${INTERNAL_DIR.toLowerCase()}`)) continue;
        await fs.mkdir(path.join(this.root, ...dir.split('/')), { recursive: true });
      }
    } catch (error) {
      throw fail('IO_ERROR', `Restauration interrompue après ${written} fichier(s) écrit(s) et ${deleted} supprimé(s) : ${(error as Error).message}. Pour revenir à l'état d'avant, restaurez la sauvegarde ${safety.snapshot.id}.`);
    }
    return {
      snapshotId: manifest.id,
      mode: 'in-place',
      safetySnapshotId: safety.snapshot.id,
      written,
      deleted,
      unchanged: plan.unchanged,
      warnings,
    };
  }
}

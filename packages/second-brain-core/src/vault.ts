import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Dirent } from 'node:fs';
import { SecondBrainError } from './errors.ts';
import { NoteStore } from './noteStore.ts';
import { INTERNAL_DIR } from './paths.ts';

export const VAULT_FOLDERS = [
  '00_Inbox',
  '01_Projets',
  '02_Connaissances',
  '03_Sessions IA',
  '04_Décisions',
  '05_Notes quotidiennes',
  '06_Templates',
  '07_Ressources',
  '99_Archives',
] as const;

/** Sous-dossiers de `.secondbrain/` (utilisés par les étapes suivantes). */
export const INTERNAL_SUBFOLDERS = ['history', 'pending', 'backups'] as const;

export const CONFIG_FILE = 'config.json';
export const SCHEMA_VERSION = 1;

export interface VaultConfig {
  schemaVersion: number;
  vaultId: string;
  createdAt: string;
  folders: string[];
}

export interface InitOptions {
  /** Crée le dossier racine s'il n'existe pas. */
  createRoot?: boolean;
  /** Autorise un dossier non vide qui n'est ni un coffre Obsidian ni un coffre Second Brain. */
  allowNonEmpty?: boolean;
}

export interface InitReport {
  root: string;
  vaultId: string;
  createdFolders: string[];
  existingFolders: string[];
  createdInternal: string[];
  configCreated: boolean;
  isObsidianVault: boolean;
}

export interface VaultStatus {
  root: string;
  exists: boolean;
  missingFolders: string[];
  hasConfig: boolean;
  configValid: boolean;
  vaultId: string | null;
  isObsidianVault: boolean;
  complete: boolean;
}

/** Comparaison insensible à la casse et à la forme Unicode (macOS stocke parfois en NFD). */
const norm = (s: string): string => s.normalize('NFC').toLowerCase();

function isNotFound(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

const BLOCKED_EXACT = ['/var', '/private', '/library', '/applications', '/users', '/home', 'c:\\users'];
const BLOCKED_TREES = [
  '/etc', '/usr', '/bin', '/sbin', '/proc', '/sys', '/dev', '/system',
  'c:\\windows', 'c:\\program files', 'c:\\program files (x86)',
];

/** Refuse les dossiers où un coffre n'a rien à faire (racine du disque, dossier personnel, système). */
export function assertSafeRoot(resolved: string): void {
  if (resolved === path.parse(resolved).root) {
    throw new SecondBrainError('INVALID_ROOT', 'Choisissez un dossier dédié, pas la racine du disque.');
  }
  const key = norm(resolved);
  if (key === norm(os.homedir())) {
    throw new SecondBrainError('INVALID_ROOT', 'Choisissez un sous-dossier, pas votre dossier personnel lui-même.');
  }
  const blocked =
    BLOCKED_EXACT.includes(key) ||
    BLOCKED_TREES.some((tree) => key === tree || key.startsWith(tree + path.sep));
  if (blocked) {
    throw new SecondBrainError('INVALID_ROOT', 'Ce dossier système ne peut pas servir de coffre.');
  }
}

function parseConfig(data: unknown): VaultConfig {
  const bad = (reason: string): SecondBrainError =>
    new SecondBrainError('INVALID_CONFIG', `config.json invalide (${reason}) : réparez-le ou supprimez-le.`);
  if (typeof data !== 'object' || data === null) throw bad('objet attendu');
  const d = data as Record<string, unknown>;
  if (typeof d.schemaVersion !== 'number' || !Number.isInteger(d.schemaVersion)) throw bad('schemaVersion');
  if (d.schemaVersion > SCHEMA_VERSION) {
    throw new SecondBrainError(
      'INVALID_CONFIG',
      'Ce coffre a été créé par une version plus récente du module : mettez l\'application à jour.',
    );
  }
  if (typeof d.vaultId !== 'string' || d.vaultId === '') throw bad('vaultId');
  if (typeof d.createdAt !== 'string') throw bad('createdAt');
  if (!Array.isArray(d.folders) || !d.folders.every((f) => typeof f === 'string')) throw bad('folders');
  return {
    schemaVersion: d.schemaVersion,
    vaultId: d.vaultId,
    createdAt: d.createdAt,
    folders: d.folders as string[],
  };
}

async function readConfig(file: string): Promise<VaultConfig | null> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return null;
    throw new SecondBrainError('IO_ERROR', (error as Error).message);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SecondBrainError('INVALID_CONFIG', 'config.json illisible : réparez-le ou supprimez-le.');
  }
  return parseConfig(data);
}

async function writeConfigNew(file: string, config: VaultConfig): Promise<void> {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const handle = await fs.open(tmp, 'wx');
    try {
      await handle.writeFile(JSON.stringify(config, null, 2) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw new SecondBrainError('IO_ERROR', `Écriture de config.json impossible : ${(error as Error).message}`);
  }
}

function assertAbsolute(rootDir: unknown): string {
  if (typeof rootDir !== 'string' || rootDir.trim() === '' || rootDir.includes('\u0000')) {
    throw new SecondBrainError('INVALID_ROOT', 'Dossier racine invalide.');
  }
  if (!path.isAbsolute(rootDir)) {
    throw new SecondBrainError('INVALID_ROOT', 'Le dossier racine doit être un chemin absolu.');
  }
  return path.resolve(rootDir);
}

async function resolveRoot(rootDir: unknown, createRoot: boolean): Promise<string> {
  const resolved = assertAbsolute(rootDir);
  assertSafeRoot(resolved);
  try {
    await fs.stat(resolved);
  } catch (error) {
    if (!isNotFound(error)) throw new SecondBrainError('IO_ERROR', (error as Error).message);
    if (!createRoot) throw new SecondBrainError('NOT_FOUND', 'Dossier racine introuvable.');
    await fs.mkdir(resolved, { recursive: true });
  }
  const real = await fs.realpath(resolved);
  assertSafeRoot(real);
  if (!(await fs.stat(real)).isDirectory()) {
    throw new SecondBrainError('INVALID_ROOT', 'La racine doit être un dossier.');
  }
  return real;
}

function requireDirectory(entry: Dirent): void {
  if (entry.isSymbolicLink()) {
    throw new SecondBrainError('INVALID_ROOT', `« ${entry.name} » est un lien symbolique : refusé.`);
  }
  if (!entry.isDirectory()) {
    throw new SecondBrainError('INVALID_ROOT', `« ${entry.name} » existe mais n'est pas un dossier.`);
  }
}

/**
 * Prépare un coffre : crée les 9 dossiers manquants et `.secondbrain/`.
 * Idempotent : ne modifie, ne supprime et n'écrase jamais rien d'existant.
 */
export async function initVault(rootDir: string, options: InitOptions = {}): Promise<InitReport> {
  const real = await resolveRoot(rootDir, options.createRoot === true);
  const entries = await fs.readdir(real, { withFileTypes: true });
  const byKey = new Map(entries.map((e) => [norm(e.name), e]));

  const folderKeys = new Set(VAULT_FOLDERS.map(norm));
  const visible = entries.filter((e) => !e.name.startsWith('.'));
  const knownVault =
    byKey.has(INTERNAL_DIR) || byKey.has('.obsidian') || visible.every((e) => folderKeys.has(norm(e.name)));
  if (!knownVault && !options.allowNonEmpty) {
    throw new SecondBrainError(
      'INVALID_ROOT',
      'Ce dossier contient déjà des fichiers et n\'est pas un coffre : confirmez explicitement pour l\'utiliser.',
    );
  }

  const createdFolders: string[] = [];
  const existingFolders: string[] = [];
  for (const name of VAULT_FOLDERS) {
    const found = byKey.get(norm(name));
    if (found) {
      requireDirectory(found);
      existingFolders.push(found.name);
    } else {
      await fs.mkdir(path.join(real, name));
      createdFolders.push(name);
    }
  }

  const createdInternal: string[] = [];
  const internalEntry = byKey.get(INTERNAL_DIR);
  const internalName = internalEntry ? internalEntry.name : INTERNAL_DIR;
  const internalAbs = path.join(real, internalName);
  if (internalEntry) {
    requireDirectory(internalEntry);
  } else {
    await fs.mkdir(internalAbs);
    createdInternal.push(INTERNAL_DIR);
  }
  const innerEntries = await fs.readdir(internalAbs, { withFileTypes: true });
  const innerByKey = new Map(innerEntries.map((e) => [norm(e.name), e]));
  for (const sub of INTERNAL_SUBFOLDERS) {
    const found = innerByKey.get(sub);
    if (found) {
      requireDirectory(found);
    } else {
      await fs.mkdir(path.join(internalAbs, sub));
      createdInternal.push(`${INTERNAL_DIR}/${sub}`);
    }
  }

  const configFile = path.join(internalAbs, CONFIG_FILE);
  let config = await readConfig(configFile);
  let configCreated = false;
  if (!config) {
    config = {
      schemaVersion: SCHEMA_VERSION,
      vaultId: randomUUID(),
      createdAt: new Date().toISOString(),
      folders: [...VAULT_FOLDERS],
    };
    await writeConfigNew(configFile, config);
    configCreated = true;
  }

  return {
    root: real,
    vaultId: config.vaultId,
    createdFolders,
    existingFolders,
    createdInternal,
    configCreated,
    isObsidianVault: byKey.has('.obsidian'),
  };
}

/** Examine un dossier sans rien modifier. */
export async function checkVault(rootDir: string): Promise<VaultStatus> {
  const resolved = assertAbsolute(rootDir);
  let real: string;
  try {
    real = await fs.realpath(resolved);
    if (!(await fs.stat(real)).isDirectory()) throw new SecondBrainError('INVALID_ROOT', 'La racine doit être un dossier.');
  } catch (error) {
    if (error instanceof SecondBrainError) throw error;
    if (isNotFound(error)) {
      return {
        root: resolved, exists: false, missingFolders: [...VAULT_FOLDERS], hasConfig: false,
        configValid: false, vaultId: null, isObsidianVault: false, complete: false,
      };
    }
    throw new SecondBrainError('IO_ERROR', (error as Error).message);
  }

  const entries = await fs.readdir(real, { withFileTypes: true });
  const byKey = new Map(entries.map((e) => [norm(e.name), e]));
  const missingFolders = VAULT_FOLDERS.filter((name) => {
    const found = byKey.get(norm(name));
    return !found || !found.isDirectory();
  });

  const internal = byKey.get(INTERNAL_DIR);
  let config: VaultConfig | null = null;
  let hasConfig = false;
  let configValid = false;
  if (internal && internal.isDirectory()) {
    try {
      config = await readConfig(path.join(real, internal.name, CONFIG_FILE));
      hasConfig = config !== null;
      configValid = config !== null;
    } catch (error) {
      if (!(error instanceof SecondBrainError) || error.code !== 'INVALID_CONFIG') throw error;
      hasConfig = true;
    }
  }

  return {
    root: real,
    exists: true,
    missingFolders: [...missingFolders],
    hasConfig,
    configValid,
    vaultId: config ? config.vaultId : null,
    isObsidianVault: byKey.has('.obsidian'),
    complete: missingFolders.length === 0 && configValid,
  };
}

/** Ouvre un coffre déjà initialisé et renvoie le NoteStore prêt à l'emploi. */
export async function openVault(rootDir: string): Promise<{ store: NoteStore; config: VaultConfig }> {
  const status = await checkVault(rootDir);
  if (!status.exists || !status.configValid) {
    throw new SecondBrainError('NOT_FOUND', 'Coffre non initialisé : lancez d\'abord l\'initialisation.');
  }
  const configPath = path.join(status.root, INTERNAL_DIR, CONFIG_FILE);
  const config = await readConfig(configPath);
  if (!config) throw new SecondBrainError('NOT_FOUND', 'Coffre non initialisé.');
  return { store: await NoteStore.open(status.root), config };
}

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SecondBrainError } from './errors.ts';
import { NOTE_EXTENSION, normalizeNotePath, normalizeRelPath, resolveInside } from './paths.ts';

export const MAX_NOTE_BYTES = 5 * 1024 * 1024;

export interface NoteFile {
  path: string;
  content: string;
  /** SHA-256 du contenu : sert à détecter qu'une note a changé entre la lecture et l'écriture. */
  hash: string;
  size: number;
  mtimeMs: number;
}

export interface WriteOptions {
  /** Refuse d'écrire si la note existe déjà. */
  createOnly?: boolean;
  /** Refuse d'écrire si le contenu actuel n'a pas ce hash (modification concurrente). */
  expectedHash?: string;
  /** Écrase sans condition. À réserver aux actions explicites de l'utilisateur. */
  overwrite?: boolean;
}

export function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function isNotFound(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

export class NoteStore {
  /** Chemin réel (sans lien symbolique) du dossier racine. */
  readonly root: string;

  private constructor(root: string) {
    this.root = root;
  }

  static async open(rootDir: string): Promise<NoteStore> {
    let real: string;
    try {
      real = await fs.realpath(rootDir);
      const stat = await fs.stat(real);
      if (!stat.isDirectory()) throw new SecondBrainError('INVALID_PATH', 'La racine doit être un dossier.');
    } catch (error) {
      if (error instanceof SecondBrainError) throw error;
      if (isNotFound(error)) throw new SecondBrainError('NOT_FOUND', 'Dossier racine introuvable.');
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
    return new NoteStore(real);
  }

  async exists(rel: string): Promise<boolean> {
    const { abs } = resolveInside(this.root, normalizeNotePath(rel));
    try {
      return (await fs.stat(abs)).isFile();
    } catch (error) {
      if (isNotFound(error)) return false;
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
  }

  async read(rel: string): Promise<NoteFile> {
    const { rel: clean, abs } = resolveInside(this.root, normalizeNotePath(rel));
    try {
      const stat = await fs.stat(abs);
      if (!stat.isFile()) throw new SecondBrainError('NOT_FOUND', `Note introuvable : ${clean}`);
      if (stat.size > MAX_NOTE_BYTES) throw new SecondBrainError('TOO_LARGE', `Note trop volumineuse : ${clean}`);
      const content = await fs.readFile(abs, 'utf8');
      return { path: clean, content, hash: hashContent(content), size: stat.size, mtimeMs: stat.mtimeMs };
    } catch (error) {
      if (error instanceof SecondBrainError) throw error;
      if (isNotFound(error)) throw new SecondBrainError('NOT_FOUND', `Note introuvable : ${clean}`);
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
  }

  async write(rel: string, content: string, options: WriteOptions = {}): Promise<NoteFile> {
    if (!options.createOnly && options.expectedHash === undefined && !options.overwrite) {
      throw new SecondBrainError(
        'MISSING_PRECONDITION',
        'Précisez createOnly, expectedHash ou overwrite pour écrire une note.',
      );
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_BYTES) {
      throw new SecondBrainError('TOO_LARGE', 'Note trop volumineuse (5 Mo maximum).');
    }

    const { rel: clean, abs } = resolveInside(this.root, normalizeNotePath(rel));

    let current: NoteFile | null = null;
    try {
      current = await this.read(clean);
    } catch (error) {
      if (!(error instanceof SecondBrainError) || error.code !== 'NOT_FOUND') throw error;
    }

    if (options.createOnly && current) {
      throw new SecondBrainError('ALREADY_EXISTS', `La note existe déjà : ${clean}`);
    }
    if (options.expectedHash !== undefined) {
      if (!current) throw new SecondBrainError('NOT_FOUND', `Note introuvable : ${clean}`);
      if (current.hash !== options.expectedHash) {
        throw new SecondBrainError('CONFLICT', `La note a été modifiée entre-temps : ${clean}`);
      }
    }

    const dir = path.dirname(abs);
    const tmp = path.join(dir, `.${path.basename(abs)}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      await fs.mkdir(dir, { recursive: true });
      const handle = await fs.open(tmp, 'wx');
      try {
        await handle.writeFile(content, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmp, abs);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw new SecondBrainError('IO_ERROR', `Écriture impossible : ${(error as Error).message}`);
    }
    return this.read(clean);
  }

  async readIfExists(rel: string): Promise<NoteFile | null> {
    try {
      return await this.read(rel);
    } catch (error) {
      if (error instanceof SecondBrainError && error.code === 'NOT_FOUND') return null;
      throw error;
    }
  }

  /** Supprime une note. Exige expectedHash (ou force) : jamais de suppression à l'aveugle. */
  async delete(rel: string, options: { expectedHash?: string; force?: boolean } = {}): Promise<void> {
    if (options.expectedHash === undefined && !options.force) {
      throw new SecondBrainError('MISSING_PRECONDITION', 'Précisez expectedHash ou force pour supprimer une note.');
    }
    const current = await this.read(rel);
    if (options.expectedHash !== undefined && current.hash !== options.expectedHash) {
      throw new SecondBrainError('CONFLICT', `La note a été modifiée entre-temps : ${current.path}`);
    }
    const { abs } = resolveInside(this.root, current.path);
    try {
      await fs.unlink(abs);
    } catch (error) {
      throw new SecondBrainError('IO_ERROR', `Suppression impossible : ${(error as Error).message}`);
    }
  }

  /** Déplace ou renomme une note. N'écrase jamais une note existante. */
  async move(from: string, to: string): Promise<NoteFile> {
    const source = resolveInside(this.root, normalizeNotePath(from));
    const target = resolveInside(this.root, normalizeNotePath(to));
    if (source.rel === target.rel) throw new SecondBrainError('INVALID_PATH', 'Source et destination identiques.');
    await this.read(source.rel);
    if (await this.exists(target.rel)) {
      throw new SecondBrainError('ALREADY_EXISTS', `La destination existe déjà : ${target.rel}`);
    }
    try {
      await fs.mkdir(path.dirname(target.abs), { recursive: true });
      try {
        await fs.link(source.abs, target.abs); // échoue si la destination apparaît entre-temps
        await fs.unlink(source.abs);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EEXIST') throw new SecondBrainError('ALREADY_EXISTS', `La destination existe déjà : ${target.rel}`);
        if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV' && code !== 'EINVAL') throw error;
        await fs.rename(source.abs, target.abs); // systèmes de fichiers sans liens physiques
      }
    } catch (error) {
      if (error instanceof SecondBrainError) throw error;
      throw new SecondBrainError('IO_ERROR', `Déplacement impossible : ${(error as Error).message}`);
    }
    return this.read(target.rel);
  }

  /** Liste les notes .md du coffre (éléments cachés et liens symboliques ignorés). */
  async list(): Promise<string[]> {
    const results: string[] = [];
    const walk = async (relDir: string): Promise<void> => {
      const absDir = relDir === '' ? this.root : path.join(this.root, ...relDir.split('/'));
      const entries = await fs.readdir(absDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
        if (entry.isDirectory()) await walk(rel);
        else if (entry.isFile() && entry.name.toLowerCase().endsWith(NOTE_EXTENSION)) results.push(rel);
      }
    };
    try {
      await walk('');
    } catch (error) {
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
    return results.sort();
  }

  async createFolder(rel: string): Promise<string> {
    const { rel: clean, abs } = resolveInside(this.root, normalizeRelPath(rel));
    try {
      await fs.mkdir(abs, { recursive: true });
    } catch (error) {
      throw new SecondBrainError('INVALID_PATH', `Création impossible : ${(error as Error).message}`);
    }
    return clean;
  }
}

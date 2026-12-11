import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SecondBrainError } from './errors.ts';

const HASH_RE = /^[0-9a-f]{64}$/;
const CHUNK = 1024 * 1024;

export type BlobCheck = 'ok' | 'missing' | 'corrupt';

/** Magasin d'octets adressé par contenu (SHA-256) : un même fichier n'est stocké qu'une fois, quel que soit le nombre de sauvegardes. */
export class BlobStore {
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  static isHash(value: unknown): value is string {
    return typeof value === 'string' && HASH_RE.test(value);
  }

  fileFor(hash: string): string {
    if (!BlobStore.isHash(hash)) throw new SecondBrainError('INVALID_PATH', 'Identifiant de contenu invalide.');
    return path.join(this.dir, hash.slice(0, 2), hash);
  }

  async size(hash: string): Promise<number | null> {
    try {
      const stat = await fs.stat(this.fileFor(hash));
      return stat.isFile() ? stat.size : null;
    } catch (error) {
      if (error instanceof SecondBrainError) throw error;
      return null;
    }
  }

  async has(hash: string): Promise<boolean> {
    return (await this.size(hash)) !== null;
  }

  /** Empreinte d'un fichier, lu par morceaux. */
  async hashFile(file: string): Promise<{ hash: string; size: number }> {
    const hash = createHash('sha256');
    const handle = await fs.open(file, 'r');
    let size = 0;
    try {
      const buffer = Buffer.allocUnsafe(CHUNK);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, CHUNK, null);
        if (bytesRead === 0) break;
        hash.update(buffer.subarray(0, bytesRead));
        size += bytesRead;
      }
    } finally {
      await handle.close();
    }
    return { hash: hash.digest('hex'), size };
  }

  /** Copie un fichier dans le magasin en calculant son empreinte en un seul passage. */
  async putFile(source: string): Promise<{ hash: string; size: number }> {
    await fs.mkdir(this.dir, { recursive: true });
    const tmp = path.join(this.dir, `.incoming.${randomBytes(6).toString('hex')}.tmp`);
    const hash = createHash('sha256');
    let size = 0;
    try {
      const src = await fs.open(source, 'r');
      try {
        const dst = await fs.open(tmp, 'wx');
        try {
          const buffer = Buffer.allocUnsafe(CHUNK);
          for (;;) {
            const { bytesRead } = await src.read(buffer, 0, CHUNK, null);
            if (bytesRead === 0) break;
            hash.update(buffer.subarray(0, bytesRead));
            await dst.write(buffer, 0, bytesRead);
            size += bytesRead;
          }
          await dst.sync();
        } finally {
          await dst.close();
        }
      } finally {
        await src.close();
      }
      const digest = hash.digest('hex');
      const target = this.fileFor(digest);
      if (await this.has(digest)) {
        await fs.rm(tmp, { force: true });
      } else {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.rename(tmp, target);
      }
      return { hash: digest, size };
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async verify(hash: string): Promise<BlobCheck> {
    const file = this.fileFor(hash);
    try {
      const actual = await this.hashFile(file);
      return actual.hash === hash ? 'ok' : 'corrupt';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
  }

  /**
   * Écrit le contenu `hash` dans `dest` (remplacement atomique), en vérifiant l'empreinte pendant la copie.
   * En cas de contenu altéré, rien n'est écrit à la destination.
   */
  async copyTo(hash: string, dest: string, mtimeMs?: number): Promise<void> {
    const source = this.fileFor(hash);
    const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.${randomBytes(6).toString('hex')}.tmp`);
    const digest = createHash('sha256');
    try {
      const src = await fs.open(source, 'r');
      try {
        const dst = await fs.open(tmp, 'wx');
        try {
          const buffer = Buffer.allocUnsafe(CHUNK);
          for (;;) {
            const { bytesRead } = await src.read(buffer, 0, CHUNK, null);
            if (bytesRead === 0) break;
            digest.update(buffer.subarray(0, bytesRead));
            await dst.write(buffer, 0, bytesRead);
          }
          await dst.sync();
        } finally {
          await dst.close();
        }
      } finally {
        await src.close();
      }
      if (digest.digest('hex') !== hash) {
        throw new SecondBrainError('IO_ERROR', 'Sauvegarde altérée : le contenu ne correspond plus à son empreinte.');
      }
      if (mtimeMs !== undefined && Number.isFinite(mtimeMs)) {
        const t = new Date(mtimeMs);
        await fs.utimes(tmp, t, t);
      }
      await fs.rename(tmp, dest);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      if (error instanceof SecondBrainError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !(await this.has(hash))) {
        throw new SecondBrainError('NOT_FOUND', 'Contenu manquant dans la sauvegarde.');
      }
      throw new SecondBrainError('IO_ERROR', `Écriture impossible : ${(error as Error).message}`);
    }
  }

  async list(): Promise<Array<{ hash: string; size: number; mtimeMs: number }>> {
    const out: Array<{ hash: string; size: number; mtimeMs: number }> = [];
    let prefixes: string[];
    try {
      prefixes = await fs.readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return out;
      throw new SecondBrainError('IO_ERROR', (error as Error).message);
    }
    for (const prefix of prefixes) {
      if (!/^[0-9a-f]{2}$/.test(prefix)) continue;
      for (const name of await fs.readdir(path.join(this.dir, prefix))) {
        if (!BlobStore.isHash(name) || !name.startsWith(prefix)) continue;
        const stat = await fs.stat(path.join(this.dir, prefix, name));
        out.push({ hash: name, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
    return out;
  }

  async remove(hash: string): Promise<void> {
    await fs.rm(this.fileFor(hash), { force: true });
  }
}

import { createHash, randomUUID } from 'crypto'
import { createReadStream, createWriteStream, existsSync } from 'fs'
import { mkdir, readdir, rename, rm, rmdir, stat } from 'fs/promises'
import { pipeline } from 'stream/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'path'
import { isValidStoredPath, safeStoredName, storageRelPath } from '../../shared/documents'

export class StoreError extends Error {
  readonly code: 'NOT_A_FILE' | 'TOO_BIG' | 'READ_FAILED' | 'INVALID_PATH'
  constructor(code: StoreError['code'], message: string) {
    super(message)
    this.name = 'StoreError'
    this.code = code
  }
}

/** Chemin absolu d'un fichier stocké. Refuse tout chemin qui n'a pas la forme exacte produite par l'application ou qui sortirait du dossier. */
export function resolveInside(root: string, rel: string): string {
  if (!isValidStoredPath(rel)) throw new StoreError('INVALID_PATH', 'Chemin de fichier invalide.')
  const abs = resolve(root, ...rel.split('/'))
  const r = relative(resolve(root), abs)
  if (r === '' || r.startsWith('..') || isAbsolute(r)) throw new StoreError('INVALID_PATH', 'Chemin de fichier invalide.')
  return abs
}

export function blobExists(root: string, rel: string): boolean {
  try {
    return existsSync(resolveInside(root, rel))
  } catch {
    return false
  }
}

export interface StoredFile { rel: string; sha256: string; sizeBytes: number; reused: boolean }

/**
 * Copie un fichier dans le stockage : lecture en flux (jamais chargé en mémoire), empreinte SHA-256 calculée pendant la copie,
 * écriture dans un fichier temporaire puis renommage (jamais de fichier à moitié copié à l'emplacement final).
 * Si le même contenu est déjà stocké, rien n'est copié : le fichier existant est réutilisé.
 */
export async function importFileTo(root: string, srcPath: string, maxBytes: number): Promise<StoredFile> {
  let info
  try {
    info = await stat(srcPath)
  } catch {
    throw new StoreError('READ_FAILED', 'Fichier introuvable ou illisible.')
  }
  if (!info.isFile()) throw new StoreError('NOT_A_FILE', 'Ce n’est pas un fichier (un dossier ne peut pas être importé).')
  if (info.size > maxBytes) throw new StoreError('TOO_BIG', `Fichier trop volumineux (maximum ${Math.round(maxBytes / (1024 * 1024))} Mo).`)

  const tmpDir = join(root, '.tmp')
  await mkdir(tmpDir, { recursive: true })
  const tmp = join(tmpDir, `${randomUUID()}.part`)
  const hash = createHash('sha256')
  let size = 0
  try {
    await pipeline(
      createReadStream(srcPath),
      async function* (source: AsyncIterable<Buffer>) {
        for await (const chunk of source) {
          size += chunk.length
          if (size > maxBytes) throw new StoreError('TOO_BIG', `Fichier trop volumineux (maximum ${Math.round(maxBytes / (1024 * 1024))} Mo).`)
          hash.update(chunk)
          yield chunk
        }
      },
      createWriteStream(tmp, { flags: 'wx' })
    )
  } catch (e) {
    await rm(tmp, { force: true })
    if (e instanceof StoreError) throw e
    throw new StoreError('READ_FAILED', 'Lecture du fichier impossible.')
  }

  const sha256 = hash.digest('hex')
  const dir = join(root, sha256.slice(0, 2), sha256)

  // Même contenu déjà stocké ? Alors on le réutilise.
  try {
    for (const name of await readdir(dir)) {
      const rel = storageRelPath(sha256, name)
      if (!isValidStoredPath(rel)) continue
      const s = await stat(join(dir, name))
      if (s.isFile() && s.size === size) {
        await rm(tmp, { force: true })
        return { rel, sha256, sizeBytes: size, reused: true }
      }
    }
  } catch {
    // dossier absent : premier import de ce contenu
  }

  const rel = storageRelPath(sha256, safeStoredName(basename(srcPath)))
  await mkdir(dir, { recursive: true })
  await rename(tmp, resolveInside(root, rel))
  return { rel, sha256, sizeBytes: size, reused: false }
}

/** Supprime un fichier stocké et ses dossiers devenus vides. Sans erreur si le fichier n'existe déjà plus. */
export async function removeBlob(root: string, rel: string): Promise<void> {
  const abs = resolveInside(root, rel)
  await rm(abs, { force: true })
  for (const dir of [dirname(abs), dirname(dirname(abs))]) {
    try { await rmdir(dir) } catch { break }
  }
}

/** Au démarrage : supprime les copies interrompues (fichiers temporaires). */
export async function cleanupTmp(root: string): Promise<void> {
  await rm(join(root, '.tmp'), { recursive: true, force: true })
}

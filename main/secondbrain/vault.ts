// Un coffre ouvert : fichiers (TrackedStore, journalisé), index SQLite, mémoire typée et sauvegardes.
// Utilisé à l'identique par l'application et par le serveur MCP.
import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'fs/promises'
import { randomBytes } from 'crypto'
import { join } from 'path'
import { BackupManager, INTERNAL_DIR, Memory, TrackedStore, VaultIndex } from './core'

export class SbVault {
  readonly root: string
  readonly tracked: TrackedStore
  readonly index: VaultIndex
  readonly memory: Memory
  readonly backups: BackupManager
  private stopAuto: (() => void) | null = null

  private constructor(root: string, tracked: TrackedStore, index: VaultIndex, backups: BackupManager) {
    this.root = root
    this.tracked = tracked
    this.index = index
    this.memory = Memory.open(tracked, index)
    this.backups = backups
  }

  static async open(root: string): Promise<SbVault> {
    const tracked = await TrackedStore.open(root)
    const index = await VaultIndex.open(tracked)
    await index.sync()
    const backups = await BackupManager.open(tracked)
    return new SbVault(tracked.store.root, tracked, index, backups)
  }

  /** Sauvegardes automatiques du coffre (une au démarrage si quelque chose a changé, puis un contrôle régulier). */
  startAutoBackups(onError: (e: Error) => void): void {
    if (this.stopAuto) return
    const detachBulk = this.backups.attach()
    const auto = this.backups.startAuto({ onError })
    this.stopAuto = () => { auto.stop(); detachBulk() }
  }

  close(): void {
    this.stopAuto?.()
    this.stopAuto = null
    this.index.close()
  }

  /* -- fichiers internes (.secondbrain) ------------------------------------- */

  internal(...parts: string[]): string {
    return join(this.root, INTERNAL_DIR, ...parts)
  }

  async readJson<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(this.internal(name), 'utf8')) as T
    } catch {
      return fallback
    }
  }

  async writeJson(name: string, value: unknown): Promise<void> {
    const file = this.internal(name)
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
    await writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
    await rename(tmp, file)
  }

  async appendLine(name: string, value: unknown): Promise<void> {
    await appendFile(this.internal(name), JSON.stringify(value) + '\n', 'utf8')
  }

  async readLines<T>(name: string, limit: number): Promise<T[]> {
    let text = ''
    try {
      text = await readFile(this.internal(name), 'utf8')
    } catch {
      return []
    }
    const out: T[] = []
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      if (!lines[i].trim()) continue
      try { out.push(JSON.parse(lines[i]) as T) } catch { /* ligne abîmée : ignorée */ }
    }
    return out
  }

  /* -- demandes d'approbation (.secondbrain/pending) ------------------------ */

  async addPending(request: object): Promise<string> {
    const id = `apr_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`
    await mkdir(this.internal('pending'), { recursive: true })
    await writeFile(this.internal('pending', `${id}.json`), JSON.stringify({ id, ...request }, null, 2), 'utf8')
    return id
  }

  async listPending<T>(): Promise<T[]> {
    let names: string[] = []
    try { names = await readdir(this.internal('pending')) } catch { return [] }
    const out: T[] = []
    for (const n of names.filter((x) => /^apr_[a-z0-9_]+\.json$/.test(x)).sort()) {
      try { out.push(JSON.parse(await readFile(this.internal('pending', n), 'utf8')) as T) } catch { /* ignorée */ }
    }
    return out
  }

  async removePending(id: string): Promise<void> {
    if (!/^apr_[a-z0-9_]+$/.test(id)) throw new Error('Identifiant de demande invalide.')
    await rm(this.internal('pending', `${id}.json`), { force: true })
  }
}

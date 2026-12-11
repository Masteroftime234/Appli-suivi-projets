// Sauvegardes complètes (ZIP) : création, vérification d'intégrité, restauration protégée contre les interruptions.
// Ce fichier n'importe rien d'Electron : il est testé sur de vraies bases SQLite et de vrais fichiers.
//
// Contenu d'une sauvegarde :
//   data/suivi-projets.db   copie cohérente de la base (SQLite « VACUUM INTO », sûre même pendant l'utilisation)
//   data.json               toutes les données en JSON (permet l'import « fusion »)
//   files/…                 fichiers importés dans l'application
//   manifest.json           liste des fichiers avec taille et empreinte SHA-256 (écrit en dernier)
//
// Protection contre les interruptions :
//   • l'archive est écrite sous un nom provisoire « .part », puis renommée seulement quand elle est complète ;
//   • la restauration décompresse et vérifie TOUT dans un dossier à part avant de toucher aux données ;
//   • l'échange des dossiers se fait par renommages, avec un fichier témoin : si l'ordinateur s'éteint au milieu,
//     le démarrage suivant remet automatiquement les anciennes données en place.

import { PrismaClient } from '@prisma/client'
import { createHash, randomUUID } from 'crypto'
import {
  closeSync, createReadStream, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync,
  rmSync, statSync, writeFileSync, writeSync
} from 'fs'
import { basename, dirname, join } from 'path'
import { Unzip, UnzipInflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import {
  BACKUP_FORMAT, BACKUP_FORMAT_VERSION, backupFileName, isSafeArchivePath, parseBackupKind, uniqueName,
  type BackupInfo, type BackupKind, type BackupManifest, type ManifestEntry, type VerifyReport
} from '../../shared/backup'
import { exportAll } from './transfer'

const DB_ENTRY = 'data/suivi-projets.db'
const ALREADY_COMPRESSED = /\.(zip|7z|rar|gz|bz2|xz|png|jpe?g|gif|webp|avif|mp3|mp4|m4a|mov|avi|mkv|webm|pdf|docx|xlsx|pptx|odt|ods|odp)$/i

export interface BackupContext {
  db: PrismaClient
  /** Dossier de la base actuelle (contient suivi-projets.db). */
  filesDir: string
  appVersion: string
  schemaVersion: number
}

// ───────── Utilitaires ─────────

function sqlString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`
}

function listFiles(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue // .tmp (copies interrompues)
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name
    if (ent.isDirectory()) out.push(...listFiles(join(dir, ent.name), rel))
    else if (ent.isFile()) out.push(rel)
  }
  return out.sort()
}

async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer)
  return h.digest('hex')
}

/** Copie cohérente de la base, même pendant que l'application l'utilise. */
export async function snapshotDatabase(db: PrismaClient, dest: string): Promise<void> {
  rmSync(dest, { force: true })
  await db.$executeRawUnsafe(`VACUUM INTO ${sqlString(dest)}`)
}

export async function countRows(db: PrismaClient): Promise<Record<string, number>> {
  const [projects, tasks, sessions, documents, folders, categories, events] = await Promise.all([
    db.project.count(), db.task.count(), db.session.count(), db.document.count(), db.folder.count(), db.category.count(), db.calendarEvent.count()
  ])
  return { projects, tasks, sessions, documents, folders, categories, events }
}

// ───────── Création ─────────

export async function createBackup(ctx: BackupContext, destDir: string, kind: BackupKind, now: Date = new Date()): Promise<BackupInfo> {
  mkdirSync(destDir, { recursive: true })
  const work = join(destDir, `.tmp-${randomUUID()}`)
  mkdirSync(work, { recursive: true })
  const name = uniqueName(backupFileName(kind, now), (n) => existsSync(join(destDir, n)) || existsSync(join(destDir, n + '.part')))
  const finalPath = join(destDir, name)
  const partPath = finalPath + '.part'
  let fd: number | null = null
  try {
    // 1) Copie de la base + export JSON
    const dbCopy = join(work, 'db.sqlite')
    await snapshotDatabase(ctx.db, dbCopy)
    const counts = await countRows(ctx.db)
    const json = Buffer.from(JSON.stringify(await exportAll(ctx.db, ctx.schemaVersion, now)))

    // 2) Archive écrite en flux (aucun fichier n'est chargé entièrement en mémoire, sauf le JSON)
    fd = openSync(partPath, 'wx')
    const out = fd
    let zipError: Error | null = null
    let finished!: () => void
    const done = new Promise<void>((resolve) => { finished = resolve })
    const zip = new Zip((err, chunk, final) => {
      if (err) { zipError = err; finished(); return }
      writeSync(out, chunk)
      if (final) finished()
    })
    const entries: ManifestEntry[] = []

    const addBuffer = (path: string, data: Buffer): void => {
      const f = new ZipDeflate(path, { level: 6 })
      zip.add(f)
      f.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), true)
      entries.push({ path, size: data.length, sha256: createHash('sha256').update(data).digest('hex') })
    }
    const addFile = async (path: string, src: string): Promise<void> => {
      const f = ALREADY_COMPRESSED.test(src) ? new ZipPassThrough(path) : new ZipDeflate(path, { level: 6 })
      zip.add(f)
      const h = createHash('sha256')
      let size = 0
      for await (const chunk of createReadStream(src, { highWaterMark: 1 << 20 })) {
        const b = chunk as Buffer
        h.update(b)
        size += b.length
        f.push(new Uint8Array(b.buffer, b.byteOffset, b.byteLength))
      }
      f.push(new Uint8Array(0), true)
      entries.push({ path, size, sha256: h.digest('hex') })
    }

    await addFile(DB_ENTRY, dbCopy)
    addBuffer('data.json', json)
    for (const rel of listFiles(ctx.filesDir)) await addFile(`files/${rel}`, join(ctx.filesDir, ...rel.split('/')))
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, kind, createdAt: now.toISOString(),
      appVersion: ctx.appVersion, schemaVersion: ctx.schemaVersion, counts, entries
    }
    const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2))
    const mf = new ZipDeflate('manifest.json', { level: 6 })
    zip.add(mf)
    mf.push(new Uint8Array(manifestBuf), true)
    zip.end()
    await done
    if (zipError) throw zipError

    // 3) Écriture forcée sur le disque, puis renommage (l'archive n'apparaît sous son vrai nom que complète)
    fsyncSync(out)
    closeSync(out)
    fd = null
    renameSync(partPath, finalPath)
    // Copie du manifeste à côté de l'archive : l'historique s'affiche sans relire chaque archive.
    writeFileSync(finalPath.replace(/\.zip$/, '.manifest.json'), manifestBuf)
    return { path: finalPath, fileName: name, sizeBytes: statSync(finalPath).size, createdAt: manifest.createdAt, kind, schemaVersion: ctx.schemaVersion, counts }
  } catch (e) {
    if (fd !== null) { try { closeSync(fd) } catch { /* déjà fermé */ } }
    rmSync(partPath, { force: true })
    throw e
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

// ───────── Historique ─────────

export function listBackups(dir: string): BackupInfo[] {
  if (!existsSync(dir)) return []
  const out: BackupInfo[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.zip')) continue
    const path = join(dir, name)
    let st
    try { st = statSync(path) } catch { continue }
    if (!st.isFile()) continue
    let manifest: Partial<BackupManifest> | null = null
    try { manifest = JSON.parse(readFileSync(path.replace(/\.zip$/, '.manifest.json'), 'utf8')) as Partial<BackupManifest> } catch { manifest = null }
    out.push({
      path, fileName: name, sizeBytes: st.size,
      createdAt: typeof manifest?.createdAt === 'string' ? manifest.createdAt : st.mtime.toISOString(),
      kind: parseBackupKind(name),
      schemaVersion: typeof manifest?.schemaVersion === 'number' ? manifest.schemaVersion : null,
      counts: manifest?.counts && typeof manifest.counts === 'object' ? manifest.counts : null
    })
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

/** Supprime une sauvegarde et sa fiche (uniquement des fichiers .zip de sauvegarde, dans le dossier indiqué). */
export function deleteBackup(dir: string, fileName: string): void {
  if (basename(fileName) !== fileName || !fileName.endsWith('.zip') || parseBackupKind(fileName) === null) throw new Error('Nom de sauvegarde invalide.')
  rmSync(join(dir, fileName), { force: true })
  rmSync(join(dir, fileName.replace(/\.zip$/, '.manifest.json')), { force: true })
}

// ───────── Décompression + vérification ─────────

/**
 * Décompresse l'archive dans `staging` (qui doit être vide ou absent) et vérifie :
 * forme des chemins, présence et empreinte SHA-256 de chaque fichier du manifeste, intégrité SQLite, version du schéma.
 */
export async function extractAndVerify(zipPath: string, staging: string, latestSchema: number): Promise<VerifyReport> {
  const problems: string[] = []
  const warnings: string[] = []
  const found = new Map<string, { size: number; sha256: string }>()
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })

  if (!existsSync(zipPath)) return { ok: false, problems: ['Fichier de sauvegarde introuvable.'], warnings, manifest: null, counts: null }

  try {
    await new Promise<void>((resolve, reject) => {
      const uz = new Unzip()
      uz.register(UnzipInflate)
      let pending = 0
      let ended = false
      const check = (): void => { if (ended && pending === 0) resolve() }
      uz.onfile = (file) => {
        const path = file.name
        if (path.endsWith('/')) return
        if (!isSafeArchivePath(path)) { problems.push(`Chemin refusé dans l'archive : ${path.slice(0, 120)}`); return }
        if (found.has(path)) { problems.push(`Fichier en double dans l'archive : ${path}`); return }
        const dest = join(staging, ...path.split('/'))
        mkdirSync(dirname(dest), { recursive: true })
        const fd = openSync(dest, 'wx')
        const h = createHash('sha256')
        let size = 0
        pending += 1
        file.ondata = (err, chunk, final) => {
          if (err) { closeSync(fd); reject(err); return }
          h.update(chunk)
          size += chunk.length
          writeSync(fd, chunk)
          if (final) {
            closeSync(fd)
            found.set(path, { size, sha256: h.digest('hex') })
            pending -= 1
            check()
          }
        }
        file.start()
      }
      const rs = createReadStream(zipPath, { highWaterMark: 1 << 20 })
      rs.on('data', (c) => {
        try { uz.push(new Uint8Array((c as Buffer).buffer, (c as Buffer).byteOffset, (c as Buffer).byteLength)) } catch (e) { rs.destroy(); reject(e) }
      })
      rs.on('end', () => {
        try { uz.push(new Uint8Array(0), true) } catch (e) { reject(e); return }
        ended = true
        check()
      })
      rs.on('error', reject)
    })
  } catch (e) {
    problems.push(`Archive illisible ou endommagée (${e instanceof Error ? e.message : String(e)}).`)
    return { ok: false, problems, warnings, manifest: null, counts: null }
  }

  // Manifeste
  let manifest: BackupManifest | null = null
  try {
    const raw = JSON.parse(readFileSync(join(staging, 'manifest.json'), 'utf8')) as BackupManifest
    if (raw.format !== BACKUP_FORMAT || !Array.isArray(raw.entries)) throw new Error('format')
    manifest = raw
  } catch {
    problems.push('Ce fichier n’est pas une sauvegarde de Suivi Projets IA (manifeste absent ou invalide).')
    return { ok: false, problems, warnings, manifest: null, counts: null }
  }
  if (manifest.formatVersion > BACKUP_FORMAT_VERSION) problems.push('Cette sauvegarde vient d’une version plus récente de l’application.')

  for (const e of manifest.entries) {
    const f = found.get(e.path)
    if (!f) problems.push(`Fichier manquant dans l’archive : ${e.path}`)
    else if (f.size !== e.size || f.sha256 !== e.sha256) problems.push(`Fichier endommagé (empreinte différente) : ${e.path}`)
  }
  const declared = new Set(manifest.entries.map((e) => e.path))
  for (const p of found.keys()) if (p !== 'manifest.json' && !declared.has(p)) problems.push(`Fichier inattendu dans l’archive : ${p}`)
  if (!declared.has(DB_ENTRY)) problems.push('La base de données est absente de la sauvegarde.')

  // Base SQLite : intégrité + version
  let counts: Record<string, number> | null = null
  if (problems.length === 0) {
    const client = new PrismaClient({ datasources: { db: { url: 'file:' + join(staging, 'data', 'suivi-projets.db').replace(/\\/g, '/') } }, log: [] })
    try {
      const rows = await client.$queryRawUnsafe<{ integrity_check: string }[]>('PRAGMA integrity_check')
      const verdict = rows.map((r) => Object.values(r)[0]).join(', ')
      if (verdict !== 'ok') problems.push(`La base de données de la sauvegarde est endommagée (${verdict.slice(0, 200)}).`)
      const v = await client.$queryRawUnsafe<{ v: bigint | number | null }[]>('SELECT MAX("version") AS v FROM "_AppMigration"')
      const schema = Number(v[0]?.v ?? 0)
      if (schema > latestSchema) problems.push('Cette sauvegarde a été créée par une version plus récente de l’application. Mets l’application à jour.')
      else if (schema < latestSchema) warnings.push(`Sauvegarde d’une version plus ancienne (schéma ${schema}) : elle sera mise à jour automatiquement après restauration.`)
      if (problems.length === 0) {
        counts = await countRows(client).catch(() => null)
        if (counts === null && schema === latestSchema) problems.push('Impossible de lire les données de la sauvegarde.')
      }
    } catch (e) {
      problems.push(`La base de données de la sauvegarde est illisible (${e instanceof Error ? e.message.slice(0, 200) : String(e)}).`)
    } finally {
      await client.$disconnect().catch(() => undefined)
    }
  }
  return { ok: problems.length === 0, problems, warnings, manifest, counts: counts ?? manifest.counts ?? null }
}

// ───────── Restauration ─────────

const MARKER = 'restore-pending.json'

interface Marker { stamp: string; staging: string; moved: { from: string; to: string }[] }

/**
 * Remplace les données (data/ et files/) de `root` par celles de `staging` (déjà vérifié).
 * À appeler base FERMÉE. Les anciennes données sont gardées dans `root/restore-old-<date>/` jusqu'au prochain démarrage réussi.
 */
export function swapInRestoredData(root: string, staging: string, stamp: string = new Date().toISOString().replace(/[:.]/g, '-')): string {
  const old = join(root, `restore-old-${stamp}`)
  mkdirSync(old, { recursive: true })
  const marker: Marker = { stamp, staging, moved: [] }
  const writeMarker = (): void => {
    const tmp = join(root, MARKER + '.tmp')
    writeFileSync(tmp, JSON.stringify({ ...marker, old }))
    renameSync(tmp, join(root, MARKER))
  }
  writeMarker()
  for (const name of ['data', 'files']) {
    const cur = join(root, name)
    if (existsSync(cur)) {
      renameSync(cur, join(old, name))
      marker.moved.push({ from: cur, to: join(old, name) })
      writeMarker()
    }
  }
  renameSync(join(staging, 'data'), join(root, 'data'))
  if (existsSync(join(staging, 'files'))) renameSync(join(staging, 'files'), join(root, 'files'))
  else mkdirSync(join(root, 'files'), { recursive: true })
  rmSync(join(root, MARKER), { force: true })
  rmSync(staging, { recursive: true, force: true })
  return old
}

/**
 * Au démarrage : si une restauration a été interrompue (témoin présent), on remet les anciennes données.
 * Renvoie un message à journaliser, ou null s'il n'y avait rien à faire.
 */
export function recoverInterruptedRestore(root: string): string | null {
  const markerPath = join(root, MARKER)
  if (!existsSync(markerPath)) return null
  let m: Marker & { old?: string }
  try {
    m = JSON.parse(readFileSync(markerPath, 'utf8')) as Marker & { old?: string }
  } catch {
    rmSync(markerPath, { force: true })
    return 'Témoin de restauration illisible : ignoré.'
  }
  for (const mv of [...m.moved].reverse()) {
    if (existsSync(mv.to)) {
      // Ce qui a pu être mis en place à moitié est mis de côté, jamais supprimé.
      if (existsSync(mv.from)) renameSync(mv.from, `${mv.from}.interrompu-${m.stamp}`)
      renameSync(mv.to, mv.from)
    }
  }
  rmSync(markerPath, { force: true })
  return 'Une restauration avait été interrompue : les données d’avant ont été remises en place.'
}

/** Supprime les copies d'anciennes données gardées après une restauration réussie (appelé après un démarrage sain). */
export function cleanupOldRestores(root: string, keepNewest = 1): void {
  if (!existsSync(root)) return
  const olds = readdirSync(root).filter((n) => n.startsWith('restore-old-')).sort().reverse()
  for (const n of olds.slice(keepNewest)) rmSync(join(root, n), { recursive: true, force: true })
}

export { sha256File }

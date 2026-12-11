// Service des sauvegardes côté application : configuration, sauvegardes automatiques, restauration, import, déplacement des données.
// Toute la logique de fichiers est dans core/backup.ts et core/transfer.ts (testés seuls) ; ici on l'orchestre avec Electron.

import { app } from 'electron'
import { randomUUID } from 'crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'fs'
import { join, resolve } from 'path'
import {
  DEFAULT_BACKUP_CONFIG, IMPORT_TABLES, autoBackupDue, autoBackupsToPrune,
  type BackupConfig, type BackupInfo, type ImportAnalysis, type ImportMode, type ImportOutcome, type VerifyReport
} from '../../shared/backup'
import { closeDatabase, currentSchemaVersion, getPrisma, initDatabase } from '../db/client'
import { AppError } from '../errors'
import { logger } from '../logger'
import { appHome, dataRoot, defaultBackupDir, filesDir, saveDataRoot } from '../paths'
import { stopReminders } from '../reminders/scheduler'
import {
  createBackup, deleteBackup, extractAndVerify, listBackups, snapshotDatabase, swapInRestoredData
} from '../core/backup'
import { applyImport, parseImport, planImport, type ImportPlan, type ParsedImport } from '../core/transfer'
import { markDataChanged } from '../core/search'
import { LATEST_VERSION } from '../db/migrations'
import { isValidStoredPath as isSafeStoredBlob } from '../../shared/documents'

const CONFIG_KEY = 'backup.config'
const LAST_AUTO_KEY = 'backup.lastAuto'

// ───────── Une seule opération lourde à la fois ─────────

let busy: string | null = null
async function exclusive<T>(what: string, fn: () => Promise<T>): Promise<T> {
  if (busy) throw new AppError('BUSY', `Une autre opération est en cours (${busy}). Réessaie dans un instant.`)
  busy = what
  try { return await fn() } finally { busy = null }
}

// ───────── Configuration ─────────

export async function getConfig(): Promise<BackupConfig> {
  const row = await getPrisma().setting.findUnique({ where: { key: CONFIG_KEY } })
  if (!row) return { ...DEFAULT_BACKUP_CONFIG }
  try {
    const v = JSON.parse(row.value) as Partial<BackupConfig>
    return {
      folder: typeof v.folder === 'string' ? v.folder : null,
      auto: v.auto === 'off' || v.auto === 'daily' || v.auto === 'weekly' ? v.auto : DEFAULT_BACKUP_CONFIG.auto,
      keep: typeof v.keep === 'number' ? v.keep : DEFAULT_BACKUP_CONFIG.keep
    }
  } catch {
    return { ...DEFAULT_BACKUP_CONFIG }
  }
}

export async function setConfig(cfg: BackupConfig): Promise<void> {
  if (cfg.folder !== null) {
    // Le dossier des sauvegardes ne doit pas être À L'INTÉRIEUR des données qu'il protège (sauf le dossier par défaut prévu pour ça).
    const f = resolve(cfg.folder)
    for (const inside of [join(dataRoot(), 'data'), filesDir()]) {
      if (f === resolve(inside) || f.startsWith(resolve(inside) + (process.platform === 'win32' ? '\\' : '/'))) {
        throw new AppError('VALIDATION', 'Choisis un dossier en dehors des données de l’application.')
      }
    }
    mkdirSync(f, { recursive: true })
  }
  const value = JSON.stringify(cfg)
  await getPrisma().setting.upsert({ where: { key: CONFIG_KEY }, update: { value }, create: { key: CONFIG_KEY, value } })
}

export const effectiveFolder = (cfg: BackupConfig): string => cfg.folder ?? defaultBackupDir()

export async function lastAuto(): Promise<string | null> {
  return (await getPrisma().setting.findUnique({ where: { key: LAST_AUTO_KEY } }))?.value ?? null
}

const ctx = () => ({ db: getPrisma(), filesDir: filesDir(), appVersion: app.getVersion(), schemaVersion: currentSchemaVersion() })

// ───────── Sauvegardes ─────────

export async function backupNow(): Promise<BackupInfo> {
  return exclusive('sauvegarde', async () => {
    const info = await createBackup(ctx(), effectiveFolder(await getConfig()), 'manual')
    logger.info(`Sauvegarde manuelle créée : ${info.fileName}`)
    return info
  })
}

export async function listAll(): Promise<BackupInfo[]> {
  return listBackups(effectiveFolder(await getConfig()))
}

export async function removeBackup(fileName: string): Promise<void> {
  deleteBackup(effectiveFolder(await getConfig()), fileName)
}

async function runAutoBackup(): Promise<void> {
  const cfg = await getConfig()
  if (!autoBackupDue(cfg.auto, await lastAuto(), new Date())) return
  await exclusive('sauvegarde automatique', async () => {
    const folder = effectiveFolder(cfg)
    const info = await createBackup(ctx(), folder, 'auto')
    const now = new Date().toISOString()
    await getPrisma().setting.upsert({ where: { key: LAST_AUTO_KEY }, update: { value: now }, create: { key: LAST_AUTO_KEY, value: now } })
    for (const name of autoBackupsToPrune(listBackups(folder), cfg.keep)) deleteBackup(folder, name)
    logger.info(`Sauvegarde automatique créée : ${info.fileName}`)
  })
}

let timer: NodeJS.Timeout | null = null
let first: NodeJS.Timeout | null = null
/** Vérifie 1 minute après le démarrage, puis toutes les heures, si une sauvegarde automatique est due. */
export function startAutoBackups(): void {
  const tick = (): void => {
    runAutoBackup().catch((e) => {
      if (!(e instanceof AppError && (e.code === 'BUSY' || e.code === 'DB_NOT_READY'))) logger.error('Sauvegarde automatique impossible', e)
    })
  }
  first = setTimeout(tick, 60_000)
  timer = setInterval(tick, 60 * 60_000)
}
export function stopAutoBackups(): void {
  if (first) clearTimeout(first)
  if (timer) clearInterval(timer)
  first = timer = null
}

// ───────── Vérification et restauration ─────────

const stagingDir = (): string => join(dataRoot(), `.restore-staging-${randomUUID()}`)

export async function verifyBackup(fileName: string): Promise<VerifyReport> {
  return exclusive('vérification', async () => {
    const staging = stagingDir()
    try {
      return await extractAndVerify(join(effectiveFolder(await getConfig()), fileName), staging, LATEST_VERSION)
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
  })
}

/** Remplace les données par celles de `staging` (déjà vérifié), après une sauvegarde de sécurité, puis redémarre. */
async function replaceAllFrom(staging: string): Promise<string> {
  const safety = await createBackup(ctx(), effectiveFolder(await getConfig()), 'safety')
  logger.info(`Sauvegarde de sécurité avant restauration : ${safety.fileName}`)
  stopAutoBackups()
  stopReminders()
  await closeDatabase()
  try {
    swapInRestoredData(dataRoot(), staging)
  } catch (e) {
    logger.error('Restauration impossible : remise en place des données d’origine', e)
    const { recoverInterruptedRestore } = await import('../core/backup')
    recoverInterruptedRestore(dataRoot())
    await initDatabase()
    startAutoBackups()
    throw new AppError('RESTORE_FAILED', 'La restauration a échoué. Tes données d’origine ont été remises en place.')
  }
  logger.info('Restauration terminée : redémarrage.')
  setTimeout(() => { app.relaunch(); app.exit(0) }, 300)
  return safety.fileName
}

export async function restoreBackup(fileName: string): Promise<void> {
  await exclusive('restauration', async () => {
    const staging = stagingDir()
    const report = await extractAndVerify(join(effectiveFolder(await getConfig()), fileName), staging, LATEST_VERSION)
    if (!report.ok) {
      rmSync(staging, { recursive: true, force: true })
      throw new AppError('INVALID_BACKUP', `Restauration annulée : ${report.problems[0] ?? 'sauvegarde invalide.'}`)
    }
    rmSync(join(staging, 'manifest.json'), { force: true })
    rmSync(join(staging, 'data.json'), { force: true })
    await replaceAllFrom(staging)
  })
}

// ───────── Import ─────────

interface PendingImport { analysis: ImportAnalysis; parsed: ParsedImport; plan: ImportPlan; staging: string | null; at: number }
const pending = new Map<string, PendingImport>()

function dropPending(token: string): void {
  const p = pending.get(token)
  if (p?.staging) rmSync(p.staging, { recursive: true, force: true })
  pending.delete(token)
}

export function cancelImport(token: string): void {
  dropPending(token)
}

export async function analyzeImport(path: string): Promise<ImportAnalysis> {
  return exclusive('analyse de l’import', async () => {
    // Une seule analyse en attente à la fois.
    for (const t of [...pending.keys()]) dropPending(t)
    const token = randomUUID()
    const fileName = path.split(/[\\/]/).pop() ?? path
    const isZip = path.toLowerCase().endsWith('.zip')
    let staging: string | null = null
    let json: string
    const problems: string[] = []
    const warnings: string[] = []
    if (isZip) {
      staging = stagingDir()
      const report = await extractAndVerify(path, staging, LATEST_VERSION)
      problems.push(...report.problems)
      warnings.push(...report.warnings)
      json = report.ok && existsSync(join(staging, 'data.json')) ? readFileSync(join(staging, 'data.json'), 'utf8') : ''
      if (report.ok && !json) problems.push('Données JSON absentes de la sauvegarde.')
    } else {
      json = readFileSync(path, 'utf8')
    }
    const parsed = json ? parseImport(json) : parseImport('{}')
    if (json) { problems.push(...parsed.problems); warnings.push(...parsed.warnings) }
    const plan = await planImport(getPrisma(), parsed)
    const orphanTotal = IMPORT_TABLES.reduce((n, t) => n + plan.orphans[t], 0)
    if (orphanTotal > 0) warnings.push(`${orphanTotal} élément(s) ignoré(s) car lié(s) à un projet, un dossier ou une catégorie introuvable.`)
    if (!isZip && parsed.rows.documents.some((d) => d.kind === 'FILE')) {
      warnings.push('Un fichier JSON ne contient pas les fichiers importés : ces documents apparaîtront comme « fichier introuvable ». Utilise une sauvegarde ZIP pour les récupérer.')
    }
    const analysis: ImportAnalysis = {
      token, source: isZip ? 'zip' : 'json', fileName, ok: problems.length === 0, problems, warnings,
      tables: plan.reports, canReplaceAll: isZip && problems.length === 0
    }
    if (analysis.ok) pending.set(token, { analysis, parsed, plan, staging, at: Date.now() })
    else if (staging) rmSync(staging, { recursive: true, force: true })
    return analysis
  })
}

export async function applyPendingImport(token: string, mode: ImportMode): Promise<ImportOutcome> {
  const p = pending.get(token)
  if (!p) throw new AppError('NOT_FOUND', 'Analyse expirée : choisis à nouveau le fichier.')
  if (mode === 'replace-all') {
    if (!p.analysis.canReplaceAll || !p.staging) throw new AppError('VALIDATION', 'Seule une sauvegarde ZIP peut remplacer toutes les données.')
    const staging = p.staging
    pending.delete(token)
    return exclusive('restauration', async () => {
      rmSync(join(staging, 'manifest.json'), { force: true })
      rmSync(join(staging, 'data.json'), { force: true })
      const safety = await replaceAllFrom(staging)
      return { mode, added: 0, replaced: 0, skipped: 0, safetyBackup: safety, restartRequired: true }
    })
  }
  return exclusive('import', async () => {
    const safety = await createBackup(ctx(), effectiveFolder(await getConfig()), 'safety')
    logger.info(`Sauvegarde de sécurité avant import : ${safety.fileName}`)
    try {
      const r = await applyImport(getPrisma(), p.parsed, p.plan, mode === 'merge-replace')
      // Fichiers des documents importés depuis une sauvegarde ZIP : copiés s'ils manquent (jamais remplacés).
      if (p.staging) {
        for (const d of p.parsed.rows.documents) {
          const rel = String(d.storedPath ?? '')
          if (d.kind !== 'FILE' || !isSafeStoredBlob(rel)) continue
          const src = join(p.staging, 'files', ...rel.split('/'))
          const dest = join(filesDir(), ...rel.split('/'))
          if (existsSync(src) && !existsSync(dest)) cpSync(src, dest)
        }
      }
      markDataChanged()
      logger.info(`Import terminé : ${r.added} ajouté(s), ${r.replaced} remplacé(s), ${r.skipped} gardé(s).`)
      return { mode, ...r, safetyBackup: safety.fileName, restartRequired: false }
    } finally {
      dropPending(token)
    }
  })
}

// ───────── Déplacement du dossier de données ─────────

/** Copie toutes les données dans `target` (vide), vérifie la copie, enregistre le nouvel emplacement et redémarre. */
export async function moveDataTo(target: string): Promise<void> {
  await exclusive('déplacement des données', async () => {
    const dest = resolve(target)
    if (resolve(dest) === resolve(dataRoot())) throw new AppError('VALIDATION', 'C’est déjà le dossier actuel.')
    if (existsSync(dest) && readdirSync(dest).length > 0) throw new AppError('VALIDATION', 'Choisis un dossier VIDE (ou crée-en un nouveau).')
    if (dest.startsWith(resolve(dataRoot()) + (process.platform === 'win32' ? '\\' : '/'))) throw new AppError('VALIDATION', 'Le nouveau dossier ne peut pas être à l’intérieur de l’actuel.')
    mkdirSync(join(dest, 'data'), { recursive: true })
    try {
      await snapshotDatabase(getPrisma(), join(dest, 'data', 'suivi-projets.db'))
      if (existsSync(filesDir())) cpSync(filesDir(), join(dest, 'files'), { recursive: true, filter: (src) => !src.includes(`${'.tmp'}`) })
      else mkdirSync(join(dest, 'files'), { recursive: true })
      // Vérification : la copie s'ouvre et contient le même nombre d'éléments.
      const { PrismaClient } = await import('@prisma/client')
      const copy = new PrismaClient({ datasources: { db: { url: 'file:' + join(dest, 'data', 'suivi-projets.db').replace(/\\/g, '/') } }, log: [] })
      try {
        const [a, b] = await Promise.all([copy.project.count(), getPrisma().project.count()])
        const [c, d] = await Promise.all([copy.document.count(), getPrisma().document.count()])
        if (a !== b || c !== d) throw new Error('copie incomplète')
      } finally {
        await copy.$disconnect()
      }
    } catch (e) {
      logger.error('Déplacement des données impossible', e)
      rmSync(join(dest, 'data'), { recursive: true, force: true })
      rmSync(join(dest, 'files'), { recursive: true, force: true })
      throw new AppError('MOVE_FAILED', 'La copie des données a échoué. Rien n’a été changé.')
    }
    saveDataRoot(dest === resolve(appHome()) ? null : dest)
    logger.info(`Données copiées vers ${dest}. Redémarrage.`)
    stopAutoBackups()
    stopReminders()
    await closeDatabase()
    setTimeout(() => { app.relaunch(); app.exit(0) }, 300)
  })
}

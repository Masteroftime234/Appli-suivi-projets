import { BrowserWindow, dialog, shell } from 'electron'
import { mkdirSync, writeFileSync, renameSync, rmSync } from 'fs'
import { dirname } from 'path'
import { IPC } from '../../shared/ipc'
import type { BackupInfo, ExportResult, ImportAnalysis, ImportOutcome, VerifyReport } from '../../shared/backup'
import {
  analyzeImport, applyPendingImport, backupNow, cancelImport, effectiveFolder, getConfig, lastAuto, listAll,
  removeBackup, restoreBackup, setConfig, verifyBackup
} from '../backup/service'
import { createBackup } from '../core/backup'
import { exportScope } from '../core/transfer'
import { currentSchemaVersion, getPrisma } from '../db/client'
import { filesDir } from '../paths'
import { app } from 'electron'
import { handle } from './handle'
import { backupConfig, backupName, exportChoice, importMode, token } from './validate'

const win = (): BrowserWindow => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

/** Écriture sûre : fichier provisoire puis renommage (un export interrompu ne laisse pas un fichier à moitié écrit). */
function writeAtomic(path: string, content: string): void {
  const tmp = `${path}.part`
  writeFileSync(tmp, content, 'utf8')
  try { renameSync(tmp, path) } catch (e) { rmSync(tmp, { force: true }); throw e }
}

export function registerBackupHandlers(): void {
  handle(IPC.backup.getConfig, async () => {
    const cfg = await getConfig()
    return { ...cfg, effectiveFolder: effectiveFolder(cfg), lastAuto: await lastAuto() }
  })
  handle<null>(IPC.backup.setConfig, async (raw) => { await setConfig(backupConfig(raw)); return null })
  handle<string | null>(IPC.backup.chooseFolder, async () => {
    const r = await dialog.showOpenDialog(win(), { title: 'Dossier des sauvegardes', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
  })
  handle<null>(IPC.backup.openFolder, async () => {
    const dir = effectiveFolder(await getConfig())
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
    return null
  })
  handle<BackupInfo>(IPC.backup.create, () => backupNow())
  handle<BackupInfo[]>(IPC.backup.list, () => listAll())
  handle<VerifyReport>(IPC.backup.verify, (name) => verifyBackup(backupName(name)))
  handle<null>(IPC.backup.restore, async (name) => { await restoreBackup(backupName(name)); return null })
  handle<null>(IPC.backup.remove, async (name) => { await removeBackup(backupName(name)); return null })

  handle<ExportResult>(IPC.transfer.exportData, async (rawScope, rawFormat) => {
    const { scope, format } = exportChoice(rawScope, rawFormat)
    const stamp = new Date().toISOString().slice(0, 10)
    if (format === 'zip') {
      // Sauvegarde complète avec les fichiers, enregistrée où l'utilisateur le souhaite.
      const r = await dialog.showOpenDialog(win(), { title: 'Dossier où enregistrer l’archive ZIP', properties: ['openDirectory', 'createDirectory'] })
      if (r.canceled || r.filePaths.length === 0) return { canceled: true, path: null, count: 0 }
      const info = await createBackup({ db: getPrisma(), filesDir: filesDir(), appVersion: app.getVersion(), schemaVersion: currentSchemaVersion() }, r.filePaths[0], 'manual')
      return { canceled: false, path: info.path, count: Object.values(info.counts ?? {}).reduce((a, b) => a + b, 0) }
    }
    const file = await exportScope(getPrisma(), scope, format, currentSchemaVersion())
    // La boîte d'enregistrement du système demande elle-même confirmation avant de remplacer un fichier existant.
    const r = await dialog.showSaveDialog(win(), {
      title: 'Exporter',
      defaultPath: file.defaultName || `suivi-projets-ia_${scope}_${stamp}.${format}`,
      filters: [format === 'csv' ? { name: 'Tableau CSV', extensions: ['csv'] } : { name: 'JSON', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePath) return { canceled: true, path: null, count: 0 }
    mkdirSync(dirname(r.filePath), { recursive: true })
    writeAtomic(r.filePath, file.content)
    return { canceled: false, path: r.filePath, count: file.count }
  })

  handle<ImportAnalysis | null>(IPC.transfer.importAnalyze, async () => {
    const r = await dialog.showOpenDialog(win(), {
      title: 'Importer une sauvegarde',
      properties: ['openFile'],
      filters: [{ name: 'Sauvegarde ou export', extensions: ['zip', 'json'] }]
    })
    if (r.canceled || r.filePaths.length === 0) return null
    return analyzeImport(r.filePaths[0])
  })
  handle<ImportOutcome>(IPC.transfer.importApply, (t, mode) => applyPendingImport(token(t), importMode(mode)))
  handle<null>(IPC.transfer.importCancel, (t) => { cancelImport(token(t)); return null })
}

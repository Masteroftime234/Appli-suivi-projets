import { app, BrowserWindow, dialog, shell } from 'electron'
import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { IPC, type AppInfo, type DataInfo, type MoveResult, type PingResult } from '../../shared/ipc'
import { moveDataTo } from '../backup/service'
import { dataRoot, dbFile, filesDir, isDefaultDataRoot, appHome } from '../paths'
import { handle } from './handle'
import { bool } from './validate'

function dirSize(dir: string): number {
  if (!existsSync(dir)) return 0
  let total = 0
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name)
    if (ent.isDirectory()) total += dirSize(p)
    else if (ent.isFile()) total += statSync(p).size
  }
  return total
}

const loginSupported = (): boolean => process.platform === 'win32' || process.platform === 'darwin'

function dataInfo(): DataInfo {
  return {
    dataRoot: dataRoot(),
    isDefault: isDefaultDataRoot(),
    dbPath: dbFile(),
    dbSizeBytes: existsSync(dbFile()) ? statSync(dbFile()).size : 0,
    filesSizeBytes: dirSize(filesDir()),
    logsDir: join(appHome(), 'logs'),
    openAtLogin: loginSupported() ? app.getLoginItemSettings().openAtLogin : false,
    openAtLoginSupported: loginSupported()
  }
}

export function registerAppHandlers(): void {
  handle<PingResult>(IPC.app.ping, () => ({ pong: true, at: new Date().toISOString() }))
  handle<AppInfo>(IPC.app.info, () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform
  }))
  handle<DataInfo>(IPC.app.dataInfo, () => dataInfo())
  handle<null>(IPC.app.openDataFolder, async () => { await shell.openPath(dataRoot()); return null })
  handle<MoveResult>(IPC.app.moveDataFolder, async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const r = await dialog.showOpenDialog(win, { title: 'Nouveau dossier de stockage (dossier vide)', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || r.filePaths.length === 0) return { canceled: true, target: null }
    await moveDataTo(r.filePaths[0])
    return { canceled: false, target: r.filePaths[0] }
  })
  handle<DataInfo>(IPC.app.setOpenAtLogin, (enabled) => {
    if (loginSupported()) app.setLoginItemSettings({ openAtLogin: bool(enabled, 'Le choix') })
    return dataInfo()
  })
}

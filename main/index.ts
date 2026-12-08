import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { attachWindow } from './ai/views'
import { closeDatabase, initDatabase } from './db/client'
import { prepareFileStore } from './files/root'
import { registerIpc } from './ipc'
import { startReminders, stopReminders } from './reminders/scheduler'
import { openExternalSafe } from './links'
import { logger } from './logger'

// Dossier de données identique en développement et dans l'application installée.
app.setPath('userData', join(app.getPath('appData'), 'SuiviProjetsIA'))
// Nécessaire pour que Windows affiche les notifications de rappel au nom de l'application.
app.setAppUserModelId('com.perso.suiviprojetsia')

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#09090b',
    title: 'Suivi Projets IA',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => win.show())

  // Les liens externes s'ouvrent dans le navigateur, jamais dans l'application.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })

  // L'interface de l'application ne doit jamais naviguer ailleurs que dans ses propres pages.
  win.webContents.on('will-navigate', (event, url) => {
    const dev = process.env['ELECTRON_RENDERER_URL']
    const inApp = dev ? url.startsWith(new URL(dev).origin) : url.startsWith('file://')
    if (!inApp) {
      event.preventDefault()
      openExternalSafe(url)
    }
  })
  attachWindow(win)

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Une seule instance à la fois : deux processus ne doivent jamais écrire dans la même base.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  process.on('uncaughtException', (e) => logger.error('uncaughtException', e))
  process.on('unhandledRejection', (e) => logger.error('unhandledRejection', e))

  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(async () => {
    registerIpc()
    await initDatabase() // ne lève jamais d'exception
    prepareFileStore()
    startReminders()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    stopReminders()
    void closeDatabase()
  })
}

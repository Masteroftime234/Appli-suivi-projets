import { app, BrowserWindow, session } from 'electron'
import { join } from 'path'
import { attachWindow } from './ai/views'
import { closeDatabase, initDatabase } from './db/client'
import { prepareFileStore } from './files/root'
import { registerIpc } from './ipc'
import { startReminders, stopReminders } from './reminders/scheduler'
import { openExternalSafe } from './links'
import { logger } from './logger'
import { cleanupOldRestores, recoverInterruptedRestore } from './core/backup'
import { startAutoBackups, stopAutoBackups } from './backup/service'
import { getPrisma, getStatus } from './db/client'
import { searchAll } from './core/search'
import { dataRoot } from './paths'
import { isMcpMode, startMcpMode } from './secondbrain/mcpMode'
import { closeSecondBrain, startSecondBrain } from './secondbrain/service'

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

// `--mcp` : serveur MCP du Second Brain pour Claude Desktop (aucune fenêtre, aucune écriture dans la base).
if (isMcpMode()) {
  startMcpMode()
} else if (!app.requestSingleInstanceLock()) {
  // Une seule instance à la fois : deux processus ne doivent jamais écrire dans la même base.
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

  // Sécurité : aucune page (application ou vue Claude/ChatGPT) ne peut ouvrir de fenêtre ni embarquer de <webview>.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.setWindowOpenHandler(({ url }) => {
      openExternalSafe(url)
      return { action: 'deny' }
    })
  })

  app.whenReady().then(async () => {
    // L'interface de l'application n'a besoin d'aucune permission (caméra, micro, notifications web…).
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)

    // Une restauration interrompue (coupure de courant…) est annulée avant d'ouvrir la base.
    try {
      const msg = recoverInterruptedRestore(dataRoot())
      if (msg) logger.warn(msg)
    } catch (e) {
      logger.error('Vérification de restauration interrompue impossible', e)
    }
    registerIpc()
    await initDatabase() // ne lève jamais d'exception
    // Démarrage sain : on ne garde que la copie des données d'avant la DERNIÈRE restauration.
    if ((await getStatus()).ready) {
      try { cleanupOldRestores(dataRoot(), 1) } catch (e) { logger.warn(`Nettoyage des anciennes données impossible : ${String(e)}`) }
    }
    prepareFileStore()
    startReminders()
    startAutoBackups()
    startSecondBrain()
    createWindow()
    // L'index de la recherche universelle est préparé en arrière-plan : le premier Ctrl/Cmd + K est instantané.
    setTimeout(() => { void searchAll(getPrisma(), '', { types: [], projectId: null }).catch(() => undefined) }, 4000)
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    stopReminders()
    stopAutoBackups()
    closeSecondBrain()
    void closeDatabase()
  })
}

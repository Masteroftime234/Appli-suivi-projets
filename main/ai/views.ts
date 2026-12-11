import { BrowserWindow, WebContentsView, session, type Session, type WebContents } from 'electron'
import {
  AI_HOME, checkConversationUrl, isViewUrlAllowed,
  type AiCommand, type AiTool, type AiViewBounds, type AiViewState
} from '../../shared/sessions'
import { logger } from '../logger'
import { openExternalSafe } from '../links'
import { SHORTCUT_CHANNEL } from '../../shared/ipc'

// Une session persistante par service : cookies et stockage séparés l'un de l'autre et de l'application elle-même.
// L'application ne voit, ne lit et ne stocke jamais les identifiants : c'est le site qui gère la connexion.
const PARTITIONS: Record<AiTool, string> = { CLAUDE: 'persist:ai-claude', CHATGPT: 'persist:ai-chatgpt' }

const views = new Map<AiTool, WebContentsView>()
const configured = new Set<AiTool>()
let host: BrowserWindow | null = null

export function attachWindow(win: BrowserWindow): void {
  host = win
  win.on('closed', () => {
    for (const v of views.values()) v.webContents.close()
    views.clear()
    host = null
  })
}

function configureSession(tool: AiTool): Session {
  const s = session.fromPartition(PARTITIONS[tool])
  if (!configured.has(tool)) {
    configured.add(tool)
    // Caméra, micro, localisation, notifications… tout est refusé. Seuls la copie dans le presse-papiers et le plein écran sont permis.
    s.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'clipboard-sanitized-write' || permission === 'fullscreen')
    })
  }
  return s
}

function guard(tool: AiTool, wc: WebContents): void {
  // Aucune nouvelle fenêtre : un lien https externe s'ouvre dans le navigateur, le reste est ignoré.
  wc.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })
  const intercept = (event: { preventDefault: () => void }, url: string): void => {
    if (!isViewUrlAllowed(tool, url)) {
      event.preventDefault()
      openExternalSafe(url)
    }
  }
  // Ctrl/Cmd + K fonctionne aussi quand la vue Claude/ChatGPT a le clavier : la recherche universelle s'ouvre.
  wc.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.alt && input.key.toLowerCase() === 'k') {
      event.preventDefault()
      host?.webContents.send(SHORTCUT_CHANNEL, 'search')
    }
  })
  wc.on('will-navigate', (event, url) => intercept(event, url))
  wc.on('will-redirect', (event, url) => intercept(event, url))
}

function ensureView(tool: AiTool, initialUrl?: string): WebContentsView {
  const existing = views.get(tool)
  if (existing) return existing
  if (!host) throw new Error('Fenêtre principale indisponible.')
  const view = new WebContentsView({
    webPreferences: {
      session: configureSession(tool),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  })
  guard(tool, view.webContents)
  host.contentView.addChildView(view)
  view.setVisible(false)
  views.set(tool, view)
  view.webContents.loadURL(initialUrl ?? AI_HOME[tool]).catch((e: unknown) => logger.warn(`Chargement de la vue ${tool} interrompu : ${String(e)}`))
  return view
}

export function showView(tool: AiTool, bounds: AiViewBounds): void {
  for (const [t, v] of views) if (t !== tool) v.setVisible(false)
  const view = ensureView(tool)
  if (bounds.width === 0 || bounds.height === 0) {
    view.setVisible(false)
    return
  }
  view.setBounds(bounds)
  view.setVisible(true)
}

export function hideAllViews(): void {
  for (const v of views.values()) v.setVisible(false)
}

export function runCommand(tool: AiTool, command: AiCommand): void {
  const wc = ensureView(tool).webContents
  if (command === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
  else if (command === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
  else if (command === 'reload') wc.reload()
  else if (command === 'home') wc.loadURL(AI_HOME[tool]).catch(() => undefined)
}

export function navigateView(tool: AiTool, url: string): void {
  const existing = views.get(tool)
  if (!existing) {
    ensureView(tool, url)
    return
  }
  existing.webContents.loadURL(url).catch(() => undefined)
}

export function viewState(tool: AiTool): AiViewState {
  const view = views.get(tool)
  if (!view) return { ready: false, url: '', loading: false, canGoBack: false, canGoForward: false }
  const wc = view.webContents
  const url = wc.getURL()
  return {
    ready: true,
    // L'adresse n'est renvoyée à l'interface que si elle appartient bien au service.
    url: isViewUrlAllowed(tool, url) ? url : '',
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward()
  }
}

// Déconnexion : efface cookies et stockage du service, puis recharge sa page d'accueil.
export async function clearViewData(tool: AiTool): Promise<void> {
  const s = configureSession(tool)
  await s.clearStorageData()
  await s.clearCache()
  const view = views.get(tool)
  if (view) await view.webContents.loadURL(AI_HOME[tool]).catch(() => undefined)
}

// Navigateur externe : adresse de conversation valide si fournie, sinon page ouverte, sinon accueil du service.
export function openServiceExternal(tool: AiTool, url: string | null): void {
  if (url !== null) {
    const check = checkConversationUrl(tool, url)
    if (check.ok && check.url !== '') {
      openExternalSafe(check.url)
      return
    }
  }
  const current = views.get(tool)?.webContents.getURL() ?? ''
  const fromView = checkConversationUrl(tool, current)
  openExternalSafe(fromView.ok && fromView.url !== '' ? fromView.url : AI_HOME[tool])
}

import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC, SHORTCUT_CHANNEL, type Api, type AppInfo, type DbStatus, type IpcResult, type PingResult, type SelfTestResult
} from '../shared/ipc'
import type { CategoryDTO, CategoryInput, ProjectDTO, ProjectInput } from '../shared/projects'
import type { EventDTO } from '../shared/calendar'
import type { DocumentDTO, FolderDTO, ImportResult, SearchHit } from '../shared/documents'
import type { AiViewState, ResumeResult, SessionDTO } from '../shared/sessions'
import type { TaskDTO } from '../shared/tasks'
import type { DataInfo, MoveResult } from '../shared/ipc'
import type { StatsResult } from '../shared/stats'
import type { SearchResults } from '../shared/search'
import type { BackupConfig, BackupInfo, ExportResult, ImportAnalysis, ImportOutcome, VerifyReport } from '../shared/backup'
import { secondBrainApi } from './secondbrain'

// ipcRenderer n'est jamais exposé : l'interface ne peut appeler que les canaux listés ci-dessous.
function invoke<T>(channel: string, ...args: unknown[]): Promise<IpcResult<T>> {
  return (ipcRenderer.invoke(channel, ...args) as Promise<IpcResult<T>>).catch(
    (): IpcResult<T> => ({ ok: false, error: { code: 'IPC_UNAVAILABLE', message: 'Communication avec l’application impossible.' } })
  )
}

const api: Api = {
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  onShortcut: (callback) => {
    // Seule la valeur attendue est transmise ; l'objet événement d'Electron n'est jamais exposé à l'interface.
    const listener = (_e: unknown, value: unknown): void => { if (value === 'search') callback('search') }
    ipcRenderer.on(SHORTCUT_CHANNEL, listener)
    return () => { ipcRenderer.removeListener(SHORTCUT_CHANNEL, listener) }
  },
  app: {
    ping: () => invoke<PingResult>(IPC.app.ping),
    info: () => invoke<AppInfo>(IPC.app.info),
    dataInfo: () => invoke<DataInfo>(IPC.app.dataInfo),
    openDataFolder: () => invoke<null>(IPC.app.openDataFolder),
    moveDataFolder: () => invoke<MoveResult>(IPC.app.moveDataFolder),
    setOpenAtLogin: (enabled) => invoke<DataInfo>(IPC.app.setOpenAtLogin, enabled)
  },
  stats: {
    get: (period) => invoke<StatsResult>(IPC.stats.get, period)
  },
  search: {
    query: (query, filter) => invoke<SearchResults>(IPC.search.query, query, filter)
  },
  backup: {
    getConfig: () => invoke<BackupConfig & { effectiveFolder: string; lastAuto: string | null }>(IPC.backup.getConfig),
    setConfig: (config) => invoke<null>(IPC.backup.setConfig, config),
    chooseFolder: () => invoke<string | null>(IPC.backup.chooseFolder),
    openFolder: () => invoke<null>(IPC.backup.openFolder),
    create: () => invoke<BackupInfo>(IPC.backup.create),
    list: () => invoke<BackupInfo[]>(IPC.backup.list),
    verify: (fileName) => invoke<VerifyReport>(IPC.backup.verify, fileName),
    restore: (fileName) => invoke<null>(IPC.backup.restore, fileName),
    remove: (fileName) => invoke<null>(IPC.backup.remove, fileName)
  },
  transfer: {
    exportData: (scope, format) => invoke<ExportResult>(IPC.transfer.exportData, scope, format),
    importAnalyze: () => invoke<ImportAnalysis | null>(IPC.transfer.importAnalyze),
    importApply: (token, mode) => invoke<ImportOutcome>(IPC.transfer.importApply, token, mode),
    importCancel: (token) => invoke<null>(IPC.transfer.importCancel, token)
  },
  db: {
    status: () => invoke<DbStatus>(IPC.db.status),
    selfTest: () => invoke<SelfTestResult>(IPC.db.selfTest)
  },
  settings: {
    get: (key) => invoke<string | null>(IPC.settings.get, key),
    set: (key, value) => invoke<null>(IPC.settings.set, key, value)
  },
  projects: {
    list: () => invoke<ProjectDTO[]>(IPC.projects.list),
    get: (id) => invoke<ProjectDTO>(IPC.projects.get, id),
    create: (input) => invoke<ProjectDTO>(IPC.projects.create, input),
    update: (id, input) => invoke<ProjectDTO>(IPC.projects.update, id, input),
    remove: (id) => invoke<null>(IPC.projects.remove, id),
    setArchived: (id, archived) => invoke<ProjectDTO>(IPC.projects.setArchived, id, archived),
    setContext: (id, input) => invoke<ProjectDTO>(IPC.projects.setContext, id, input)
  },
  categories: {
    list: () => invoke<CategoryDTO[]>(IPC.categories.list),
    create: (input) => invoke<CategoryDTO>(IPC.categories.create, input),
    update: (id, input) => invoke<CategoryDTO>(IPC.categories.update, id, input),
    remove: (id) => invoke<null>(IPC.categories.remove, id)
  },
  tasks: {
    list: (projectId) => invoke<TaskDTO[]>(IPC.tasks.list, projectId ?? null),
    create: (input) => invoke<TaskDTO>(IPC.tasks.create, input),
    update: (id, input) => invoke<TaskDTO>(IPC.tasks.update, id, input),
    setStatus: (id, status) => invoke<TaskDTO>(IPC.tasks.setStatus, id, status),
    remove: (id) => invoke<null>(IPC.tasks.remove, id)
  },
  sessions: {
    list: (filter) => invoke<SessionDTO[]>(IPC.sessions.list, filter ?? null),
    create: (input) => invoke<SessionDTO>(IPC.sessions.create, input),
    update: (id, input) => invoke<SessionDTO>(IPC.sessions.update, id, input),
    remove: (id) => invoke<null>(IPC.sessions.remove, id)
  },
  resume: {
    generate: (projectId, options) => invoke<ResumeResult>(IPC.resume.generate, projectId, options ?? null)
  },
  ai: {
    show: (tool, bounds) => invoke<null>(IPC.ai.show, tool, bounds),
    hide: () => invoke<null>(IPC.ai.hide),
    command: (tool, command) => invoke<null>(IPC.ai.command, tool, command),
    navigate: (tool, url) => invoke<null>(IPC.ai.navigate, tool, url),
    state: (tool) => invoke<AiViewState>(IPC.ai.state, tool),
    clearData: (tool) => invoke<null>(IPC.ai.clearData, tool),
    openExternal: (tool, url) => invoke<null>(IPC.ai.openExternal, tool, url ?? null)
  },
  documents: {
    list: () => invoke<DocumentDTO[]>(IPC.documents.list),
    get: (id) => invoke<DocumentDTO>(IPC.documents.get, id),
    create: (input) => invoke<DocumentDTO>(IPC.documents.create, input),
    update: (id, input) => invoke<DocumentDTO>(IPC.documents.update, id, input),
    setFavorite: (id, favorite) => invoke<DocumentDTO>(IPC.documents.setFavorite, id, favorite),
    move: (id, folderId) => invoke<DocumentDTO>(IPC.documents.move, id, folderId),
    remove: (id) => invoke<null>(IPC.documents.remove, id),
    import: (options) => invoke<ImportResult>(IPC.documents.import, options),
    open: (id) => invoke<null>(IPC.documents.open, id),
    reveal: (id) => invoke<null>(IPC.documents.reveal, id),
    search: (query) => invoke<SearchHit[]>(IPC.documents.search, query)
  },
  folders: {
    list: () => invoke<FolderDTO[]>(IPC.folders.list),
    create: (input) => invoke<FolderDTO>(IPC.folders.create, input),
    rename: (id, name) => invoke<FolderDTO>(IPC.folders.rename, id, name),
    remove: (id) => invoke<null>(IPC.folders.remove, id)
  },
  events: {
    list: () => invoke<EventDTO[]>(IPC.events.list),
    create: (input) => invoke<EventDTO>(IPC.events.create, input),
    update: (id, input) => invoke<EventDTO>(IPC.events.update, id, input),
    remove: (id) => invoke<null>(IPC.events.remove, id)
  },
  reminders: {
    test: () => invoke<{ supported: boolean }>(IPC.reminders.test)
  },
  secondBrain: secondBrainApi(invoke)
}

contextBridge.exposeInMainWorld('api', api)

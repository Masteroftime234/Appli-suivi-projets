import type { IpcResult } from '../../../shared/ipc'
import type { CategoryInput, ProjectInput } from '../../../shared/projects'
import type { EventInput } from '../../../shared/calendar'
import type { DocumentCreateInput, DocumentInput, FolderInput, ImportOptions } from '../../../shared/documents'
import type {
  AiCommand, AiTool, AiViewBounds, ProjectContextInput, ResumeOptions, SessionFilter, SessionInput
} from '../../../shared/sessions'
import type { TaskInput, TaskStatus } from '../../../shared/tasks'
import type { StatsPeriod } from '../../../shared/stats'
import type { SearchFilter } from '../../../shared/search'
import type { BackupConfig, ExportFormat, ExportScope, ImportMode } from '../../../shared/backup'

export class ApiError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

async function unwrap<T>(promise: Promise<IpcResult<T>>): Promise<T> {
  const r = await promise
  if (!r.ok) throw new ApiError(r.error.code, r.error.message)
  return r.data
}

function bridge() {
  if (!window.api) throw new ApiError('NO_BRIDGE', 'Le pont sécurisé de l’application est indisponible.')
  return window.api
}

export const projectsApi = {
  list: () => unwrap(bridge().projects.list()),
  get: (id: string) => unwrap(bridge().projects.get(id)),
  create: (input: ProjectInput) => unwrap(bridge().projects.create(input)),
  update: (id: string, input: ProjectInput) => unwrap(bridge().projects.update(id, input)),
  remove: (id: string) => unwrap(bridge().projects.remove(id)),
  setArchived: (id: string, archived: boolean) => unwrap(bridge().projects.setArchived(id, archived)),
  setContext: (id: string, input: ProjectContextInput) => unwrap(bridge().projects.setContext(id, input))
}

export const categoriesApi = {
  list: () => unwrap(bridge().categories.list()),
  create: (input: CategoryInput) => unwrap(bridge().categories.create(input)),
  update: (id: string, input: CategoryInput) => unwrap(bridge().categories.update(id, input)),
  remove: (id: string) => unwrap(bridge().categories.remove(id))
}

export const tasksApi = {
  list: (projectId: string | null = null) => unwrap(bridge().tasks.list(projectId)),
  create: (input: TaskInput) => unwrap(bridge().tasks.create(input)),
  update: (id: string, input: TaskInput) => unwrap(bridge().tasks.update(id, input)),
  setStatus: (id: string, status: TaskStatus) => unwrap(bridge().tasks.setStatus(id, status)),
  remove: (id: string) => unwrap(bridge().tasks.remove(id))
}

export const sessionsApi = {
  list: (filter?: SessionFilter) => unwrap(bridge().sessions.list(filter)),
  create: (input: SessionInput) => unwrap(bridge().sessions.create(input)),
  update: (id: string, input: SessionInput) => unwrap(bridge().sessions.update(id, input)),
  remove: (id: string) => unwrap(bridge().sessions.remove(id))
}

export const resumeApi = {
  generate: (projectId: string, options?: ResumeOptions) => unwrap(bridge().resume.generate(projectId, options))
}

export const aiApi = {
  show: (tool: AiTool, bounds: AiViewBounds) => unwrap(bridge().ai.show(tool, bounds)),
  hide: () => unwrap(bridge().ai.hide()),
  command: (tool: AiTool, command: AiCommand) => unwrap(bridge().ai.command(tool, command)),
  navigate: (tool: AiTool, url: string) => unwrap(bridge().ai.navigate(tool, url)),
  state: (tool: AiTool) => unwrap(bridge().ai.state(tool)),
  clearData: (tool: AiTool) => unwrap(bridge().ai.clearData(tool)),
  openExternal: (tool: AiTool, url?: string | null) => unwrap(bridge().ai.openExternal(tool, url))
}

export const documentsApi = {
  list: () => unwrap(bridge().documents.list()),
  get: (id: string) => unwrap(bridge().documents.get(id)),
  create: (input: DocumentCreateInput) => unwrap(bridge().documents.create(input)),
  update: (id: string, input: DocumentInput) => unwrap(bridge().documents.update(id, input)),
  setFavorite: (id: string, favorite: boolean) => unwrap(bridge().documents.setFavorite(id, favorite)),
  move: (id: string, folderId: string | null) => unwrap(bridge().documents.move(id, folderId)),
  remove: (id: string) => unwrap(bridge().documents.remove(id)),
  import: (options: ImportOptions) => unwrap(bridge().documents.import(options)),
  open: (id: string) => unwrap(bridge().documents.open(id)),
  reveal: (id: string) => unwrap(bridge().documents.reveal(id)),
  search: (query: string) => unwrap(bridge().documents.search(query))
}

export const foldersApi = {
  list: () => unwrap(bridge().folders.list()),
  create: (input: FolderInput) => unwrap(bridge().folders.create(input)),
  rename: (id: string, name: string) => unwrap(bridge().folders.rename(id, name)),
  remove: (id: string) => unwrap(bridge().folders.remove(id))
}

export const eventsApi = {
  list: () => unwrap(bridge().events.list()),
  create: (input: EventInput) => unwrap(bridge().events.create(input)),
  update: (id: string, input: EventInput) => unwrap(bridge().events.update(id, input)),
  remove: (id: string) => unwrap(bridge().events.remove(id))
}

export const remindersApi = {
  test: () => unwrap(bridge().reminders.test())
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Une erreur inattendue est survenue.'
}

export const appApi = {
  info: () => unwrap(bridge().app.info()),
  dataInfo: () => unwrap(bridge().app.dataInfo()),
  openDataFolder: () => unwrap(bridge().app.openDataFolder()),
  moveDataFolder: () => unwrap(bridge().app.moveDataFolder()),
  setOpenAtLogin: (enabled: boolean) => unwrap(bridge().app.setOpenAtLogin(enabled))
}

export const statsApi = {
  get: (period: StatsPeriod) => unwrap(bridge().stats.get(period))
}

export const searchApi = {
  query: (query: string, filter: SearchFilter) => unwrap(bridge().search.query(query, filter))
}

export const backupApi = {
  getConfig: () => unwrap(bridge().backup.getConfig()),
  setConfig: (config: BackupConfig) => unwrap(bridge().backup.setConfig(config)),
  chooseFolder: () => unwrap(bridge().backup.chooseFolder()),
  openFolder: () => unwrap(bridge().backup.openFolder()),
  create: () => unwrap(bridge().backup.create()),
  list: () => unwrap(bridge().backup.list()),
  verify: (fileName: string) => unwrap(bridge().backup.verify(fileName)),
  restore: (fileName: string) => unwrap(bridge().backup.restore(fileName)),
  remove: (fileName: string) => unwrap(bridge().backup.remove(fileName))
}

export const transferApi = {
  exportData: (scope: ExportScope, format: ExportFormat) => unwrap(bridge().transfer.exportData(scope, format)),
  importAnalyze: () => unwrap(bridge().transfer.importAnalyze()),
  importApply: (token: string, mode: ImportMode) => unwrap(bridge().transfer.importApply(token, mode)),
  importCancel: (token: string) => unwrap(bridge().transfer.importCancel(token))
}

export const settingsApi = {
  get: (key: string) => unwrap(bridge().settings.get(key)),
  set: (key: string, value: string) => unwrap(bridge().settings.set(key, value))
}

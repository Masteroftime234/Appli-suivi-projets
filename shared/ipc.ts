// Contrat IPC partagé entre le processus principal, le preload et l'interface.
// Toute nouvelle fonctionnalité déclare ici son canal ET son type : rien n'est exposé sans être listé.

import type { CategoryDTO, CategoryInput, ProjectDTO, ProjectInput } from './projects'
import type { EventDTO, EventInput } from './calendar'
import type {
  DocumentCreateInput, DocumentDTO, DocumentInput, FolderDTO, FolderInput, ImportOptions, ImportResult, SearchHit
} from './documents'
import type { TaskDTO, TaskInput, TaskStatus } from './tasks'
import type {
  AiCommand, AiTool, AiViewBounds, AiViewState, ProjectContextInput, ResumeOptions, ResumeResult, SessionDTO, SessionFilter, SessionInput
} from './sessions'

export const IPC = {
  app: { ping: 'app:ping', info: 'app:info' },
  db: { status: 'db:status', selfTest: 'db:selfTest' },
  settings: { get: 'settings:get', set: 'settings:set' },
  projects: {
    list: 'projects:list',
    get: 'projects:get',
    create: 'projects:create',
    update: 'projects:update',
    remove: 'projects:remove',
    setArchived: 'projects:setArchived',
    setContext: 'projects:setContext'
  },
  categories: {
    list: 'categories:list',
    create: 'categories:create',
    update: 'categories:update',
    remove: 'categories:remove'
  },
  tasks: {
    list: 'tasks:list',
    create: 'tasks:create',
    update: 'tasks:update',
    setStatus: 'tasks:setStatus',
    remove: 'tasks:remove'
  },
  sessions: {
    list: 'sessions:list',
    create: 'sessions:create',
    update: 'sessions:update',
    remove: 'sessions:remove'
  },
  resume: { generate: 'resume:generate' },
  ai: {
    show: 'ai:show',
    hide: 'ai:hide',
    command: 'ai:command',
    navigate: 'ai:navigate',
    state: 'ai:state',
    clearData: 'ai:clearData',
    openExternal: 'ai:openExternal'
  },
  documents: {
    list: 'documents:list',
    get: 'documents:get',
    create: 'documents:create',
    update: 'documents:update',
    setFavorite: 'documents:setFavorite',
    move: 'documents:move',
    remove: 'documents:remove',
    import: 'documents:import',
    open: 'documents:open',
    reveal: 'documents:reveal',
    search: 'documents:search'
  },
  folders: {
    list: 'folders:list',
    create: 'folders:create',
    rename: 'folders:rename',
    remove: 'folders:remove'
  },
  events: {
    list: 'events:list',
    create: 'events:create',
    update: 'events:update',
    remove: 'events:remove'
  },
  reminders: { test: 'reminders:test' }
} as const

export interface IpcErrorInfo {
  code: string
  message: string
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorInfo }

export interface PingResult { pong: true; at: string }
export interface AppInfo { name: string; version: string; electron: string; platform: string }

export interface SelfTestStep { name: string; ok: boolean; ms: number; detail?: string }
export interface SelfTestResult { ok: boolean; steps: SelfTestStep[] }

export interface DbStatus {
  ready: boolean
  schemaVersion: number
  path: string
  counts: Record<string, number>
  error: string | null
  selfTest: SelfTestResult | null
}

export interface Api {
  platform: string
  versions: { electron: string; chrome: string }
  app: {
    ping(): Promise<IpcResult<PingResult>>
    info(): Promise<IpcResult<AppInfo>>
  }
  db: {
    status(): Promise<IpcResult<DbStatus>>
    selfTest(): Promise<IpcResult<SelfTestResult>>
  }
  settings: {
    get(key: string): Promise<IpcResult<string | null>>
    set(key: string, value: string): Promise<IpcResult<null>>
  }
  projects: {
    list(): Promise<IpcResult<ProjectDTO[]>>
    get(id: string): Promise<IpcResult<ProjectDTO>>
    create(input: ProjectInput): Promise<IpcResult<ProjectDTO>>
    update(id: string, input: ProjectInput): Promise<IpcResult<ProjectDTO>>
    remove(id: string): Promise<IpcResult<null>>
    setArchived(id: string, archived: boolean): Promise<IpcResult<ProjectDTO>>
    setContext(id: string, input: ProjectContextInput): Promise<IpcResult<ProjectDTO>>
  }
  categories: {
    list(): Promise<IpcResult<CategoryDTO[]>>
    create(input: CategoryInput): Promise<IpcResult<CategoryDTO>>
    update(id: string, input: CategoryInput): Promise<IpcResult<CategoryDTO>>
    remove(id: string): Promise<IpcResult<null>>
  }
  tasks: {
    /** projectId absent ou null : toutes les tâches. */
    list(projectId?: string | null): Promise<IpcResult<TaskDTO[]>>
    create(input: TaskInput): Promise<IpcResult<TaskDTO>>
    update(id: string, input: TaskInput): Promise<IpcResult<TaskDTO>>
    setStatus(id: string, status: TaskStatus): Promise<IpcResult<TaskDTO>>
    remove(id: string): Promise<IpcResult<null>>
  }
  sessions: {
    list(filter?: SessionFilter): Promise<IpcResult<SessionDTO[]>>
    create(input: SessionInput): Promise<IpcResult<SessionDTO>>
    update(id: string, input: SessionInput): Promise<IpcResult<SessionDTO>>
    remove(id: string): Promise<IpcResult<null>>
  }
  resume: {
    generate(projectId: string, options?: ResumeOptions): Promise<IpcResult<ResumeResult>>
  }
  /** Vues intégrées Claude / ChatGPT, pilotées par le processus principal. */
  ai: {
    show(tool: AiTool, bounds: AiViewBounds): Promise<IpcResult<null>>
    hide(): Promise<IpcResult<null>>
    command(tool: AiTool, command: AiCommand): Promise<IpcResult<null>>
    navigate(tool: AiTool, url: string): Promise<IpcResult<null>>
    state(tool: AiTool): Promise<IpcResult<AiViewState>>
    clearData(tool: AiTool): Promise<IpcResult<null>>
    openExternal(tool: AiTool, url?: string | null): Promise<IpcResult<null>>
  }
  documents: {
    /** Liste sans le contenu des notes (voir `excerpt`) ; `get` renvoie le contenu complet. */
    list(): Promise<IpcResult<DocumentDTO[]>>
    get(id: string): Promise<IpcResult<DocumentDTO>>
    create(input: DocumentCreateInput): Promise<IpcResult<DocumentDTO>>
    update(id: string, input: DocumentInput): Promise<IpcResult<DocumentDTO>>
    setFavorite(id: string, favorite: boolean): Promise<IpcResult<DocumentDTO>>
    move(id: string, folderId: string | null): Promise<IpcResult<DocumentDTO>>
    remove(id: string): Promise<IpcResult<null>>
    /** Ouvre le sélecteur de fichiers du système, puis copie les fichiers choisis dans le stockage de l'application. */
    import(options: ImportOptions): Promise<IpcResult<ImportResult>>
    open(id: string): Promise<IpcResult<null>>
    reveal(id: string): Promise<IpcResult<null>>
    search(query: string): Promise<IpcResult<SearchHit[]>>
  }
  folders: {
    list(): Promise<IpcResult<FolderDTO[]>>
    create(input: FolderInput): Promise<IpcResult<FolderDTO>>
    rename(id: string, name: string): Promise<IpcResult<FolderDTO>>
    remove(id: string): Promise<IpcResult<null>>
  }
  events: {
    list(): Promise<IpcResult<EventDTO[]>>
    create(input: EventInput): Promise<IpcResult<EventDTO>>
    update(id: string, input: EventInput): Promise<IpcResult<EventDTO>>
    remove(id: string): Promise<IpcResult<null>>
  }
  reminders: {
    /** Affiche une notification de test ; `supported` est faux si le système ne permet pas les notifications. */
    test(): Promise<IpcResult<{ supported: boolean }>>
  }
}

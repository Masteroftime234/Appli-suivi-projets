// Contrat IPC partagé entre le processus principal, le preload et l'interface.
// Toute nouvelle fonctionnalité déclare ici son canal ET son type : rien n'est exposé sans être listé.

import type { CategoryDTO, CategoryInput, ProjectDTO, ProjectInput } from './projects'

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
    setArchived: 'projects:setArchived'
  },
  categories: {
    list: 'categories:list',
    create: 'categories:create',
    update: 'categories:update',
    remove: 'categories:remove'
  }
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
  }
  categories: {
    list(): Promise<IpcResult<CategoryDTO[]>>
    create(input: CategoryInput): Promise<IpcResult<CategoryDTO>>
    update(id: string, input: CategoryInput): Promise<IpcResult<CategoryDTO>>
    remove(id: string): Promise<IpcResult<null>>
  }
}

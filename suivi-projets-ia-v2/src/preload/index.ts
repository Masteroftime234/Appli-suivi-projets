import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC, type Api, type AppInfo, type DbStatus, type IpcResult, type PingResult, type SelfTestResult
} from '../shared/ipc'
import type { CategoryDTO, CategoryInput, ProjectDTO, ProjectInput } from '../shared/projects'

// ipcRenderer n'est jamais exposé : l'interface ne peut appeler que les canaux listés ci-dessous.
function invoke<T>(channel: string, ...args: unknown[]): Promise<IpcResult<T>> {
  return (ipcRenderer.invoke(channel, ...args) as Promise<IpcResult<T>>).catch(
    (): IpcResult<T> => ({ ok: false, error: { code: 'IPC_UNAVAILABLE', message: 'Communication avec l’application impossible.' } })
  )
}

const api: Api = {
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  app: {
    ping: () => invoke<PingResult>(IPC.app.ping),
    info: () => invoke<AppInfo>(IPC.app.info)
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
    setArchived: (id, archived) => invoke<ProjectDTO>(IPC.projects.setArchived, id, archived)
  },
  categories: {
    list: () => invoke<CategoryDTO[]>(IPC.categories.list),
    create: (input) => invoke<CategoryDTO>(IPC.categories.create, input),
    update: (id, input) => invoke<CategoryDTO>(IPC.categories.update, id, input),
    remove: (id) => invoke<null>(IPC.categories.remove, id)
  }
}

contextBridge.exposeInMainWorld('api', api)

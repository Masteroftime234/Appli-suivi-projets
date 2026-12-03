import type { IpcResult } from '../../../shared/ipc'
import type { CategoryInput, ProjectInput } from '../../../shared/projects'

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
  setArchived: (id: string, archived: boolean) => unwrap(bridge().projects.setArchived(id, archived))
}

export const categoriesApi = {
  list: () => unwrap(bridge().categories.list()),
  create: (input: CategoryInput) => unwrap(bridge().categories.create(input)),
  update: (id: string, input: CategoryInput) => unwrap(bridge().categories.update(id, input)),
  remove: (id: string) => unwrap(bridge().categories.remove(id))
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Une erreur inattendue est survenue.'
}

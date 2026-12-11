// Types et constantes des projets, partagés par le processus principal (validation) et l'interface (affichage).

export const PROJECT_STATUSES = ['ACTIVE', 'ON_HOLD', 'COMPLETED'] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export const PROJECT_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'] as const
export type ProjectPriority = (typeof PROJECT_PRIORITIES)[number]

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  ACTIVE: 'En cours',
  ON_HOLD: 'En pause',
  COMPLETED: 'Terminé'
}

export const PRIORITY_LABELS: Record<ProjectPriority, string> = {
  LOW: 'Faible',
  NORMAL: 'Normale',
  HIGH: 'Élevée'
}

export const LIMITS = { name: 120, description: 20_000, icon: 16, categoryName: 40, imageChars: 500_000 } as const

export interface CategoryDTO {
  id: string
  name: string
  color: string
  projectCount: number
  documentCount: number
  eventCount: number
}

export interface CategoryInput {
  name: string
  color: string
}

export interface CategoryRef {
  id: string
  name: string
  color: string
}

export interface ProjectDTO {
  id: string
  name: string
  description: string
  status: ProjectStatus
  priority: ProjectPriority
  icon: string
  color: string
  image: string | null
  archived: boolean
  archivedAt: string | null
  categoryId: string | null
  category: CategoryRef | null
  /** Nombre total de tâches, nombre de tâches terminées et avancement en % (calculés à chaque lecture). */
  taskCount: number
  doneCount: number
  progress: number
  /** Contexte utilisé pour le résumé de reprise. */
  currentGoal: string
  knownIssues: string
  createdAt: string
  updatedAt: string
}

export interface ProjectInput {
  name: string
  description: string
  status: ProjectStatus
  priority: ProjectPriority
  icon: string
  color: string
  image: string | null
  categoryId: string | null
}

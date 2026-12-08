// Types, constantes et règles métier des tâches.
// Les fonctions de ce fichier sont pures : mêmes résultats dans l'interface et dans le processus principal.

export const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'ON_HOLD', 'DONE'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const TASK_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  TODO: 'À faire',
  IN_PROGRESS: 'En cours',
  ON_HOLD: 'En attente',
  DONE: 'Terminé'
}

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  LOW: 'Faible',
  NORMAL: 'Normale',
  HIGH: 'Élevée',
  URGENT: 'Urgente'
}

export const TASK_LIMITS = { title: 200, description: 20_000, notes: 50_000 } as const

export const TASK_SORT_KEYS = ['due', 'priority', 'status', 'created', 'title'] as const
export type TaskSortKey = (typeof TASK_SORT_KEYS)[number]

export const TASK_SORT_LABELS: Record<TaskSortKey, string> = {
  due: 'Date limite',
  priority: 'Priorité',
  status: 'Statut',
  created: 'Plus récentes',
  title: 'Titre (A → Z)'
}

export function isSortKey(value: unknown): value is TaskSortKey {
  return typeof value === 'string' && (TASK_SORT_KEYS as readonly string[]).includes(value)
}

export interface TaskProjectRef {
  id: string
  name: string
  color: string
  icon: string
  archived: boolean
}

export interface TaskDTO {
  id: string
  title: string
  description: string
  notes: string
  status: TaskStatus
  priority: TaskPriority
  /** Date limite au format AAAA-MM-JJ (sans heure, donc indépendante du fuseau horaire). */
  dueDate: string | null
  completedAt: string | null
  projectId: string
  project: TaskProjectRef
  createdAt: string
  updatedAt: string
}

export interface TaskInput {
  title: string
  description: string
  notes: string
  status: TaskStatus
  priority: TaskPriority
  dueDate: string | null
  projectId: string
}

// ───────── Avancement ─────────

/** Avancement en % = tâches terminées / tâches totales × 100, arrondi à l'entier. Aucune tâche → 0 %. */
export function computeProgress(done: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((done * 100) / total)
}

/** Date de fin : posée au passage à « Terminé », conservée tant que la tâche reste terminée, effacée sinon. */
export function resolveCompletedAt(status: TaskStatus, previous: Date | null, now: Date): Date | null {
  if (status !== 'DONE') return null
  return previous ?? now
}

// ───────── Retard ─────────

/** Une tâche est en retard si sa date limite est strictement avant aujourd'hui et qu'elle n'est pas terminée. */
export function isOverdue(task: { status: TaskStatus; dueDate: string | null }, today: string): boolean {
  return task.status !== 'DONE' && task.dueDate !== null && task.dueDate < today
}

const dayNumber = (d: string): number => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000

/** Nombre de jours entre la date limite et aujourd'hui (positif si la date limite est passée). */
export function daysLate(dueDate: string, today: string): number {
  return Math.round(dayNumber(today) - dayNumber(dueDate))
}

// ───────── Filtres et tri ─────────

export interface TaskLike {
  title: string
  description: string
  notes: string
  status: TaskStatus
  priority: TaskPriority
  dueDate: string | null
  createdAt: string
  projectId: string
  project: { name: string }
}

export interface TaskFilter {
  search: string
  status: 'ALL' | TaskStatus
  priority: 'ALL' | TaskPriority
  projectId: 'ALL' | string
  overdueOnly: boolean
}

export const DEFAULT_TASK_FILTER: TaskFilter = { search: '', status: 'ALL', priority: 'ALL', projectId: 'ALL', overdueOnly: false }

const normalize = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function filterTasks<T extends TaskLike>(tasks: T[], f: TaskFilter, today: string): T[] {
  const q = normalize(f.search.trim())
  return tasks.filter((t) => {
    if (f.status !== 'ALL' && t.status !== f.status) return false
    if (f.priority !== 'ALL' && t.priority !== f.priority) return false
    if (f.projectId !== 'ALL' && t.projectId !== f.projectId) return false
    if (f.overdueOnly && !isOverdue(t, today)) return false
    if (q === '') return true
    return normalize(`${t.title} ${t.description} ${t.notes} ${t.project.name}`).includes(q)
  })
}

const PRIORITY_RANK: Record<TaskPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 }
const STATUS_RANK: Record<TaskStatus, number> = { TODO: 0, IN_PROGRESS: 1, ON_HOLD: 2, DONE: 3 }

// Tri par échéance : dates les plus proches d'abord, tâches sans date à la fin.
const byDue = (a: TaskLike, b: TaskLike): number => {
  if (a.dueDate === b.dueDate) return 0
  if (a.dueDate === null) return 1
  if (b.dueDate === null) return -1
  return a.dueDate < b.dueDate ? -1 : 1
}
const byPriority = (a: TaskLike, b: TaskLike): number => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
const doneLast = (a: TaskLike, b: TaskLike): number => Number(a.status === 'DONE') - Number(b.status === 'DONE')

/** Renvoie une nouvelle liste triée. Pour « Date limite » et « Priorité », les tâches terminées passent en dernier. */
export function sortTasks<T extends TaskLike>(tasks: T[], key: TaskSortKey): T[] {
  const cmp: Record<TaskSortKey, (a: T, b: T) => number> = {
    due: (a, b) => doneLast(a, b) || byDue(a, b) || byPriority(a, b),
    priority: (a, b) => doneLast(a, b) || byPriority(a, b) || byDue(a, b),
    status: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || byPriority(a, b) || byDue(a, b),
    created: (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0),
    title: (a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })
  }
  return [...tasks].sort(cmp[key])
}

import type { TaskPriority, TaskStatus } from '../../../shared/tasks'

export const TASK_STATUS_STYLE: Record<TaskStatus, string> = {
  TODO: 'bg-zinc-500/10 text-zinc-300 ring-zinc-500/20',
  IN_PROGRESS: 'bg-sky-500/10 text-sky-400 ring-sky-500/20',
  ON_HOLD: 'bg-amber-500/10 text-amber-400 ring-amber-500/20',
  DONE: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/20'
}

export const TASK_STATUS_DOT: Record<TaskStatus, string> = {
  TODO: 'bg-zinc-500',
  IN_PROGRESS: 'bg-sky-500',
  ON_HOLD: 'bg-amber-500',
  DONE: 'bg-emerald-500'
}

export const TASK_PRIORITY_STYLE: Record<TaskPriority, string> = {
  LOW: 'bg-zinc-500/10 text-zinc-400 ring-zinc-500/20',
  NORMAL: 'bg-slate-400/10 text-slate-300 ring-slate-400/20',
  HIGH: 'bg-orange-500/10 text-orange-400 ring-orange-500/20',
  URGENT: 'bg-rose-500/10 text-rose-400 ring-rose-500/20'
}

/** Date du jour (fuseau local) au format AAAA-MM-JJ, comparable aux dates limites. */
export function todayStr(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const dueFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

export function formatDue(due: string): string {
  return dueFmt.format(new Date(+due.slice(0, 4), +due.slice(5, 7) - 1, +due.slice(8, 10)))
}

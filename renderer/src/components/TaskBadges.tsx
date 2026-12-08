import { AlertTriangle, CalendarDays } from 'lucide-react'
import {
  TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, daysLate, isOverdue,
  type TaskPriority, type TaskStatus
} from '../../../shared/tasks'
import { TASK_PRIORITY_STYLE, TASK_STATUS_STYLE, formatDue } from '../lib/taskUi'

const base = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs ring-1 ring-inset'

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <span className={`${base} ${TASK_STATUS_STYLE[status]}`}>{TASK_STATUS_LABELS[status]}</span>
}

export function TaskPriorityBadge({ priority }: { priority: TaskPriority }) {
  return <span className={`${base} ${TASK_PRIORITY_STYLE[priority]}`}>{TASK_PRIORITY_LABELS[priority]}</span>
}

// Une tâche en retard est affichée en rouge avec le nombre de jours de retard.
export function DueBadge({ status, dueDate, today }: { status: TaskStatus; dueDate: string | null; today: string }) {
  if (!dueDate) return null
  const late = daysLate(dueDate, today)
  if (isOverdue({ status, dueDate }, today)) {
    return (
      <span className={`${base} bg-rose-500/10 font-medium text-rose-400 ring-rose-500/30`} title={`Date limite : ${formatDue(dueDate)}`}>
        <AlertTriangle size={12} /> En retard de {late} j
      </span>
    )
  }
  const open = status !== 'DONE'
  const text = open && late === 0 ? 'Aujourd’hui' : open && late === -1 ? 'Demain' : formatDue(dueDate)
  return (
    <span className={`${base} text-zinc-400 ring-zinc-700/60`} title={`Date limite : ${formatDue(dueDate)}`}>
      <CalendarDays size={12} /> {text}
    </span>
  )
}

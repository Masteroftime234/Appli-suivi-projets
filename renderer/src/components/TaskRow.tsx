import { CheckCircle2, Circle, StickyNote, Trash2 } from 'lucide-react'
import { isOverdue, type TaskDTO } from '../../../shared/tasks'
import { DueBadge, TaskPriorityBadge, TaskStatusBadge } from './TaskBadges'

interface Props {
  task: TaskDTO
  today: string
  showProject: boolean
  onOpen: (t: TaskDTO) => void
  onToggle: (t: TaskDTO) => void
  onDelete: (t: TaskDTO) => void
}

export default function TaskRow({ task: t, today, showProject, onOpen, onToggle, onDelete }: Props) {
  const done = t.status === 'DONE'
  const late = isOverdue(t, today)
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(t)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(t) }}
      className={`group flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-zinc-900/40 px-3 py-2.5 transition-colors hover:bg-zinc-900 focus:outline-none ${
        late ? 'border-rose-500/30 border-l-2 border-l-rose-500' : 'border-zinc-800 hover:border-zinc-700 focus:border-indigo-500'
      }`}
    >
      <button
        aria-label={done ? 'Rouvrir la tâche' : 'Marquer comme terminée'}
        title={done ? 'Rouvrir la tâche' : 'Marquer comme terminée'}
        onClick={(e) => { e.stopPropagation(); onToggle(t) }}
        className={`shrink-0 transition-colors ${done ? 'text-emerald-500' : 'text-zinc-600 hover:text-emerald-400'}`}
      >
        {done ? <CheckCircle2 size={19} /> : <Circle size={19} />}
      </button>
      <div className="min-w-0 flex-1 basis-48">
        <div className={`truncate text-sm ${done ? 'text-zinc-500 line-through' : 'text-zinc-100'}`}>{t.title}</div>
        {(showProject || t.notes.trim()) && (
          <div className="mt-0.5 flex items-center gap-3 text-xs text-zinc-500">
            {showProject && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.project.color }} />
                {t.project.name}
              </span>
            )}
            {t.notes.trim() && <span className="inline-flex items-center gap-1" title="Cette tâche a des notes"><StickyNote size={12} /> Notes</span>}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <TaskPriorityBadge priority={t.priority} />
        <TaskStatusBadge status={t.status} />
        <DueBadge status={t.status} dueDate={t.dueDate} today={today} />
      </div>
      <button
        aria-label="Supprimer la tâche"
        title="Supprimer la tâche"
        onClick={(e) => { e.stopPropagation(); onDelete(t) }}
        className="shrink-0 rounded p-1.5 text-zinc-600 opacity-0 transition-opacity hover:bg-zinc-800 hover:text-red-400 focus:opacity-100 group-hover:opacity-100"
      >
        <Trash2 size={15} />
      </button>
    </div>
  )
}

import { useState } from 'react'
import { Plus, StickyNote } from 'lucide-react'
import { TASK_STATUSES, TASK_STATUS_LABELS, isOverdue, type TaskDTO, type TaskStatus } from '../../../shared/tasks'
import { TASK_STATUS_DOT } from '../lib/taskUi'
import { DueBadge, TaskPriorityBadge } from './TaskBadges'

interface Props {
  tasks: TaskDTO[]
  today: string
  showProject: boolean
  onOpen: (t: TaskDTO) => void
  onMove: (id: string, status: TaskStatus) => void
  onAdd: (status: TaskStatus) => void
}

export default function KanbanBoard({ tasks, today, showProject, onOpen, onMove, onAdd }: Props) {
  const [over, setOver] = useState<TaskStatus | null>(null)
  // Colonnes très longues : affichage progressif (100 cartes, puis « Afficher plus »).
  const [limits, setLimits] = useState<Partial<Record<TaskStatus, number>>>({})
  const STEP = 100

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {TASK_STATUSES.map((s) => {
        const column = tasks.filter((t) => t.status === s)
        return (
          <div
            key={s}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== s) setOver(s) }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
            onDrop={(e) => {
              e.preventDefault()
              setOver(null)
              const id = e.dataTransfer.getData('text/plain')
              if (id) onMove(id, s)
            }}
            className={`flex min-h-[220px] flex-col rounded-xl border p-2 transition-colors ${
              over === s ? 'border-indigo-500/60 bg-indigo-500/5' : 'border-zinc-800 bg-zinc-900/30'
            }`}
          >
            <div className="flex items-center justify-between px-2 pb-2 pt-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className={`h-2 w-2 rounded-full ${TASK_STATUS_DOT[s]}`} />
                {TASK_STATUS_LABELS[s]}
                <span className="text-xs font-normal text-zinc-500">{column.length}</span>
              </div>
              <button onClick={() => onAdd(s)} aria-label={`Ajouter une tâche (${TASK_STATUS_LABELS[s]})`} className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200">
                <Plus size={15} />
              </button>
            </div>
            <div className="flex flex-1 flex-col gap-2">
              {column.slice(0, limits[s] ?? STEP).map((t) => {
                const late = isOverdue(t, today)
                return (
                  <div
                    key={t.id}
                    role="button"
                    tabIndex={0}
                    draggable
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move' }}
                    onClick={() => onOpen(t)}
                    onKeyDown={(e) => { if (e.key === 'Enter') onOpen(t) }}
                    className={`cursor-grab space-y-2 rounded-lg border bg-zinc-900 p-3 transition-colors hover:bg-zinc-800/70 focus:outline-none active:cursor-grabbing ${
                      late ? 'border-rose-500/40 border-l-2 border-l-rose-500' : 'border-zinc-800 hover:border-zinc-700 focus:border-indigo-500'
                    }`}
                  >
                    <div className={`line-clamp-2 text-sm ${t.status === 'DONE' ? 'text-zinc-500 line-through' : 'text-zinc-100'}`}>{t.title}</div>
                    {(showProject || t.notes.trim()) && (
                      <div className="flex items-center gap-3 text-xs text-zinc-500">
                        {showProject && (
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: t.project.color }} />
                            <span className="truncate">{t.project.name}</span>
                          </span>
                        )}
                        {t.notes.trim() && <StickyNote size={12} aria-label="Cette tâche a des notes" />}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <TaskPriorityBadge priority={t.priority} />
                      <DueBadge status={t.status} dueDate={t.dueDate} today={today} />
                    </div>
                  </div>
                )
              })}
              {column.length > (limits[s] ?? STEP) && (
                <button onClick={() => setLimits((m) => ({ ...m, [s]: (m[s] ?? STEP) + STEP }))}
                  className="rounded-md border border-zinc-800 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
                  Afficher plus ({column.length - (limits[s] ?? STEP)})
                </button>
              )}
              {column.length === 0 && <p className="py-8 text-center text-xs text-zinc-600">Aucune tâche</p>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

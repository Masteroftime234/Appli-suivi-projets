import { Bell, CheckSquare } from 'lucide-react'
import { isOverdue } from '../../../shared/tasks'
import type { TaskDTO } from '../../../shared/tasks'
import type { EventDTO } from '../../../shared/calendar'
import { eventColor, eventTimeLabel, fmtMinutes } from '../lib/calendarUi'

export function EventChip({ event, startMin, onClick }: { event: EventDTO; startMin: number | null; onClick: (e: EventDTO) => void }) {
  const c = eventColor(event)
  return (
    <button
      onClick={(ev) => { ev.stopPropagation(); onClick(event) }}
      title={`${event.title} — ${eventTimeLabel(event)}`}
      className="flex w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-xs text-zinc-100 transition-[filter] hover:brightness-125"
      style={{ backgroundColor: `${c}${event.allDay ? '55' : '26'}`, borderLeft: `3px solid ${c}` }}
    >
      {!event.allDay && startMin !== null && <span className="shrink-0 text-zinc-400">{fmtMinutes(startMin)}</span>}
      <span className="truncate">{event.title}</span>
      {event.reminderMinutes !== null && <Bell size={10} className="ml-auto shrink-0 opacity-60" aria-label="Rappel programmé" />}
    </button>
  )
}

// Date limite de tâche : en rouge si elle est en retard, barrée si la tâche est terminée.
export function TaskChip({ task, today, onClick }: { task: TaskDTO; today: string; onClick: (t: TaskDTO) => void }) {
  const late = isOverdue(task, today)
  const done = task.status === 'DONE'
  return (
    <button
      onClick={(ev) => { ev.stopPropagation(); onClick(task) }}
      title={`Date limite : ${task.title} (${task.project.name})${late ? ' — en retard' : ''}`}
      className={`flex w-full items-center gap-1 truncate rounded border border-dashed px-1.5 py-0.5 text-left text-xs transition-colors ${
        late ? 'border-rose-500/60 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20' : done ? 'border-zinc-700 text-zinc-500 hover:bg-zinc-800' : 'border-zinc-600 text-zinc-300 hover:bg-zinc-800'
      }`}
    >
      <CheckSquare size={11} className="shrink-0" />
      <span className={`truncate ${done ? 'line-through' : ''}`}>{task.title}</span>
    </button>
  )
}

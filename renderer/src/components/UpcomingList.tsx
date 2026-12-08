import { AlertTriangle, Bell, CheckSquare } from 'lucide-react'
import type { Agenda, DayItem, EventDTO } from '../../../shared/calendar'
import type { TaskDTO } from '../../../shared/tasks'
import { dayHeading, eventColor, eventTimeLabel } from '../lib/calendarUi'
import { formatDue } from '../lib/taskUi'
import { inputCls } from './ui/styles'

interface Props {
  agenda: Agenda<EventDTO, TaskDTO>
  today: string
  horizon: number
  onHorizon: (n: number) => void
  onEvent: (e: EventDTO) => void
  onTask: (t: TaskDTO) => void
}

const row = 'flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-zinc-800/60'

function Item({ it, onEvent, onTask }: { it: DayItem<EventDTO, TaskDTO>; onEvent: Props['onEvent']; onTask: Props['onTask'] }) {
  if (it.kind === 'EVENT') {
    const e = it.event
    return (
      <button className={row} onClick={() => onEvent(e)}>
        <span className="mt-1 h-8 w-1 shrink-0 rounded-full" style={{ backgroundColor: eventColor(e) }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-zinc-100">{e.title}</span>
          <span className="block truncate text-xs text-zinc-500">{eventTimeLabel(e)}{e.project ? ` · ${e.project.name}` : ''}</span>
        </span>
        {e.reminderMinutes !== null && <Bell size={12} className="mt-1 shrink-0 text-zinc-500" aria-label="Rappel programmé" />}
      </button>
    )
  }
  const t = it.task
  return (
    <button className={row} onClick={() => onTask(t)}>
      <CheckSquare size={15} className="mt-0.5 shrink-0 text-zinc-500" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-zinc-100">{t.title}</span>
        <span className="block truncate text-xs text-zinc-500">Date limite · {t.project.name}</span>
      </span>
    </button>
  )
}

export default function UpcomingList({ agenda, today, horizon, onHorizon, onEvent, onTask }: Props) {
  const empty = agenda.overdue.length === 0 && agenda.days.length === 0
  return (
    <section className="flex min-h-0 flex-col rounded-lg border border-zinc-800 bg-zinc-900/40">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2.5">
        <h2 className="text-sm font-medium">Prochaines échéances</h2>
        <select className={`${inputCls} !w-auto !py-1 text-xs`} value={horizon} onChange={(e) => onHorizon(Number(e.target.value))} aria-label="Période">
          {[7, 14, 30, 60].map((n) => <option key={n} value={n}>{n} jours</option>)}
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {empty && <p className="px-2 py-8 text-center text-sm text-zinc-500">Rien de prévu dans les {horizon} prochains jours.</p>}
        {agenda.overdue.length > 0 && (
          <div className="mb-2">
            <h3 className="flex items-center gap-1.5 px-2 pb-1 pt-1 text-xs font-medium text-rose-400"><AlertTriangle size={12} /> En retard ({agenda.overdue.length})</h3>
            {agenda.overdue.map((t) => (
              <button key={t.id} className={row} onClick={() => onTask(t)}>
                <CheckSquare size={15} className="mt-0.5 shrink-0 text-rose-400" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-zinc-100">{t.title}</span>
                  <span className="block truncate text-xs text-rose-400">Échue le {t.dueDate ? formatDue(t.dueDate) : ''} · {t.project.name}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        {agenda.days.map((d) => (
          <div key={d.day} className="mb-2">
            <h3 className="px-2 pb-1 pt-1 text-xs font-medium capitalize text-zinc-400">{dayHeading(d.day, today)}</h3>
            {d.items.map((it) => <Item key={it.kind === 'EVENT' ? `e${it.event.id}` : `t${it.task.id}`} it={it} onEvent={onEvent} onTask={onTask} />)}
          </div>
        ))}
      </div>
    </section>
  )
}

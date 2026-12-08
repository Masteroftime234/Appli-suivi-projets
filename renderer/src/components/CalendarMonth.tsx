import { sameMonth, monthGridYmd, parseYmd, type DayItem, type EventDTO } from '../../../shared/calendar'
import type { TaskDTO } from '../../../shared/tasks'
import { WEEKDAYS_SHORT } from '../lib/calendarUi'
import { EventChip, TaskChip } from './CalendarChips'

interface Props {
  cursor: string
  today: string
  items: Map<string, DayItem<EventDTO, TaskDTO>[]>
  onCreate: (day: string) => void
  onOpenDay: (day: string) => void
  onEvent: (e: EventDTO) => void
  onTask: (t: TaskDTO) => void
}

const MAX_CHIPS = 3

export default function CalendarMonth({ cursor, today, items, onCreate, onOpenDay, onEvent, onTask }: Props) {
  const days = monthGridYmd(cursor)
  return (
    <div className="flex h-full min-h-[540px] flex-col overflow-hidden rounded-lg border border-zinc-800">
      <div className="grid grid-cols-7 border-b border-zinc-800 bg-zinc-900/60 text-center text-xs text-zinc-500">
        {WEEKDAYS_SHORT.map((w) => <div key={w} className="py-2">{w}</div>)}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((day) => {
          const list = items.get(day) ?? []
          const shown = list.slice(0, MAX_CHIPS)
          const extra = list.length - shown.length
          const inMonth = sameMonth(day, cursor)
          const isToday = day === today
          return (
            <div
              key={day}
              role="button"
              tabIndex={0}
              aria-label={`${parseYmd(day).d}, ${list.length} élément${list.length > 1 ? 's' : ''} — créer un événement`}
              onClick={() => onCreate(day)}
              onKeyDown={(e) => { if (e.key === 'Enter') onCreate(day) }}
              className={`min-h-0 cursor-pointer overflow-hidden border-b border-r border-zinc-800/80 p-1.5 transition-colors hover:bg-zinc-900/70 focus:bg-zinc-900/70 focus:outline-none ${inMonth ? '' : 'bg-zinc-950/60'}`}
            >
              <span className={`mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                isToday ? 'bg-indigo-500 font-semibold text-white' : inMonth ? 'text-zinc-300' : 'text-zinc-600'
              }`}>{parseYmd(day).d}</span>
              <div className="space-y-0.5">
                {shown.map((it) =>
                  it.kind === 'EVENT'
                    ? <EventChip key={`e${it.event.id}`} event={it.event} startMin={it.startMin} onClick={onEvent} />
                    : <TaskChip key={`t${it.task.id}`} task={it.task} today={today} onClick={onTask} />
                )}
                {extra > 0 && (
                  <button onClick={(e) => { e.stopPropagation(); onOpenDay(day) }} className="px-1.5 text-xs text-zinc-500 hover:text-zinc-200">
                    + {extra} autre{extra > 1 ? 's' : ''}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

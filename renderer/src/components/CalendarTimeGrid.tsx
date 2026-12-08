import { useEffect, useRef } from 'react'
import { daySegments, layoutDay, parseYmd, weekdayMon0, type DayItem, type EventDTO } from '../../../shared/calendar'
import type { TaskDTO } from '../../../shared/tasks'
import { WEEKDAYS_SHORT, eventColor, fmtMinutes } from '../lib/calendarUi'
import { EventChip, TaskChip } from './CalendarChips'

const PX = 48 // hauteur d'une heure
const GUTTER = 56

interface Props {
  days: string[]
  today: string
  now: Date
  items: Map<string, DayItem<EventDTO, TaskDTO>[]>
  onCreate: (day: string, minutes: number) => void
  onOpenDay?: (day: string) => void
  onEvent: (e: EventDTO) => void
  onTask: (t: TaskDTO) => void
}

// Vues semaine et jour : bandeau « journée entière » + grille de 24 h. Les événements simultanés sont placés côte à côte.
export default function CalendarTimeGrid({ days, today, now, items, onCreate, onOpenDay, onEvent, onTask }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 7 * PX - 8 }, [days.length])
  const cols = { gridTemplateColumns: `${GUTTER}px repeat(${days.length}, minmax(0, 1fr))` }
  const nowMin = now.getHours() * 60 + now.getMinutes()

  return (
    <div className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-lg border border-zinc-800">
      <div className="grid border-b border-zinc-800 bg-zinc-900/60" style={cols}>
        <div />
        {days.map((d) => (
          <button key={d} onClick={() => onOpenDay?.(d)} disabled={!onOpenDay} className="py-2 text-center transition-colors enabled:hover:bg-zinc-800/60">
            <div className="text-xs text-zinc-500">{WEEKDAYS_SHORT[weekdayMon0(d)]}</div>
            <div className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm ${d === today ? 'bg-indigo-500 font-semibold text-white' : 'text-zinc-200'}`}>{parseYmd(d).d}</div>
          </button>
        ))}
      </div>

      <div className="grid border-b border-zinc-800" style={cols}>
        <div className="px-1 py-1.5 text-right text-[10px] leading-tight text-zinc-600">Journée</div>
        {days.map((d) => (
          <div key={d} className="min-w-0 space-y-0.5 border-l border-zinc-800 p-1">
            {(items.get(d) ?? []).map((it) =>
              it.kind === 'TASK'
                ? <TaskChip key={`t${it.task.id}`} task={it.task} today={today} onClick={onTask} />
                : it.event.allDay ? <EventChip key={`e${it.event.id}`} event={it.event} startMin={null} onClick={onEvent} /> : null
            )}
          </div>
        ))}
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid" style={{ ...cols, height: 24 * PX }}>
          <div className="relative">
            {Array.from({ length: 23 }, (_, i) => (
              <span key={i} className="absolute right-2 -translate-y-1/2 text-[10px] text-zinc-600" style={{ top: (i + 1) * PX }}>{fmtMinutes((i + 1) * 60)}</span>
            ))}
          </div>
          {days.map((d) => {
            const dayEvents = (items.get(d) ?? []).flatMap((it) => (it.kind === 'EVENT' ? [it.event] : []))
            const segs = daySegments(dayEvents, d)
            const layout = layoutDay(segs.map((s) => ({ id: s.event.id, startMin: s.startMin, endMin: s.endMin })))
            return (
              <div
                key={d}
                className="relative border-l border-zinc-800 hover:bg-zinc-900/30"
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return
                  const y = e.clientY - e.currentTarget.getBoundingClientRect().top
                  onCreate(d, Math.min(23.5, Math.max(0, Math.floor((y / PX) * 2) / 2)) * 60)
                }}
              >
                {Array.from({ length: 24 }, (_, h) => <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-zinc-800/70" style={{ top: h * PX }} />)}
                {segs.map((sg) => {
                  const pos = layout.get(sg.event.id) ?? { col: 0, cols: 1 }
                  const c = eventColor(sg.event)
                  return (
                    <button
                      key={sg.event.id}
                      onClick={(e) => { e.stopPropagation(); onEvent(sg.event) }}
                      title={sg.event.title}
                      className="absolute overflow-hidden rounded-md px-1.5 py-1 text-left text-xs leading-tight text-zinc-100 transition-[filter] hover:z-10 hover:brightness-125"
                      style={{
                        top: (sg.startMin / 60) * PX,
                        height: Math.max(22, ((sg.endMin - sg.startMin) / 60) * PX - 2),
                        left: `calc(${(pos.col / pos.cols) * 100}% + 2px)`,
                        width: `calc(${100 / pos.cols}% - 4px)`,
                        backgroundColor: `${c}38`,
                        borderLeft: `3px solid ${c}`
                      }}
                    >
                      <div className="truncate font-medium">{sg.event.title}</div>
                      <div className="truncate text-[10px] text-zinc-300">{fmtMinutes(sg.startMin)} – {sg.endMin >= 1440 ? '24:00' : fmtMinutes(sg.endMin)}</div>
                    </button>
                  )
                })}
                {d === today && (
                  <div className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: (nowMin / 60) * PX }}>
                    <span className="-ml-1 h-2 w-2 rounded-full bg-red-500" />
                    <span className="h-px flex-1 bg-red-500" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

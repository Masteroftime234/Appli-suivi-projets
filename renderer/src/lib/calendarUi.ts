import { addDaysYmd, diffDays, isoToLocalFields, pad2, parseYmd, startOfWeekYmd, type EventDTO } from '../../../shared/calendar'

export type ViewMode = 'month' | 'week' | 'day'
export const VIEW_LABELS: Record<ViewMode, string> = { month: 'Mois', week: 'Semaine', day: 'Jour' }
export const WEEKDAYS_SHORT = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.']

// Une date AAAA-MM-JJ est formatée à midi local : aucun changement d'heure ne peut la faire basculer d'un jour.
const noon = (ymd: string): Date => {
  const { y, m, d } = parseYmd(ymd)
  return new Date(y, m - 1, d, 12)
}
const fmt = (o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat('fr-FR', o)
const MONTH_YEAR = fmt({ month: 'long', year: 'numeric' })
const DAY_LONG = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const DAY_MONTH = fmt({ day: 'numeric', month: 'long' })
const DAY_MONTH_SHORT = fmt({ day: 'numeric', month: 'short' })
const WEEKDAY_DAY_MONTH = fmt({ weekday: 'long', day: 'numeric', month: 'long' })
const CLOCK = fmt({ hour: '2-digit', minute: '2-digit' })

export const fmtDayLong = (ymd: string): string => DAY_LONG.format(noon(ymd))
export const fmtDayMonth = (ymd: string): string => DAY_MONTH.format(noon(ymd))
export const fmtClock = (iso: string): string => CLOCK.format(new Date(iso))
export const fmtMinutes = (min: number): string => `${pad2(Math.floor(min / 60) % 24)}:${pad2(min % 60)}`
export const timeZoneName = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

export function periodLabel(view: ViewMode, cursor: string): string {
  if (view === 'month') return MONTH_YEAR.format(noon(cursor))
  if (view === 'day') return fmtDayLong(cursor)
  const first = startOfWeekYmd(cursor)
  const last = addDaysYmd(first, 6)
  const sameMonth = first.slice(0, 7) === last.slice(0, 7)
  return sameMonth
    ? `${+first.slice(8)} – ${DAY_MONTH.format(noon(last))} ${last.slice(0, 4)}`
    : `${DAY_MONTH_SHORT.format(noon(first))} – ${DAY_MONTH_SHORT.format(noon(last))} ${last.slice(0, 4)}`
}

/** « Aujourd'hui », « Demain », sinon « lundi 7 décembre ». */
export function dayHeading(ymd: string, today: string): string {
  const d = diffDays(today, ymd)
  if (d === 0) return 'Aujourd’hui'
  if (d === 1) return 'Demain'
  return WEEKDAY_DAY_MONTH.format(noon(ymd))
}

/** Ajoute des minutes à une date + heure locales (gère le passage à minuit et les changements d'heure). */
export function addLocalMinutes(date: string, time: string, delta: number): { date: string; time: string } {
  const { y, m, d } = parseYmd(date)
  const [h, mi] = time.split(':').map(Number)
  return isoToLocalFields(new Date(y, m - 1, d, h, mi + delta).toISOString())
}

export function eventTimeLabel(e: EventDTO): string {
  if (e.allDay) {
    return e.end && e.end > e.start ? `Du ${fmtDayMonth(e.start)} au ${fmtDayMonth(e.end)}` : 'Toute la journée'
  }
  const s = isoToLocalFields(e.start)
  if (!e.end || e.end <= e.start) return s.time
  const en = isoToLocalFields(e.end)
  return en.date === s.date ? `${s.time} – ${en.time}` : `${s.time} → ${DAY_MONTH_SHORT.format(noon(en.date))}, ${en.time}`
}

export const eventColor = (e: Pick<EventDTO, 'category' | 'project'>): string => e.category?.color ?? e.project?.color ?? '#6366f1'

const COMMON = [
  { value: '', label: 'Aucun rappel' },
]
export const REMINDER_CHOICES = {
  timed: [
    ...COMMON,
    { value: '0', label: 'À l’heure de l’événement' },
    { value: '5', label: '5 minutes avant' },
    { value: '15', label: '15 minutes avant' },
    { value: '30', label: '30 minutes avant' },
    { value: '60', label: '1 heure avant' },
    { value: '120', label: '2 heures avant' },
    { value: '1440', label: '1 jour avant' },
    { value: '2880', label: '2 jours avant' }
  ],
  allDay: [
    ...COMMON,
    { value: '0', label: 'Le jour même, à 9 h' },
    { value: '1440', label: 'La veille, à 9 h' },
    { value: '2880', label: '2 jours avant, à 9 h' }
  ]
} as const

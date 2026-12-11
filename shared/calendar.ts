// Calendrier : types et règles de dates. Fonctions pures, testées sous plusieurs fuseaux horaires.
//
// RÈGLES DE TEMPS (à ne pas contourner) :
//  • Événement avec heure  : stocké comme un INSTANT absolu (UTC). Affiché dans le fuseau de l'ordinateur.
//  • Événement « journée entière » : stocké comme une DATE (AAAA-MM-JJ, à minuit UTC), jamais convertie :
//    le 10 décembre reste le 10 décembre quel que soit le fuseau.
//  • Date limite d'une tâche : une DATE, comme ci-dessus.
//  • Les jours du calendrier sont des dates locales AAAA-MM-JJ ; l'arithmétique sur les jours se fait en UTC
//    pour ne jamais être faussée par un changement d'heure.

export const REMINDER_MINUTES = [0, 5, 15, 30, 60, 120, 1440, 2880] as const
export const ALL_DAY_REMINDER_HOUR = 9
export const CALENDAR_LIMITS = { title: 200, description: 20_000, maxSpanDays: 366 } as const

export interface CalProjectRef { id: string; name: string; color: string; icon: string }
export interface CalCategoryRef { id: string; name: string; color: string }

export interface EventDTO {
  id: string
  title: string
  description: string
  allDay: boolean
  /** allDay : AAAA-MM-JJ · sinon : instant ISO (UTC, se termine par Z). */
  start: string
  /** Facultatif. allDay : dernier jour INCLUS (AAAA-MM-JJ) · sinon : instant ISO. */
  end: string | null
  projectId: string | null
  project: CalProjectRef | null
  categoryId: string | null
  category: CalCategoryRef | null
  /** Minutes avant le début (0 = au début). null : aucun rappel. */
  reminderMinutes: number | null
  remindedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface EventInput {
  title: string
  description: string
  allDay: boolean
  start: string
  end: string | null
  projectId: string | null
  categoryId: string | null
  reminderMinutes: number | null
}

// ───────── Jours (dates locales AAAA-MM-JJ) ─────────

export const pad2 = (n: number): string => String(n).padStart(2, '0')

export function toYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function parseYmd(s: string): { y: number; m: number; d: number } {
  return { y: +s.slice(0, 4), m: +s.slice(5, 7), d: +s.slice(8, 10) }
}

const utcDayNumber = (s: string): number => {
  const { y, m, d } = parseYmd(s)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

export function addDaysYmd(s: string, n: number): string {
  const { y, m, d } = parseYmd(s)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`
}

/** Nombre de jours de `a` à `b` (positif si b est après a). */
export const diffDays = (a: string, b: string): number => Math.round(utcDayNumber(b) - utcDayNumber(a))

/** 0 = lundi … 6 = dimanche. */
export function weekdayMon0(s: string): number {
  const { y, m, d } = parseYmd(s)
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
}

export const startOfWeekYmd = (s: string): string => addDaysYmd(s, -weekdayMon0(s))

/** Ajoute des mois en gardant le même jour, ramené au dernier jour du mois si besoin (31 janvier + 1 mois = 28 ou 29 février). */
export function addMonthsYmd(s: string, n: number): string {
  const { y, m, d } = parseYmd(s)
  const total = y * 12 + (m - 1) + n
  const ny = Math.floor(total / 12)
  const nm = total % 12
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return `${ny}-${pad2(nm + 1)}-${pad2(Math.min(d, last))}`
}

/** 6 semaines (42 jours) commençant le lundi, pour afficher le mois de `s`. */
export function monthGridYmd(s: string): string[] {
  const { y, m } = parseYmd(s)
  const start = startOfWeekYmd(`${y}-${pad2(m)}-01`)
  return Array.from({ length: 42 }, (_, i) => addDaysYmd(start, i))
}

export const sameMonth = (a: string, b: string): boolean => a.slice(0, 7) === b.slice(0, 7)

// ───────── Heure locale ↔ instant ─────────

/**
 * Convertit une date et une heure saisies (heure de l'ordinateur) en instant UTC.
 * `shifted` est vrai quand l'heure n'existe pas ce jour-là (saut d'heure du printemps) : l'heure suivante est utilisée.
 */
export function localToInstant(date: string, time: string): { iso: string; shifted: boolean } {
  const { y, m, d } = parseYmd(date)
  const [h, mi] = time.split(':').map(Number)
  const dt = new Date(y, m - 1, d, h, mi, 0, 0)
  return { iso: dt.toISOString(), shifted: dt.getHours() !== h || dt.getMinutes() !== mi || dt.getDate() !== d }
}

export function isoToLocalFields(iso: string): { date: string; time: string } {
  const dt = new Date(iso)
  return { date: toYmd(dt), time: `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}` }
}

const localMidnight = (ymd: string): Date => {
  const { y, m, d } = parseYmd(ymd)
  return new Date(y, m - 1, d)
}

// ───────── Position d'un événement dans le temps ─────────

export interface EventLike { id: string; title: string; allDay: boolean; start: string; end: string | null }
export interface TaskDeadline { id: string; title: string; dueDate: string | null; status: string }

const hasRealEnd = (e: EventLike): boolean => e.end !== null && !e.allDay && new Date(e.end) > new Date(e.start)

/** Premier et dernier jour (locaux, inclus) où l'événement apparaît. */
export function eventDaySpan(e: EventLike): { first: string; last: string } {
  if (e.allDay) return { first: e.start, last: e.end !== null && e.end >= e.start ? e.end : e.start }
  const first = toYmd(new Date(e.start))
  // Une fin à minuit pile appartient au jour précédent (22:00 → 00:00 reste sur un seul jour).
  const last = hasRealEnd(e) ? toYmd(new Date(new Date(e.end as string).getTime() - 1)) : first
  return { first, last: last < first ? first : last }
}

/** Instant de début (journée entière : minuit local). */
export const eventStartInstant = (e: EventLike): Date => (e.allDay ? localMidnight(e.start) : new Date(e.start))

/** Instant de fin effectif : sans fin, un événement horaire est supposé durer 1 h ; journée entière : minuit du lendemain du dernier jour. */
export function eventEndInstant(e: EventLike): Date {
  if (e.allDay) return localMidnight(addDaysYmd(eventDaySpan(e).last, 1))
  return hasRealEnd(e) ? new Date(e.end as string) : new Date(new Date(e.start).getTime() + 60 * 60_000)
}

// ───────── Éléments par jour (événements + dates limites des tâches) ─────────

export type DayItem<E, T> =
  | { kind: 'EVENT'; event: E; startMin: number | null }
  | { kind: 'TASK'; task: T }

const rank = <E extends EventLike, T extends TaskDeadline>(it: DayItem<E, T>): number =>
  it.kind === 'EVENT' ? (it.event.allDay ? 0 : 2) : 1

const titleOf = <E extends EventLike, T extends TaskDeadline>(it: DayItem<E, T>): string => (it.kind === 'EVENT' ? it.event.title : it.task.title)

/** Journée entière d'abord, puis dates limites, puis événements horaires par heure. */
export function compareItems<E extends EventLike, T extends TaskDeadline>(a: DayItem<E, T>, b: DayItem<E, T>): number {
  return (
    rank(a) - rank(b) ||
    (a.kind === 'EVENT' && b.kind === 'EVENT' ? (a.startMin ?? 0) - (b.startMin ?? 0) : 0) ||
    titleOf(a).localeCompare(titleOf(b), 'fr', { sensitivity: 'base' })
  )
}

function startMinOnDay(e: EventLike, day: string): number | null {
  if (e.allDay) return null
  const s = new Date(e.start)
  return toYmd(s) === day ? s.getHours() * 60 + s.getMinutes() : 0
}

/** Tous les éléments à afficher entre `from` et `to` (inclus), regroupés par jour. */
export function itemsByDay<E extends EventLike, T extends TaskDeadline>(
  events: E[], tasks: T[], from: string, to: string
): Map<string, DayItem<E, T>[]> {
  const map = new Map<string, DayItem<E, T>[]>()
  const push = (day: string, it: DayItem<E, T>): void => { map.set(day, [...(map.get(day) ?? []), it]) }
  for (const e of events) {
    const { first, last } = eventDaySpan(e)
    for (let day = first < from ? from : first; day <= last && day <= to; day = addDaysYmd(day, 1)) {
      push(day, { kind: 'EVENT', event: e, startMin: startMinOnDay(e, day) })
    }
  }
  for (const t of tasks) if (t.dueDate !== null && t.dueDate >= from && t.dueDate <= to) push(t.dueDate, { kind: 'TASK', task: t })
  for (const [day, list] of map) map.set(day, list.sort(compareItems))
  return map
}

// ───────── Grille horaire (vues semaine et jour) ─────────

export interface DaySegment<E> { event: E; startMin: number; endMin: number }

/** Parties d'événements horaires visibles ce jour-là, en minutes depuis minuit (heure locale affichée). */
export function daySegments<E extends EventLike>(events: E[], day: string): DaySegment<E>[] {
  const dayStart = localMidnight(day)
  const nextStart = localMidnight(addDaysYmd(day, 1))
  const out: DaySegment<E>[] = []
  for (const e of events) {
    if (e.allDay) continue
    const s = new Date(e.start)
    const en = hasRealEnd(e) ? new Date(e.end as string) : new Date(s.getTime() + 30 * 60_000)
    if (en <= dayStart || s >= nextStart) continue
    const startMin = s < dayStart ? 0 : s.getHours() * 60 + s.getMinutes()
    let endMin = en >= nextStart ? 1440 : en.getHours() * 60 + en.getMinutes()
    if (endMin <= startMin) endMin = Math.min(1440, startMin + 30)
    out.push({ event: e, startMin, endMin })
  }
  return out.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)
}

/** Place les événements qui se chevauchent côte à côte : colonne et nombre de colonnes du groupe. */
export function layoutDay(segs: { id: string; startMin: number; endMin: number }[]): Map<string, { col: number; cols: number }> {
  const sorted = [...segs].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)
  const out = new Map<string, { col: number; cols: number }>()
  let cluster: { id: string; col: number }[] = []
  let colEnds: number[] = []
  let clusterEnd = -1
  const flush = (): void => {
    for (const c of cluster) out.set(c.id, { col: c.col, cols: colEnds.length })
    cluster = []
    colEnds = []
    clusterEnd = -1
  }
  for (const s of sorted) {
    if (cluster.length > 0 && s.startMin >= clusterEnd) flush()
    let col = colEnds.findIndex((end) => end <= s.startMin)
    if (col === -1) { col = colEnds.length; colEnds.push(s.endMin) } else colEnds[col] = s.endMin
    cluster.push({ id: s.id, col })
    clusterEnd = Math.max(clusterEnd, s.endMin)
  }
  flush()
  return out
}

// ───────── Prochaines échéances ─────────

export interface Agenda<E, T> {
  /** Tâches non terminées dont la date limite est passée. */
  overdue: T[]
  days: { day: string; items: DayItem<E, T>[] }[]
}

/**
 * Ce qui arrive : tâches en retard, puis jour par jour (aujourd'hui inclus) les événements non terminés et les tâches à faire.
 * Un événement sur plusieurs jours n'apparaît qu'une fois (au jour de début, ou aujourd'hui s'il est en cours).
 */
export function upcomingAgenda<E extends EventLike, T extends TaskDeadline>(events: E[], tasks: T[], now: Date, horizonDays: number): Agenda<E, T> {
  const today = toYmd(now)
  const last = addDaysYmd(today, Math.max(1, horizonDays) - 1)
  const open = tasks.filter((t) => t.status !== 'DONE' && t.dueDate !== null)
  const overdue = open.filter((t) => (t.dueDate as string) < today).sort((a, b) => (a.dueDate as string).localeCompare(b.dueDate as string))
  const map = new Map<string, DayItem<E, T>[]>()
  const push = (day: string, it: DayItem<E, T>): void => { map.set(day, [...(map.get(day) ?? []), it]) }
  for (const e of events) {
    if (eventEndInstant(e) <= now) continue
    const { first } = eventDaySpan(e)
    const day = first < today ? today : first
    if (day > last) continue
    push(day, { kind: 'EVENT', event: e, startMin: startMinOnDay(e, day) })
  }
  for (const t of open) {
    const due = t.dueDate as string
    if (due >= today && due <= last) push(due, { kind: 'TASK', task: t })
  }
  const days = [...map.keys()].sort().map((day) => ({ day, items: (map.get(day) as DayItem<E, T>[]).sort(compareItems) }))
  return { overdue, days }
}

// ───────── Rappels locaux ─────────

export interface ReminderEvent extends EventLike { reminderMinutes: number | null; remindedAt: string | null }

/**
 * Instant où le rappel doit se déclencher (heure de l'ordinateur), ou null s'il n'y en a pas.
 * Journée entière : 9 h le jour J, moins un nombre ENTIER de jours (calculés en dates locales : un changement d'heure ne décale rien).
 */
export function reminderInstant(e: ReminderEvent, allDayHour: number = ALL_DAY_REMINDER_HOUR): Date | null {
  if (e.reminderMinutes === null) return null
  if (e.allDay) {
    const { y, m, d } = parseYmd(e.start)
    const days = Math.floor(e.reminderMinutes / 1440)
    return new Date(new Date(y, m - 1, d - days, allDayHour, 0).getTime() - (e.reminderMinutes % 1440) * 60_000)
  }
  return new Date(new Date(e.start).getTime() - e.reminderMinutes * 60_000)
}

/** Rappels à traiter maintenant. `notify` est faux si l'événement est déjà terminé : on le marque comme traité sans déranger. */
export function dueReminders<E extends ReminderEvent>(events: E[], now: Date): { event: E; notify: boolean }[] {
  const out: { event: E; notify: boolean }[] = []
  for (const e of events) {
    if (e.remindedAt !== null) continue
    const at = reminderInstant(e)
    if (at === null || at > now) continue
    out.push({ event: e, notify: eventEndInstant(e) > now })
  }
  return out.sort((a, b) => (reminderInstant(a.event) as Date).getTime() - (reminderInstant(b.event) as Date).getTime())
}

/** Le rappel est ré-armé seulement si le moment ou le délai changent : corriger une faute dans le titre ne le redéclenche pas. */
export function shouldRearmReminder(
  prev: { allDay: boolean; startMs: number; reminderMinutes: number | null },
  next: { allDay: boolean; startMs: number; reminderMinutes: number | null }
): boolean {
  return prev.allDay !== next.allDay || prev.startMs !== next.startMs || prev.reminderMinutes !== next.reminderMinutes
}

const spoken = (min: number): string =>
  min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${pad2(min % 60)}` : ''}` : `${Math.round(min / 1440)} j`

/** Texte de la notification. */
export function reminderBody(e: ReminderEvent, now: Date): string {
  if (e.allDay) {
    const d = diffDays(toYmd(now), e.start)
    const when = d === 0 ? 'Aujourd’hui' : d === 1 ? 'Demain' : d > 1 ? `Dans ${d} jours` : 'En cours'
    return `${when} · toute la journée`
  }
  const start = new Date(e.start)
  const clock = `${pad2(start.getHours())}:${pad2(start.getMinutes())}`
  const minutes = Math.round((start.getTime() - now.getTime()) / 60_000)
  if (minutes > 1) return `Dans ${spoken(minutes)} · ${clock}`
  if (minutes >= -1) return `Maintenant · ${clock}`
  return `Commencé à ${clock}`
}

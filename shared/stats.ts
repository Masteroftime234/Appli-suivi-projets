// Statistiques : types partagés et règles de calcul des périodes et des intervalles des graphiques.
// Fonctions pures : testées seules, sans base de données.

import type { EventDTO } from './calendar'
import type { ProjectStatus } from './projects'
import type { AiTool } from './sessions'
import type { TaskDTO } from './tasks'

export const STATS_PERIODS = ['7d', '30d', '90d', 'all'] as const
export type StatsPeriod = (typeof STATS_PERIODS)[number]

export const PERIOD_LABELS: Record<StatsPeriod, string> = {
  '7d': '7 derniers jours',
  '30d': '30 derniers jours',
  '90d': '90 derniers jours',
  all: 'Tout le temps'
}

export const PERIOD_DAYS: Record<Exclude<StatsPeriod, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 }

export function isStatsPeriod(v: unknown): v is StatsPeriod {
  return typeof v === 'string' && (STATS_PERIODS as readonly string[]).includes(v)
}

export type BucketUnit = 'day' | 'week' | 'month'

/** Un intervalle d'un graphique : du jour `from` au jour `to` INCLUS (dates locales AAAA-MM-JJ). */
export interface Bucket { from: string; to: string; label: string }

// ───────── Dates locales ─────────

const pad = (n: number): string => String(n).padStart(2, '0')
export const localYmd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Arithmétique de jours en UTC : jamais faussée par un changement d'heure. */
export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** Lundi de la semaine du jour donné. */
export function mondayOf(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const wd = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
  return addDays(ymd, -wd)
}

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']

function dayLabel(ymd: string): string {
  return `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`
}

/** Premier jour (local) inclus dans la période. `null` pour « Tout le temps ». */
export function periodStartYmd(period: StatsPeriod, today: string): string | null {
  if (period === 'all') return null
  return addDays(today, -(PERIOD_DAYS[period] - 1))
}

/**
 * Intervalles du graphique pour une période.
 * 7 et 30 jours : un intervalle par jour · 90 jours : par semaine · tout le temps : par mois depuis la plus ancienne donnée.
 */
export function buildBuckets(period: StatsPeriod, today: string, earliest: string | null): { unit: BucketUnit; buckets: Bucket[] } {
  if (period === '7d' || period === '30d') {
    const start = periodStartYmd(period, today)!
    const buckets: Bucket[] = []
    for (let d = start; d <= today; d = addDays(d, 1)) buckets.push({ from: d, to: d, label: dayLabel(d) })
    return { unit: 'day', buckets }
  }
  if (period === '90d') {
    const start = periodStartYmd(period, today)!
    const buckets: Bucket[] = []
    // La première semaine commence au début de la période (pas avant) pour ne compter que des jours de la période.
    for (let w = mondayOf(start); w <= today; w = addDays(w, 7)) {
      const from = w < start ? start : w
      const end = addDays(w, 6)
      buckets.push({ from, to: end > today ? today : end, label: dayLabel(from) })
    }
    return { unit: 'week', buckets }
  }
  // Tout le temps : par mois, du mois de la plus ancienne donnée jusqu'au mois courant (au moins 6 mois affichés, au plus 60).
  let y = Number(today.slice(0, 4))
  let m = Number(today.slice(5, 7))
  const first = earliest && earliest < today ? earliest : today
  const fy = Number(first.slice(0, 4))
  const fm = Number(first.slice(5, 7))
  let count = (y - fy) * 12 + (m - fm) + 1
  count = Math.min(60, Math.max(6, count))
  const buckets: Bucket[] = []
  for (let i = 0; i < count; i++) {
    const from = `${y}-${pad(m)}-01`
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`
    const last = addDays(next, -1)
    buckets.unshift({ from, to: last > today ? today : last, label: `${MONTHS[m - 1]} ${String(y).slice(2)}` })
    m -= 1
    if (m === 0) { m = 12; y -= 1 }
  }
  return { unit: 'month', buckets }
}

/** Index de l'intervalle contenant le jour donné, ou -1. Les intervalles sont triés et ne se chevauchent pas. */
export function bucketIndex(buckets: Bucket[], ymd: string): number {
  let lo = 0
  let hi = buckets.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const b = buckets[mid]
    if (ymd < b.from) hi = mid - 1
    else if (ymd > b.to) lo = mid + 1
    else return mid
  }
  return -1
}

/** Compte les jours donnés par intervalle (les jours hors des intervalles sont ignorés). */
export function countByBucket(buckets: Bucket[], days: string[]): number[] {
  const out = buckets.map(() => 0)
  for (const d of days) {
    const i = bucketIndex(buckets, d)
    if (i >= 0) out[i] += 1
  }
  return out
}

/** Nombre cumulé d'éléments créés jusqu'à la fin de chaque intervalle (jours triés ou non). */
export function cumulativeByBucket(buckets: Bucket[], days: string[]): number[] {
  const sorted = [...days].sort()
  const out: number[] = []
  let j = 0
  for (const b of buckets) {
    while (j < sorted.length && sorted[j] <= b.to) j++
    out.push(j)
  }
  return out
}

// ───────── Résultat renvoyé à l'interface ─────────

export interface ProjectProgressStat {
  id: string
  name: string
  color: string
  icon: string
  status: ProjectStatus
  taskCount: number
  doneCount: number
  progress: number
}

export type ActivityKind = 'PROJECT' | 'TASK' | 'SESSION' | 'DOCUMENT' | 'EVENT'

export interface ActivityItem {
  kind: ActivityKind
  id: string
  title: string
  /** created | updated | completed */
  action: 'created' | 'updated' | 'completed'
  at: string
  projectId: string | null
  projectName: string | null
  /** Outil (sessions) ou sous-type (documents : NOTE | FILE | LINK). */
  detail: string | null
}

export interface RecentSession {
  id: string
  tool: AiTool
  title: string
  occurredAt: string
  projectId: string | null
  projectName: string | null
  url: string
}

export interface StatsTotals {
  projects: number
  projectsActive: number
  projectsCompleted: number
  projectsOnHold: number
  projectsArchived: number
  tasks: number
  tasksDone: number
  tasksRemaining: number
  tasksOverdue: number
  sessionsClaude: number
  sessionsChatgpt: number
  documents: number
  notes: number
  files: number
  links: number
}

export interface StatsInPeriod {
  projectsCreated: number
  tasksCreated: number
  tasksCompleted: number
  sessionsClaude: number
  sessionsChatgpt: number
  documentsCreated: number
}

export interface StatsResult {
  period: StatsPeriod
  today: string
  /** Premier jour inclus dans la période (null : tout le temps). */
  since: string | null
  totals: StatsTotals
  inPeriod: StatsInPeriod
  series: {
    unit: BucketUnit
    buckets: Bucket[]
    /** Nombre total de projets existants à la fin de chaque intervalle. */
    projectsTotal: number[]
    projectsCreated: number[]
    tasksCompleted: number[]
    sessionsClaude: number[]
    sessionsChatgpt: number[]
  }
  progress: ProjectProgressStat[]
  activity: ActivityItem[]
  recentSessions: RecentSession[]
  upcoming: { tasks: TaskDTO[]; events: EventDTO[] }
  computedInMs: number
}

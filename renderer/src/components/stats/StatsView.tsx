import { useEffect, useState, type ReactNode } from 'react'
import {
  AlertTriangle, Bell, Gauge, CalendarDays, CheckCircle2, CheckSquare, Clock, FileText, FolderKanban, ListTodo, MessageSquare,
  PauseCircle, PlayCircle, RefreshCw, Sparkles, StickyNote
} from 'lucide-react'
import { upcomingAgenda, toYmd, type DayItem, type EventDTO } from '../../../../shared/calendar'
import { AI_LABELS } from '../../../../shared/sessions'
import { PERIOD_LABELS, STATS_PERIODS, isStatsPeriod, type ActivityItem, type StatsPeriod, type StatsResult } from '../../../../shared/stats'
import type { TaskDTO } from '../../../../shared/tasks'
import type { Navigate } from '../../App'
import { errorMessage, settingsApi, statsApi } from '../../lib/api'
import { dayHeading, eventTimeLabel } from '../../lib/calendarUi'
import { formatDate, formatDateTime } from '../../lib/format'
import { useNow } from '../../lib/useNow'
import { StatusBadge } from '../Badges'
import ProgressBar from '../ProgressBar'
import { DueBadge } from '../TaskBadges'
import TimeChart from '../charts/TimeChart'

const PERIOD_KEY = 'stats.period'

function Card({ title, children, action, className = '' }: { title: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 ${className}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function Stat({ label, value, sub, icon: Icon, tone = '' }: { label: string; value: number; sub?: string; icon: typeof FolderKanban; tone?: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3.5">
      <div className="flex items-center justify-between text-xs text-zinc-500">
        <span>{label}</span>
        <Icon size={14} className="text-zinc-600" />
      </div>
      <div className={`mt-1.5 text-2xl font-semibold tabular-nums ${tone}`}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11px] text-zinc-500">{sub}</div>}
    </div>
  )
}

const Empty = ({ text }: { text: string }) => <p className="py-6 text-center text-sm text-zinc-500">{text}</p>

const ACTION_LABELS: Record<ActivityItem['action'], string> = { created: 'Créé', updated: 'Modifié', completed: 'Terminée' }
const KIND_LABELS: Record<ActivityItem['kind'], string> = { PROJECT: 'Projet', TASK: 'Tâche', SESSION: 'Session', DOCUMENT: 'Document', EVENT: 'Événement' }
const KIND_ICONS: Record<ActivityItem['kind'], typeof FolderKanban> = { PROJECT: FolderKanban, TASK: CheckSquare, SESSION: MessageSquare, DOCUMENT: FileText, EVENT: CalendarDays }

function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`
}

interface Props { onNavigate: Navigate; full?: boolean }

/** Statistiques calculées dans la base locale à chaque affichage et à chaque changement de période (aucun chiffre inventé). */
export default function StatsView({ onNavigate, full = false }: Props) {
  const now = useNow()
  const today = toYmd(now)
  const [period, setPeriod] = useState<StatsPeriod>('30d')
  const [data, setData] = useState<StatsResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    settingsApi.get(PERIOD_KEY).then((v) => { if (isStatsPeriod(v)) setPeriod(v) }).catch(() => undefined)
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    statsApi.get(period)
      .then((r) => { if (alive) { setData(r); setError(null) } })
      .catch((e) => { if (alive) setError(errorMessage(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [period, reload])

  const choose = (p: StatsPeriod): void => { setPeriod(p); void settingsApi.set(PERIOD_KEY, p).catch(() => undefined) }

  const t = data?.totals
  const ip = data?.inPeriod
  const periodText = period === 'all' ? 'au total' : `en ${period.replace('d', ' j')}`

  const agenda = data ? upcomingAgenda(data.upcoming.events, data.upcoming.tasks, now, 14) : null
  const entries: { key: string; label: string; it: DayItem<EventDTO, TaskDTO> | { kind: 'LATE'; task: TaskDTO } }[] = agenda
    ? [
        ...agenda.overdue.map((task) => ({ key: `l${task.id}`, label: 'En retard', it: { kind: 'LATE' as const, task } })),
        ...agenda.days.flatMap((d) => d.items.map((it) => ({ key: `${d.day}${it.kind === 'EVENT' ? it.event.id : it.task.id}`, label: dayHeading(d.day, today), it })))
      ].slice(0, full ? 20 : 8)
    : []

  const progress = data ? (full ? data.progress : data.progress.slice(0, 8)) : []
  const series = data?.series
  const claudeColor = 'var(--series-1)'
  const chatgptColor = 'var(--series-2)'

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Période" className="flex rounded-md border border-zinc-800 p-0.5">
          {STATS_PERIODS.map((p) => (
            <button key={p} onClick={() => choose(p)} aria-pressed={p === period}
              className={`rounded px-3 py-1.5 text-sm transition-colors ${p === period ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'}`}>
              {PERIOD_LABELS[p]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          {data && <span>Calculé à partir de tes données · {data.computedInMs} ms</span>}
          <button onClick={() => setReload((v) => v + 1)} className="rounded p-1.5 hover:bg-zinc-800 hover:text-zinc-200" title="Recalculer" aria-label="Recalculer">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && <p className="mt-4 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">Impossible de calculer les statistiques : {error}</p>}

      {/* ── Statistiques générales ── */}
      <div className={`mt-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6 ${loading && !data ? 'animate-pulse' : ''}`}>
        <Stat label="Projets" value={t?.projects ?? 0} icon={FolderKanban} sub={t ? (t.projectsArchived > 0 ? `+ ${plural(t.projectsArchived, 'archivé', 'archivés')} (non comptés)` : `${ip?.projectsCreated ?? 0} créé(s) ${periodText}`) : '…'} />
        <Stat label="En cours" value={t?.projectsActive ?? 0} icon={PlayCircle} />
        <Stat label="Terminés" value={t?.projectsCompleted ?? 0} icon={CheckCircle2} tone={t && t.projectsCompleted > 0 ? 'text-emerald-400' : ''} />
        <Stat label="En pause" value={t?.projectsOnHold ?? 0} icon={PauseCircle} />
        <Stat label="Tâches" value={t?.tasks ?? 0} icon={ListTodo} sub={ip ? `${ip.tasksCreated} créée(s) ${periodText}` : undefined} />
        <Stat label="Tâches terminées" value={t?.tasksDone ?? 0} icon={CheckSquare} sub={ip ? `${ip.tasksCompleted} ${periodText}` : undefined} />
        <Stat label="Tâches restantes" value={t?.tasksRemaining ?? 0} icon={Clock} />
        <Stat label="Tâches en retard" value={t?.tasksOverdue ?? 0} icon={AlertTriangle} tone={t && t.tasksOverdue > 0 ? 'text-rose-400' : ''} />
        <Stat label="Sessions Claude" value={t?.sessionsClaude ?? 0} icon={Sparkles} sub={ip ? `${ip.sessionsClaude} ${periodText}` : undefined} />
        <Stat label="Sessions ChatGPT" value={t?.sessionsChatgpt ?? 0} icon={MessageSquare} sub={ip ? `${ip.sessionsChatgpt} ${periodText}` : undefined} />
        <Stat label="Documents" value={t?.documents ?? 0} icon={StickyNote} sub={t ? `${plural(t.notes, 'note', 'notes')} · ${plural(t.files, 'fichier', 'fichiers')} · ${plural(t.links, 'lien', 'liens')}` : undefined} />
        <Stat label="Avancement moyen" value={data && data.progress.some((p) => p.taskCount > 0) ? Math.round(data.progress.filter((p) => p.taskCount > 0).reduce((s, p) => s + p.progress, 0) / data.progress.filter((p) => p.taskCount > 0).length) : 0}
          icon={Gauge} sub="en %, projets avec tâches" />
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">Les projets archivés et leurs tâches ne sont pas comptés. Les sessions et documents sont tous comptés.</p>

      {/* ── Graphiques ── */}
      {series && (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <Card title="Évolution des projets">
            <TimeChart kind="line" labels={series.buckets.map((b) => b.label)} series={[{ name: 'Projets', color: 'rgb(var(--accent-500))', values: series.projectsTotal }]}
              ariaLabel="Nombre total de projets au fil du temps" unit=" projet(s)" height={full ? 220 : 170} />
          </Card>
          <Card title="Tâches terminées">
            <TimeChart kind="bars" labels={series.buckets.map((b) => b.label)} series={[{ name: 'Tâches terminées', color: 'rgb(var(--accent-500))', values: series.tasksCompleted }]}
              ariaLabel="Nombre de tâches terminées par période" unit=" tâche(s)" height={full ? 220 : 170} />
          </Card>
          <Card title="Sessions Claude et ChatGPT" action={<span className="text-xs tabular-nums text-zinc-500">{ip?.sessionsClaude ?? 0} / {ip?.sessionsChatgpt ?? 0}</span>}>
            <TimeChart kind="bars" labels={series.buckets.map((b) => b.label)}
              series={[{ name: 'Claude', color: claudeColor, values: series.sessionsClaude }, { name: 'ChatGPT', color: chatgptColor, values: series.sessionsChatgpt }]}
              ariaLabel="Comparaison du nombre de sessions Claude et ChatGPT par période" unit=" session(s)" height={full ? 220 : 170} />
          </Card>
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {/* ── Progression de chaque projet ── */}
        <Card title="Progression des projets" action={data && !full && data.progress.length > progress.length ? <button onClick={() => onNavigate({ page: 'stats' })} className="text-xs text-indigo-400 hover:underline">Tout voir ({data.progress.length})</button> : undefined}>
          {!data ? <Empty text={error ? '—' : 'Chargement…'} /> : progress.length === 0 ? <Empty text="Aucun projet pour l’instant." /> : (
            <ul className="space-y-2.5">
              {progress.map((p) => (
                <li key={p.id}>
                  <button onClick={() => onNavigate({ page: 'projects', projectId: p.id })} className="w-full rounded-md px-1 py-0.5 text-left hover:bg-zinc-800/50">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} />
                        <span className="truncate">{p.icon ? `${p.icon} ` : ''}{p.name}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-xs text-zinc-500">
                        <span className="tabular-nums">{p.doneCount}/{p.taskCount} · {p.progress} %</span>
                        <StatusBadge status={p.status} />
                      </span>
                    </div>
                    <ProgressBar value={p.progress} className="mt-1.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* ── Prochaines échéances ── */}
        <Card title="Prochaines échéances" action={<button onClick={() => onNavigate({ page: 'calendar' })} className="text-xs text-indigo-400 hover:underline">Ouvrir le calendrier</button>}>
          {!data ? <Empty text={error ? '—' : 'Chargement…'} /> : entries.length === 0 ? <Empty text="Rien de prévu dans les 14 prochains jours." /> : (
            <ul className="divide-y divide-zinc-800">
              {entries.map(({ key, label, it }) => {
                const task = it.kind === 'EVENT' ? null : it.task
                return (
                  <li key={key}>
                    <button
                      onClick={() => (task ? onNavigate({ page: 'projects', projectId: task.projectId, focus: task.id }) : onNavigate({ page: 'calendar', focus: it.kind === 'EVENT' ? it.event.id : undefined }))}
                      className="flex w-full items-center gap-3 rounded-md py-2 text-left transition-colors hover:bg-zinc-800/50">
                      {task ? <CheckSquare size={15} className="shrink-0 text-zinc-500" /> : <CalendarDays size={15} className="shrink-0 text-indigo-400" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{it.kind === 'EVENT' ? it.event.title : it.task.title}</span>
                        <span className="block truncate text-xs text-zinc-500">
                          <span className="capitalize">{label}</span>
                          {it.kind === 'EVENT' ? ` · ${eventTimeLabel(it.event)}` : ` · ${it.task.project.name}`}
                        </span>
                      </span>
                      {it.kind === 'EVENT' && it.event.reminderMinutes !== null && <Bell size={12} className="shrink-0 text-zinc-500" />}
                      {task && <DueBadge status={task.status} dueDate={task.dueDate} today={today} />}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* ── Activité récente ── */}
        <Card title="Activité récente" action={<span className="text-xs text-zinc-500">{PERIOD_LABELS[period]}</span>}>
          {!data ? <Empty text={error ? '—' : 'Chargement…'} /> : data.activity.length === 0 ? <Empty text="Aucune activité sur cette période." /> : (
            <ul className="divide-y divide-zinc-800">
              {data.activity.map((a) => {
                const Icon = KIND_ICONS[a.kind]
                const go = (): void => {
                  if (a.kind === 'PROJECT') onNavigate({ page: 'projects', projectId: a.id })
                  else if (a.kind === 'TASK') onNavigate({ page: 'projects', projectId: a.projectId, focus: a.id })
                  else if (a.kind === 'SESSION') onNavigate({ page: a.detail === 'CHATGPT' ? 'chatgpt' : 'claude', focus: a.id })
                  else if (a.kind === 'DOCUMENT') onNavigate({ page: 'documents', focus: a.id })
                  else onNavigate({ page: 'calendar', focus: a.id })
                }
                return (
                  <li key={`${a.kind}${a.id}`}>
                    <button onClick={go} className="flex w-full items-center gap-3 rounded-md py-2 text-left hover:bg-zinc-800/50">
                      <Icon size={15} className="shrink-0 text-zinc-500" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{a.title}</span>
                        <span className="block truncate text-xs text-zinc-500">
                          {KIND_LABELS[a.kind]}{a.kind === 'SESSION' && a.detail ? ` ${AI_LABELS[a.detail as 'CLAUDE' | 'CHATGPT'] ?? ''}` : ''} · {ACTION_LABELS[a.action].toLowerCase()}
                          {a.projectName && a.kind !== 'PROJECT' ? ` · ${a.projectName}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-zinc-500" title={formatDateTime(a.at)}>{formatDate(a.at)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* ── Dernières sessions ── */}
        <Card title="Dernières sessions enregistrées">
          {!data ? <Empty text={error ? '—' : 'Chargement…'} /> : data.recentSessions.length === 0 ? <Empty text="Aucune session sur cette période." /> : (
            <ul className="divide-y divide-zinc-800">
              {data.recentSessions.map((s) => (
                <li key={s.id}>
                  <button onClick={() => onNavigate({ page: s.tool === 'CHATGPT' ? 'chatgpt' : 'claude', focus: s.id })} className="flex w-full items-center gap-3 rounded-md py-2 text-left hover:bg-zinc-800/50">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.tool === 'CHATGPT' ? chatgptColor : claudeColor }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{s.title}</span>
                      <span className="block truncate text-xs text-zinc-500">{AI_LABELS[s.tool]}{s.projectName ? ` · ${s.projectName}` : ''}</span>
                    </span>
                    <span className="shrink-0 text-xs text-zinc-500">{formatDate(`${s.occurredAt}T12:00:00`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {full && data && (
        <Card title={`Résumé de la période : ${PERIOD_LABELS[period].toLowerCase()}`} className="mt-4">
          <table className="w-full text-sm">
            <tbody>
              {[
                ['Projets créés', data.inPeriod.projectsCreated],
                ['Tâches créées', data.inPeriod.tasksCreated],
                ['Tâches terminées', data.inPeriod.tasksCompleted],
                ['Sessions Claude', data.inPeriod.sessionsClaude],
                ['Sessions ChatGPT', data.inPeriod.sessionsChatgpt],
                ['Documents ajoutés', data.inPeriod.documentsCreated]
              ].map(([l, v]) => (
                <tr key={l as string} className="border-t border-zinc-800 first:border-0"><td className="py-1.5 text-zinc-400">{l}</td><td className="py-1.5 text-right tabular-nums">{v}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-zinc-500">
            Période : {data.since ? `du ${formatDate(`${data.since}T12:00:00`)} au ${formatDate(`${data.today}T12:00:00`)} inclus` : 'toutes les données'}.
            Graphiques : {data.series.unit === 'day' ? 'un point par jour' : data.series.unit === 'week' ? 'un point par semaine' : 'un point par mois'}.
          </p>
        </Card>
      )}
    </div>
  )
}

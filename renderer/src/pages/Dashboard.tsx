import { useEffect, useState } from 'react'
import { Bell, CalendarDays, Check, CheckSquare } from 'lucide-react'
import { upcomingAgenda, type DayItem, type EventDTO } from '../../../shared/calendar'
import type { ProjectDTO } from '../../../shared/projects'
import { isOverdue, type TaskDTO } from '../../../shared/tasks'
import { StatusBadge } from '../components/Badges'
import ProgressBar from '../components/ProgressBar'
import ProjectAvatar from '../components/ProjectAvatar'
import { DueBadge } from '../components/TaskBadges'
import { errorMessage, eventsApi, projectsApi, tasksApi } from '../lib/api'
import { dayHeading, eventTimeLabel } from '../lib/calendarUi'
import { formatDate } from '../lib/format'
import { CURRENT_STEP, ROADMAP } from '../lib/nav'
import { useNow } from '../lib/useNow'
import { toYmd } from '../../../shared/calendar'

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-sm text-zinc-500">{text}</p>
}

interface Data { projects: ProjectDTO[]; tasks: TaskDTO[]; events: EventDTO[] }
interface Props { onOpenProject: (id: string) => void; onOpenCalendar: () => void }

export default function Dashboard({ onOpenProject, onOpenCalendar }: Props) {
  const now = useNow()
  const today = toYmd(now)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    Promise.all([projectsApi.list(), tasksApi.list(null), eventsApi.list()])
      .then(([p, t, e]) => {
        if (!alive) return
        // Les projets archivés (et leurs tâches) sont exclus de la vue d'ensemble.
        setData({ projects: p.filter((x) => !x.archived), tasks: t.filter((x) => !x.project.archived), events: e })
      })
      .catch((err) => { if (alive) setError(errorMessage(err)) })
    return () => { alive = false }
  }, [])

  const projects = data?.projects ?? []
  const tasks = data?.tasks ?? []
  const open = tasks.filter((t) => t.status !== 'DONE')
  const late = tasks.filter((t) => isOverdue(t, today))
  const withTasks = projects.filter((p) => p.taskCount > 0)
  const average = withTasks.length > 0 ? Math.round(withTasks.reduce((sum, p) => sum + p.progress, 0) / withTasks.length) : null
  const agenda = data ? upcomingAgenda(data.events, tasks, now, 14) : null
  const entries: { key: string; label: string; it: DayItem<EventDTO, TaskDTO> | { kind: 'LATE'; task: TaskDTO } }[] = agenda
    ? [
        ...agenda.overdue.map((task) => ({ key: `l${task.id}`, label: 'En retard', it: { kind: 'LATE' as const, task } })),
        ...agenda.days.flatMap((d) => d.items.map((it) => ({ key: `${d.day}${it.kind === 'EVENT' ? it.event.id : it.task.id}`, label: dayHeading(d.day, today), it })))
      ].slice(0, 7)
    : []

  const stats = [
    { label: 'Projets en cours', value: data ? String(projects.filter((p) => p.status === 'ACTIVE').length) : '—', tone: '' },
    { label: 'Tâches ouvertes', value: data ? String(open.length) : '—', tone: '' },
    { label: 'Tâches en retard', value: data ? String(late.length) : '—', tone: data && late.length > 0 ? 'text-rose-400' : '' },
    { label: 'Avancement moyen', value: average === null ? '—' : `${average} %`, tone: '' }
  ]

  return (
    <div>
      <h1 className="text-xl font-semibold">Tableau de bord</h1>
      <p className="mt-1 text-sm text-zinc-500">Vue d’ensemble de tes projets.</p>

      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
            <div className="text-xs text-zinc-500">{s.label}</div>
            <div className={`mt-2 text-2xl font-semibold ${s.tone}`}>{s.value}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
          <h2 className="text-sm font-medium">Projets récents</h2>
          {error ? <Empty text={error} /> : data === null ? <Empty text="Chargement…" /> : projects.length === 0 ? <Empty text="Aucun projet pour l’instant." /> : (
            <ul className="mt-3 divide-y divide-zinc-800">
              {projects.slice(0, 5).map((p) => (
                <li key={p.id}>
                  <button onClick={() => onOpenProject(p.id)} className="flex w-full items-center gap-3 rounded-md py-2.5 text-left transition-colors hover:bg-zinc-800/50">
                    <ProjectAvatar project={p} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{p.name}</span>
                      <span className="mt-1.5 flex items-center gap-2">
                        <ProgressBar value={p.progress} className="max-w-[140px]" />
                        <span className="text-xs text-zinc-500">{p.progress} % · modifié le {formatDate(p.updatedAt)}</span>
                      </span>
                    </span>
                    <StatusBadge status={p.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">Prochaines échéances</h2>
            <button onClick={onOpenCalendar} className="text-xs text-indigo-400 hover:underline">Ouvrir le calendrier</button>
          </div>
          {data === null ? <Empty text={error ?? 'Chargement…'} /> : entries.length === 0 ? <Empty text="Rien de prévu dans les 14 prochains jours." /> : (
            <ul className="mt-3 divide-y divide-zinc-800">
              {entries.map(({ key, label, it }) => {
                const task = it.kind === 'EVENT' ? null : it.task
                return (
                  <li key={key}>
                    <button onClick={() => (task ? onOpenProject(task.projectId) : onOpenCalendar())} className="flex w-full items-center gap-3 rounded-md py-2.5 text-left transition-colors hover:bg-zinc-800/50">
                      {task ? <CheckSquare size={16} className="shrink-0 text-zinc-500" /> : <CalendarDays size={16} className="shrink-0 text-indigo-400" />}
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
        </section>
      </div>

      <section className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
        <h2 className="text-sm font-medium">Avancement du développement de l’application</h2>
        <ul className="mt-3 space-y-2">
          {ROADMAP.map((r) => {
            const done = r.step <= CURRENT_STEP
            return (
              <li key={r.step} className="flex items-center gap-3 text-sm">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${done ? 'bg-indigo-500 text-white' : 'border border-zinc-700 text-zinc-500'}`}>
                  {done ? <Check size={12} /> : r.step}
                </span>
                <span className={done ? 'text-zinc-100' : 'text-zinc-500'}>{r.label}</span>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}

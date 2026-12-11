import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bell, BellOff, ChevronLeft, ChevronRight, Plus, Tags } from 'lucide-react'
import {
  addDaysYmd, addMonthsYmd, itemsByDay, monthGridYmd, startOfWeekYmd, toYmd, upcomingAgenda,
  type EventDTO
} from '../../../shared/calendar'
import type { CategoryDTO, ProjectDTO } from '../../../shared/projects'
import type { TaskDTO } from '../../../shared/tasks'
import CalendarMonth from '../components/CalendarMonth'
import CalendarTimeGrid from '../components/CalendarTimeGrid'
import CategoryManager from '../components/CategoryManager'
import EventForm from '../components/EventForm'
import TaskDeadlineDialog from '../components/TaskDeadlineDialog'
import UpcomingList from '../components/UpcomingList'
import { btnGhost, btnPrimary, inputCls } from '../components/ui/styles'
import { categoriesApi, errorMessage, eventsApi, projectsApi, remindersApi, tasksApi } from '../lib/api'
import { VIEW_LABELS, periodLabel, timeZoneName, type ViewMode } from '../lib/calendarUi'
import { useNow } from '../lib/useNow'

const REMINDERS_KEY = 'calendar.reminders'

type EventDialog = { event?: EventDTO; defaults?: { date: string; minutes: number | null } } | null

export default function CalendarPage({ onOpenProject, focusId }: { onOpenProject: (id: string) => void; focusId?: string }) {
  const now = useNow()
  const today = toYmd(now)

  const [events, setEvents] = useState<EventDTO[]>([])
  const [tasks, setTasks] = useState<TaskDTO[]>([])
  const [projects, setProjects] = useState<ProjectDTO[]>([])
  const [categories, setCategories] = useState<CategoryDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [view, setView] = useState<ViewMode>('month')
  const [cursor, setCursor] = useState(() => toYmd(new Date()))
  const [project, setProject] = useState<'ALL' | 'NONE' | string>('ALL')
  const [category, setCategory] = useState<'ALL' | 'NONE' | string>('ALL')
  const [showEvents, setShowEvents] = useState(true)
  const [showTasks, setShowTasks] = useState(true)
  const [horizon, setHorizon] = useState(14)

  const [eventDialog, setEventDialog] = useState<EventDialog>(null)
  const [taskDialog, setTaskDialog] = useState<TaskDTO | null>(null)
  const [managingCats, setManagingCats] = useState(false)
  const [remindersOn, setRemindersOn] = useState(true)
  const [reminderNote, setReminderNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [e, t, p, c] = await Promise.all([eventsApi.list(), tasksApi.list(null), projectsApi.list(), categoriesApi.list()])
      setEvents(e); setTasks(t); setProjects(p); setCategories(c)
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  // Ouverture directe d'un événement (recherche universelle) : le calendrier se place sur son jour.
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focusId || focused || loading) return
    const e = events.find((x) => x.id === focusId)
    if (e) {
      setCursor(e.allDay ? e.start : toYmd(new Date(e.start)))
      setEventDialog({ event: e })
    }
    setFocused(true)
  }, [focusId, focused, loading, events])

  // Préférences mémorisées dans la base (réglages).
  useEffect(() => {
    let alive = true
    void (async () => {
      const v = await window.api?.settings.get('calendar.view')
      const r = await window.api?.settings.get(REMINDERS_KEY)
      if (!alive) return
      if (v?.ok && (v.data === 'month' || v.data === 'week' || v.data === 'day')) setView(v.data)
      if (r?.ok && r.data === 'off') setRemindersOn(false)
    })()
    return () => { alive = false }
  }, [])

  const changeView = (v: ViewMode): void => { setView(v); void window.api?.settings.set('calendar.view', v) }
  const shift = (dir: 1 | -1): void => setCursor(view === 'month' ? addMonthsYmd(cursor, dir) : addDaysYmd(cursor, (view === 'week' ? 7 : 1) * dir))

  const range = useMemo(() => {
    if (view === 'month') { const g = monthGridYmd(cursor); return { from: g[0], to: g[41] } }
    if (view === 'week') { const f = startOfWeekYmd(cursor); return { from: f, to: addDaysYmd(f, 6) } }
    return { from: cursor, to: cursor }
  }, [view, cursor])
  const days = useMemo(() => (view === 'month' ? [] : Array.from({ length: view === 'week' ? 7 : 1 }, (_, i) => addDaysYmd(range.from, i))), [view, range])

  // Les catégories ne concernent que les événements : filtrer par catégorie masque donc les dates limites de tâches.
  const fEvents = useMemo(() => events.filter((e) =>
    showEvents &&
    (project === 'ALL' || (project === 'NONE' ? e.projectId === null : e.projectId === project)) &&
    (category === 'ALL' || (category === 'NONE' ? e.categoryId === null : e.categoryId === category))
  ), [events, showEvents, project, category])
  const fTasks = useMemo(() => tasks.filter((t) =>
    showTasks && category === 'ALL' && t.dueDate !== null && !t.project.archived &&
    (project === 'ALL' || (project !== 'NONE' && t.projectId === project))
  ), [tasks, showTasks, project, category])

  const items = useMemo(() => itemsByDay(fEvents, fTasks, range.from, range.to), [fEvents, fTasks, range])
  const agenda = useMemo(() => upcomingAgenda(fEvents, fTasks, now, horizon), [fEvents, fTasks, now, horizon])

  const openCreate = (date: string, minutes: number | null): void => setEventDialog({ defaults: { date, minutes } })
  const openNew = (): void => openCreate(view === 'month' || cursor < today ? today : cursor, Math.min(23 * 60, (now.getHours() + 1) * 60))
  const openDay = (day: string): void => { setCursor(day); changeView('day') }

  async function toggleReminders(): Promise<void> {
    const next = !remindersOn
    setRemindersOn(next)
    await window.api?.settings.set(REMINDERS_KEY, next ? 'on' : 'off')
  }

  async function testReminder(): Promise<void> {
    try {
      const r = await remindersApi.test()
      setReminderNote(r.supported ? 'Notification envoyée. Si rien n’apparaît, vérifie les notifications du système (mode « Ne pas déranger »).' : 'Les notifications ne sont pas disponibles sur ce système.')
    } catch (e) {
      setReminderNote(errorMessage(e))
    }
  }

  if (loading) return <p className="py-20 text-center text-sm text-zinc-500">Chargement…</p>

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Calendrier</h1>
          <p className="mt-1 text-sm text-zinc-500">Événements, dates limites des tâches et rappels · fuseau horaire : {timeZoneName()}</p>
        </div>
        <button className={btnPrimary} onClick={openNew}><Plus size={16} /> Nouvel événement</button>
      </div>

      {error && (
        <div className="mt-3 flex items-center justify-between rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <span>{error}</span><button className="underline" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button className={`${btnGhost} !px-2.5`} onClick={() => shift(-1)} aria-label="Période précédente"><ChevronLeft size={16} /></button>
          <button className={btnGhost} onClick={() => setCursor(today)}>Aujourd’hui</button>
          <button className={`${btnGhost} !px-2.5`} onClick={() => shift(1)} aria-label="Période suivante"><ChevronRight size={16} /></button>
        </div>
        <h2 className="min-w-[200px] text-base font-semibold capitalize">{periodLabel(view, cursor)}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select className={`${inputCls} !w-auto`} value={project} onChange={(e) => setProject(e.target.value)} aria-label="Projet">
            <option value="ALL">Tous les projets</option>
            <option value="NONE">Sans projet</option>
            {projects.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select className={`${inputCls} !w-auto`} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Catégorie" title="Une catégorie s’applique aux événements : les dates limites de tâches sont alors masquées">
            <option value="ALL">Toutes les catégories</option>
            <option value="NONE">Sans catégorie</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button className={`${btnGhost} !px-2.5`} onClick={() => setManagingCats(true)} aria-label="Gérer les catégories" title="Gérer les catégories"><Tags size={15} /></button>
          {([['events', 'Événements', showEvents, setShowEvents], ['tasks', 'Tâches', showTasks, setShowTasks]] as const).map(([k, label, on, set]) => (
            <button key={k} onClick={() => set(!on)} aria-pressed={on}
              className={`rounded-md border px-3 py-2 text-sm transition-colors ${on ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-200' : 'border-zinc-800 text-zinc-500 hover:bg-zinc-800'}`}>{label}</button>
          ))}
          <div className="flex rounded-md border border-zinc-800 p-0.5">
            {(['month', 'week', 'day'] as const).map((v) => (
              <button key={v} onClick={() => changeView(v)} className={`rounded px-3 py-1.5 text-sm transition-colors ${view === v ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'}`}>{VIEW_LABELS[v]}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 grid min-h-0 flex-1 gap-4 xl:grid-cols-[1fr_320px]">
        <div className="min-h-0 overflow-y-auto">
          {view === 'month' ? (
            <CalendarMonth cursor={cursor} today={today} items={items} onCreate={(d) => openCreate(d, null)} onOpenDay={openDay}
              onEvent={(e) => setEventDialog({ event: e })} onTask={setTaskDialog} />
          ) : (
            <CalendarTimeGrid days={days} today={today} now={now} items={items} onCreate={(d, m) => openCreate(d, m)}
              onOpenDay={view === 'week' ? openDay : undefined} onEvent={(e) => setEventDialog({ event: e })} onTask={setTaskDialog} />
          )}
        </div>
        <aside className="flex min-h-0 flex-col gap-3 overflow-hidden">
          <UpcomingList agenda={agenda} today={today} horizon={horizon} onHorizon={setHorizon} onEvent={(e) => setEventDialog({ event: e })} onTask={setTaskDialog} />
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3 text-xs text-zinc-500">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-sm text-zinc-300">{remindersOn ? <Bell size={14} /> : <BellOff size={14} />} Rappels locaux</span>
              <button onClick={() => void toggleReminders()} className={`rounded-full px-2.5 py-0.5 text-xs ring-1 ring-inset ${remindersOn ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30' : 'bg-zinc-800 text-zinc-400 ring-zinc-700'}`}>{remindersOn ? 'Activés' : 'Désactivés'}</button>
            </div>
            <p className="mt-2 leading-relaxed">Notifications de ton ordinateur, affichées tant que l’application est ouverte. Rien n’est envoyé en ligne.</p>
            <button className="mt-2 text-indigo-400 hover:underline" onClick={() => void testReminder()}>Tester une notification</button>
            {reminderNote && <p className="mt-1.5 text-zinc-400">{reminderNote}</p>}
          </div>
        </aside>
      </div>

      {eventDialog && (
        <EventForm
          event={eventDialog.event}
          defaults={eventDialog.defaults}
          projects={projects}
          categories={categories}
          onClose={() => setEventDialog(null)}
          onSaved={() => { setEventDialog(null); void load() }}
          onManageCategories={() => setManagingCats(true)}
        />
      )}
      {taskDialog && <TaskDeadlineDialog task={taskDialog} today={today} onClose={() => setTaskDialog(null)} onChanged={() => void load()} onOpenProject={onOpenProject} />}
      {managingCats && <CategoryManager categories={categories} onChanged={load} onClose={() => setManagingCats(false)} />}
    </div>
  )
}

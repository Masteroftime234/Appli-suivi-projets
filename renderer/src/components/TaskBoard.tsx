import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckSquare, Kanban, List, Plus, Search } from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import {
  DEFAULT_TASK_FILTER, TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_SORT_KEYS, TASK_SORT_LABELS,
  TASK_STATUSES, TASK_STATUS_LABELS, computeProgress, filterTasks, isOverdue, isSortKey, sortTasks,
  type TaskDTO, type TaskFilter, type TaskSortKey, type TaskStatus
} from '../../../shared/tasks'
import { errorMessage, projectsApi, tasksApi } from '../lib/api'
import { useToday } from '../lib/useToday'
import KanbanBoard from './KanbanBoard'
import { useProgressive } from '../lib/progressive'
import ProgressBar from './ProgressBar'
import TaskForm from './TaskForm'
import TaskRow from './TaskRow'
import ConfirmDialog from './ui/ConfirmDialog'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

type View = 'list' | 'kanban'

interface Props {
  /** Si renseigné, le tableau est limité à ce projet. Sinon, il affiche les tâches de tous les projets. */
  projectId?: string
  /** Appelé après chaque modification, pour que la page parente actualise l'avancement du projet. */
  onChanged?: () => void
  /** Tâche à ouvrir dès le chargement (depuis la recherche universelle). */
  focusId?: string
}

export default function TaskBoard({ projectId, onChanged, focusId }: Props) {
  const today = useToday()
  const [tasks, setTasks] = useState<TaskDTO[]>([])
  const [projects, setProjects] = useState<ProjectDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<TaskFilter>(DEFAULT_TASK_FILTER)
  const [sort, setSort] = useState<TaskSortKey>('due')
  const [view, setView] = useState<View>('list')
  const [form, setForm] = useState<{ task?: TaskDTO; status?: TaskStatus } | null>(null)
  const [deleting, setDeleting] = useState<TaskDTO | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [t, p] = await Promise.all([tasksApi.list(projectId ?? null), projectsApi.list()])
      setTasks(t)
      setProjects(p)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => { setLoading(true); void load() }, [load])

  // Ouverture directe d'une tâche (recherche universelle) : une seule fois, quand elle est chargée.
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focusId || focused || loading) return
    const t = tasks.find((x) => x.id === focusId)
    if (t) setForm({ task: t })
    setFocused(true)
  }, [focusId, focused, loading, tasks])

  // Préférences d'affichage mémorisées dans la base (réglages).
  useEffect(() => {
    let alive = true
    void (async () => {
      const v = await window.api?.settings.get('tasks.view')
      const s = await window.api?.settings.get('tasks.sort')
      if (!alive) return
      if (v?.ok && (v.data === 'list' || v.data === 'kanban')) setView(v.data)
      if (s?.ok && isSortKey(s.data)) setSort(s.data)
    })()
    return () => { alive = false }
  }, [])

  const changeView = (v: View): void => { setView(v); void window.api?.settings.set('tasks.view', v) }
  const changeSort = (s: TaskSortKey): void => { setSort(s); void window.api?.settings.set('tasks.sort', s) }
  const patch = (p: Partial<TaskFilter>): void => setFilter({ ...filter, ...p })

  // Recharge les tâches puis prévient la page parente : l'avancement affiché est toujours celui de la base.
  const refresh = useCallback(async () => { await load(); onChanged?.() }, [load, onChanged])

  async function move(id: string, status: TaskStatus): Promise<void> {
    const t = tasks.find((x) => x.id === id)
    if (!t || t.status === status) return
    setTasks((prev) => prev.map((x) => (x.id === id ? { ...x, status } : x))) // affichage immédiat
    try {
      await tasksApi.setStatus(id, status)
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
      await load()
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleting) return
    setBusy(true)
    setDeleteError(null)
    try {
      await tasksApi.remove(deleting.id)
      setDeleting(null)
      await refresh()
    } catch (e) {
      setDeleteError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const effectiveFilter = view === 'kanban' ? { ...filter, status: 'ALL' as const } : filter
  const visible = useMemo(
    () => sortTasks(filterTasks(tasks, effectiveFilter, today), sort),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, filter, sort, view, today]
  )
  const { shown: listed, more: moreTasks } = useProgressive(visible)

  const total = tasks.length
  const done = tasks.filter((t) => t.status === 'DONE').length
  const overdue = tasks.filter((t) => isOverdue(t, today)).length
  const progress = computeProgress(done, total)
  const filtersActive =
    filter.search !== '' || filter.status !== 'ALL' || filter.priority !== 'ALL' || filter.projectId !== 'ALL' || filter.overdueOnly

  const openProjects = projects.filter((p) => !p.archived)
  const canCreate = projectId !== undefined || openProjects.length > 0
  const defaultProjectId = projectId ?? (filter.projectId !== 'ALL' ? filter.projectId : (openProjects[0]?.id ?? ''))
  const showProject = projectId === undefined

  if (loading) return <p className="py-16 text-center text-sm text-zinc-500">Chargement…</p>

  return (
    <div>
      {error && (
        <div className="mb-4 flex items-center justify-between rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <span>{error}</span>
          <button className="underline" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

      <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-zinc-500">Progression</div>
            <div className="mt-1 text-sm">
              <span className="text-lg font-semibold">{progress} %</span>
              <span className="ml-2 text-zinc-500">
                {total === 0 ? 'aucune tâche' : `${done} terminée${done > 1 ? 's' : ''} sur ${total}`}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {overdue > 0 && (
              <button
                onClick={() => patch({ overdueOnly: !filter.overdueOnly })}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors ${
                  filter.overdueOnly ? 'bg-rose-500 text-white ring-rose-500' : 'bg-rose-500/10 text-rose-400 ring-rose-500/30 hover:bg-rose-500/20'
                }`}
                title="Afficher uniquement les tâches en retard"
              >
                <AlertTriangle size={13} /> {overdue} en retard
              </button>
            )}
            <button className={btnPrimary} disabled={!canCreate} onClick={() => setForm({})}>
              <Plus size={16} /> Nouvelle tâche
            </button>
          </div>
        </div>
        <ProgressBar value={progress} className="mt-3" />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input className={`${inputCls} pl-9`} placeholder="Rechercher une tâche…" value={filter.search} onChange={(e) => patch({ search: e.target.value })} />
        </div>
        <select
          className={`${inputCls} !w-auto`}
          value={view === 'kanban' ? 'ALL' : filter.status}
          disabled={view === 'kanban'}
          title={view === 'kanban' ? 'Le Kanban affiche déjà une colonne par statut' : undefined}
          onChange={(e) => patch({ status: e.target.value as TaskFilter['status'] })}
        >
          <option value="ALL">Tous les statuts</option>
          {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}
        </select>
        <select className={`${inputCls} !w-auto`} value={filter.priority} onChange={(e) => patch({ priority: e.target.value as TaskFilter['priority'] })}>
          <option value="ALL">Toutes les priorités</option>
          {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABELS[p]}</option>)}
        </select>
        {showProject && (
          <select className={`${inputCls} !w-auto`} value={filter.projectId} onChange={(e) => patch({ projectId: e.target.value })}>
            <option value="ALL">Tous les projets</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.archived ? ' (archivé)' : ''}</option>)}
          </select>
        )}
        <select className={`${inputCls} !w-auto`} value={sort} onChange={(e) => changeSort(e.target.value as TaskSortKey)} aria-label="Trier par">
          {TASK_SORT_KEYS.map((k) => <option key={k} value={k}>Trier : {TASK_SORT_LABELS[k]}</option>)}
        </select>
        <div className="flex rounded-md border border-zinc-800 p-0.5">
          {([['list', List, 'Liste'], ['kanban', Kanban, 'Kanban']] as const).map(([v, Icon, label]) => (
            <button
              key={v}
              onClick={() => changeView(v)}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-sm transition-colors ${
                view === v ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4">
        {total === 0 ? (
          <div className="flex flex-col items-center rounded-lg border border-dashed border-zinc-800 py-16 text-center">
            <CheckSquare size={28} className="text-zinc-600" />
            {canCreate ? (
              <>
                <p className="mt-4 text-sm text-zinc-300">{projectId ? 'Ce projet n’a pas encore de tâche.' : 'Aucune tâche pour l’instant.'}</p>
                <button className={`${btnPrimary} mt-4`} onClick={() => setForm({})}><Plus size={16} /> Créer une tâche</button>
              </>
            ) : (
              <p className="mt-4 text-sm text-zinc-300">Crée d’abord un projet pour pouvoir lui ajouter des tâches.</p>
            )}
          </div>
        ) : view === 'kanban' ? (
          <KanbanBoard
            tasks={visible}
            today={today}
            showProject={showProject}
            onOpen={(t) => setForm({ task: t })}
            onMove={(id, s) => void move(id, s)}
            onAdd={(s) => { if (canCreate) setForm({ status: s }) }}
          />
        ) : visible.length > 0 ? (
          <div className="space-y-2">
            {listed.map((t) => (
              <TaskRow
                key={t.id}
                task={t}
                today={today}
                showProject={showProject}
                onOpen={(x) => setForm({ task: x })}
                onToggle={(x) => void move(x.id, x.status === 'DONE' ? 'TODO' : 'DONE')}
                onDelete={(x) => { setDeleteError(null); setDeleting(x) }}
              />
            ))}
            {moreTasks}
          </div>
        ) : (
          <div className="flex flex-col items-center rounded-lg border border-dashed border-zinc-800 py-14 text-center">
            <p className="text-sm text-zinc-300">Aucune tâche ne correspond à ces filtres.</p>
            {filtersActive && <button className={`${btnGhost} mt-4`} onClick={() => setFilter(DEFAULT_TASK_FILTER)}>Réinitialiser les filtres</button>}
          </div>
        )}
        {view === 'kanban' && filtersActive && visible.length === 0 && total > 0 && (
          <div className="mt-3 text-center">
            <button className={btnGhost} onClick={() => setFilter(DEFAULT_TASK_FILTER)}>Réinitialiser les filtres</button>
          </div>
        )}
      </div>

      {form && (
        <TaskForm
          task={form.task}
          defaultStatus={form.status}
          defaultProjectId={defaultProjectId}
          projects={projects}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); void refresh() }}
          onDelete={(t) => { setForm(null); setDeleteError(null); setDeleting(t) }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Supprimer cette tâche ?"
          message={`« ${deleting.title} » sera supprimée définitivement. L’avancement du projet sera recalculé.`}
          confirmLabel="Supprimer"
          danger
          busy={busy}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}

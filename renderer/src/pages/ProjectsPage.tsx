import { useCallback, useEffect, useMemo, useState } from 'react'
import { FolderKanban, Plus, Search, Tags } from 'lucide-react'
import { PROJECT_STATUSES, STATUS_LABELS, type CategoryDTO, type ProjectDTO } from '../../../shared/projects'
import CategoryManager from '../components/CategoryManager'
import ProjectCard from '../components/ProjectCard'
import ProjectForm from '../components/ProjectForm'
import { btnGhost, btnPrimary, inputCls } from '../components/ui/styles'
import { categoriesApi, errorMessage, projectsApi } from '../lib/api'
import { applyFilters, DEFAULT_FILTERS, type ProjectFilters } from '../lib/filters'

interface Props {
  onOpen: (id: string) => void
  filters: ProjectFilters
  setFilters: (f: ProjectFilters) => void
}

export default function ProjectsPage({ onOpen, filters, setFilters }: Props) {
  const [projects, setProjects] = useState<ProjectDTO[]>([])
  const [categories, setCategories] = useState<CategoryDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [managing, setManaging] = useState(false)

  const load = useCallback(async () => {
    try {
      const [p, c] = await Promise.all([projectsApi.list(), categoriesApi.list()])
      setProjects(p)
      setCategories(c)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // Si la catégorie filtrée a été supprimée, on retire le filtre.
  useEffect(() => {
    const f = filters.category
    if (!loading && f !== 'ALL' && f !== 'NONE' && !categories.some((c) => c.id === f)) {
      setFilters({ ...filters, category: 'ALL' })
    }
  }, [categories, loading, filters, setFilters])

  const set = (patch: Partial<ProjectFilters>): void => setFilters({ ...filters, ...patch })
  const visible = useMemo(() => applyFilters(projects, filters), [projects, filters])
  const activeCount = projects.filter((p) => !p.archived).length
  const archivedCount = projects.length - activeCount
  const filtered = filters.search !== '' || filters.status !== 'ALL' || filters.category !== 'ALL'

  async function restore(id: string): Promise<void> {
    try {
      await projectsApi.setArchived(id, false)
      await load()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const tab = (archived: boolean, label: string, count: number) => (
    <button
      onClick={() => set({ archived })}
      className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
        filters.archived === archived ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'
      }`}
    >
      {label} <span className="ml-1 text-xs text-zinc-500">{count}</span>
    </button>
  )

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Projets</h1>
          <p className="mt-1 text-sm text-zinc-500">Tous tes projets de développement, au même endroit.</p>
        </div>
        <div className="flex gap-2">
          <button className={btnGhost} onClick={() => setManaging(true)}><Tags size={15} /> Catégories</button>
          <button className={btnPrimary} onClick={() => setCreating(true)}><Plus size={16} /> Nouveau projet</button>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input className={`${inputCls} pl-9`} placeholder="Rechercher un projet…" value={filters.search} onChange={(e) => set({ search: e.target.value })} />
        </div>
        <select className={`${inputCls} !w-auto`} value={filters.status} onChange={(e) => set({ status: e.target.value as ProjectFilters['status'] })}>
          <option value="ALL">Tous les statuts</option>
          {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </select>
        <select className={`${inputCls} !w-auto`} value={filters.category} onChange={(e) => set({ category: e.target.value })}>
          <option value="ALL">Toutes les catégories</option>
          <option value="NONE">Sans catégorie</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      <div className="mt-4 flex gap-1 border-b border-zinc-800 pb-2">
        {tab(false, 'Actifs', activeCount)}
        {tab(true, 'Archivés', archivedCount)}
      </div>

      {error && (
        <div className="mt-4 flex items-center justify-between rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <span>{error}</span>
          <button className="underline" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

      {loading ? (
        <p className="py-20 text-center text-sm text-zinc-500">Chargement…</p>
      ) : visible.length > 0 ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((p) => <ProjectCard key={p.id} project={p} onOpen={onOpen} onRestore={(id) => void restore(id)} />)}
        </div>
      ) : (
        <div className="mt-5 flex flex-col items-center rounded-lg border border-dashed border-zinc-800 py-16 text-center">
          <FolderKanban size={28} className="text-zinc-600" />
          {projects.length === 0 ? (
            <>
              <p className="mt-4 text-sm text-zinc-300">Aucun projet pour l’instant.</p>
              <button className={`${btnPrimary} mt-4`} onClick={() => setCreating(true)}><Plus size={16} /> Créer mon premier projet</button>
            </>
          ) : filtered ? (
            <>
              <p className="mt-4 text-sm text-zinc-300">Aucun projet ne correspond à ces filtres.</p>
              <button className={`${btnGhost} mt-4`} onClick={() => setFilters({ ...DEFAULT_FILTERS, archived: filters.archived })}>Réinitialiser les filtres</button>
            </>
          ) : (
            <p className="mt-4 text-sm text-zinc-300">{filters.archived ? 'Aucun projet archivé.' : 'Tous tes projets sont archivés.'}</p>
          )}
        </div>
      )}

      {creating && (
        <ProjectForm
          categories={categories}
          onClose={() => setCreating(false)}
          onManageCategories={() => setManaging(true)}
          onSaved={(p) => { setCreating(false); onOpen(p.id) }}
        />
      )}
      {managing && <CategoryManager categories={categories} onChanged={load} onClose={() => setManaging(false)} />}
    </div>
  )
}

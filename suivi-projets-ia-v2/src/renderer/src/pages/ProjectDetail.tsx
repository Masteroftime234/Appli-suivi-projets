import { useCallback, useEffect, useState } from 'react'
import { Archive, ArrowLeft, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import {
  PRIORITY_LABELS, PROJECT_PRIORITIES, PROJECT_STATUSES, STATUS_LABELS,
  type CategoryDTO, type ProjectDTO, type ProjectPriority, type ProjectStatus
} from '../../../shared/projects'
import { CategoryChip, PriorityBadge, StatusBadge } from '../components/Badges'
import CategoryManager from '../components/CategoryManager'
import ProjectAvatar from '../components/ProjectAvatar'
import ProjectForm from '../components/ProjectForm'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { btnGhost, btnPrimary, inputCls } from '../components/ui/styles'
import { categoriesApi, errorMessage, projectsApi } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { toInput } from '../lib/projectUi'

interface Props { id: string; onBack: () => void }

export default function ProjectDetail({ id, onBack }: Props) {
  const [project, setProject] = useState<ProjectDTO | null>(null)
  const [categories, setCategories] = useState<CategoryDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [managing, setManaging] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const loadCategories = useCallback(async () => {
    setCategories(await categoriesApi.list())
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([projectsApi.get(id), categoriesApi.list()])
      .then(([p, c]) => { if (alive) { setProject(p); setCategories(c); setError(null) } })
      .catch((e) => { if (alive) setError(errorMessage(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [id])

  async function act(action: () => Promise<ProjectDTO>): Promise<void> {
    setBusy(true)
    try {
      setProject(await action())
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete(): Promise<void> {
    setBusy(true)
    setDeleteError(null)
    try {
      await projectsApi.remove(id)
      onBack()
    } catch (e) {
      setDeleteError(errorMessage(e))
      setBusy(false)
    }
  }

  const back = (
    <button onClick={onBack} className="mb-4 inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-100">
      <ArrowLeft size={15} /> Projets
    </button>
  )

  if (loading) return <div>{back}<p className="py-20 text-center text-sm text-zinc-500">Chargement…</p></div>
  if (!project) {
    return (
      <div>
        {back}
        <div className="rounded-lg border border-dashed border-zinc-800 py-16 text-center">
          <p className="text-sm text-zinc-300">{error ?? 'Projet introuvable.'}</p>
        </div>
      </div>
    )
  }
  const p = project

  return (
    <div>
      {back}
      {error && <p className="mb-4 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}

      {p.archived && (
        <div className="mb-4 flex items-center justify-between rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-sm text-amber-300">
          <span>Ce projet est archivé{p.archivedAt ? ` depuis le ${formatDateTime(p.archivedAt)}` : ''}.</span>
          <button className={btnGhost} disabled={busy} onClick={() => void act(() => projectsApi.setArchived(p.id, false))}>
            <RotateCcw size={14} /> Restaurer
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <ProjectAvatar project={p} size={56} />
          <div>
            <h1 className="text-xl font-semibold">{p.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <StatusBadge status={p.status} />
              <PriorityBadge priority={p.priority} />
              {p.category && <CategoryChip category={p.category} />}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <button className={btnPrimary} onClick={() => setEditing(true)}><Pencil size={14} /> Modifier</button>
          {!p.archived && (
            <button className={btnGhost} disabled={busy} onClick={() => void act(() => projectsApi.setArchived(p.id, true))}>
              <Archive size={14} /> Archiver
            </button>
          )}
          <button className={`${btnGhost} hover:!text-red-400`} onClick={() => { setDeleteError(null); setDeleting(true) }}>
            <Trash2 size={14} /> Supprimer
          </button>
        </div>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 lg:col-span-2">
          <h2 className="text-sm font-medium">Description</h2>
          {p.description.trim() ? (
            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">{p.description}</p>
          ) : (
            <p className="mt-3 text-sm text-zinc-500">Aucune description. Utilise « Modifier » pour en ajouter une.</p>
          )}
        </section>

        <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
          <h2 className="text-sm font-medium">Informations</h2>
          <dl className="mt-3 space-y-3 text-sm">
            <div>
              <dt className="mb-1 text-xs text-zinc-500">Statut</dt>
              <dd>
                <select className={inputCls} value={p.status} disabled={busy}
                  onChange={(e) => void act(() => projectsApi.update(p.id, { ...toInput(p), status: e.target.value as ProjectStatus }))}>
                  {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                </select>
              </dd>
            </div>
            <div>
              <dt className="mb-1 text-xs text-zinc-500">Priorité</dt>
              <dd>
                <select className={inputCls} value={p.priority} disabled={busy}
                  onChange={(e) => void act(() => projectsApi.update(p.id, { ...toInput(p), priority: e.target.value as ProjectPriority }))}>
                  {PROJECT_PRIORITIES.map((x) => <option key={x} value={x}>{PRIORITY_LABELS[x]}</option>)}
                </select>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Catégorie</dt>
              <dd className="mt-0.5 text-zinc-300">{p.category ? p.category.name : 'Aucune'}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Créé le</dt>
              <dd className="mt-0.5 text-zinc-300">{formatDateTime(p.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Dernière modification</dt>
              <dd className="mt-0.5 text-zinc-300">{formatDateTime(p.updatedAt)}</dd>
            </div>
          </dl>
        </section>
      </div>

      {editing && (
        <ProjectForm
          project={p}
          categories={categories}
          onClose={() => setEditing(false)}
          onManageCategories={() => setManaging(true)}
          onSaved={(saved) => { setProject(saved); setEditing(false) }}
        />
      )}
      {managing && (
        <CategoryManager
          categories={categories}
          onChanged={async () => { await loadCategories(); setProject(await projectsApi.get(id)) }}
          onClose={() => setManaging(false)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Supprimer ce projet ?"
          message={`« ${p.name} » sera supprimé définitivement, ainsi que ses tâches. Cette action est irréversible. Pour le garder sans l’afficher, utilise plutôt « Archiver ».`}
          confirmLabel="Supprimer définitivement"
          danger
          busy={busy}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(false)}
        />
      )}
    </div>
  )
}

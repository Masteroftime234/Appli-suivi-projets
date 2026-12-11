import { useCallback, useEffect, useMemo, useState } from 'react'
import { BookOpen, ExternalLink, MonitorPlay, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import { AI_LABELS, type AiTool, type SessionDTO } from '../../../shared/sessions'
import { aiApi, errorMessage, sessionsApi } from '../lib/api'
import { formatDate } from '../lib/format'
import SessionForm from './SessionForm'
import ConfirmDialog from './ui/ConfirmDialog'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

const normalize = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

interface Props {
  tool: AiTool
  projects: ProjectDTO[]
  /** Change à chaque enregistrement fait ailleurs (onglet navigateur) pour recharger la liste. */
  version: number
  onOpenHere: (url: string) => void
  /** Session à ouvrir dès le chargement (depuis la recherche universelle). */
  focusId?: string
}

export default function SessionJournal({ tool, projects, version, onOpenHere, focusId }: Props) {
  const label = AI_LABELS[tool]
  const [sessions, setSessions] = useState<SessionDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [project, setProject] = useState<'ALL' | 'NONE' | string>('ALL')
  const [form, setForm] = useState<{ session?: SessionDTO } | null>(null)
  const [deleting, setDeleting] = useState<SessionDTO | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setSessions(await sessionsApi.list({ tool }))
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [tool])

  useEffect(() => { void load() }, [load, version])

  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focusId || focused || loading) return
    const s = sessions.find((x) => x.id === focusId)
    if (s) setForm({ session: s })
    setFocused(true)
  }, [focusId, focused, loading, sessions])

  const visible = useMemo(() => {
    const q = normalize(search.trim())
    return sessions.filter((s) => {
      if (project === 'NONE' && s.projectId !== null) return false
      if (project !== 'ALL' && project !== 'NONE' && s.projectId !== project) return false
      if (q === '') return true
      return normalize(`${s.title} ${s.summary} ${s.changes} ${s.nextSteps} ${s.project?.name ?? ''}`).includes(q)
    })
  }, [sessions, search, project])

  async function confirmDelete(): Promise<void> {
    if (!deleting) return
    setBusy(true)
    setDeleteError(null)
    try {
      await sessionsApi.remove(deleting.id)
      setDeleting(null)
      await load()
    } catch (e) {
      setDeleteError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const external = (s: SessionDTO): void => { void aiApi.openExternal(tool, s.url).catch((e) => setError(errorMessage(e))) }

  return (
    <div className="h-full overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input className={`${inputCls} pl-9`} placeholder="Rechercher dans le journal…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className={`${inputCls} !w-auto`} value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="ALL">Tous les projets</option>
          <option value="NONE">Sans projet</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className={btnPrimary} onClick={() => setForm({})}><Plus size={16} /> Nouvelle conversation</button>
      </div>

      {error && <p className="mt-3 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}

      {loading ? (
        <p className="py-16 text-center text-sm text-zinc-500">Chargement…</p>
      ) : visible.length === 0 ? (
        <div className="mt-4 flex flex-col items-center rounded-lg border border-dashed border-zinc-800 py-14 text-center">
          <BookOpen size={28} className="text-zinc-600" />
          <p className="mt-4 text-sm text-zinc-300">
            {sessions.length === 0 ? `Aucune conversation ${label} enregistrée.` : 'Aucune conversation ne correspond à ces filtres.'}
          </p>
          {sessions.length === 0 && (
            <p className="mt-1 max-w-md text-xs text-zinc-500">
              Enregistre ici le titre, le lien, un résumé et la prochaine étape de tes conversations : elles resteront dans ta base locale.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-3 pb-4">
          {visible.map((s) => (
            <div key={s.id} className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold">{s.title}</h3>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                    <span>{formatDate(`${s.occurredAt}T12:00:00`)}</span>
                    {s.project ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.project.color }} />
                        {s.project.name}
                      </span>
                    ) : <span>Sans projet</span>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {s.url && (
                    <>
                      <button className={`${btnGhost} !px-2.5 !py-1.5 text-xs`} onClick={() => onOpenHere(s.url)} title="Ouvrir dans l’espace intégré"><MonitorPlay size={14} /> Ouvrir ici</button>
                      <button className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" onClick={() => external(s)} aria-label="Ouvrir dans le navigateur" title="Ouvrir dans le navigateur"><ExternalLink size={15} /></button>
                    </>
                  )}
                  <button className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" onClick={() => setForm({ session: s })} aria-label="Modifier" title="Modifier"><Pencil size={15} /></button>
                  <button className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-red-400" onClick={() => { setDeleteError(null); setDeleting(s) }} aria-label="Supprimer" title="Supprimer"><Trash2 size={15} /></button>
                </div>
              </div>
              {(s.summary || s.changes || s.nextSteps) && (
                <dl className="mt-3 space-y-2 text-sm">
                  {s.summary && <div><dt className="text-xs text-zinc-500">Résumé</dt><dd className="whitespace-pre-wrap text-zinc-300">{s.summary}</dd></div>}
                  {s.changes && <div><dt className="text-xs text-zinc-500">Modifications réalisées</dt><dd className="whitespace-pre-wrap text-zinc-300">{s.changes}</dd></div>}
                  {s.nextSteps && <div><dt className="text-xs text-indigo-400">Prochaine étape</dt><dd className="whitespace-pre-wrap text-zinc-200">{s.nextSteps}</dd></div>}
                </dl>
              )}
            </div>
          ))}
        </div>
      )}

      {form && (
        <SessionForm
          tool={tool}
          session={form.session}
          projects={projects}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); void load() }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Supprimer cette conversation ?"
          message={`« ${deleting.title} » sera retirée de ton journal. La conversation elle-même, sur ${label}, n’est pas touchée.`}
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

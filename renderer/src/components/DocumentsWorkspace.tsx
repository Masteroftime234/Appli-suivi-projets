import { useCallback, useEffect, useMemo, useState } from 'react'
import { useProgressive } from '../lib/progressive'
import { FilePlus, FileText, FolderPlus, Link2, Search, Star, Tags, Upload } from 'lucide-react'
import {
  DOC_KINDS, DOC_KIND_LABELS, DOC_TYPES, DOC_TYPE_LABELS,
  type DocKind, type DocType, type DocumentDTO, type FolderDTO
} from '../../../shared/documents'
import type { CategoryDTO, ProjectDTO } from '../../../shared/projects'
import { categoriesApi, documentsApi, errorMessage, foldersApi, projectsApi } from '../lib/api'
import { folderPaths } from '../lib/folders'
import CategoryManager from './CategoryManager'
import DocumentForm from './DocumentForm'
import DocumentRow from './DocumentRow'
import FolderTree, { FolderDialog } from './FolderTree'
import NoteEditor from './NoteEditor'
import ConfirmDialog from './ui/ConfirmDialog'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

type Scope = 'ALL' | 'GENERAL' | string
type Dialog =
  | { t: 'note'; id: string | null }
  | { t: 'form'; doc?: DocumentDTO }
  | { t: 'folder'; parent: FolderDTO | null; folder?: FolderDTO }
  | null

interface Props {
  /** Si renseigné, l'espace est limité à ce projet. */
  projectId?: string
  /** Document ou note à ouvrir dès le chargement (depuis la recherche universelle). */
  focusId?: string
}

export default function DocumentsWorkspace({ projectId, focusId }: Props) {
  const [docs, setDocs] = useState<DocumentDTO[]>([])
  const [folders, setFolders] = useState<FolderDTO[]>([])
  const [projects, setProjects] = useState<ProjectDTO[]>([])
  const [categories, setCategories] = useState<CategoryDTO[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; warnings: string[] } | null>(null)
  const [busy, setBusy] = useState(false)

  const [scope, setScope] = useState<Scope>('ALL')
  const [folderSel, setFolderSel] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [hits, setHits] = useState<Map<string, string> | null>(null)
  const [type, setType] = useState<'ALL' | DocType>('ALL')
  const [kind, setKind] = useState<'ALL' | DocKind>('ALL')
  const [category, setCategory] = useState<'ALL' | 'NONE' | string>('ALL')
  const [favOnly, setFavOnly] = useState(false)

  const [dialog, setDialog] = useState<Dialog>(null)
  const [deleting, setDeleting] = useState<DocumentDTO | null>(null)
  const [deletingFolder, setDeletingFolder] = useState<FolderDTO | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [managingCats, setManagingCats] = useState(false)

  // undefined : tous les projets · null : espace général (sans projet) · texte : un projet
  const scopeProject: string | null | undefined =
    projectId !== undefined ? projectId : scope === 'ALL' ? undefined : scope === 'GENERAL' ? null : scope
  const treeVisible = scopeProject !== undefined

  const load = useCallback(async () => {
    try {
      const [d, f, p, c] = await Promise.all([documentsApi.list(), foldersApi.list(), projectsApi.list(), categoriesApi.list()])
      setDocs(d); setFolders(f); setProjects(p); setCategories(c)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focusId || focused || loading) return
    const d = docs.find((x) => x.id === focusId)
    if (d) setDialog(d.kind === 'NOTE' ? { t: 'note', id: d.id } : { t: 'form', doc: d })
    setFocused(true)
  }, [focusId, focused, loading, docs])

  // Recherche dans le contenu des notes : faite côté application, 250 ms après la dernière frappe.
  useEffect(() => {
    const q = search.trim()
    if (q === '') { setHits(null); return }
    let alive = true
    const t = window.setTimeout(() => {
      documentsApi.search(q)
        .then((r) => { if (alive) setHits(new Map(r.map((h) => [h.id, h.snippet]))) })
        .catch((e) => { if (alive) setError(errorMessage(e)) })
    }, 250)
    return () => { alive = false; window.clearTimeout(t) }
  }, [search, docs])

  // Si le dossier sélectionné a disparu, on revient à « Tous les documents ».
  useEffect(() => {
    if (folderSel !== null && !folders.some((f) => f.id === folderSel)) setFolderSel(null)
  }, [folders, folderSel])

  const paths = useMemo(() => folderPaths(folders), [folders])
  const scopeFolders = useMemo(() => (treeVisible ? folders.filter((f) => f.projectId === scopeProject) : []), [folders, scopeProject, treeVisible])
  const inScope = useMemo(() => docs.filter((d) => scopeProject === undefined || d.projectId === scopeProject), [docs, scopeProject])
  const counts = useMemo(() => {
    const m = new Map<string | null, number>()
    for (const d of inScope) m.set(d.folderId, (m.get(d.folderId) ?? 0) + 1)
    return m
  }, [inScope])

  const visible = useMemo(() => {
    const list = inScope.filter((d) => {
      if (treeVisible && folderSel !== null && d.folderId !== folderSel) return false
      if (type !== 'ALL' && d.docType !== type) return false
      if (kind !== 'ALL' && d.kind !== kind) return false
      if (category === 'NONE' && d.categoryId !== null) return false
      if (category !== 'ALL' && category !== 'NONE' && d.categoryId !== category) return false
      if (favOnly && !d.favorite) return false
      return true
    })
    if (!hits) return list
    const order = [...hits.keys()]
    return list.filter((d) => hits.has(d.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  }, [inScope, treeVisible, folderSel, type, kind, category, favOnly, hits])
  const { shown: listedDocs, more: moreDocs } = useProgressive(visible)

  const defaults = { projectId: scopeProject ?? null, folderId: treeVisible ? folderSel : null }
  const filtersActive = search.trim() !== '' || type !== 'ALL' || kind !== 'ALL' || category !== 'ALL' || favOnly || (treeVisible && folderSel !== null)
  const resetFilters = (): void => { setSearch(''); setType('ALL'); setKind('ALL'); setCategory('ALL'); setFavOnly(false); setFolderSel(null) }
  const changeScope = (s: Scope): void => { setScope(s); setFolderSel(null) }

  async function act(fn: () => Promise<unknown>): Promise<void> {
    try { await fn() } catch (e) { setError(errorMessage(e)) }
  }

  async function importFiles(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const r = await documentsApi.import({ projectId: defaults.projectId, folderId: defaults.folderId, docType: 'OTHER', categoryId: null })
      if (r.canceled) return
      await load()
      const parts: string[] = []
      if (r.imported.length > 0) parts.push(`${r.imported.length} fichier${r.imported.length > 1 ? 's' : ''} importé${r.imported.length > 1 ? 's' : ''}`)
      if (r.reused > 0) parts.push(`${r.reused} déjà présent${r.reused > 1 ? 's' : ''} : contenu réutilisé, aucun doublon sur le disque`)
      setNotice({ text: parts.join(' · ') || 'Aucun fichier importé.', warnings: r.skipped.map((s) => `${s.name} : ${s.reason}`) })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function toggleFavorite(d: DocumentDTO): Promise<void> {
    setDocs((prev) => prev.map((x) => (x.id === d.id ? { ...x, favorite: !x.favorite } : x)))
    try { await documentsApi.setFavorite(d.id, !d.favorite) } catch (e) { setError(errorMessage(e)); await load() }
  }

  const primary = (d: DocumentDTO): void => {
    if (d.kind === 'NOTE') setDialog({ t: 'note', id: d.id })
    else if (d.kind === 'LINK' || d.openable) void act(() => documentsApi.open(d.id))
    else void act(() => documentsApi.reveal(d.id))
  }
  const edit = (d: DocumentDTO): void => setDialog(d.kind === 'NOTE' ? { t: 'note', id: d.id } : { t: 'form', doc: d })

  async function confirmDelete(): Promise<void> {
    if (!deleting) return
    setBusy(true)
    setDeleteError(null)
    try {
      await documentsApi.remove(deleting.id)
      setDeleting(null)
      await load()
    } catch (e) {
      setDeleteError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDeleteFolder(): Promise<void> {
    if (!deletingFolder) return
    setBusy(true)
    setDeleteError(null)
    try {
      await foldersApi.remove(deletingFolder.id)
      setDeletingFolder(null)
      await load()
    } catch (e) {
      setDeleteError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <p className="py-16 text-center text-sm text-zinc-500">Chargement…</p>

  return (
    <div>
      {error && (
        <div className="mb-3 flex items-center justify-between rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <span>{error}</span>
          <button className="underline" onClick={() => setError(null)}>Fermer</button>
        </div>
      )}
      {notice && (
        <div className="mb-3 rounded-md border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-300">
          <div className="flex items-center justify-between">
            <span>{notice.text}</span>
            <button className="text-xs underline" onClick={() => setNotice(null)}>Fermer</button>
          </div>
          {notice.warnings.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-amber-300">{notice.warnings.map((w) => <li key={w}>Refusé — {w}</li>)}</ul>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button className={btnPrimary} onClick={() => setDialog({ t: 'note', id: null })}><FilePlus size={16} /> Nouvelle note</button>
        <button className={btnGhost} onClick={() => void importFiles()} disabled={busy}><Upload size={15} /> Importer des fichiers</button>
        <button className={btnGhost} onClick={() => setDialog({ t: 'form' })}><Link2 size={15} /> Ajouter un lien</button>
        {treeVisible && <button className={btnGhost} onClick={() => setDialog({ t: 'folder', parent: null })}><FolderPlus size={15} /> Nouveau dossier</button>}
        <button className={`${btnGhost} ml-auto`} onClick={() => setManagingCats(true)}><Tags size={15} /> Catégories</button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input className={`${inputCls} pl-9`} placeholder="Rechercher dans les notes, liens et fichiers…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {projectId === undefined && (
          <select className={`${inputCls} !w-auto`} value={scope} onChange={(e) => changeScope(e.target.value)} aria-label="Projet">
            <option value="ALL">Tous les projets</option>
            <option value="GENERAL">Espace général (sans projet)</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.archived ? ' (archivé)' : ''}</option>)}
          </select>
        )}
        <select className={`${inputCls} !w-auto`} value={type} onChange={(e) => setType(e.target.value as typeof type)} aria-label="Type de contenu">
          <option value="ALL">Tous les types</option>
          {DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_TYPE_LABELS[t]}</option>)}
        </select>
        <select className={`${inputCls} !w-auto`} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Nature">
          <option value="ALL">Notes, fichiers, liens</option>
          {DOC_KINDS.map((k) => <option key={k} value={k}>{DOC_KIND_LABELS[k]}s</option>)}
        </select>
        <select className={`${inputCls} !w-auto`} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Catégorie">
          <option value="ALL">Toutes les catégories</option>
          <option value="NONE">Sans catégorie</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button onClick={() => setFavOnly(!favOnly)} aria-pressed={favOnly}
          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm transition-colors ${favOnly ? 'border-amber-500/40 bg-amber-500/10 text-amber-300' : 'border-zinc-800 text-zinc-400 hover:bg-zinc-800'}`}>
          <Star size={14} fill={favOnly ? 'currentColor' : 'none'} /> Favoris
        </button>
      </div>

      <div className={`mt-4 grid gap-4 ${treeVisible ? 'lg:grid-cols-[240px_1fr]' : ''}`}>
        {treeVisible && (
          <FolderTree
            folders={scopeFolders}
            selected={folderSel}
            counts={counts}
            total={inScope.length}
            onSelect={setFolderSel}
            onCreate={(parent) => setDialog({ t: 'folder', parent })}
            onRename={(folder) => setDialog({ t: 'folder', parent: null, folder })}
            onDelete={(f) => { setDeleteError(null); setDeletingFolder(f) }}
            onDropDoc={(id, fid) => void act(async () => { await documentsApi.move(id, fid); await load() })}
          />
        )}
        <div className="min-w-0">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center rounded-lg border border-dashed border-zinc-800 py-14 text-center">
              <FileText size={28} className="text-zinc-600" />
              {docs.length === 0 || inScope.length === 0 ? (
                <>
                  <p className="mt-4 text-sm text-zinc-300">{projectId ? 'Ce projet n’a pas encore de document.' : 'Aucun document pour l’instant.'}</p>
                  <p className="mt-1 max-w-md text-xs text-zinc-500">Crée une note (cahier des charges, idées, scripts…), ajoute un lien utile ou importe des fichiers : ils sont conservés dans ta base locale et dans le dossier de l’application.</p>
                  <button className={`${btnPrimary} mt-4`} onClick={() => setDialog({ t: 'note', id: null })}><FilePlus size={16} /> Créer une note</button>
                </>
              ) : (
                <>
                  <p className="mt-4 text-sm text-zinc-300">Aucun document ne correspond.</p>
                  {filtersActive && <button className={`${btnGhost} mt-4`} onClick={resetFilters}>Réinitialiser les filtres</button>}
                </>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {hits && <p className="text-xs text-zinc-500">{visible.length} résultat{visible.length > 1 ? 's' : ''}</p>}
              {listedDocs.map((d) => (
                <DocumentRow
                  key={d.id}
                  doc={d}
                  showProject={projectId === undefined && scopeProject === undefined}
                  folderPath={d.folderId && (!treeVisible || folderSel === null) ? paths.get(d.folderId) ?? null : null}
                  snippet={hits?.get(d.id) ?? null}
                  onPrimary={primary}
                  onEdit={edit}
                  onDelete={(x) => { setDeleteError(null); setDeleting(x) }}
                  onFavorite={(x) => void toggleFavorite(x)}
                  onOpen={(x) => void act(() => documentsApi.open(x.id))}
                  onReveal={(x) => void act(() => documentsApi.reveal(x.id))}
                />
              ))}
              {moreDocs}
            </div>
          )}
        </div>
      </div>

      {dialog?.t === 'note' && (
        <NoteEditor
          noteId={dialog.id}
          defaults={defaults}
          projects={projects}
          folders={folders}
          categories={categories}
          onClose={(changed) => { setDialog(null); if (changed) void load() }}
        />
      )}
      {dialog?.t === 'form' && (
        <DocumentForm
          doc={dialog.doc}
          defaults={defaults}
          projects={projects}
          folders={folders}
          categories={categories}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); void load() }}
          onManageCategories={() => setManagingCats(true)}
        />
      )}
      {dialog?.t === 'folder' && (
        <FolderDialog
          title={dialog.folder ? 'Renommer le dossier' : dialog.parent ? `Nouveau sous-dossier dans « ${dialog.parent.name} »` : 'Nouveau dossier'}
          initial={dialog.folder?.name}
          confirmLabel={dialog.folder ? 'Renommer' : 'Créer'}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const target = dialog
            if (target.folder) await foldersApi.rename(target.folder.id, name).catch((e) => { throw new Error(errorMessage(e)) })
            else await foldersApi.create({ name, parentId: target.parent?.id ?? null, projectId: scopeProject ?? null }).catch((e) => { throw new Error(errorMessage(e)) })
            setDialog(null)
            await load()
          }}
        />
      )}
      {managingCats && <CategoryManager categories={categories} onChanged={load} onClose={() => setManagingCats(false)} />}
      {deleting && (
        <ConfirmDialog
          title="Supprimer ce document ?"
          message={
            deleting.kind === 'FILE'
              ? `« ${deleting.title} » sera supprimé. Le fichier est aussi effacé du disque, sauf s’il est utilisé par un autre document. L’original que tu as importé n’est pas touché.`
              : `« ${deleting.title} » sera supprimé définitivement.`
          }
          confirmLabel="Supprimer" danger busy={busy} error={deleteError}
          onConfirm={() => void confirmDelete()} onCancel={() => setDeleting(null)}
        />
      )}
      {deletingFolder && (
        <ConfirmDialog
          title="Supprimer ce dossier ?"
          message={`Le dossier « ${deletingFolder.name} » sera supprimé. Ses documents et sous-dossiers ne sont pas supprimés : ils remontent d’un niveau.`}
          confirmLabel="Supprimer le dossier" danger busy={busy} error={deleteError}
          onConfirm={() => void confirmDeleteFolder()} onCancel={() => setDeletingFolder(null)}
        />
      )}
    </div>
  )
}

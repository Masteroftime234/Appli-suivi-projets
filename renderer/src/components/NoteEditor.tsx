import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bold, Code, Code2, Heading1, Heading2, Italic, Link as LinkIcon, List, ListOrdered, Minus, Quote, Star, type LucideIcon } from 'lucide-react'
import { DOC_LIMITS, DOC_TYPES, DOC_TYPE_LABELS, type DocType, type DocumentInput, type FolderDTO } from '../../../shared/documents'
import { applyFormat, type FormatAction } from '../../../shared/markdown'
import type { CategoryDTO, ProjectDTO } from '../../../shared/projects'
import { documentsApi, errorMessage } from '../lib/api'
import { folderOptions } from '../lib/folders'
import MarkdownView from './MarkdownView'
import ConfirmDialog from './ui/ConfirmDialog'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Fields {
  title: string
  content: string
  description: string
  docType: DocType
  categoryId: string
  projectId: string
  folderId: string
  favorite: boolean
}

interface Props {
  /** null : nouvelle note. */
  noteId: string | null
  defaults: { projectId: string | null; folderId: string | null }
  projects: ProjectDTO[]
  folders: FolderDTO[]
  categories: CategoryDTO[]
  /** `changed` : au moins un enregistrement a eu lieu (la liste doit être rechargée). */
  onClose: (changed: boolean) => void
}

const TOOLS: { action: FormatAction; icon: LucideIcon; label: string }[] = [
  { action: 'bold', icon: Bold, label: 'Gras (Ctrl+B)' },
  { action: 'italic', icon: Italic, label: 'Italique (Ctrl+I)' },
  { action: 'h1', icon: Heading1, label: 'Titre 1' },
  { action: 'h2', icon: Heading2, label: 'Titre 2' },
  { action: 'ul', icon: List, label: 'Liste à puces' },
  { action: 'ol', icon: ListOrdered, label: 'Liste numérotée' },
  { action: 'quote', icon: Quote, label: 'Citation' },
  { action: 'code', icon: Code, label: 'Code en ligne' },
  { action: 'codeblock', icon: Code2, label: 'Bloc de code' },
  { action: 'link', icon: LinkIcon, label: 'Lien (Ctrl+K)' },
  { action: 'hr', icon: Minus, label: 'Séparateur' }
]

type Mode = 'edit' | 'split' | 'preview'

export default function NoteEditor({ noteId, defaults, projects, folders, categories, onClose }: Props) {
  const [id, setId] = useState<string | null>(noteId)
  const [loading, setLoading] = useState(noteId !== null)
  const [f, setF] = useState<Fields>({
    title: '', content: '', description: '', docType: 'DEVNOTES', categoryId: '',
    projectId: defaults.projectId ?? '', folderId: defaults.folderId ?? '', favorite: false
  })
  const [snap, setSnap] = useState<Fields | null>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('split')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const changed = useRef(false)
  const saving = useRef(false)
  const latest = useRef(f)
  latest.current = f
  const taRef = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<{ start: number; end: number } | null>(null)

  useEffect(() => {
    if (noteId === null) return
    let alive = true
    documentsApi.get(noteId)
      .then((d) => {
        if (!alive) return
        const loaded: Fields = {
          title: d.title, content: d.content, description: d.description, docType: d.docType,
          categoryId: d.categoryId ?? '', projectId: d.projectId ?? '', folderId: d.folderId ?? '', favorite: d.favorite
        }
        setF(loaded)
        setSnap(loaded)
      })
      .catch((e) => { if (alive) setError(errorMessage(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [noteId])

  const dirty = snap === null ? f.title.trim() !== '' || f.content !== '' : JSON.stringify(f) !== JSON.stringify(snap)
  const set = <K extends keyof Fields>(k: K, v: Fields[K]): void => setF((prev) => ({ ...prev, [k]: v }))

  const save = useCallback(async (): Promise<boolean> => {
    if (saving.current) return false
    const cur = latest.current
    if (!cur.title.trim()) { setError('Donne un titre à la note.'); setStatus('error'); return false }
    saving.current = true
    setStatus('saving')
    setError(null)
    const input: DocumentInput = {
      docType: cur.docType, title: cur.title.trim(), description: cur.description, content: cur.content, url: '',
      favorite: cur.favorite, projectId: cur.projectId || null, folderId: cur.folderId || null, categoryId: cur.categoryId || null
    }
    try {
      const saved = id ? await documentsApi.update(id, input) : await documentsApi.create({ ...input, kind: 'NOTE' })
      setId(saved.id)
      setSnap(cur)
      changed.current = true
      setStatus('idle')
      return true
    } catch (e) {
      setError(errorMessage(e))
      setStatus('error')
      return false
    } finally {
      saving.current = false
    }
  }, [id])

  // Enregistrement automatique 1,5 s après la dernière frappe (une fois la note créée).
  useEffect(() => {
    if (id === null || !dirty || loading || !f.title.trim()) return
    const t = window.setTimeout(() => { void save() }, 1500)
    return () => window.clearTimeout(t)
  }, [f, id, dirty, loading, save])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [save])

  // Après une mise en forme, la sélection est replacée sur le texte modifié.
  useLayoutEffect(() => {
    const p = pending.current
    const ta = taRef.current
    if (p && ta) { ta.focus(); ta.setSelectionRange(p.start, p.end); pending.current = null }
  }, [f.content])

  function format(action: FormatAction): void {
    const ta = taRef.current
    if (!ta) return
    const r = applyFormat({ text: f.content, start: ta.selectionStart, end: ta.selectionEnd }, action)
    pending.current = { start: r.start, end: r.end }
    set('content', r.text)
  }

  async function requestClose(): Promise<void> {
    if (!dirty) { onClose(changed.current); return }
    if (!f.title.trim()) {
      if (!f.content.trim()) { onClose(changed.current); return }
      setConfirmDiscard(true)
      return
    }
    if (await save()) onClose(true)
  }

  const folderChoices = useMemo(() => folderOptions(folders, f.projectId || null), [folders, f.projectId])
  const message = status === 'saving' ? 'Enregistrement…' : status === 'error' ? error ?? 'Erreur' : dirty ? (id ? 'Modifications non enregistrées' : 'Pas encore enregistrée') : 'Enregistré'
  const tone = status === 'error' ? 'text-red-400' : dirty ? 'text-amber-400' : 'text-emerald-400'

  return (
    <Modal title={id ? 'Modifier la note' : 'Nouvelle note'} onClose={() => void requestClose()} width="max-w-6xl">
      {loading ? (
        <p className="py-20 text-center text-sm text-zinc-500">Chargement…</p>
      ) : (
        <div className="flex h-[72vh] flex-col gap-3">
          <div className="flex items-center gap-2">
            <input className={`${inputCls} !text-lg font-semibold`} placeholder="Titre de la note" value={f.title} maxLength={DOC_LIMITS.title}
              onChange={(e) => set('title', e.target.value)} autoFocus={noteId === null} />
            <button onClick={() => set('favorite', !f.favorite)} aria-label={f.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} title={f.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
              className={`shrink-0 rounded-md p-2 transition-colors hover:bg-zinc-800 ${f.favorite ? 'text-amber-400' : 'text-zinc-500'}`}>
              <Star size={20} fill={f.favorite ? 'currentColor' : 'none'} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <select className={inputCls} value={f.docType} onChange={(e) => set('docType', e.target.value as DocType)} aria-label="Type de contenu">
              {DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_TYPE_LABELS[t]}</option>)}
            </select>
            <select className={inputCls} value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)} aria-label="Catégorie">
              <option value="">Aucune catégorie</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className={inputCls} value={f.projectId} aria-label="Projet" onChange={(e) => setF((prev) => ({ ...prev, projectId: e.target.value, folderId: '' }))}>
              <option value="">Aucun projet (général)</option>
              {projects.filter((p) => !p.archived || p.id === f.projectId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select className={inputCls} value={f.folderId} onChange={(e) => set('folderId', e.target.value)} aria-label="Dossier">
              <option value="">Sans dossier</option>
              {folderChoices.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-0.5">
              {TOOLS.map(({ action, icon: Icon, label }) => (
                <button key={action} onClick={() => format(action)} disabled={mode === 'preview'} aria-label={label} title={label}
                  className="rounded p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-30">
                  <Icon size={16} />
                </button>
              ))}
            </div>
            <div className="flex rounded-md border border-zinc-800 p-0.5 text-xs">
              {([['edit', 'Éditer'], ['split', 'Les deux'], ['preview', 'Aperçu']] as const).map(([m, label]) => (
                <button key={m} onClick={() => setMode(m)} className={`rounded px-2.5 py-1 transition-colors ${mode === m ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'}`}>{label}</button>
              ))}
            </div>
          </div>

          <div className={`grid min-h-0 flex-1 gap-3 ${mode === 'split' ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {mode !== 'preview' && (
              <textarea
                ref={taRef}
                value={f.content}
                maxLength={DOC_LIMITS.content}
                onChange={(e) => set('content', e.target.value)}
                onKeyDown={(e) => {
                  if (!(e.ctrlKey || e.metaKey)) return
                  const k = e.key.toLowerCase()
                  if (k === 'b') { e.preventDefault(); format('bold') }
                  else if (k === 'i') { e.preventDefault(); format('italic') }
                  else if (k === 'k') { e.preventDefault(); format('link') }
                }}
                spellCheck
                placeholder={'Écris ici. Mise en forme : # Titre, **gras**, *italique*, - liste, `code`, [texte](https://…)'}
                className={`${inputCls} h-full min-h-0 resize-none font-mono text-[13px] leading-relaxed`}
              />
            )}
            {mode !== 'edit' && (
              <div className="min-h-0 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950/50 p-4"><MarkdownView source={f.content} /></div>
            )}
          </div>

          <div className="flex items-center justify-between">
            <span className={`text-xs ${tone}`} aria-live="polite">{message}</span>
            <div className="flex gap-2">
              <button className={btnGhost} onClick={() => void requestClose()}>Fermer</button>
              <button className={btnPrimary} onClick={() => void save()} disabled={status === 'saving' || (!dirty && id !== null)}>Enregistrer</button>
            </div>
          </div>
        </div>
      )}
      {confirmDiscard && (
        <ConfirmDialog title="Fermer sans enregistrer ?" message="Cette note n’a pas de titre et n’a pas été enregistrée : son contenu sera perdu."
          confirmLabel="Fermer sans enregistrer" danger onConfirm={() => onClose(changed.current)} onCancel={() => setConfirmDiscard(false)} />
      )}
    </Modal>
  )
}

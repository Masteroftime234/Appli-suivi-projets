import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bold, Code, Code2, Columns2, Eye, Heading1, Heading2, History, Italic, List, ListOrdered, MoveRight, Paperclip, Pencil, Quote, Star, Trash2, type LucideIcon
} from 'lucide-react'
import { applyFormat, type FormatAction } from '../../../../shared/markdown'
import type { SbNote } from '../../../../shared/secondbrain'
import { errorMessage } from '../../lib/api'
import { noteName, sbApi } from '../../lib/sbApi'
import ConfirmDialog from '../ui/ConfirmDialog'
import Modal from '../ui/Modal'
import { btnGhost, btnPrimary, inputCls } from '../ui/styles'
import SbMarkdown from './SbMarkdown'

const TOOLS: { action: FormatAction; icon: LucideIcon; label: string }[] = [
  { action: 'bold', icon: Bold, label: 'Gras (Ctrl+B)' },
  { action: 'italic', icon: Italic, label: 'Italique (Ctrl+I)' },
  { action: 'h1', icon: Heading1, label: 'Titre 1' },
  { action: 'h2', icon: Heading2, label: 'Titre 2' },
  { action: 'ul', icon: List, label: 'Liste à puces' },
  { action: 'ol', icon: ListOrdered, label: 'Liste numérotée' },
  { action: 'quote', icon: Quote, label: 'Citation' },
  { action: 'code', icon: Code, label: 'Code en ligne' },
  { action: 'codeblock', icon: Code2, label: 'Bloc de code' }
]

type Mode = 'edit' | 'split' | 'preview'

interface Props {
  note: SbNote
  linkTargets: { path: string; title: string }[]
  /** Appelé après chaque enregistrement (la note relue : nouvelle empreinte, liens…). */
  onSaved: (note: SbNote) => void
  onOpenLink: (target: string) => void
  onTag: (tag: string) => void
  onDeleted: () => void
  onMoved: (note: SbNote) => void
  onHistory: () => void
  onChanged: () => void
}

export default function SbNoteView({ note, linkTargets, onSaved, onOpenLink, onTag, onDeleted, onMoved, onHistory, onChanged }: Props) {
  const [text, setText] = useState(note.content)
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem('sb.mode') as Mode | null) ?? 'split')
  const [status, setStatus] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved')
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [moving, setMoving] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [suggest, setSuggest] = useState<{ query: string; from: number; index: number } | null>(null)
  const hashRef = useRef(note.hash)
  const textRef = useRef(text)
  const savedText = useRef(note.content)
  const timer = useRef<number | null>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  textRef.current = text

  // Nouvelle note ouverte, ou note rechargée après une modification extérieure.
  // (Le composant est recréé pour chaque note : ici, seule une nouvelle version de la MÊME note arrive.)
  useEffect(() => {
    if (note.hash === hashRef.current && note.content === savedText.current) return
    // Sans modification locale en attente, on adopte la version relue (restauration, modification par Claude…).
    if (textRef.current === savedText.current) {
      setText(note.content)
      savedText.current = note.content
      hashRef.current = note.hash
      setStatus('saved')
    }
  }, [note.hash, note.content])

  const save = useCallback(async (): Promise<void> => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null }
    const content = textRef.current
    if (content === savedText.current) return
    setStatus('saving')
    try {
      const updated = await sbApi.update(note.path, content, hashRef.current)
      hashRef.current = updated.hash
      savedText.current = content
      setStatus(textRef.current === content ? 'saved' : 'dirty')
      setError(null)
      onSaved(updated)
    } catch (e) {
      setStatus('error')
      setError(errorMessage(e))
    }
  }, [note.path, onSaved])

  // Enregistrement automatique 1 s après la dernière frappe, et à la fermeture de la note.
  useEffect(() => () => { if (textRef.current !== savedText.current) void save() }, [note.path, save])

  const change = (value: string, caret?: number): void => {
    setText(value)
    setStatus('dirty')
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void save() }, 1000)
    // Suggestions de liens : « [[ » suivi du début d'un nom.
    const pos = caret ?? value.length
    const before = value.slice(0, pos)
    const m = /\[\[([^[\]\n|#]{0,60})$/.exec(before)
    setSuggest(m ? { query: m[1], from: pos - m[1].length, index: 0 } : null)
  }

  const matches = useMemo(() => {
    if (!suggest) return []
    const q = suggest.query.toLowerCase()
    return linkTargets.filter((t) => t.path !== note.path && (noteName(t.path).toLowerCase().includes(q) || t.title.toLowerCase().includes(q))).slice(0, 8)
  }, [suggest, linkTargets, note.path])

  const pickLink = (path: string): void => {
    if (!suggest) return
    const ta = taRef.current
    const caret = ta?.selectionStart ?? text.length
    const name = noteName(path)
    const after = text.slice(caret).startsWith(']]') ? text.slice(caret + 2) : text.slice(caret)
    const next = text.slice(0, suggest.from) + name + ']]' + after
    const pos = suggest.from + name.length + 2
    change(next, pos)
    setSuggest(null)
    requestAnimationFrame(() => { ta?.focus(); ta?.setSelectionRange(pos, pos) })
  }

  const format = (action: FormatAction): void => {
    const ta = taRef.current
    if (!ta) return
    const r = applyFormat({ text, start: ta.selectionStart, end: ta.selectionEnd }, action)
    change(r.text, r.end)
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(r.start, r.end) })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (suggest && matches.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSuggest({ ...suggest, index: (suggest.index + 1) % matches.length }); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSuggest({ ...suggest, index: (suggest.index + matches.length - 1) % matches.length }); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickLink(matches[suggest.index].path); return }
      if (e.key === 'Escape') { e.preventDefault(); setSuggest(null); return }
    }
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void save() }
    else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); format('bold') }
    else if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); format('italic') }
  }

  const insertAtCaret = (snippet: string): void => {
    const ta = taRef.current
    const at = ta?.selectionStart ?? text.length
    const next = text.slice(0, at) + snippet + text.slice(at)
    change(next, at + snippet.length)
  }

  async function attach(): Promise<void> {
    try {
      const links = await sbApi.attach()
      if (links.length) { insertAtCaret(links.join('\n')); onChanged() }
    } catch (e) { setError(errorMessage(e)) }
  }

  async function toggleFavorite(): Promise<void> {
    try { await sbApi.setFavorite(note.path, !note.favorite); onSaved({ ...note, favorite: !note.favorite }); onChanged() } catch (e) { setError(errorMessage(e)) }
  }

  async function doDelete(): Promise<void> {
    setBusy(true)
    try { await save(); await sbApi.remove(note.path, hashRef.current); setDeleting(false); onDeleted() } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  async function doMove(): Promise<void> {
    if (!moving) return
    setBusy(true)
    try { await save(); const moved = await sbApi.move(note.path, moving.trim()); setMoving(null); onMoved(moved) } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  const setModeSaved = (m: Mode): void => { setMode(m); localStorage.setItem('sb.mode', m) }
  const exists = useMemo(() => {
    const names = new Set(linkTargets.map((t) => noteName(t.path).toLowerCase()))
    return (target: string): boolean => names.has(noteName(target).toLowerCase())
  }, [linkTargets])
  const statusLabel = { saved: 'Enregistré', dirty: 'Modifications…', saving: 'Enregistrement…', error: 'Erreur' }[status]
  const crumbs = note.path.split('/')

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs text-zinc-500">{crumbs.slice(0, -1).join(' / ') || 'Racine'}</div>
          <h2 className="truncate text-lg font-semibold text-zinc-50">{noteName(note.path)}</h2>
        </div>
        <span className={`text-xs ${status === 'error' ? 'text-red-400' : status === 'saved' ? 'text-zinc-500' : 'text-amber-400'}`} aria-live="polite">{statusLabel}</span>
        <div className="flex rounded-md border border-zinc-800 p-0.5" role="group" aria-label="Affichage">
          {([['edit', Pencil, 'Édition'], ['split', Columns2, 'Les deux'], ['preview', Eye, 'Aperçu']] as const).map(([m, Icon, label]) => (
            <button key={m} onClick={() => setModeSaved(m)} aria-pressed={mode === m} title={label}
              className={`rounded px-2 py-1 ${mode === m ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-500 hover:text-zinc-200'}`}><Icon size={14} /></button>
          ))}
        </div>
        <button className={btnGhost} onClick={toggleFavorite} title={note.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} aria-pressed={note.favorite}>
          <Star size={15} className={note.favorite ? 'fill-amber-400 text-amber-400' : ''} />
        </button>
        <button className={btnGhost} onClick={attach} title="Ajouter une pièce jointe (copiée dans 07_Ressources)"><Paperclip size={15} /></button>
        <button className={btnGhost} onClick={onHistory} title="Historique des modifications"><History size={15} /></button>
        <button className={btnGhost} onClick={() => setMoving(note.path.replace(/\.md$/i, ''))} title="Renommer ou déplacer"><MoveRight size={15} /></button>
        <button className={btnGhost} onClick={() => setDeleting(true)} title="Supprimer"><Trash2 size={15} /></button>
      </div>
      {error && (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <span>{error}</span>
          {status === 'error' && <button className="underline" onClick={() => { setError(null); onChanged() }}>Recharger la note</button>}
        </div>
      )}
      <div className={`mt-3 grid min-h-0 flex-1 gap-4 ${mode === 'split' ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {mode !== 'preview' && (
          <div className="relative flex min-h-0 flex-col">
            <div className="mb-2 flex flex-wrap gap-0.5">
              {TOOLS.map(({ action, icon: Icon, label }) => (
                <button key={action} onClick={() => format(action)} title={label} aria-label={label} className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100"><Icon size={14} /></button>
              ))}
              <button onClick={() => insertAtCaret('[[')} title="Lien vers une note ([[)" className="rounded px-1.5 text-xs font-medium text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100">[[ ]]</button>
            </div>
            <textarea
              ref={taRef}
              value={text}
              onChange={(e) => change(e.target.value, e.target.selectionStart)}
              onKeyDown={onKeyDown}
              onBlur={() => { window.setTimeout(() => setSuggest(null), 150); void save() }}
              spellCheck
              aria-label="Contenu de la note (Markdown)"
              className={`${inputCls} min-h-[300px] flex-1 resize-none font-mono text-[13px] leading-relaxed`}
            />
            {suggest && matches.length > 0 && (
              <div className="absolute bottom-2 left-2 right-2 z-10 max-h-56 overflow-y-auto rounded-md border border-zinc-700 bg-zinc-900 py-1 shadow-xl" role="listbox" aria-label="Notes à lier">
                {matches.map((m, i) => (
                  <button key={m.path} role="option" aria-selected={i === suggest.index} onMouseDown={(e) => { e.preventDefault(); pickLink(m.path) }}
                    className={`block w-full px-3 py-1.5 text-left text-sm ${i === suggest.index ? 'bg-indigo-500/20 text-zinc-50' : 'text-zinc-300 hover:bg-zinc-800'}`}>
                    {noteName(m.path)} <span className="text-xs text-zinc-500">{m.path.includes('/') ? m.path.slice(0, m.path.lastIndexOf('/')) : ''}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {mode !== 'edit' && (
          <div className="min-h-0 overflow-y-auto rounded-md border border-zinc-800/60 bg-zinc-950/40 p-4">
            <SbMarkdown source={text} onLink={onOpenLink} onTag={onTag} exists={exists} onEmbed={(n) => { sbApi.openAttachment(n).catch((e) => setError(errorMessage(e))) }} />
          </div>
        )}
      </div>

      {deleting && (
        <ConfirmDialog
          title="Supprimer la note"
          message={`Supprimer « ${noteName(note.path)} » ? Le fichier est retiré du disque, mais la suppression est journalisée et peut être annulée depuis l’historique du Second Brain.`}
          confirmLabel="Supprimer" danger busy={busy} error={error}
          onConfirm={doDelete} onCancel={() => setDeleting(false)}
        />
      )}
      {moving !== null && (
        <Modal title="Renommer ou déplacer" onClose={() => setMoving(null)}>
          <label className="block text-sm text-zinc-400">Nouveau chemin (dossier/nom, sans .md)
            <input className={`${inputCls} mt-1`} value={moving} onChange={(e) => setMoving(e.target.value)} autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') void doMove() }} />
          </label>
          <p className="mt-2 text-xs text-zinc-500">Si le nom change, les liens [[…]] des autres notes vers celle-ci sont mis à jour.</p>
          {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button className={btnGhost} onClick={() => setMoving(null)}>Annuler</button>
            <button className={btnPrimary} onClick={doMove} disabled={busy || !moving.trim()}>Déplacer</button>
          </div>
        </Modal>
      )}
    </div>
  )
}

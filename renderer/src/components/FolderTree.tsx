import { useState, type DragEvent, type ReactNode } from 'react'
import { Folder, FolderOpen, FolderPlus, Pencil, Trash2 } from 'lucide-react'
import { DOC_LIMITS, type FolderDTO } from '../../../shared/documents'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

export const DOC_DRAG_TYPE = 'application/x-suivi-doc'

interface Props {
  folders: FolderDTO[]
  selected: string | null
  /** Nombre de documents directement dans chaque dossier (clé null : sans dossier). */
  counts: Map<string | null, number>
  total: number
  onSelect: (id: string | null) => void
  onCreate: (parent: FolderDTO | null) => void
  onRename: (f: FolderDTO) => void
  onDelete: (f: FolderDTO) => void
  onDropDoc: (docId: string, folderId: string | null) => void
}

export default function FolderTree({ folders, selected, counts, total, onSelect, onCreate, onRename, onDelete, onDropDoc }: Props) {
  const [over, setOver] = useState<string | 'ROOT' | null>(null)
  const children = new Map<string | null, FolderDTO[]>()
  for (const f of folders) children.set(f.parentId, [...(children.get(f.parentId) ?? []), f])

  const dropProps = (id: string | null) => ({
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes(DOC_DRAG_TYPE)) { e.preventDefault(); setOver(id ?? 'ROOT') } },
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setOver(null)
      const docId = e.dataTransfer.getData(DOC_DRAG_TYPE)
      if (docId) onDropDoc(docId, id)
    }
  })

  const node = (f: FolderDTO, depth: number): ReactNode => {
    const kids = children.get(f.id) ?? []
    const active = selected === f.id
    return (
      <li key={f.id}>
        <div
          {...dropProps(f.id)}
          className={`group flex items-center gap-1 rounded-md pr-1 transition-colors ${active ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'} ${over === f.id ? 'ring-1 ring-indigo-500' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
        >
          <button onClick={() => onSelect(f.id)} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm">
            {active ? <FolderOpen size={15} className="shrink-0" /> : <Folder size={15} className="shrink-0" />}
            <span className="truncate">{f.name}</span>
            <span className="ml-auto text-xs text-zinc-600">{counts.get(f.id) ?? 0}</span>
          </button>
          <span className="flex opacity-0 transition-opacity group-hover:opacity-100">
            <button onClick={() => onCreate(f)} aria-label={`Créer un sous-dossier dans ${f.name}`} title="Nouveau sous-dossier" className="rounded p-1 hover:bg-zinc-700"><FolderPlus size={13} /></button>
            <button onClick={() => onRename(f)} aria-label={`Renommer ${f.name}`} title="Renommer" className="rounded p-1 hover:bg-zinc-700"><Pencil size={13} /></button>
            <button onClick={() => onDelete(f)} aria-label={`Supprimer ${f.name}`} title="Supprimer le dossier" className="rounded p-1 hover:bg-zinc-700 hover:text-red-400"><Trash2 size={13} /></button>
          </span>
        </div>
        {kids.length > 0 && <ul>{kids.map((k) => node(k, depth + 1))}</ul>}
      </li>
    )
  }

  return (
    <nav aria-label="Dossiers" className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2">
      <div {...dropProps(null)} className={`rounded-md ${over === 'ROOT' ? 'ring-1 ring-indigo-500' : ''}`}>
        <button onClick={() => onSelect(null)} title="Déposer ici un document pour le sortir de son dossier"
          className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${selected === null ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'}`}>
          <Folder size={15} /> Tous les documents <span className="ml-auto text-xs text-zinc-600">{total}</span>
        </button>
      </div>
      <ul className="mt-1">{(children.get(null) ?? []).map((f) => node(f, 0))}</ul>
      {folders.length === 0 && <p className="px-2 py-3 text-xs text-zinc-600">Aucun dossier. Crée-en un pour organiser tes documents, puis glisse-y des documents.</p>}
    </nav>
  )
}

interface DialogProps { title: string; initial?: string; confirmLabel: string; onSubmit: (name: string) => Promise<void>; onClose: () => void }

export function FolderDialog({ title, initial = '', confirmLabel, onSubmit, onClose }: DialogProps) {
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function go(): Promise<void> {
    if (!name.trim()) { setError('Donne un nom au dossier.'); return }
    setBusy(true)
    setError(null)
    try {
      await onSubmit(name.trim())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inattendue.')
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose} width="max-w-sm">
      <div className="space-y-4">
        <input className={inputCls} value={name} maxLength={DOC_LIMITS.folderName} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void go() }} placeholder="Nom du dossier" autoFocus />
        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className={btnGhost} onClick={onClose} disabled={busy}>Annuler</button>
          <button className={btnPrimary} onClick={() => void go()} disabled={busy}>{busy ? '…' : confirmLabel}</button>
        </div>
      </div>
    </Modal>
  )
}

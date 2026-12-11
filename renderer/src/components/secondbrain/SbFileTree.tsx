import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, File, FilePlus, FileText, Folder, FolderOpen, FolderPlus, Star, Trash2 } from 'lucide-react'
import type { SbTreeNode } from '../../../../shared/secondbrain'

interface Props {
  nodes: SbTreeNode[]
  selected: string | null
  onOpen: (path: string) => void
  onOpenFile: (path: string) => void
  onNewNote: (folder: string) => void
  onNewFolder: (parent: string) => void
  onRemoveFolder: (path: string) => void
  /** Glisser-déposer d'une note sur un dossier : déplacement. */
  onDropNote: (notePath: string, folder: string) => void
}

const DRAG_TYPE = 'application/x-sb-note'

function Row({ node, depth, p, open, toggle }: { node: SbTreeNode; depth: number; p: Props; open: Set<string>; toggle: (path: string) => void }) {
  const [over, setOver] = useState(false)
  const pad = { paddingLeft: `${depth * 12 + 6}px` }
  if (node.kind === 'folder') {
    const isOpen = open.has(node.path)
    return (
      <div>
        <div
          className={`group flex items-center gap-1 rounded py-1 pr-1 text-sm text-zinc-300 hover:bg-zinc-800/60 ${over ? 'bg-indigo-500/15 ring-1 ring-indigo-500/50' : ''}`}
          style={pad}
          onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); setOver(true) } }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { setOver(false); const n = e.dataTransfer.getData(DRAG_TYPE); if (n) { e.preventDefault(); p.onDropNote(n, node.path) } }}
        >
          <button className="flex min-w-0 flex-1 items-center gap-1 text-left" onClick={() => toggle(node.path)} aria-expanded={isOpen}>
            {isOpen ? <ChevronDown size={14} className="shrink-0 text-zinc-500" /> : <ChevronRight size={14} className="shrink-0 text-zinc-500" />}
            {isOpen ? <FolderOpen size={14} className="shrink-0 text-amber-400/80" /> : <Folder size={14} className="shrink-0 text-amber-400/80" />}
            <span className="truncate">{node.name}</span>
          </button>
          <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
            <button title="Nouvelle note ici" aria-label={`Nouvelle note dans ${node.name}`} onClick={() => p.onNewNote(node.path)} className="rounded p-0.5 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100"><FilePlus size={13} /></button>
            <button title="Nouveau sous-dossier" aria-label={`Nouveau sous-dossier dans ${node.name}`} onClick={() => p.onNewFolder(node.path)} className="rounded p-0.5 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100"><FolderPlus size={13} /></button>
            {(node.children?.length ?? 0) === 0 && (
              <button title="Supprimer ce dossier vide" aria-label={`Supprimer le dossier ${node.name}`} onClick={() => p.onRemoveFolder(node.path)} className="rounded p-0.5 text-zinc-500 hover:bg-zinc-700 hover:text-red-400"><Trash2 size={13} /></button>
            )}
          </span>
        </div>
        {isOpen && node.children?.map((c) => <Row key={c.path} node={c} depth={depth + 1} p={p} open={open} toggle={toggle} />)}
      </div>
    )
  }
  const active = p.selected === node.path
  return (
    <button
      draggable={node.kind === 'note'}
      onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, node.path); e.dataTransfer.effectAllowed = 'move' }}
      onClick={() => (node.kind === 'note' ? p.onOpen(node.path) : p.onOpenFile(node.path))}
      className={`flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-sm ${active ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'}`}
      style={{ paddingLeft: `${depth * 12 + 24}px` }}
      title={node.path}
    >
      {node.kind === 'note' ? <FileText size={13} className="shrink-0 text-zinc-500" /> : <File size={13} className="shrink-0 text-zinc-600" />}
      <span className="truncate">{node.kind === 'note' ? node.name : node.name}</span>
      {node.favorite && <Star size={11} className="ml-auto shrink-0 fill-amber-400 text-amber-400" />}
    </button>
  )
}

export default function SbFileTree(p: Props) {
  // Dossiers ouverts : mémorisés pendant la session.
  const [open, setOpen] = useState<Set<string>>(() => new Set(JSON.parse(sessionStorage.getItem('sb.open') ?? '[]') as string[]))
  const toggle = (path: string): void => {
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(path)) n.delete(path)
      else n.add(path)
      sessionStorage.setItem('sb.open', JSON.stringify([...n]))
      return n
    })
  }
  // Le dossier de la note ouverte est déplié (et reste déplié ensuite).
  useEffect(() => {
    if (!p.selected) return
    const parts = p.selected.split('/')
    const parents = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'))
    setOpen((s) => {
      if (parents.every((f) => s.has(f))) return s
      const n = new Set([...s, ...parents])
      sessionStorage.setItem('sb.open', JSON.stringify([...n]))
      return n
    })
  }, [p.selected])
  return (
    <div
      className="space-y-0.5"
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault() }}
    >
      {p.nodes.map((n) => <Row key={n.path} node={n} depth={0} p={p} open={open} toggle={toggle} />)}
    </div>
  )
}

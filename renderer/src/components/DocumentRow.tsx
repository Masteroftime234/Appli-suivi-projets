import { AlertTriangle, ExternalLink, FolderOpen, Pencil, Star, Trash2 } from 'lucide-react'
import { DOC_TYPE_LABELS, formatBytes, type DocumentDTO } from '../../../shared/documents'
import { formatDate } from '../lib/format'
import { DOC_TYPE_STYLE, KIND_ICON, KIND_TINT } from '../lib/docUi'
import { DOC_DRAG_TYPE } from './FolderTree'

interface Props {
  doc: DocumentDTO
  showProject: boolean
  folderPath: string | null
  snippet: string | null
  onPrimary: (d: DocumentDTO) => void
  onEdit: (d: DocumentDTO) => void
  onDelete: (d: DocumentDTO) => void
  onFavorite: (d: DocumentDTO) => void
  onOpen: (d: DocumentDTO) => void
  onReveal: (d: DocumentDTO) => void
}

export default function DocumentRow({ doc: d, showProject, folderPath, snippet, onPrimary, onEdit, onDelete, onFavorite, onOpen, onReveal }: Props) {
  const Icon = KIND_ICON[d.kind]
  const detail =
    snippet ?? (d.kind === 'NOTE' ? d.excerpt : d.kind === 'LINK' ? d.url : `${d.originalName} · ${formatBytes(d.sizeBytes)}`)
  const action = 'rounded p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-100'

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData(DOC_DRAG_TYPE, d.id); e.dataTransfer.effectAllowed = 'move' }}
      onClick={() => onPrimary(d)}
      onKeyDown={(e) => { if (e.key === 'Enter') onPrimary(d) }}
      className="group flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3 transition-colors hover:border-zinc-700 hover:bg-zinc-900 focus:border-indigo-500 focus:outline-none"
    >
      <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${KIND_TINT[d.kind]}`}><Icon size={17} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-medium text-zinc-100">{d.title}</span>
          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs ring-1 ring-inset ${DOC_TYPE_STYLE[d.docType]}`}>{DOC_TYPE_LABELS[d.docType]}</span>
          {d.fileMissing && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-400 ring-1 ring-inset ring-red-500/30" title="Le fichier n’est plus dans le dossier de l’application">
              <AlertTriangle size={11} /> Fichier introuvable
            </span>
          )}
        </div>
        {detail && <p className="mt-1 line-clamp-2 break-all text-xs text-zinc-500">{detail}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
          {d.category && <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.category.color }} />{d.category.name}</span>}
          {showProject && <span>{d.project ? d.project.name : 'Général'}</span>}
          {folderPath && <span className="inline-flex items-center gap-1"><FolderOpen size={11} />{folderPath}</span>}
          <span>Modifié le {formatDate(d.updatedAt)}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center">
        <button className={`${action} ${d.favorite ? '!text-amber-400' : ''}`} onClick={(e) => { e.stopPropagation(); onFavorite(d) }}
          aria-label={d.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} title={d.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}>
          <Star size={16} fill={d.favorite ? 'currentColor' : 'none'} />
        </button>
        <span className="flex opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {d.kind === 'LINK' && <button className={action} onClick={(e) => { e.stopPropagation(); onOpen(d) }} aria-label="Ouvrir le lien" title="Ouvrir dans le navigateur"><ExternalLink size={15} /></button>}
          {d.kind === 'FILE' && (
            <>
              {d.openable && <button className={action} onClick={(e) => { e.stopPropagation(); onOpen(d) }} aria-label="Ouvrir le fichier" title="Ouvrir avec l’application par défaut"><ExternalLink size={15} /></button>}
              <button className={action} onClick={(e) => { e.stopPropagation(); onReveal(d) }} aria-label="Afficher dans le dossier" title="Afficher dans le dossier"><FolderOpen size={15} /></button>
            </>
          )}
          <button className={action} onClick={(e) => { e.stopPropagation(); onEdit(d) }} aria-label="Modifier" title={d.kind === 'NOTE' ? 'Modifier la note' : 'Modifier les informations'}><Pencil size={15} /></button>
          <button className={`${action} hover:!text-red-400`} onClick={(e) => { e.stopPropagation(); onDelete(d) }} aria-label="Supprimer" title="Supprimer"><Trash2 size={15} /></button>
        </span>
      </div>
    </div>
  )
}

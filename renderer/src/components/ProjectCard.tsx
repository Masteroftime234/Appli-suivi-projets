import { RotateCcw } from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import { formatDate } from '../lib/format'
import { btnGhost } from './ui/styles'
import { CategoryChip, PriorityBadge, StatusBadge } from './Badges'
import ProgressBar from './ProgressBar'
import ProjectAvatar from './ProjectAvatar'

interface Props { project: ProjectDTO; onOpen: (id: string) => void; onRestore: (id: string) => void }

export default function ProjectCard({ project: p, onOpen, onRestore }: Props) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(p.id)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(p.id) }}
      className="group flex cursor-pointer flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 transition-colors hover:border-zinc-700 hover:bg-zinc-900 focus:border-indigo-500 focus:outline-none"
    >
      <div className="flex items-start gap-3">
        <ProjectAvatar project={p} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-zinc-100">{p.name}</h3>
          <div className="mt-0.5 h-4">{p.category && <CategoryChip category={p.category} />}</div>
        </div>
      </div>
      <p className="line-clamp-2 min-h-[2.5rem] text-sm text-zinc-500">{p.description || 'Aucune description.'}</p>
      <div className="flex flex-wrap gap-1.5">
        <StatusBadge status={p.status} />
        <PriorityBadge priority={p.priority} />
      </div>
      <div>
        <div className="mb-1.5 flex justify-between text-xs text-zinc-500">
          <span>{p.taskCount === 0 ? 'Aucune tâche' : `${p.doneCount}/${p.taskCount} tâches terminées`}</span>
          <span>{p.progress} %</span>
        </div>
        <ProgressBar value={p.progress} />
      </div>
      <div className="flex items-center justify-between border-t border-zinc-800 pt-3 text-xs text-zinc-500">
        <span>Modifié le {formatDate(p.updatedAt)}</span>
        {p.archived && (
          <button
            className={`${btnGhost} !px-2.5 !py-1 text-xs`}
            onClick={(e) => { e.stopPropagation(); onRestore(p.id) }}
          >
            <RotateCcw size={13} /> Restaurer
          </button>
        )}
      </div>
    </div>
  )
}

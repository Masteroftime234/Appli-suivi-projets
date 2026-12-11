import { PRIORITY_LABELS, STATUS_LABELS, type CategoryRef, type ProjectPriority, type ProjectStatus } from '../../../shared/projects'
import { PRIORITY_STYLE, STATUS_STYLE } from '../lib/projectUi'

const base = 'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ring-1 ring-inset'

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return <span className={`${base} ${STATUS_STYLE[status]}`}>{STATUS_LABELS[status]}</span>
}

export function PriorityBadge({ priority }: { priority: ProjectPriority }) {
  return <span className={`${base} ${PRIORITY_STYLE[priority]}`}>Priorité {PRIORITY_LABELS[priority].toLowerCase()}</span>
}

export function CategoryChip({ category }: { category: CategoryRef }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: category.color }} />
      {category.name}
    </span>
  )
}

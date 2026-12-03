import type { ProjectDTO, ProjectInput, ProjectPriority, ProjectStatus } from '../../../shared/projects'

export const STATUS_STYLE: Record<ProjectStatus, string> = {
  ACTIVE: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/20',
  ON_HOLD: 'bg-amber-500/10 text-amber-400 ring-amber-500/20',
  COMPLETED: 'bg-indigo-500/10 text-indigo-300 ring-indigo-500/20'
}

export const PRIORITY_STYLE: Record<ProjectPriority, string> = {
  LOW: 'bg-zinc-500/10 text-zinc-400 ring-zinc-500/20',
  NORMAL: 'bg-sky-500/10 text-sky-400 ring-sky-500/20',
  HIGH: 'bg-rose-500/10 text-rose-400 ring-rose-500/20'
}

export const PALETTE = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#8b5cf6', '#64748b']

export const ICONS = ['📁', '🚀', '💡', '🛠️', '🎮', '🌐', '📱', '🤖', '📊', '🧪', '🎨', '📚', '🔒', '⚡', '🧩', '🏗️']

export function toInput(p: ProjectDTO): ProjectInput {
  return {
    name: p.name,
    description: p.description,
    status: p.status,
    priority: p.priority,
    icon: p.icon,
    color: p.color,
    image: p.image,
    categoryId: p.categoryId
  }
}

import type { ProjectDTO, ProjectStatus } from '../../../shared/projects'

export interface ProjectFilters {
  search: string
  status: 'ALL' | ProjectStatus
  category: 'ALL' | 'NONE' | string
  archived: boolean
}

export const DEFAULT_FILTERS: ProjectFilters = { search: '', status: 'ALL', category: 'ALL', archived: false }

const normalize = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function applyFilters(projects: ProjectDTO[], f: ProjectFilters): ProjectDTO[] {
  const q = normalize(f.search.trim())
  return projects.filter((p) => {
    if (p.archived !== f.archived) return false
    if (f.status !== 'ALL' && p.status !== f.status) return false
    if (f.category === 'NONE' && p.categoryId !== null) return false
    if (f.category !== 'ALL' && f.category !== 'NONE' && p.categoryId !== f.category) return false
    if (q === '') return true
    return normalize(`${p.name} ${p.description} ${p.category?.name ?? ''}`).includes(q)
  })
}

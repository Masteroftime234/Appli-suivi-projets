import type { Prisma } from '@prisma/client'
import { IPC } from '../../shared/ipc'
import type { ProjectDTO, ProjectPriority, ProjectStatus } from '../../shared/projects'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { handle } from './handle'
import { computeProgress } from '../../shared/tasks'
import { bool, entityId, projectContextInput, projectInput } from './validate'

const include = { category: true, tasks: { select: { status: true } } } satisfies Prisma.ProjectInclude
type Row = Prisma.ProjectGetPayload<{ include: typeof include }>

function toDto(p: Row): ProjectDTO {
  const taskCount = p.tasks.length
  const doneCount = p.tasks.filter((t) => t.status === 'DONE').length
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    status: p.status as ProjectStatus,
    priority: p.priority as ProjectPriority,
    icon: p.icon,
    color: p.color,
    image: p.image,
    archived: p.archivedAt !== null,
    archivedAt: p.archivedAt ? p.archivedAt.toISOString() : null,
    categoryId: p.categoryId,
    category: p.category ? { id: p.category.id, name: p.category.name, color: p.category.color } : null,
    taskCount,
    doneCount,
    progress: computeProgress(doneCount, taskCount),
    currentGoal: p.currentGoal,
    knownIssues: p.knownIssues,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString()
  }
}

async function assertCategoryExists(categoryId: string | null): Promise<void> {
  if (categoryId === null) return
  const found = await getPrisma().category.findUnique({ where: { id: categoryId } })
  if (!found) throw new AppError('VALIDATION', 'Catégorie introuvable.')
}

export function registerProjectHandlers(): void {
  handle<ProjectDTO[]>(IPC.projects.list, async () => {
    const rows = await getPrisma().project.findMany({ include, orderBy: { updatedAt: 'desc' } })
    return rows.map(toDto)
  })

  handle<ProjectDTO>(IPC.projects.get, async (id) => {
    const row = await getPrisma().project.findUnique({ where: { id: entityId(id) }, include })
    if (!row) throw new AppError('NOT_FOUND', 'Projet introuvable.')
    return toDto(row)
  })

  handle<ProjectDTO>(IPC.projects.create, async (raw) => {
    const input = projectInput(raw)
    await assertCategoryExists(input.categoryId)
    return toDto(await getPrisma().project.create({ data: input, include }))
  })

  handle<ProjectDTO>(IPC.projects.update, async (id, raw) => {
    const input = projectInput(raw)
    await assertCategoryExists(input.categoryId)
    return toDto(await getPrisma().project.update({ where: { id: entityId(id) }, data: input, include }))
  })

  handle<null>(IPC.projects.remove, async (id) => {
    await getPrisma().project.delete({ where: { id: entityId(id) } })
    return null
  })

  handle<ProjectDTO>(IPC.projects.setArchived, async (id, archived) => {
    const flag = bool(archived, 'L’état d’archivage')
    return toDto(
      await getPrisma().project.update({
        where: { id: entityId(id) },
        data: { archivedAt: flag ? new Date() : null },
        include
      })
    )
  })

  // Objectif actuel et problèmes connus : enregistrés à part, sans toucher aux autres champs du projet.
  handle<ProjectDTO>(IPC.projects.setContext, async (id, raw) => {
    const input = projectContextInput(raw)
    return toDto(await getPrisma().project.update({ where: { id: entityId(id) }, data: input, include }))
  })
}

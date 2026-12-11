import type { Prisma } from '@prisma/client'
import { IPC } from '../../shared/ipc'
import { resolveCompletedAt, type TaskDTO, type TaskPriority, type TaskStatus } from '../../shared/tasks'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { handle } from './handle'
import { entityId, taskInput, taskStatus } from './validate'

export const taskInclude = {
  project: { select: { id: true, name: true, color: true, icon: true, archivedAt: true } }
} satisfies Prisma.TaskInclude
const include = taskInclude
type Row = Prisma.TaskGetPayload<{ include: typeof taskInclude }>

export function toTaskDto(t: Row): TaskDTO {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    notes: t.notes,
    status: t.status as TaskStatus,
    priority: t.priority as TaskPriority,
    dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
    completedAt: t.completedAt ? t.completedAt.toISOString() : null,
    projectId: t.projectId,
    project: {
      id: t.project.id,
      name: t.project.name,
      color: t.project.color,
      icon: t.project.icon,
      archived: t.project.archivedAt !== null
    },
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString()
  }
}

const toDate = (d: string | null): Date | null => (d === null ? null : new Date(`${d}T00:00:00.000Z`))

async function assertProjectExists(projectId: string): Promise<void> {
  const found = await getPrisma().project.findUnique({ where: { id: projectId }, select: { id: true } })
  if (!found) throw new AppError('VALIDATION', 'Projet introuvable.')
}

export function registerTaskHandlers(): void {
  // projectId absent ou null : toutes les tâches ; sinon uniquement celles du projet.
  handle<TaskDTO[]>(IPC.tasks.list, async (projectId) => {
    const where: Prisma.TaskWhereInput = projectId === undefined || projectId === null ? {} : { projectId: entityId(projectId) }
    const rows = await getPrisma().task.findMany({ where, include, orderBy: { createdAt: 'desc' } })
    return rows.map(toTaskDto)
  })

  handle<TaskDTO>(IPC.tasks.create, async (raw) => {
    const input = taskInput(raw)
    await assertProjectExists(input.projectId)
    const row = await getPrisma().task.create({
      data: {
        title: input.title,
        description: input.description,
        notes: input.notes,
        status: input.status,
        priority: input.priority,
        dueDate: toDate(input.dueDate),
        completedAt: resolveCompletedAt(input.status, null, new Date()),
        projectId: input.projectId
      },
      include
    })
    return toTaskDto(row)
  })

  handle<TaskDTO>(IPC.tasks.update, async (id, raw) => {
    const taskId = entityId(id)
    const input = taskInput(raw)
    await assertProjectExists(input.projectId)
    const db = getPrisma()
    const existing = await db.task.findUnique({ where: { id: taskId }, select: { completedAt: true } })
    if (!existing) throw new AppError('NOT_FOUND', 'Tâche introuvable.')
    const row = await db.task.update({
      where: { id: taskId },
      data: {
        title: input.title,
        description: input.description,
        notes: input.notes,
        status: input.status,
        priority: input.priority,
        dueDate: toDate(input.dueDate),
        completedAt: resolveCompletedAt(input.status, existing.completedAt, new Date()),
        projectId: input.projectId
      },
      include
    })
    return toTaskDto(row)
  })

  handle<TaskDTO>(IPC.tasks.setStatus, async (id, rawStatus) => {
    const taskId = entityId(id)
    const status = taskStatus(rawStatus)
    const db = getPrisma()
    const existing = await db.task.findUnique({ where: { id: taskId }, select: { completedAt: true } })
    if (!existing) throw new AppError('NOT_FOUND', 'Tâche introuvable.')
    const row = await db.task.update({
      where: { id: taskId },
      data: { status, completedAt: resolveCompletedAt(status, existing.completedAt, new Date()) },
      include
    })
    return toTaskDto(row)
  })

  handle<null>(IPC.tasks.remove, async (id) => {
    await getPrisma().task.delete({ where: { id: entityId(id) } })
    return null
  })
}

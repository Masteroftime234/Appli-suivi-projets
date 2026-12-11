import type { Prisma } from '@prisma/client'
import { IPC } from '../../shared/ipc'
import type { AiTool, SessionDTO } from '../../shared/sessions'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { handle } from './handle'
import { entityId, sessionFilter, sessionInput } from './validate'

const include = { project: { select: { id: true, name: true, color: true, icon: true } } } satisfies Prisma.SessionInclude
type Row = Prisma.SessionGetPayload<{ include: typeof include }>

function toDto(s: Row): SessionDTO {
  return {
    id: s.id,
    tool: s.tool as AiTool,
    title: s.title,
    url: s.url,
    summary: s.summary,
    changes: s.changes,
    nextSteps: s.nextSteps,
    occurredAt: s.occurredAt.toISOString().slice(0, 10),
    projectId: s.projectId,
    project: s.project ? { id: s.project.id, name: s.project.name, color: s.project.color, icon: s.project.icon } : null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString()
  }
}

async function assertProjectExists(projectId: string | null): Promise<void> {
  if (projectId === null) return
  const found = await getPrisma().project.findUnique({ where: { id: projectId }, select: { id: true } })
  if (!found) throw new AppError('VALIDATION', 'Projet introuvable.')
}

export function registerSessionHandlers(): void {
  handle<SessionDTO[]>(IPC.sessions.list, async (rawFilter) => {
    const filter = sessionFilter(rawFilter)
    const where: Prisma.SessionWhereInput = {}
    if (filter.tool) where.tool = filter.tool
    if (filter.projectId) where.projectId = filter.projectId
    const rows = await getPrisma().session.findMany({
      where,
      include,
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }]
    })
    return rows.map(toDto)
  })

  handle<SessionDTO>(IPC.sessions.create, async (raw) => {
    const input = sessionInput(raw)
    await assertProjectExists(input.projectId)
    const row = await getPrisma().session.create({
      data: { ...input, occurredAt: new Date(`${input.occurredAt}T00:00:00.000Z`) },
      include
    })
    return toDto(row)
  })

  handle<SessionDTO>(IPC.sessions.update, async (id, raw) => {
    const input = sessionInput(raw)
    await assertProjectExists(input.projectId)
    const row = await getPrisma().session.update({
      where: { id: entityId(id) },
      data: { ...input, occurredAt: new Date(`${input.occurredAt}T00:00:00.000Z`) },
      include
    })
    return toDto(row)
  })

  handle<null>(IPC.sessions.remove, async (id) => {
    await getPrisma().session.delete({ where: { id: entityId(id) } })
    return null
  })
}

import type { Prisma } from '@prisma/client'
import { IPC } from '../../shared/ipc'
import { shouldRearmReminder, type EventDTO } from '../../shared/calendar'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { handle } from './handle'
import { entityId, eventInput } from './validate'

export const eventInclude = {
  project: { select: { id: true, name: true, color: true, icon: true } },
  category: { select: { id: true, name: true, color: true } }
} satisfies Prisma.CalendarEventInclude
const include = eventInclude
type Row = Prisma.CalendarEventGetPayload<{ include: typeof include }>

const day = (d: Date): string => d.toISOString().slice(0, 10)

// Journée entière : on renvoie la DATE stockée (minuit UTC), jamais une heure convertie.
// Avec heure : on renvoie l'instant ; c'est l'interface qui l'affiche dans le fuseau de l'ordinateur.
export function toEventDto(e: Row): EventDTO {
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    allDay: e.allDay,
    start: e.allDay ? day(e.startsAt) : e.startsAt.toISOString(),
    end: e.endsAt ? (e.allDay ? day(e.endsAt) : e.endsAt.toISOString()) : null,
    projectId: e.projectId,
    project: e.project,
    categoryId: e.categoryId,
    category: e.category,
    reminderMinutes: e.reminderMinutes,
    remindedAt: e.remindedAt ? e.remindedAt.toISOString() : null,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString()
  }
}

const toDate = (value: string, allDay: boolean): Date => new Date(allDay ? `${value}T00:00:00.000Z` : value)

async function assertRefs(projectId: string | null, categoryId: string | null): Promise<void> {
  const db = getPrisma()
  if (projectId && !(await db.project.findUnique({ where: { id: projectId }, select: { id: true } }))) throw new AppError('VALIDATION', 'Projet introuvable.')
  if (categoryId && !(await db.category.findUnique({ where: { id: categoryId }, select: { id: true } }))) throw new AppError('VALIDATION', 'Catégorie introuvable.')
}

export function registerEventHandlers(): void {
  handle<EventDTO[]>(IPC.events.list, async () => {
    const rows = await getPrisma().calendarEvent.findMany({ include, orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }] })
    return rows.map(toEventDto)
  })

  handle<EventDTO>(IPC.events.create, async (raw) => {
    const input = eventInput(raw)
    await assertRefs(input.projectId, input.categoryId)
    const row = await getPrisma().calendarEvent.create({
      data: {
        title: input.title, description: input.description, allDay: input.allDay,
        startsAt: toDate(input.start, input.allDay), endsAt: input.end ? toDate(input.end, input.allDay) : null,
        projectId: input.projectId, categoryId: input.categoryId, reminderMinutes: input.reminderMinutes
      },
      include
    })
    return toEventDto(row)
  })

  handle<EventDTO>(IPC.events.update, async (id, raw) => {
    const eventId = entityId(id)
    const input = eventInput(raw)
    await assertRefs(input.projectId, input.categoryId)
    const db = getPrisma()
    const existing = await db.calendarEvent.findUnique({ where: { id: eventId } })
    if (!existing) throw new AppError('NOT_FOUND', 'Événement introuvable.')
    const startsAt = toDate(input.start, input.allDay)
    const rearm = shouldRearmReminder(
      { allDay: existing.allDay, startMs: existing.startsAt.getTime(), reminderMinutes: existing.reminderMinutes },
      { allDay: input.allDay, startMs: startsAt.getTime(), reminderMinutes: input.reminderMinutes }
    )
    const row = await db.calendarEvent.update({
      where: { id: eventId },
      data: {
        title: input.title, description: input.description, allDay: input.allDay,
        startsAt, endsAt: input.end ? toDate(input.end, input.allDay) : null,
        projectId: input.projectId, categoryId: input.categoryId, reminderMinutes: input.reminderMinutes,
        remindedAt: rearm ? null : existing.remindedAt
      },
      include
    })
    return toEventDto(row)
  })

  handle<null>(IPC.events.remove, async (id) => {
    await getPrisma().calendarEvent.delete({ where: { id: entityId(id) } })
    return null
  })
}

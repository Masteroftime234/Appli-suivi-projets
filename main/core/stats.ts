// Calcul des statistiques à partir des données réelles de la base.
// Ne dépend pas d'Electron : reçoit le client Prisma, ce qui permet de le tester sur une vraie base SQLite temporaire.
//
// Optimisation : on utilise des agrégats (count / groupBy) exécutés par SQLite, et on ne lit que les colonnes
// nécessaires (dates) pour les graphiques. Aucune ligne complète n'est chargée, sauf pour les petites listes affichées.

import type { PrismaClient } from '@prisma/client'
import { upcomingAgenda } from '../../shared/calendar'
import type { ProjectStatus } from '../../shared/projects'
import type { AiTool } from '../../shared/sessions'
import {
  buildBuckets, countByBucket, cumulativeByBucket, localYmd, periodStartYmd,
  type ActivityItem, type ProjectProgressStat, type StatsPeriod, type StatsResult
} from '../../shared/stats'
import { computeProgress } from '../../shared/tasks'
import { eventInclude, toEventDto } from '../ipc/events'
import { taskInclude, toTaskDto } from '../ipc/tasks'

const DAY = 86_400_000
const UPCOMING_DAYS = 14

/** Minuit local du jour AAAA-MM-JJ (début de période pour les dates avec heure). */
const localMidnight = (ymd: string): Date => new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)))
/** Minuit UTC du jour AAAA-MM-JJ (format de stockage des dates sans heure : dates limites, dates de session). */
const utcDate = (ymd: string): Date => new Date(`${ymd}T00:00:00.000Z`)

export async function computeStats(db: PrismaClient, period: StatsPeriod, now: Date = new Date()): Promise<StatsResult> {
  const t0 = Date.now()
  const today = localYmd(now)
  const since = periodStartYmd(period, today)
  const sinceInstant = since ? localMidnight(since) : undefined
  const sinceDate = since ? utcDate(since) : undefined
  const instantFilter = sinceInstant ? { gte: sinceInstant } : undefined
  // Les projets archivés (et leurs tâches) sont exclus des statistiques ; leur nombre est indiqué à part.
  const live = { archivedAt: null }
  const liveTask = { project: { archivedAt: null } }

  const [
    projectGroups, archived, taskGroups, overdue, sessionGroups, documentGroups,
    projectDates, completedDates, tasksCreated, sessionRows, documentsCreated,
    liveProjects, taskByProject, firstTask, firstSession
  ] = await Promise.all([
    db.project.groupBy({ by: ['status'], where: live, _count: { _all: true } }),
    db.project.count({ where: { archivedAt: { not: null } } }),
    db.task.groupBy({ by: ['status'], where: liveTask, _count: { _all: true } }),
    db.task.count({ where: { ...liveTask, status: { not: 'DONE' }, dueDate: { lt: utcDate(today) } } }),
    db.session.groupBy({ by: ['tool'], _count: { _all: true } }),
    db.document.groupBy({ by: ['kind'], _count: { _all: true } }),
    db.project.findMany({ where: live, select: { createdAt: true } }),
    db.task.findMany({ where: { ...liveTask, status: 'DONE', completedAt: instantFilter ?? { not: null } }, select: { completedAt: true } }),
    db.task.count({ where: { ...liveTask, createdAt: instantFilter } }),
    db.session.findMany({ where: { occurredAt: sinceDate ? { gte: sinceDate } : undefined }, select: { tool: true, occurredAt: true } }),
    db.document.count({ where: { createdAt: instantFilter } }),
    db.project.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true, color: true, icon: true, status: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' }
    }),
    db.task.groupBy({ by: ['projectId', 'status'], where: liveTask, _count: { _all: true } }),
    db.task.findFirst({ where: { ...liveTask, completedAt: { not: null } }, orderBy: { completedAt: 'asc' }, select: { completedAt: true } }),
    db.session.findFirst({ orderBy: { occurredAt: 'asc' }, select: { occurredAt: true } })
  ])

  // ── Totaux ──
  const byStatus = (s: string): number => projectGroups.find((g) => g.status === s)?._count._all ?? 0
  const taskStatus = (s: string): number => taskGroups.find((g) => g.status === s)?._count._all ?? 0
  const tool = (t: AiTool): number => sessionGroups.find((g) => g.tool === t)?._count._all ?? 0
  const kind = (k: string): number => documentGroups.find((g) => g.kind === k)?._count._all ?? 0
  const projects = projectGroups.reduce((n, g) => n + g._count._all, 0)
  const tasks = taskGroups.reduce((n, g) => n + g._count._all, 0)
  const tasksDone = taskStatus('DONE')
  const documents = documentGroups.reduce((n, g) => n + g._count._all, 0)

  // ── Graphiques ──
  const projectDays = projectDates.map((p) => localYmd(p.createdAt))
  const candidates = [
    ...projectDays,
    firstTask?.completedAt ? localYmd(firstTask.completedAt) : null,
    firstSession ? firstSession.occurredAt.toISOString().slice(0, 10) : null
  ].filter((d): d is string => d !== null)
  const earliest = candidates.length > 0 ? candidates.reduce((a, b) => (a < b ? a : b)) : null
  const { unit, buckets } = buildBuckets(period, today, earliest)
  const completedDays = completedDates.map((t) => localYmd(t.completedAt as Date))
  const sessionDays = (t: AiTool): string[] => sessionRows.filter((s) => s.tool === t).map((s) => s.occurredAt.toISOString().slice(0, 10))
  const inSince = (d: string): boolean => since === null || d >= since

  // ── Progression de chaque projet (non archivé) ──
  const counts = new Map<string, { total: number; done: number }>()
  for (const g of taskByProject) {
    const c = counts.get(g.projectId) ?? { total: 0, done: 0 }
    c.total += g._count._all
    if (g.status === 'DONE') c.done += g._count._all
    counts.set(g.projectId, c)
  }
  const progress: ProjectProgressStat[] = liveProjects.map((p) => {
    const c = counts.get(p.id) ?? { total: 0, done: 0 }
    return {
      id: p.id, name: p.name, color: p.color, icon: p.icon, status: p.status as ProjectStatus,
      taskCount: c.total, doneCount: c.done, progress: computeProgress(c.done, c.total)
    }
  })

  // ── Activité récente, dernières sessions, échéances ──
  const [activity, recentSessions, upcoming] = await Promise.all([
    recentActivity(db, sinceInstant),
    db.session.findMany({
      where: { occurredAt: sinceDate ? { gte: sinceDate } : undefined },
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
      take: 6,
      select: { id: true, tool: true, title: true, occurredAt: true, url: true, projectId: true, project: { select: { name: true } } }
    }),
    upcomingItems(db, now, today)
  ])

  return {
    period,
    today,
    since,
    totals: {
      projects,
      projectsActive: byStatus('ACTIVE'),
      projectsCompleted: byStatus('COMPLETED'),
      projectsOnHold: byStatus('ON_HOLD'),
      projectsArchived: archived,
      tasks,
      tasksDone,
      tasksRemaining: tasks - tasksDone,
      tasksOverdue: overdue,
      sessionsClaude: tool('CLAUDE'),
      sessionsChatgpt: tool('CHATGPT'),
      documents,
      notes: kind('NOTE'),
      files: kind('FILE'),
      links: kind('LINK')
    },
    inPeriod: {
      projectsCreated: projectDays.filter(inSince).length,
      tasksCreated,
      tasksCompleted: completedDays.length,
      sessionsClaude: sessionRows.filter((s) => s.tool === 'CLAUDE').length,
      sessionsChatgpt: sessionRows.filter((s) => s.tool === 'CHATGPT').length,
      documentsCreated
    },
    series: {
      unit,
      buckets,
      projectsTotal: cumulativeByBucket(buckets, projectDays),
      projectsCreated: countByBucket(buckets, projectDays),
      tasksCompleted: countByBucket(buckets, completedDays),
      sessionsClaude: countByBucket(buckets, sessionDays('CLAUDE')),
      sessionsChatgpt: countByBucket(buckets, sessionDays('CHATGPT'))
    },
    progress,
    activity,
    recentSessions: recentSessions.map((s) => ({
      id: s.id, tool: s.tool as AiTool, title: s.title, occurredAt: s.occurredAt.toISOString().slice(0, 10),
      projectId: s.projectId, projectName: s.project?.name ?? null, url: s.url
    })),
    upcoming,
    computedInMs: Date.now() - t0
  }
}

const ACTIVITY_LIMIT = 12

/** Action d'un élément : créé (dates de création et de modification quasi identiques) ou modifié. */
const actionOf = (createdAt: Date, updatedAt: Date): 'created' | 'updated' =>
  Math.abs(updatedAt.getTime() - createdAt.getTime()) < 2000 ? 'created' : 'updated'

async function recentActivity(db: PrismaClient, since: Date | undefined): Promise<ActivityItem[]> {
  const where = since ? { updatedAt: { gte: since } } : {}
  const take = ACTIVITY_LIMIT
  const order = { updatedAt: 'desc' } as const
  const [projects, tasks, sessions, documents, events] = await Promise.all([
    db.project.findMany({ where, take, orderBy: order, select: { id: true, name: true, createdAt: true, updatedAt: true } }),
    db.task.findMany({
      where, take, orderBy: order,
      select: { id: true, title: true, status: true, completedAt: true, createdAt: true, updatedAt: true, projectId: true, project: { select: { name: true } } }
    }),
    db.session.findMany({
      where, take, orderBy: order,
      select: { id: true, title: true, tool: true, createdAt: true, updatedAt: true, projectId: true, project: { select: { name: true } } }
    }),
    db.document.findMany({
      where, take, orderBy: order,
      select: { id: true, title: true, kind: true, createdAt: true, updatedAt: true, projectId: true, project: { select: { name: true } } }
    }),
    db.calendarEvent.findMany({
      where, take, orderBy: order,
      select: { id: true, title: true, createdAt: true, updatedAt: true, projectId: true, project: { select: { name: true } } }
    })
  ])
  const items: ActivityItem[] = [
    ...projects.map((p): ActivityItem => ({
      kind: 'PROJECT', id: p.id, title: p.name, action: actionOf(p.createdAt, p.updatedAt), at: p.updatedAt.toISOString(),
      projectId: p.id, projectName: p.name, detail: null
    })),
    ...tasks.map((t): ActivityItem => ({
      kind: 'TASK', id: t.id, title: t.title,
      // Terminée lors de cette dernière modification ?
      action: t.status === 'DONE' && t.completedAt && Math.abs(t.completedAt.getTime() - t.updatedAt.getTime()) < 2000 ? 'completed' : actionOf(t.createdAt, t.updatedAt),
      at: t.updatedAt.toISOString(), projectId: t.projectId, projectName: t.project.name, detail: null
    })),
    ...sessions.map((s): ActivityItem => ({
      kind: 'SESSION', id: s.id, title: s.title, action: actionOf(s.createdAt, s.updatedAt), at: s.updatedAt.toISOString(),
      projectId: s.projectId, projectName: s.project?.name ?? null, detail: s.tool
    })),
    ...documents.map((d): ActivityItem => ({
      kind: 'DOCUMENT', id: d.id, title: d.title, action: actionOf(d.createdAt, d.updatedAt), at: d.updatedAt.toISOString(),
      projectId: d.projectId, projectName: d.project?.name ?? null, detail: d.kind
    })),
    ...events.map((e): ActivityItem => ({
      kind: 'EVENT', id: e.id, title: e.title, action: actionOf(e.createdAt, e.updatedAt), at: e.updatedAt.toISOString(),
      projectId: e.projectId, projectName: e.project?.name ?? null, detail: null
    }))
  ]
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, ACTIVITY_LIMIT)
}

/** Seules les tâches et événements utiles aux 14 prochains jours sont lus (au lieu de tout charger dans l'interface). */
async function upcomingItems(db: PrismaClient, now: Date, today: string): Promise<StatsResult['upcoming']> {
  const horizon = utcDate(today)
  horizon.setUTCDate(horizon.getUTCDate() + UPCOMING_DAYS)
  const [tasks, events] = await Promise.all([
    db.task.findMany({
      where: { status: { not: 'DONE' }, dueDate: { not: null, lte: horizon }, project: { archivedAt: null } },
      include: taskInclude,
      orderBy: { dueDate: 'asc' },
      take: 200
    }),
    db.calendarEvent.findMany({
      where: {
        startsAt: { lte: new Date(now.getTime() + (UPCOMING_DAYS + 1) * DAY) },
        OR: [{ endsAt: { gte: new Date(now.getTime() - DAY) } }, { startsAt: { gte: new Date(now.getTime() - 2 * DAY) } }]
      },
      include: eventInclude,
      orderBy: { startsAt: 'asc' },
      take: 200
    })
  ])
  const taskDtos = tasks.map(toTaskDto)
  const eventDtos = events.map(toEventDto)
  // Même règle que le calendrier : on ne garde que ce qui apparaît réellement dans l'agenda.
  const agenda = upcomingAgenda(eventDtos, taskDtos, now, UPCOMING_DAYS)
  const keepTasks = new Set([...agenda.overdue.map((t) => t.id), ...agenda.days.flatMap((d) => d.items.flatMap((i) => (i.kind === 'TASK' ? [i.task.id] : [])))])
  const keepEvents = new Set(agenda.days.flatMap((d) => d.items.flatMap((i) => (i.kind === 'EVENT' ? [i.event.id] : []))))
  return { tasks: taskDtos.filter((t) => keepTasks.has(t.id)), events: eventDtos.filter((e) => keepEvents.has(e.id)) }
}

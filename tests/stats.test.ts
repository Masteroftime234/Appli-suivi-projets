// Vérifie que chaque statistique correspond EXACTEMENT aux données de la base (comptage indépendant en SQL brut).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { computeStats } from '../src/main/core/stats'
import { buildBuckets, countByBucket, cumulativeByBucket, localYmd } from '../src/shared/stats'
import { createTestDb, daysAgo, utcDay, type TestDb } from './helpers'

let t: TestDb
const now = new Date()
const today = localYmd(now)
const ymdAgo = (n: number): string => localYmd(daysAgo(n))

beforeAll(async () => {
  t = await createTestDb()
  const db = t.db
  const mk = (name: string, status: string, createdDaysAgo: number, archived = false) =>
    db.project.create({ data: { name, status, createdAt: daysAgo(createdDaysAgo), archivedAt: archived ? new Date() : null } })
  const p1 = await mk('Alpha', 'ACTIVE', 2)
  const p2 = await mk('Beta', 'COMPLETED', 40)
  const p3 = await mk('Gamma', 'ON_HOLD', 100)
  const p4 = await mk('Delta archivé', 'ACTIVE', 5, true)
  // Tâches : 2 terminées récemment, 1 terminée il y a 60 j, 1 en retard, 1 à venir, 1 dans le projet archivé (exclue)
  await db.task.create({ data: { title: 't1', status: 'DONE', completedAt: daysAgo(1), projectId: p1.id } })
  await db.task.create({ data: { title: 't2', status: 'DONE', completedAt: daysAgo(3), projectId: p1.id } })
  await db.task.create({ data: { title: 't3', status: 'DONE', completedAt: daysAgo(60), projectId: p2.id, createdAt: daysAgo(70) } })
  await db.task.create({ data: { title: 't4 en retard', status: 'TODO', dueDate: utcDay(ymdAgo(2)), projectId: p1.id } })
  await db.task.create({ data: { title: 't5 bientôt', status: 'IN_PROGRESS', dueDate: utcDay(ymdAgo(-3)), projectId: p3.id } })
  await db.task.create({ data: { title: 't6 archivé', status: 'TODO', dueDate: utcDay(ymdAgo(5)), projectId: p4.id } })
  // Sessions : 3 Claude (dont 1 ancienne), 1 ChatGPT
  await db.session.create({ data: { tool: 'CLAUDE', title: 's1', occurredAt: utcDay(ymdAgo(0)), projectId: p1.id } })
  await db.session.create({ data: { tool: 'CLAUDE', title: 's2', occurredAt: utcDay(ymdAgo(6)) } })
  await db.session.create({ data: { tool: 'CLAUDE', title: 's3', occurredAt: utcDay(ymdAgo(200)) } })
  await db.session.create({ data: { tool: 'CHATGPT', title: 's4', occurredAt: utcDay(ymdAgo(10)) } })
  // Documents
  await db.document.create({ data: { kind: 'NOTE', title: 'n1', content: 'x' } })
  await db.document.create({ data: { kind: 'LINK', title: 'l1', url: 'https://example.com' } })
  // Événement dans 2 jours
  const inTwo = new Date(now.getTime() + 2 * 86_400_000)
  await db.calendarEvent.create({ data: { title: 'Réunion', startsAt: inTwo } })
})

afterAll(async () => { await t.cleanup() })

describe('statistiques réelles', () => {
  it('totaux identiques à un comptage SQL indépendant', async () => {
    const s = await computeStats(t.db, 'all', now)
    const q = async (sql: string): Promise<number> => Number((await t.db.$queryRawUnsafe<{ n: bigint }[]>(sql))[0].n)
    const liveTasks = 'FROM "Task" t JOIN "Project" p ON p.id = t."projectId" WHERE p."archivedAt" IS NULL'
    expect(s.totals.projects).toBe(await q('SELECT COUNT(*) n FROM "Project" WHERE "archivedAt" IS NULL'))
    expect(s.totals.projects).toBe(3)
    expect(s.totals.projectsArchived).toBe(1)
    expect(s.totals.projectsActive).toBe(1)
    expect(s.totals.projectsCompleted).toBe(1)
    expect(s.totals.projectsOnHold).toBe(1)
    expect(s.totals.tasks).toBe(await q(`SELECT COUNT(*) n ${liveTasks}`))
    expect(s.totals.tasks).toBe(5)
    expect(s.totals.tasksDone).toBe(await q(`SELECT COUNT(*) n ${liveTasks} AND t.status = 'DONE'`))
    expect(s.totals.tasksDone).toBe(3)
    expect(s.totals.tasksRemaining).toBe(2)
    expect(s.totals.tasksOverdue).toBe(1)
    expect(s.totals.sessionsClaude).toBe(await q(`SELECT COUNT(*) n FROM "Session" WHERE tool = 'CLAUDE'`))
    expect(s.totals.sessionsClaude).toBe(3)
    expect(s.totals.sessionsChatgpt).toBe(1)
    expect(s.totals.documents).toBe(2)
    expect(s.totals.notes).toBe(1)
    expect(s.totals.links).toBe(1)
  })

  it('période de 7 jours : seuls les éléments de la période', async () => {
    const s = await computeStats(t.db, '7d', now)
    expect(s.series.buckets).toHaveLength(7)
    expect(s.series.buckets[6].to).toBe(today)
    expect(s.inPeriod.tasksCompleted).toBe(2)
    expect(s.series.tasksCompleted.reduce((a, b) => a + b, 0)).toBe(2)
    expect(s.inPeriod.sessionsClaude).toBe(2)
    expect(s.inPeriod.sessionsChatgpt).toBe(0)
    expect(s.series.sessionsClaude.reduce((a, b) => a + b, 0)).toBe(2)
    expect(s.inPeriod.projectsCreated).toBe(1) // Alpha (Delta est archivé)
    // Le cumul de fin de période = nombre total de projets non archivés
    expect(s.series.projectsTotal[s.series.projectsTotal.length - 1]).toBe(3)
  })

  it('30 et 90 jours, tout le temps', async () => {
    const s30 = await computeStats(t.db, '30d', now)
    expect(s30.series.buckets).toHaveLength(30)
    expect(s30.inPeriod.sessionsChatgpt).toBe(1)
    expect(s30.inPeriod.tasksCompleted).toBe(2)
    const s90 = await computeStats(t.db, '90d', now)
    expect(s90.series.unit).toBe('week')
    expect(s90.inPeriod.tasksCompleted).toBe(3)
    expect(s90.series.tasksCompleted.reduce((a, b) => a + b, 0)).toBe(3)
    const all = await computeStats(t.db, 'all', now)
    expect(all.series.unit).toBe('month')
    expect(all.inPeriod.sessionsClaude).toBe(3)
    expect(all.series.sessionsClaude.reduce((a, b) => a + b, 0)).toBe(3)
  })

  it('progression, activité, sessions récentes, échéances', async () => {
    const s = await computeStats(t.db, 'all', now)
    const alpha = s.progress.find((p) => p.name === 'Alpha')!
    expect(alpha.taskCount).toBe(3)
    expect(alpha.doneCount).toBe(2)
    expect(alpha.progress).toBe(67)
    expect(s.progress.some((p) => p.name === 'Delta archivé')).toBe(false)
    expect(s.activity.length).toBeGreaterThan(0)
    expect(s.activity.length).toBeLessThanOrEqual(12)
    expect(s.recentSessions[0].title).toBe('s1')
    const titles = s.upcoming.tasks.map((x) => x.title).sort()
    expect(titles).toEqual(['t4 en retard', 't5 bientôt'])
    expect(s.upcoming.events.map((e) => e.title)).toEqual(['Réunion'])
  })
})

describe('intervalles des graphiques', () => {
  it('jours, semaines, mois', () => {
    const d7 = buildBuckets('7d', '2026-03-31', null)
    expect(d7.buckets.map((b) => b.from)).toEqual(['2026-03-25', '2026-03-26', '2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31'])
    const w = buildBuckets('90d', '2026-03-31', null)
    expect(w.buckets[0].from).toBe('2026-01-01')
    expect(w.buckets[w.buckets.length - 1].to).toBe('2026-03-31')
    // Pas de trou ni de chevauchement
    for (let i = 1; i < w.buckets.length; i++) expect(w.buckets[i].from > w.buckets[i - 1].to).toBe(true)
    const m = buildBuckets('all', '2026-03-15', '2025-11-02')
    expect(m.buckets.length).toBe(6) // minimum 6 mois
    expect(m.buckets[m.buckets.length - 1]).toMatchObject({ from: '2026-03-01', to: '2026-03-15' })
    expect(countByBucket(d7.buckets, ['2026-03-25', '2026-03-31', '2026-03-31', '2026-04-01'])).toEqual([1, 0, 0, 0, 0, 0, 2])
    expect(cumulativeByBucket(d7.buckets, ['2026-01-01', '2026-03-26'])).toEqual([1, 2, 2, 2, 2, 2, 2])
  })
})

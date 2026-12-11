// Fonctionnement avec beaucoup de données : 1 000 projets, 30 000 tâches, 3 000 sessions, 2 000 notes, 1 000 événements.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { computeStats } from '../src/main/core/stats'
import { markDataChanged, searchAll } from '../src/main/core/search'
import { createBackup } from '../src/main/core/backup'
import { join } from 'path'
import { createTestDb, LATEST_VERSION, type TestDb } from './helpers'

let t: TestDb
const DAY = 86_400_000

beforeAll(async () => {
  t = await createTestDb()
  const now = Date.now()
  const projects = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, name: `Projet ${i}`, status: ['ACTIVE', 'ON_HOLD', 'COMPLETED'][i % 3], createdAt: new Date(now - (i % 400) * DAY) }))
  await t.db.project.createMany({ data: projects })
  for (let b = 0; b < 30; b++) {
    await t.db.task.createMany({
      data: Array.from({ length: 1000 }, (_, i) => {
        const n = b * 1000 + i
        const done = n % 3 === 0
        return {
          title: `Tâche ${n} ${n % 7 === 0 ? 'météo' : 'divers'}`, description: 'Une description assez longue pour ressembler à la réalité. '.repeat(3),
          status: done ? 'DONE' : 'TODO', completedAt: done ? new Date(now - (n % 200) * DAY) : null,
          dueDate: n % 5 === 0 ? new Date(now + ((n % 40) - 20) * DAY) : null, projectId: `p${n % 1000}`
        }
      })
    })
  }
  await t.db.session.createMany({ data: Array.from({ length: 3000 }, (_, i) => ({ tool: i % 2 ? 'CLAUDE' : 'CHATGPT', title: `Session ${i}`, summary: 'Résumé '.repeat(40), occurredAt: new Date(now - (i % 300) * DAY), projectId: `p${i % 1000}` })) })
  await t.db.document.createMany({ data: Array.from({ length: 2000 }, (_, i) => ({ kind: 'NOTE', title: `Note ${i}`, content: 'Contenu de note en Markdown. '.repeat(200), projectId: `p${i % 1000}` })) })
  await t.db.calendarEvent.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ title: `Événement ${i}`, startsAt: new Date(now + ((i % 60) - 30) * DAY) })) })
  markDataChanged()
}, 180_000)
afterAll(async () => { await t.cleanup() })

describe('beaucoup de données', () => {
  it('statistiques en moins d’une seconde, chiffres exacts', async () => {
    for (const p of ['7d', '30d', '90d', 'all'] as const) {
      const t0 = Date.now()
      const s = await computeStats(t.db, p)
      const ms = Date.now() - t0
      console.log(`stats ${p} : ${ms} ms`)
      expect(ms).toBeLessThan(1000)
      expect(s.totals.projects).toBe(1000)
      expect(s.totals.tasks).toBe(30000)
      expect(s.totals.tasksDone).toBe(10000)
      expect(s.totals.sessionsClaude + s.totals.sessionsChatgpt).toBe(3000)
    }
  })

  it('recherche : première recherche (construction de l’index) puis frappes instantanées', async () => {
    const t0 = Date.now()
    await searchAll(t.db, 'météo', { types: [], projectId: null })
    const build = Date.now() - t0
    const times: number[] = []
    for (const q of ['m', 'mé', 'mét', 'météo', 'note 19', 'session 2999']) times.push((await searchAll(t.db, q, { types: [], projectId: null })).tookMs)
    console.log(`index : ${build} ms ; frappes : ${times.join(', ')} ms`)
    expect(build).toBeLessThan(5000)
    expect(Math.max(...times)).toBeLessThan(150)
  })

  it('sauvegarde complète d’une grosse base', async () => {
    const t0 = Date.now()
    const b = await createBackup({ db: t.db, filesDir: join(t.dir, 'files'), appVersion: 'test', schemaVersion: LATEST_VERSION }, join(t.dir, 'bk'), 'manual')
    console.log(`sauvegarde : ${Date.now() - t0} ms, ${(b.sizeBytes / 1e6).toFixed(1)} Mo`)
    expect(b.counts?.tasks).toBe(30000)
  })
})

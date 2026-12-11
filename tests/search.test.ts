// Recherche universelle testée avec tous les types de contenus, sur une vraie base.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markDataChanged, searchAll } from '../src/main/core/search'
import { parseHistory, pushHistory, runSearch, type SearchFilter } from '../src/shared/search'
import { createTestDb, utcDay, type TestDb } from './helpers'

let t: TestDb
let pid = ''
const all: SearchFilter = { types: [], projectId: null }

beforeAll(async () => {
  t = await createTestDb()
  const db = t.db
  const p = await db.project.create({ data: { name: 'Application Météo', description: 'Prévisions locales', currentGoal: 'Publier la bêta' } })
  pid = p.id
  const other = await db.project.create({ data: { name: 'Site vitrine' } })
  await db.task.create({ data: { title: 'Corriger l’écran météo', notes: 'Problème de cache', projectId: p.id, dueDate: utcDay('2026-12-20') } })
  await db.task.create({ data: { title: 'Écrire la page contact', projectId: other.id } })
  await db.session.create({ data: { tool: 'CLAUDE', title: 'Architecture météo', summary: 'Choix de SQLite', url: 'https://claude.ai/chat/1', projectId: p.id } })
  await db.session.create({ data: { tool: 'CHATGPT', title: 'Logo', summary: 'Couleurs pour la météo', projectId: p.id } })
  await db.document.create({ data: { kind: 'NOTE', title: 'Idées', content: 'Ajouter un mode sombre à l’application météo', projectId: p.id } })
  await db.document.create({ data: { kind: 'LINK', title: 'API Météo-France', url: 'https://example.com/api' } })
  await db.calendarEvent.create({ data: { title: 'Démo météo', startsAt: new Date('2026-12-15T09:00:00Z'), projectId: p.id } })
  await db.calendarEvent.create({ data: { title: 'Congés', startsAt: utcDay('2026-12-24'), allDay: true } })
  markDataChanged()
})
afterAll(async () => { await t.cleanup() })

describe('recherche universelle', () => {
  it('trouve chaque type de contenu, sans tenir compte des accents ni des majuscules', async () => {
    const r = await searchAll(t.db, 'METEO', all)
    const types = r.groups.map((g) => g.type)
    expect(types).toEqual(['PROJECT', 'TASK', 'CLAUDE', 'CHATGPT', 'NOTE', 'DOCUMENT', 'EVENT'])
    expect(r.total).toBe(7)
    const task = r.groups.find((g) => g.type === 'TASK')!.items[0]
    expect(task.projectName).toBe('Application Météo')
    expect(task.meta).toContain('20/12/2026')
    const note = r.groups.find((g) => g.type === 'NOTE')!.items[0]
    expect(note.snippet).toContain('mode sombre')
  })

  it('plusieurs mots, filtres par type et par projet', async () => {
    expect((await searchAll(t.db, 'ecran cache', all)).total).toBe(1)
    const onlySessions = await searchAll(t.db, 'météo', { types: ['CLAUDE', 'CHATGPT'], projectId: null })
    expect(onlySessions.groups.map((g) => g.type)).toEqual(['CLAUDE', 'CHATGPT'])
    const inProject = await searchAll(t.db, 'e', { types: ['TASK'], projectId: pid })
    expect(inProject.groups[0].items.map((i) => i.title)).toEqual(['Corriger l’écran météo'])
    expect((await searchAll(t.db, 'introuvable xyz', all)).total).toBe(0)
    expect((await searchAll(t.db, '   ', all)).total).toBe(0)
  })

  it('l’index suit les modifications', async () => {
    expect((await searchAll(t.db, 'nouveauté', all)).total).toBe(0)
    await t.db.task.create({ data: { title: 'Nouveauté ajoutée', projectId: pid } })
    markDataChanged()
    expect((await searchAll(t.db, 'nouveaute', all)).total).toBe(1)
  })

  it('le titre exact passe en premier', () => {
    const e = (id: string, title: string, body = '') => ({
      type: 'NOTE' as const, id, title, projectId: null, projectName: null, meta: '', target: null, body,
      nTitle: title.toLowerCase(), nBody: body.toLowerCase(), nMeta: '', updatedAt: '2026-01-01'
    })
    const r = runSearch([e('1', 'autre', 'plan dans le texte'), e('2', 'plan de route'), e('3', 'plan')], 'plan', all)
    expect(r.groups[0].items.map((i) => i.id)).toEqual(['3', '2', '1'])
  })

  it('historique des recherches récentes', () => {
    let h: string[] = []
    h = pushHistory(h, 'météo')
    h = pushHistory(h, 'tâche')
    h = pushHistory(h, 'METEO')
    expect(h).toEqual(['METEO', 'tâche'])
    expect(parseHistory('nimporte quoi')).toEqual([])
    expect(parseHistory(JSON.stringify(h))).toEqual(h)
  })

  it('rapide avec beaucoup de contenu', async () => {
    const tasks = Array.from({ length: 5000 }, (_, i) => ({ title: `Tâche numéro ${i}`, description: 'texte '.repeat(30), projectId: pid }))
    await t.db.task.createMany({ data: tasks })
    markDataChanged()
    const first = await searchAll(t.db, 'numéro 4999', all)
    const second = await searchAll(t.db, 'numéro 12', all)
    expect(first.groups[0].items[0].title).toBe('Tâche numéro 4999')
    expect(second.tookMs).toBeLessThan(150)
  })
})

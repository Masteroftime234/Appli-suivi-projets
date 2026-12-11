// Sauvegarde → vérification → restauration, sur de vrais fichiers. Archives endommagées, interruptions, import fusion.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Zip, ZipDeflate } from 'fflate'
import {
  createBackup, deleteBackup, extractAndVerify, listBackups, recoverInterruptedRestore, swapInRestoredData
} from '../src/main/core/backup'
import { applyImport, exportAll, exportScope, parseImport, planImport } from '../src/main/core/transfer'
import { autoBackupDue, autoBackupsToPrune, csvCell, isSafeArchivePath, uniqueName } from '../src/shared/backup'
import { createTestDb, LATEST_VERSION, openDb, type TestDb } from './helpers'

let t: TestDb
let projectId = ''
const ctx = () => ({ db: t.db, filesDir: join(t.dir, 'files'), appVersion: 'test', schemaVersion: LATEST_VERSION })

beforeAll(async () => {
  t = await createTestDb()
  const cat = await t.db.category.create({ data: { name: 'Perso', color: '#ff0000' } })
  const p = await t.db.project.create({ data: { name: 'Projet « été »', categoryId: cat.id } })
  projectId = p.id
  await t.db.task.create({ data: { title: '=SOMME(A1)', status: 'DONE', completedAt: new Date(), projectId } })
  await t.db.session.create({ data: { tool: 'CLAUDE', title: 'Session ; "guillemets"', url: 'https://claude.ai/chat/abc', projectId } })
  await t.db.document.create({ data: { kind: 'NOTE', title: 'Ma note', content: '# Titre\nTexte accentué', projectId } })
  // Un fichier importé : stocké dans files/ab/<hash>/nom
  const rel = 'ab/' + 'a'.repeat(62).replace(/^/, 'ab') + '/rapport.pdf'
  mkdirSync(join(t.dir, 'files', 'ab', 'ab' + 'a'.repeat(62)), { recursive: true })
  writeFileSync(join(t.dir, 'files', ...rel.split('/')), Buffer.from('%PDF-1.4 faux pdf de test'))
  await t.db.document.create({ data: { kind: 'FILE', title: 'Rapport', storedPath: rel, originalName: 'rapport.pdf', sizeBytes: 25 } })
})
afterAll(async () => { await t.cleanup() })

describe('sauvegarde complète', () => {
  it('crée une archive, ne remplace jamais une archive existante, et la retrouve dans l’historique', async () => {
    const dest = join(t.dir, 'backups')
    const now = new Date(2026, 11, 11, 10, 0, 0)
    const a = await createBackup(ctx(), dest, 'manual', now)
    const b = await createBackup(ctx(), dest, 'manual', now) // même seconde
    expect(a.fileName).not.toBe(b.fileName)
    expect(existsSync(a.path) && existsSync(b.path)).toBe(true)
    expect(readdirSync(dest).some((n) => n.endsWith('.part') || n.startsWith('.tmp'))).toBe(false)
    const list = listBackups(dest)
    expect(list).toHaveLength(2)
    expect(list[0].counts?.projects).toBe(1)
    expect(list[0].kind).toBe('manual')
    deleteBackup(dest, b.fileName)
    expect(listBackups(dest)).toHaveLength(1)
  })

  it('vérifie l’intégrité puis restaure réellement les données', async () => {
    const dest = join(t.dir, 'backups2')
    const bk = await createBackup(ctx(), dest, 'manual')
    const report = await extractAndVerify(bk.path, join(t.dir, 'staging-ok'), LATEST_VERSION)
    expect(report.problems).toEqual([])
    expect(report.ok).toBe(true)
    expect(report.counts).toMatchObject({ projects: 1, tasks: 1, sessions: 1, documents: 2, categories: 1 })

    // Simule une restauration sur un dossier de données différent (données actuelles = vides)
    const root = join(t.dir, 'root')
    mkdirSync(join(root, 'data'), { recursive: true })
    writeFileSync(join(root, 'data', 'suivi-projets.db'), 'ancienne base')
    const old = swapInRestoredData(root, join(t.dir, 'staging-ok'))
    expect(readFileSync(join(old, 'data', 'suivi-projets.db'), 'utf8')).toBe('ancienne base')
    const restored = await openDb(join(root, 'data', 'suivi-projets.db'))
    expect(await restored.project.findFirst({ select: { name: true } })).toEqual({ name: 'Projet « été »' })
    expect(await restored.task.count()).toBe(1)
    await restored.$disconnect()
    expect(existsSync(join(root, 'files', 'ab'))).toBe(true)
    expect(existsSync(join(root, 'restore-pending.json'))).toBe(false)
  })

  it('refuse une archive endommagée, étrangère ou dangereuse', async () => {
    const dest = join(t.dir, 'backups3')
    const bk = await createBackup(ctx(), dest, 'manual')
    // Octets modifiés au milieu de l'archive
    const buf = readFileSync(bk.path)
    const bad = Buffer.from(buf)
    for (let i = 200; i < 260; i++) bad[i] = bad[i] ^ 0xff
    const badPath = join(dest, 'endommagee.zip')
    writeFileSync(badPath, bad)
    const r1 = await extractAndVerify(badPath, join(t.dir, 'st1'), LATEST_VERSION)
    expect(r1.ok).toBe(false)
    expect(r1.problems.length).toBeGreaterThan(0)
    // Fichier tronqué (copie interrompue)
    const cut = join(dest, 'tronquee.zip')
    writeFileSync(cut, buf.subarray(0, Math.floor(buf.length / 2)))
    const r2 = await extractAndVerify(cut, join(t.dir, 'st2'), LATEST_VERSION)
    expect(r2.ok).toBe(false)
    // Archive avec un chemin « ../ » (tentative d'écrire hors du dossier)
    const evil = await new Promise<Uint8Array>((resolve) => {
      const parts: Uint8Array[] = []
      const z = new Zip((_e, c, f) => { parts.push(c); if (f) resolve(Buffer.concat(parts)) })
      const f = new ZipDeflate('../../evil.txt'); z.add(f); f.push(new TextEncoder().encode('x'), true); z.end()
    })
    const evilPath = join(dest, 'piege.zip')
    writeFileSync(evilPath, evil)
    const r3 = await extractAndVerify(evilPath, join(t.dir, 'st3'), LATEST_VERSION)
    expect(r3.ok).toBe(false)
    expect(existsSync(join(t.dir, 'evil.txt'))).toBe(false)
    // Version de schéma plus récente que l'application
    const r4 = await extractAndVerify(bk.path, join(t.dir, 'st4'), LATEST_VERSION - 1)
    expect(r4.ok).toBe(false)
  })

  it('reprend les anciennes données si une restauration est interrompue', async () => {
    const root = join(t.dir, 'root-crash')
    mkdirSync(join(root, 'data'), { recursive: true })
    mkdirSync(join(root, 'files'), { recursive: true })
    writeFileSync(join(root, 'data', 'suivi-projets.db'), 'données précieuses')
    // Simule une coupure : les anciennes données ont été déplacées, le témoin est présent, la nouvelle base pas encore en place.
    const old = join(root, 'restore-old-x')
    mkdirSync(old)
    renameSync(join(root, 'data'), join(old, 'data'))
    writeFileSync(join(root, 'restore-pending.json'), JSON.stringify({ stamp: 'x', staging: '', old, moved: [{ from: join(root, 'data'), to: join(old, 'data') }] }))
    expect(recoverInterruptedRestore(root)).toMatch(/remises en place/)
    expect(readFileSync(join(root, 'data', 'suivi-projets.db'), 'utf8')).toBe('données précieuses')
    expect(existsSync(join(root, 'restore-pending.json'))).toBe(false)
  })
})

describe('exports et import', () => {
  it('CSV : séparateur ;, guillemets échappés, formules neutralisées, accents', async () => {
    const tasks = await exportScope(t.db, 'tasks', 'csv', LATEST_VERSION)
    expect(tasks.content.startsWith('\uFEFF')).toBe(true)
    expect(tasks.content).toContain("'=SOMME(A1)")
    const sessions = await exportScope(t.db, 'sessions', 'csv', LATEST_VERSION)
    expect(sessions.content).toContain('"Session ; ""guillemets"""')
    const projects = await exportScope(t.db, 'projects', 'csv', LATEST_VERSION)
    expect(projects.content).toContain('Projet « été »;En cours;Normale;Perso;100;1;1;non')
    const notes = await exportScope(t.db, 'notes', 'json', LATEST_VERSION)
    expect(JSON.parse(notes.content).notes[0].content).toBe('# Titre\nTexte accentué')
    expect(csvCell('-1')).toBe("'-1")
  })

  it('import fusion : détecte les doublons, n’écrase rien sans demande, puis remplace sur demande', async () => {
    const data = await exportAll(t.db, LATEST_VERSION)
    // Dans le fichier : la tâche existante est modifiée et une nouvelle tâche est ajoutée
    data.tasks[0] = { ...data.tasks[0], title: 'Titre modifié dans le fichier' }
    data.tasks.push({ ...data.tasks[0], id: 'nouvelle-tache-1', title: 'Tâche importée' })
    data.tasks.push({ ...data.tasks[0], id: 'orpheline', projectId: 'projet-inexistant' })
    data.tasks.push({ id: 'invalide', title: '' })
    const parsed = parseImport(JSON.stringify(data))
    expect(parsed.problems).toEqual([])
    const plan = await planImport(t.db, parsed)
    expect(plan.reports.tasks).toMatchObject({ added: 1, duplicates: 1, changed: 1, rejected: 2 })
    expect(plan.reports.projects).toMatchObject({ added: 0, duplicates: 1, changed: 0 })

    const r1 = await applyImport(t.db, parsed, plan, false)
    expect(r1.added).toBe(1)
    expect((await t.db.task.findFirst({ where: { title: 'Titre modifié dans le fichier' } }))).toBeNull()
    expect(await t.db.task.count()).toBe(2)

    const parsed2 = parseImport(JSON.stringify(data))
    const plan2 = await planImport(t.db, parsed2)
    const r2 = await applyImport(t.db, parsed2, plan2, true)
    expect(r2.added).toBe(0)
    expect(r2.replaced).toBeGreaterThan(0)
    expect(await t.db.task.findFirst({ where: { title: 'Titre modifié dans le fichier' } })).not.toBeNull()
  })

  it('refuse un fichier étranger', () => {
    expect(parseImport('{"hello":1}').problems.length).toBe(1)
    expect(parseImport('pas du json').problems.length).toBe(1)
  })
})

describe('règles des sauvegardes', () => {
  it('noms, rotation, fréquence, chemins sûrs', () => {
    expect(uniqueName('a.zip', (n) => n === 'a.zip' || n === 'a-2.zip')).toBe('a-3.zip')
    const items = [1, 2, 3, 4].map((i) => ({ fileName: `suivi-projets-ia_auto_${i}.zip`, createdAt: `2026-01-0${i}T00:00:00Z` }))
    items.push({ fileName: 'suivi-projets-ia_manual_9.zip', createdAt: '2020-01-01T00:00:00Z' })
    expect(autoBackupsToPrune(items, 2)).toEqual(['suivi-projets-ia_auto_2.zip', 'suivi-projets-ia_auto_1.zip'])
    expect(autoBackupsToPrune(items, 0)).toEqual([])
    const now = new Date('2026-01-10T12:00:00Z')
    expect(autoBackupDue('daily', '2026-01-09T13:00:00Z', now)).toBe(false)
    expect(autoBackupDue('daily', '2026-01-09T11:00:00Z', now)).toBe(true)
    expect(autoBackupDue('off', null, now)).toBe(false)
    expect(isSafeArchivePath('files/ab/x/y.pdf')).toBe(true)
    expect(isSafeArchivePath('files/../x')).toBe(false)
    expect(isSafeArchivePath('C:/x')).toBe(false)
    expect(isSafeArchivePath('autre.txt')).toBe(false)
  })
})

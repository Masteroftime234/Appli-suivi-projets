// Exportations (JSON, CSV) et importation par fusion, avec vérification des données et détection des doublons.
// Sans Electron : testé sur de vraies bases SQLite temporaires.

import type { PrismaClient } from '@prisma/client'
import {
  EXPORT_FORMAT, IMPORT_TABLES, toCsv,
  type ExportScope, type ImportTable, type ImportTableReport
} from '../../shared/backup'
import { DOC_KINDS, DOC_TYPES, isValidStoredPath } from '../../shared/documents'
import { PROJECT_PRIORITIES, PROJECT_STATUSES, STATUS_LABELS, PRIORITY_LABELS, type ProjectPriority, type ProjectStatus } from '../../shared/projects'
import { AI_TOOLS, checkConversationUrl, safeExternalUrl, type AiTool } from '../../shared/sessions'
import { TASK_PRIORITIES, TASK_STATUSES, TASK_STATUS_LABELS, TASK_PRIORITY_LABELS, computeProgress, type TaskPriority, type TaskStatus } from '../../shared/tasks'

// ───────── Description des tables (sert à l'export ET à la vérification de l'import) ─────────

type FieldType = 'id' | 'str' | 'nstr' | 'ref' | 'date' | 'ndate' | 'int' | 'nint' | 'bool'
interface FieldSpec { t: FieldType; max?: number; oneOf?: readonly string[] }
type TableSpec = Record<string, FieldSpec>

const S = (max = 20_000): FieldSpec => ({ t: 'str', max })
const E = (oneOf: readonly string[]): FieldSpec => ({ t: 'str', max: 40, oneOf })
const ID: FieldSpec = { t: 'id' }
const REF: FieldSpec = { t: 'ref' }
const DATE: FieldSpec = { t: 'date' }
const NDATE: FieldSpec = { t: 'ndate' }

export const SPECS: Record<ImportTable, TableSpec> = {
  categories: { id: ID, name: S(40), color: S(7), createdAt: DATE, updatedAt: DATE },
  projects: {
    id: ID, name: S(120), description: S(), status: E(PROJECT_STATUSES), priority: E(PROJECT_PRIORITIES), color: S(7), icon: S(16),
    image: { t: 'nstr', max: 500_000 }, currentGoal: S(5000), knownIssues: S(5000), archivedAt: NDATE, startDate: NDATE, dueDate: NDATE,
    createdAt: DATE, updatedAt: DATE, categoryId: REF
  },
  folders: { id: ID, name: S(80), createdAt: DATE, updatedAt: DATE, parentId: REF, projectId: REF },
  tasks: {
    id: ID, title: S(200), description: S(), notes: S(50_000), status: E(TASK_STATUSES), priority: E(TASK_PRIORITIES),
    dueDate: NDATE, completedAt: NDATE, position: { t: 'int' }, createdAt: DATE, updatedAt: DATE, projectId: { t: 'id' }
  },
  sessions: {
    id: ID, tool: E(AI_TOOLS), title: S(200), url: S(2000), summary: S(), changes: S(), nextSteps: S(), occurredAt: DATE,
    createdAt: DATE, updatedAt: DATE, projectId: REF
  },
  documents: {
    id: ID, kind: E(DOC_KINDS), docType: E(DOC_TYPES), title: S(200), description: S(5000), content: S(500_000), url: S(2000),
    storedPath: S(400), originalName: S(260), mimeType: S(120), sizeBytes: { t: 'int' }, sha256: S(64), favorite: { t: 'bool' },
    createdAt: DATE, updatedAt: DATE, projectId: REF, folderId: REF, categoryId: REF
  },
  events: {
    id: ID, title: S(200), description: S(), startsAt: DATE, endsAt: NDATE, allDay: { t: 'bool' }, reminderMinutes: { t: 'nint' },
    remindedAt: NDATE, createdAt: DATE, updatedAt: DATE, projectId: REF, categoryId: REF
  }
}

export interface AllData {
  format: typeof EXPORT_FORMAT
  version: 1
  exportedAt: string
  schemaVersion: number
  categories: Record<string, unknown>[]
  projects: Record<string, unknown>[]
  folders: Record<string, unknown>[]
  tasks: Record<string, unknown>[]
  sessions: Record<string, unknown>[]
  documents: Record<string, unknown>[]
  events: Record<string, unknown>[]
}

const pick = (row: Record<string, unknown>, spec: TableSpec): Record<string, unknown> => {
  const o: Record<string, unknown> = {}
  for (const k of Object.keys(spec)) {
    const v = row[k]
    o[k] = v instanceof Date ? v.toISOString() : v ?? null
  }
  return o
}

async function readTable(db: PrismaClient, table: ImportTable): Promise<Record<string, unknown>[]> {
  const orderBy = { createdAt: 'asc' } as const
  switch (table) {
    case 'categories': return db.category.findMany({ orderBy })
    case 'projects': return db.project.findMany({ orderBy })
    case 'folders': return db.folder.findMany({ orderBy })
    case 'tasks': return db.task.findMany({ orderBy })
    case 'sessions': return db.session.findMany({ orderBy })
    case 'documents': return db.document.findMany({ orderBy })
    case 'events': return db.calendarEvent.findMany({ orderBy })
  }
}

export async function exportAll(db: PrismaClient, schemaVersion: number, now: Date = new Date()): Promise<AllData> {
  const out: Partial<AllData> = { format: EXPORT_FORMAT, version: 1, exportedAt: now.toISOString(), schemaVersion }
  for (const t of IMPORT_TABLES) out[t] = (await readTable(db, t)).map((r) => pick(r, SPECS[t]))
  return out as AllData
}

// ───────── Exports par type ─────────

const ymd = (d: Date | null): string => (d ? d.toISOString().slice(0, 10) : '')
const iso = (d: Date | null): string => (d ? d.toISOString() : '')

export interface ExportFile { content: string; count: number; defaultName: string }

/** Contenu d'un export JSON ou CSV (l'export « tout en ZIP » passe par la sauvegarde complète). */
export async function exportScope(db: PrismaClient, scope: ExportScope, format: 'json' | 'csv', schemaVersion: number, now: Date = new Date()): Promise<ExportFile> {
  const stamp = now.toISOString().slice(0, 10)
  const name = (s: string): string => `suivi-projets-ia_${s}_${stamp}.${format}`
  if (scope === 'all') {
    if (format !== 'json') throw new Error('Format non pris en charge.')
    const data = await exportAll(db, schemaVersion, now)
    const count = IMPORT_TABLES.reduce((n, t) => n + data[t].length, 0)
    return { content: JSON.stringify(data, null, 2), count, defaultName: name('toutes-les-donnees') }
  }
  if (scope === 'projects') {
    const rows = await db.project.findMany({ orderBy: { createdAt: 'asc' }, include: { category: { select: { name: true } }, tasks: { select: { status: true } } } })
    if (format === 'json') {
      return { content: JSON.stringify({ format: EXPORT_FORMAT, scope, exportedAt: now.toISOString(), projects: rows.map((r) => ({ ...pick(r, SPECS.projects), image: undefined, categoryName: r.category?.name ?? null })) }, null, 2), count: rows.length, defaultName: name('projets') }
    }
    return {
      content: toCsv(
        ['Identifiant', 'Nom', 'Statut', 'Priorité', 'Catégorie', 'Avancement (%)', 'Tâches', 'Tâches terminées', 'Archivé', 'Objectif actuel', 'Problèmes connus', 'Description', 'Créé le', 'Modifié le'],
        rows.map((r) => {
          const done = r.tasks.filter((t) => t.status === 'DONE').length
          return [r.id, r.name, STATUS_LABELS[r.status as ProjectStatus] ?? r.status, PRIORITY_LABELS[r.priority as ProjectPriority] ?? r.priority,
            r.category?.name ?? '', computeProgress(done, r.tasks.length), r.tasks.length, done, r.archivedAt ? 'oui' : 'non',
            r.currentGoal, r.knownIssues, r.description, iso(r.createdAt), iso(r.updatedAt)]
        })
      ),
      count: rows.length, defaultName: name('projets')
    }
  }
  if (scope === 'tasks') {
    const rows = await db.task.findMany({ orderBy: { createdAt: 'asc' }, include: { project: { select: { name: true } } } })
    if (format === 'json') {
      return { content: JSON.stringify({ format: EXPORT_FORMAT, scope, exportedAt: now.toISOString(), tasks: rows.map((r) => ({ ...pick(r, SPECS.tasks), projectName: r.project.name })) }, null, 2), count: rows.length, defaultName: name('taches') }
    }
    return {
      content: toCsv(
        ['Identifiant', 'Projet', 'Titre', 'Statut', 'Priorité', 'Date limite', 'Terminée le', 'Description', 'Notes', 'Créée le', 'Modifiée le'],
        rows.map((r) => [r.id, r.project.name, r.title, TASK_STATUS_LABELS[r.status as TaskStatus] ?? r.status, TASK_PRIORITY_LABELS[r.priority as TaskPriority] ?? r.priority,
          ymd(r.dueDate), iso(r.completedAt), r.description, r.notes, iso(r.createdAt), iso(r.updatedAt)])
      ),
      count: rows.length, defaultName: name('taches')
    }
  }
  if (scope === 'sessions') {
    const rows = await db.session.findMany({ orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }], include: { project: { select: { name: true } } } })
    if (format === 'json') {
      return { content: JSON.stringify({ format: EXPORT_FORMAT, scope, exportedAt: now.toISOString(), sessions: rows.map((r) => ({ ...pick(r, SPECS.sessions), projectName: r.project?.name ?? null })) }, null, 2), count: rows.length, defaultName: name('sessions') }
    }
    return {
      content: toCsv(
        ['Identifiant', 'Outil', 'Date', 'Projet', 'Titre', 'Adresse', 'Résumé', 'Modifications', 'Prochaines étapes'],
        rows.map((r) => [r.id, r.tool === 'CLAUDE' ? 'Claude' : 'ChatGPT', ymd(r.occurredAt), r.project?.name ?? '', r.title, r.url, r.summary, r.changes, r.nextSteps])
      ),
      count: rows.length, defaultName: name('sessions')
    }
  }
  // Notes
  const rows = await db.document.findMany({ where: { kind: 'NOTE' }, orderBy: { createdAt: 'asc' }, include: { project: { select: { name: true } }, folder: { select: { name: true } }, category: { select: { name: true } } } })
  if (format === 'json') {
    return { content: JSON.stringify({ format: EXPORT_FORMAT, scope, exportedAt: now.toISOString(), notes: rows.map((r) => ({ ...pick(r, SPECS.documents), projectName: r.project?.name ?? null, folderName: r.folder?.name ?? null, categoryName: r.category?.name ?? null })) }, null, 2), count: rows.length, defaultName: name('notes') }
  }
  return {
    content: toCsv(
      ['Identifiant', 'Titre', 'Projet', 'Dossier', 'Catégorie', 'Type', 'Favori', 'Contenu (Markdown)', 'Créée le', 'Modifiée le'],
      rows.map((r) => [r.id, r.title, r.project?.name ?? '', r.folder?.name ?? '', r.category?.name ?? '', r.docType, r.favorite ? 'oui' : 'non', r.content, iso(r.createdAt), iso(r.updatedAt)])
    ),
    count: rows.length, defaultName: name('notes')
  }
}

// ───────── Importation (fusion) ─────────

type Row = Record<string, unknown>

/** Vérifie et convertit une ligne importée. Renvoie null si elle est invalide. */
export function cleanRow(table: ImportTable, raw: unknown): Row | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Row
  const out: Row = {}
  for (const [k, spec] of Object.entries(SPECS[table])) {
    const v = r[k]
    switch (spec.t) {
      case 'id':
        if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) return null
        out[k] = v
        break
      case 'ref':
        if (v === null || v === undefined || v === '') out[k] = null
        else if (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v)) out[k] = v
        else return null
        break
      case 'str':
        if (v === undefined || v === null) { if (spec.oneOf) return null; out[k] = ''; break }
        if (typeof v !== 'string' || (spec.max !== undefined && v.length > spec.max)) return null
        if (spec.oneOf && !spec.oneOf.includes(v)) return null
        out[k] = v
        break
      case 'nstr':
        if (v === null || v === undefined) out[k] = null
        else if (typeof v === 'string' && (spec.max === undefined || v.length <= spec.max)) out[k] = v
        else return null
        break
      case 'date':
      case 'ndate': {
        if (v === null || v === undefined || v === '') {
          if (spec.t === 'date') return null
          out[k] = null
          break
        }
        const d = typeof v === 'string' ? new Date(v) : null
        if (!d || Number.isNaN(d.getTime())) return null
        out[k] = d
        break
      }
      case 'int':
        if (v === undefined || v === null) { out[k] = 0; break }
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return null
        out[k] = v
        break
      case 'nint':
        if (v === null || v === undefined) out[k] = null
        else if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out[k] = v
        else return null
        break
      case 'bool':
        out[k] = v === true
        break
    }
  }
  if ((table === 'categories' || table === 'projects' || table === 'folders') && String(out.name ?? '').trim() === '') return null
  if ((table === 'tasks' || table === 'sessions' || table === 'documents' || table === 'events') && String(out.title ?? '').trim() === '') return null
  // Sécurité : on ne garde que des adresses et chemins sûrs.
  if (table === 'projects' && typeof out.image === 'string' && !out.image.startsWith('data:image/')) out.image = null
  if (table === 'sessions') {
    const c = checkConversationUrl(out.tool as AiTool, String(out.url))
    out.url = c.ok ? c.url : ''
  }
  if (table === 'documents') {
    if (out.kind === 'LINK') out.url = safeExternalUrl(String(out.url)) ?? ''
    else out.url = ''
    if (out.kind !== 'FILE' || !isValidStoredPath(String(out.storedPath))) out.storedPath = ''
  }
  return out
}

export interface ParsedImport {
  rows: Record<ImportTable, Row[]>
  rejected: Record<ImportTable, number>
  problems: string[]
  warnings: string[]
}

/** Lit et vérifie un fichier « toutes les données » (JSON). */
export function parseImport(json: string): ParsedImport {
  const rows = Object.fromEntries(IMPORT_TABLES.map((t) => [t, [] as Row[]])) as Record<ImportTable, Row[]>
  const rejected = Object.fromEntries(IMPORT_TABLES.map((t) => [t, 0])) as Record<ImportTable, number>
  const problems: string[] = []
  const warnings: string[] = []
  let data: unknown
  try { data = JSON.parse(json) } catch { return { rows, rejected, problems: ['Le fichier n’est pas un JSON valide.'], warnings } }
  if (typeof data !== 'object' || data === null || (data as Row).format !== EXPORT_FORMAT) {
    return { rows, rejected, problems: ['Ce fichier n’est pas un export « toutes les données » de Suivi Projets IA.'], warnings }
  }
  const d = data as Row
  if (!IMPORT_TABLES.every((t) => Array.isArray(d[t]))) {
    return { rows, rejected, problems: ['Export incomplet : utilise « Exporter toutes les données » (JSON) ou une sauvegarde ZIP.'], warnings }
  }
  for (const t of IMPORT_TABLES) {
    const seen = new Set<string>()
    for (const raw of d[t] as unknown[]) {
      const r = cleanRow(t, raw)
      if (!r || seen.has(r.id as string)) { rejected[t] += 1; continue }
      seen.add(r.id as string)
      rows[t].push(r)
    }
    if (rejected[t] > 0) warnings.push(`${rejected[t]} ligne(s) invalide(s) ignorée(s) dans « ${t} ».`)
  }
  return { rows, rejected, problems, warnings }
}

const comparable = (r: Row): string =>
  JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'updatedAt').map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])))

export interface ImportPlan {
  reports: Record<ImportTable, ImportTableReport>
  /** Catégorie importée → catégorie existante de même nom (identifiants différents). */
  categoryMap: Map<string, string>
  /** Lignes refusées faute d'élément lié (projet, dossier…), en plus des lignes invalides. */
  orphans: Record<ImportTable, number>
}

/** Compare les données importées avec la base : nouvelles lignes, doublons, doublons modifiés, lignes orphelines. */
export async function planImport(db: PrismaClient, p: ParsedImport): Promise<ImportPlan> {
  const reports = {} as Record<ImportTable, ImportTableReport>
  const orphans = Object.fromEntries(IMPORT_TABLES.map((t) => [t, 0])) as Record<ImportTable, number>
  const existing = {} as Record<ImportTable, Map<string, Row>>
  for (const t of IMPORT_TABLES) {
    const ids = p.rows[t].map((r) => r.id as string)
    const found = ids.length === 0 ? [] : await readTableByIds(db, t, ids)
    existing[t] = new Map(found.map((r) => [r.id as string, pick(r, SPECS[t])]))
  }
  // Catégories : même nom = même catégorie (le nom est unique dans l'application).
  const categoryMap = new Map<string, string>()
  const byName = new Map((await db.category.findMany({ select: { id: true, name: true } })).map((c) => [c.name.toLowerCase(), c.id]))
  for (const c of p.rows.categories) {
    const other = byName.get(String(c.name).toLowerCase())
    if (other && other !== c.id) categoryMap.set(c.id as string, other)
  }
  // Éléments liés : doivent exister dans la base OU dans l'import.
  const has = async (table: 'projects' | 'folders' | 'categories', id: unknown): Promise<boolean> => {
    if (id === null) return true
    if (p.rows[table].some((r) => r.id === id) || (table === 'categories' && categoryMap.has(id as string))) return true
    const where = { where: { id: id as string }, select: { id: true } }
    if (table === 'projects') return (await db.project.findUnique(where)) !== null
    if (table === 'folders') return (await db.folder.findUnique(where)) !== null
    return (await db.category.findUnique(where)) !== null
  }
  const valid = {} as Record<ImportTable, Row[]>
  for (const t of IMPORT_TABLES) {
    valid[t] = []
    for (const r of p.rows[t]) {
      let ok = true
      if ('projectId' in r) ok = ok && (await has('projects', r.projectId))
      if ('categoryId' in r) ok = ok && (await has('categories', r.categoryId))
      if (t === 'documents') ok = ok && (await has('folders', r.folderId))
      if (t === 'folders') ok = ok && (await has('folders', r.parentId))
      if (ok) valid[t].push(r)
      else orphans[t] += 1
    }
    p.rows[t] = valid[t]
  }
  for (const t of IMPORT_TABLES) {
    let added = 0
    let duplicates = 0
    let changed = 0
    for (const r of p.rows[t]) {
      const cur = existing[t].get(r.id as string)
      if (cur) {
        duplicates += 1
        if (comparable(pick(r, SPECS[t])) !== comparable(cur)) changed += 1
      } else if (t === 'categories' && categoryMap.has(r.id as string)) {
        duplicates += 1
      } else {
        added += 1
      }
    }
    reports[t] = { total: p.rows[t].length, added, duplicates, changed, rejected: p.rejected[t] + orphans[t] }
  }
  return { reports, categoryMap, orphans }
}

async function readTableByIds(db: PrismaClient, t: ImportTable, ids: string[]): Promise<Row[]> {
  const out: Row[] = []
  // Par paquets : SQLite limite le nombre de paramètres d'une requête.
  for (let i = 0; i < ids.length; i += 500) {
    const where = { where: { id: { in: ids.slice(i, i + 500) } } }
    switch (t) {
      case 'categories': out.push(...(await db.category.findMany(where))); break
      case 'projects': out.push(...(await db.project.findMany(where))); break
      case 'folders': out.push(...(await db.folder.findMany(where))); break
      case 'tasks': out.push(...(await db.task.findMany(where))); break
      case 'sessions': out.push(...(await db.session.findMany(where))); break
      case 'documents': out.push(...(await db.document.findMany(where))); break
      case 'events': out.push(...(await db.calendarEvent.findMany(where))); break
    }
  }
  return out
}

/** Trie les dossiers pour créer les parents avant leurs enfants. */
function parentsFirst(folders: Row[]): Row[] {
  const ids = new Set(folders.map((f) => f.id))
  const done = new Set<unknown>()
  const out: Row[] = []
  let progress = true
  while (out.length < folders.length && progress) {
    progress = false
    for (const f of folders) {
      if (done.has(f.id)) continue
      if (f.parentId === null || !ids.has(f.parentId) || done.has(f.parentId)) {
        out.push(f)
        done.add(f.id)
        progress = true
      }
    }
  }
  // Boucle de dossiers (fichier modifié à la main) : les restants sont rattachés à la racine.
  for (const f of folders) if (!done.has(f.id)) out.push({ ...f, parentId: null })
  return out
}

/**
 * Applique l'import en UNE transaction (tout ou rien).
 * replaceDuplicates = false : les éléments déjà présents sont gardés tels quels. true : ils sont remplacés par la version importée.
 */
export async function applyImport(db: PrismaClient, p: ParsedImport, plan: ImportPlan, replaceDuplicates: boolean): Promise<{ added: number; replaced: number; skipped: number }> {
  let added = 0
  let replaced = 0
  let skipped = 0
  const mapCat = (id: unknown): unknown => (typeof id === 'string' ? plan.categoryMap.get(id) ?? id : id)
  await db.$transaction(async (tx) => {
    const upsert = async (t: ImportTable, r: Row): Promise<void> => {
      const id = r.id as string
      const delegate = {
        categories: tx.category, projects: tx.project, folders: tx.folder, tasks: tx.task, sessions: tx.session, documents: tx.document, events: tx.calendarEvent
      }[t] as unknown as {
        findUnique(a: unknown): Promise<unknown>
        create(a: unknown): Promise<unknown>
        update(a: unknown): Promise<unknown>
      }
      const exists = (await delegate.findUnique({ where: { id }, select: { id: true } })) !== null
      if (!exists) { await delegate.create({ data: r }); added += 1 }
      else if (replaceDuplicates) { const { id: _id, ...rest } = r; await delegate.update({ where: { id }, data: rest }); replaced += 1 }
      else skipped += 1
    }
    for (const c of p.rows.categories) {
      if (plan.categoryMap.has(c.id as string)) { skipped += 1; continue }
      await upsert('categories', c)
    }
    for (const r of p.rows.projects) await upsert('projects', { ...r, categoryId: mapCat(r.categoryId) })
    for (const r of parentsFirst(p.rows.folders)) await upsert('folders', r)
    for (const r of p.rows.tasks) await upsert('tasks', r)
    for (const r of p.rows.sessions) await upsert('sessions', r)
    for (const r of p.rows.documents) await upsert('documents', { ...r, categoryId: mapCat(r.categoryId) })
    for (const r of p.rows.events) await upsert('events', { ...r, categoryId: mapCat(r.categoryId) })
  }, { timeout: 120_000, maxWait: 10_000 })
  return { added, replaced, skipped }
}

// Lecture SEULE des projets de l'application (base SQLite), pour le Second Brain et le serveur MCP.
// Ouverte en lecture seule : ni l'interface du Second Brain ni Claude ne peuvent modifier les projets par ce chemin.
import { existsSync } from 'fs'
import { DatabaseSync } from 'node:sqlite'
import { dbFile } from '../paths'

export interface SbProject {
  id: string
  name: string
  description: string
  status: string
  priority: string
  currentGoal: string
  knownIssues: string
  category: string | null
  archived: boolean
  updatedAt: string | null
}

export interface SbProjectTask { title: string; status: string; priority: string; dueDate: string | null }
export interface SbProjectSession { tool: string; title: string; summary: string; changes: string; nextSteps: string; occurredAt: string | null }

const toIso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null
  const d = typeof v === 'number' || typeof v === 'bigint' ? new Date(Number(v)) : new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function withDb<T>(fn: (db: DatabaseSync) => T, fallback: T): T {
  const file = dbFile()
  if (!existsSync(file)) return fallback
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout = 3000')
    return fn(db)
  } finally {
    db.close()
  }
}

type Row = Record<string, unknown>
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))

function mapProject(r: Row): SbProject {
  return {
    id: str(r.id), name: str(r.name), description: str(r.description), status: str(r.status), priority: str(r.priority),
    currentGoal: str(r.currentGoal), knownIssues: str(r.knownIssues), category: r.category ? str(r.category) : null,
    archived: r.archivedAt !== null && r.archivedAt !== undefined, updatedAt: toIso(r.updatedAt)
  }
}

const PROJECT_SQL = `SELECT p.id, p.name, p.description, p.status, p.priority, p.currentGoal, p.knownIssues, p.archivedAt, p.updatedAt,
  c.name AS category FROM "Project" p LEFT JOIN "Category" c ON c.id = p.categoryId`

export function listProjects(): SbProject[] {
  return withDb((db) => (db.prepare(`${PROJECT_SQL} ORDER BY p.updatedAt DESC`).all() as Row[]).map(mapProject), [])
}

export function getProject(id: string): SbProject | null {
  return withDb((db) => {
    const r = db.prepare(`${PROJECT_SQL} WHERE p.id = ?`).get(id) as Row | undefined
    return r ? mapProject(r) : null
  }, null)
}

export function projectTasks(id: string): SbProjectTask[] {
  return withDb((db) => (db.prepare('SELECT title, status, priority, dueDate FROM "Task" WHERE projectId = ? ORDER BY updatedAt DESC').all(id) as Row[])
    .map((r) => ({ title: str(r.title), status: str(r.status), priority: str(r.priority), dueDate: toIso(r.dueDate) })), [])
}

export function projectSessions(id: string, limit = 5): SbProjectSession[] {
  return withDb((db) => (db.prepare('SELECT tool, title, summary, changes, nextSteps, occurredAt FROM "Session" WHERE projectId = ? ORDER BY occurredAt DESC LIMIT ?').all(id, limit) as Row[])
    .map((r) => ({ tool: str(r.tool), title: str(r.title), summary: str(r.summary), changes: str(r.changes), nextSteps: str(r.nextSteps), occurredAt: toIso(r.occurredAt) })), [])
}

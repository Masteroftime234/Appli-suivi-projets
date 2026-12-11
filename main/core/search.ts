// Index de la recherche universelle, construit à partir de la base locale.
// L'index est gardé en mémoire et reconstruit seulement quand les données ont changé (voir dataVersion),
// ce qui rend chaque frappe instantanée même avec beaucoup de contenu.

import type { PrismaClient } from '@prisma/client'
import { DOC_KIND_LABELS, DOC_TYPE_LABELS, type DocKind, type DocType } from '../../shared/documents'
import { STATUS_LABELS, type ProjectStatus } from '../../shared/projects'
import { normalize, runSearch, type IndexEntry, type SearchFilter, type SearchResults, type SearchType } from '../../shared/search'
import { TASK_STATUS_LABELS, type TaskStatus } from '../../shared/tasks'

/** Taille maximale du texte indexé par élément (les très longues notes sont indexées sur leurs 100 000 premiers caractères). */
const BODY_LIMIT = 100_000

let version = 0
let cache: { version: number; entries: IndexEntry[] } | null = null

/** À appeler après toute modification des données : le prochain appel reconstruira l'index. */
export function markDataChanged(): void {
  version += 1
}

const day = (d: Date): string => d.toISOString().slice(0, 10)
const frDate = (ymd: string): string => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`

function entry(
  type: SearchType, id: string, title: string, body: string, meta: string, extraMeta: string,
  projectId: string | null, projectName: string | null, target: string | null, updatedAt: Date
): IndexEntry {
  const b = body.length > BODY_LIMIT ? body.slice(0, BODY_LIMIT) : body
  return {
    type, id, title, projectId, projectName, meta, target, body: b,
    nTitle: normalize(title), nBody: normalize(b), nMeta: normalize(`${meta} ${extraMeta} ${projectName ?? ''}`),
    updatedAt: updatedAt.toISOString()
  }
}

export async function buildIndex(db: PrismaClient): Promise<IndexEntry[]> {
  const project = { select: { name: true } } as const
  const [projects, tasks, sessions, documents, events] = await Promise.all([
    db.project.findMany({
      select: { id: true, name: true, description: true, status: true, currentGoal: true, knownIssues: true, archivedAt: true, updatedAt: true, category: { select: { name: true } } }
    }),
    db.task.findMany({
      select: { id: true, title: true, description: true, notes: true, status: true, dueDate: true, updatedAt: true, projectId: true, project }
    }),
    db.session.findMany({
      select: { id: true, tool: true, title: true, url: true, summary: true, changes: true, nextSteps: true, occurredAt: true, updatedAt: true, projectId: true, project }
    }),
    db.document.findMany({
      select: {
        id: true, kind: true, docType: true, title: true, description: true, content: true, url: true, originalName: true,
        updatedAt: true, projectId: true, project, category: { select: { name: true } }
      }
    }),
    db.calendarEvent.findMany({
      select: { id: true, title: true, description: true, startsAt: true, allDay: true, updatedAt: true, projectId: true, project }
    })
  ])
  const out: IndexEntry[] = []
  for (const p of projects) {
    const status = STATUS_LABELS[p.status as ProjectStatus] ?? p.status
    out.push(entry('PROJECT', p.id, p.name, [p.description, p.currentGoal, p.knownIssues].filter(Boolean).join('\n'),
      p.archivedAt ? `${status} · archivé` : status, p.category?.name ?? '', p.id, p.name, null, p.updatedAt))
  }
  for (const t of tasks) {
    const status = TASK_STATUS_LABELS[t.status as TaskStatus] ?? t.status
    const due = t.dueDate ? ` · échéance ${frDate(day(t.dueDate))}` : ''
    out.push(entry('TASK', t.id, t.title, [t.description, t.notes].filter(Boolean).join('\n'), status + due, '',
      t.projectId, t.project.name, null, t.updatedAt))
  }
  for (const s of sessions) {
    const type: SearchType = s.tool === 'CHATGPT' ? 'CHATGPT' : 'CLAUDE'
    out.push(entry(type, s.id, s.title, [s.summary, s.changes, s.nextSteps, s.url].filter(Boolean).join('\n'),
      frDate(day(s.occurredAt)), s.tool === 'CHATGPT' ? 'chatgpt' : 'claude', s.projectId, s.project?.name ?? null, s.url || null, s.updatedAt))
  }
  for (const d of documents) {
    const type: SearchType = d.kind === 'NOTE' ? 'NOTE' : 'DOCUMENT'
    const kind = DOC_KIND_LABELS[d.kind as DocKind] ?? d.kind
    const docType = DOC_TYPE_LABELS[d.docType as DocType] ?? d.docType
    out.push(entry(type, d.id, d.title, [d.description, d.content, d.url, d.originalName].filter(Boolean).join('\n'),
      d.kind === 'NOTE' ? docType : `${kind} · ${docType}`, d.category?.name ?? '', d.projectId, d.project?.name ?? null, null, d.updatedAt))
  }
  for (const e of events) {
    // Date du jour de l'événement pour l'ouvrir au bon endroit du calendrier (journée entière : date stockée ; sinon : instant).
    const target = e.allDay ? day(e.startsAt) : e.startsAt.toISOString()
    out.push(entry('EVENT', e.id, e.title, e.description, e.allDay ? frDate(day(e.startsAt)) : '', '',
      e.projectId, e.project?.name ?? null, target, e.updatedAt))
  }
  return out
}

export async function searchAll(db: PrismaClient, query: string, filter: SearchFilter): Promise<SearchResults> {
  const t0 = Date.now()
  if (!cache || cache.version !== version) {
    const v = version
    cache = { version: v, entries: await buildIndex(db) }
  }
  const r = runSearch(cache.entries, query, filter)
  // Les événements avec heure : l'heure locale est mise en forme ici, au moment de la recherche.
  for (const g of r.groups) {
    if (g.type !== 'EVENT') continue
    for (const it of g.items) {
      if (!it.meta && it.target) {
        const d = new Date(it.target)
        it.meta = d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      }
    }
  }
  return { ...r, tookMs: Date.now() - t0 }
}

/** Pour les tests : oublie l'index en mémoire. */
export function resetSearchCache(): void {
  cache = null
}

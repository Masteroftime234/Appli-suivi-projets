import { isStatsPeriod, type StatsPeriod } from '../../shared/stats'
import { SEARCH_LIMITS, SEARCH_TYPES, type SearchFilter, type SearchType } from '../../shared/search'
import {
  AUTO_FREQUENCIES, EXPORT_ALLOWED, EXPORT_FORMATS, EXPORT_SCOPES, KEEP_CHOICES, parseBackupKind,
  type BackupConfig, type ExportFormat, type ExportScope, type ImportMode
} from '../../shared/backup'
import { isAbsolute } from 'path'
import { AppError } from '../errors'
import {
  LIMITS, PROJECT_PRIORITIES, PROJECT_STATUSES,
  type CategoryInput, type ProjectInput
} from '../../shared/projects'
import { CALENDAR_LIMITS, REMINDER_MINUTES, diffDays, type EventInput } from '../../shared/calendar'
import {
  DOC_KINDS, DOC_LIMITS, DOC_TYPES, type DocKind, type DocumentCreateInput, type DocumentInput, type FolderInput, type ImportOptions
} from '../../shared/documents'
import { safeExternalUrl } from '../../shared/sessions'
import {
  AI_COMMANDS, AI_TOOLS, CONTEXT_LIMIT, SESSION_LIMITS, checkConversationUrl,
  type AiCommand, type AiTool, type AiViewBounds, type ProjectContextInput, type ResumeOptions, type SessionFilter, type SessionInput
} from '../../shared/sessions'
import { TASK_LIMITS, TASK_PRIORITIES, TASK_STATUSES, type TaskInput, type TaskStatus } from '../../shared/tasks'

export function text(value: unknown, field: string, max = 10_000, allowEmpty = false): string {
  if (typeof value !== 'string') throw new AppError('VALIDATION', `${field} doit être du texte.`)
  if (!allowEmpty && value.trim() === '') throw new AppError('VALIDATION', `${field} ne peut pas être vide.`)
  if (value.length > max) throw new AppError('VALIDATION', `${field} est trop long (maximum ${max} caractères).`)
  return value
}

export function settingKey(value: unknown): string {
  const key = text(value, 'La clé', 64)
  if (!/^[a-zA-Z0-9_.-]+$/.test(key) || key.startsWith('__')) {
    throw new AppError('VALIDATION', 'Clé de réglage invalide.')
  }
  return key
}

// ───────── Projets et catégories ─────────
function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('VALIDATION', `${what} est invalide.`)
  }
  return value as Record<string, unknown>
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T
  throw new AppError('VALIDATION', `${field} est invalide.`)
}

export function entityId(value: unknown): string {
  const id = text(value, 'L’identifiant', 64)
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new AppError('VALIDATION', 'Identifiant invalide.')
  return id
}

export function hexColor(value: unknown): string {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return value
  throw new AppError('VALIDATION', 'La couleur est invalide.')
}

function imageData(value: unknown): string {
  const data = text(value, 'L’image', LIMITS.imageChars)
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) {
    throw new AppError('VALIDATION', 'Format d’image non pris en charge (PNG, JPEG ou WebP).')
  }
  return data
}

export function projectInput(raw: unknown): ProjectInput {
  const o = record(raw, 'Le projet')
  return {
    name: text(o.name, 'Le nom', LIMITS.name).trim(),
    description: text(o.description ?? '', 'La description', LIMITS.description, true),
    status: oneOf(o.status, PROJECT_STATUSES, 'Le statut'),
    priority: oneOf(o.priority, PROJECT_PRIORITIES, 'La priorité'),
    icon: text(o.icon ?? '', 'L’icône', LIMITS.icon, true),
    color: hexColor(o.color),
    image: o.image === null || o.image === undefined ? null : imageData(o.image),
    categoryId: o.categoryId === null || o.categoryId === undefined ? null : entityId(o.categoryId)
  }
}

export function categoryInput(raw: unknown): CategoryInput {
  const o = record(raw, 'La catégorie')
  return {
    name: text(o.name, 'Le nom de la catégorie', LIMITS.categoryName).trim(),
    color: hexColor(o.color)
  }
}

export function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new AppError('VALIDATION', `${field} est invalide.`)
  return value
}

// ───────── Tâches ─────────
export function dateOnly(value: unknown): string {
  const s = text(value, 'La date limite', 10)
  const d = new Date(`${s}T00:00:00.000Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw new AppError('VALIDATION', 'La date limite est invalide.')
  }
  return s
}

export function taskStatus(value: unknown): TaskStatus {
  return oneOf(value, TASK_STATUSES, 'Le statut')
}

export function taskInput(raw: unknown): TaskInput {
  const o = record(raw, 'La tâche')
  return {
    title: text(o.title, 'Le titre', TASK_LIMITS.title).trim(),
    description: text(o.description ?? '', 'La description', TASK_LIMITS.description, true),
    notes: text(o.notes ?? '', 'Les notes', TASK_LIMITS.notes, true),
    status: taskStatus(o.status),
    priority: oneOf(o.priority, TASK_PRIORITIES, 'La priorité'),
    dueDate: o.dueDate === null || o.dueDate === undefined || o.dueDate === '' ? null : dateOnly(o.dueDate),
    projectId: entityId(o.projectId)
  }
}

// ───────── Conversations IA, résumé, vues intégrées ─────────
export function aiTool(value: unknown): AiTool {
  return oneOf(value, AI_TOOLS, 'L’outil')
}

export function aiCommand(value: unknown): AiCommand {
  return oneOf(value, AI_COMMANDS, 'La commande')
}

export function sessionInput(raw: unknown): SessionInput {
  const o = record(raw, 'La conversation')
  const tool = aiTool(o.tool)
  const rawUrl = o.url === undefined || o.url === null ? '' : text(o.url, 'L’adresse', SESSION_LIMITS.url, true)
  const check = checkConversationUrl(tool, rawUrl)
  if (!check.ok) throw new AppError('VALIDATION', check.error)
  return {
    tool,
    title: text(o.title, 'Le titre', SESSION_LIMITS.title).trim(),
    url: check.url,
    summary: text(o.summary ?? '', 'Le résumé', SESSION_LIMITS.summary, true),
    changes: text(o.changes ?? '', 'Les modifications', SESSION_LIMITS.changes, true),
    nextSteps: text(o.nextSteps ?? '', 'La prochaine étape', SESSION_LIMITS.nextSteps, true),
    occurredAt: dateOnly(o.occurredAt),
    projectId: o.projectId === null || o.projectId === undefined || o.projectId === '' ? null : entityId(o.projectId)
  }
}

export function sessionFilter(raw: unknown): SessionFilter {
  if (raw === undefined || raw === null) return {}
  const o = record(raw, 'Le filtre')
  const filter: SessionFilter = {}
  if (o.tool !== undefined && o.tool !== null) filter.tool = aiTool(o.tool)
  if (o.projectId !== undefined && o.projectId !== null) filter.projectId = entityId(o.projectId)
  return filter
}

export function projectContextInput(raw: unknown): ProjectContextInput {
  const o = record(raw, 'Le contexte')
  return {
    currentGoal: text(o.currentGoal ?? '', 'L’objectif actuel', CONTEXT_LIMIT, true),
    knownIssues: text(o.knownIssues ?? '', 'Les problèmes connus', CONTEXT_LIMIT, true)
  }
}

export function resumeOptions(raw: unknown): ResumeOptions {
  if (raw === undefined || raw === null) return { includeInstructions: true }
  const o = record(raw, 'Les options')
  return { includeInstructions: o.includeInstructions === undefined ? true : bool(o.includeInstructions, 'L’option') }
}

export function viewBounds(raw: unknown): AiViewBounds {
  const o = record(raw, 'La zone')
  const n = (v: unknown, min: number): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > 20_000) throw new AppError('VALIDATION', 'La zone est invalide.')
    return v
  }
  return { x: n(o.x, -20_000), y: n(o.y, -20_000), width: n(o.width, 0), height: n(o.height, 0) }
}

// ───────── Documents, notes, liens, dossiers ─────────
const nullableId = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : entityId(v))

export function createKind(raw: unknown): 'NOTE' | 'LINK' {
  const kind = oneOf(record(raw, 'Le document').kind, DOC_KINDS, 'Le type de document')
  if (kind === 'FILE') throw new AppError('VALIDATION', 'Les fichiers s’ajoutent avec « Importer des fichiers ».')
  return kind
}

export function linkUrl(value: unknown): string {
  const raw = text(value, 'L’adresse du lien', DOC_LIMITS.url).trim()
  const safe = safeExternalUrl(raw)
  if (!safe) throw new AppError('VALIDATION', 'Adresse invalide : un lien doit commencer par https://')
  return safe
}

/** `kind` est celui du document (connu côté serveur), jamais celui envoyé par l'interface lors d'une modification. */
export function documentInput(raw: unknown, kind: DocKind): DocumentInput {
  const o = record(raw, 'Le document')
  const url = kind === 'LINK' ? linkUrl(o.url) : ''
  let title = text(o.title ?? '', 'Le titre', DOC_LIMITS.title, kind === 'LINK').trim()
  if (title === '' && kind === 'LINK') title = new URL(url).hostname
  return {
    docType: oneOf(o.docType, DOC_TYPES, 'Le type de contenu'),
    title,
    description: text(o.description ?? '', 'La description', DOC_LIMITS.description, true),
    content: kind === 'NOTE' ? text(o.content ?? '', 'Le contenu', DOC_LIMITS.content, true) : '',
    url,
    favorite: o.favorite === undefined ? false : bool(o.favorite, 'Le favori'),
    projectId: nullableId(o.projectId),
    folderId: nullableId(o.folderId),
    categoryId: nullableId(o.categoryId)
  }
}

export function documentCreateInput(raw: unknown): DocumentCreateInput {
  const kind = createKind(raw)
  return { ...documentInput(raw, kind), kind }
}

export function folderInput(raw: unknown): FolderInput {
  const o = record(raw, 'Le dossier')
  return {
    name: text(o.name, 'Le nom du dossier', DOC_LIMITS.folderName).trim(),
    parentId: nullableId(o.parentId),
    projectId: nullableId(o.projectId)
  }
}

export function folderName(value: unknown): string {
  return text(value, 'Le nom du dossier', DOC_LIMITS.folderName).trim()
}

export function importOptions(raw: unknown): ImportOptions {
  const o = record(raw ?? {}, 'Les options d’importation')
  return {
    projectId: nullableId(o.projectId),
    folderId: nullableId(o.folderId),
    docType: o.docType === undefined ? 'OTHER' : oneOf(o.docType, DOC_TYPES, 'Le type de contenu'),
    categoryId: nullableId(o.categoryId)
  }
}

export function searchQuery(value: unknown): string {
  return text(value ?? '', 'La recherche', DOC_LIMITS.query, true).trim()
}

export function nullableEntityId(value: unknown): string | null {
  return nullableId(value)
}

// ───────── Calendrier ─────────
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/

/** Instant ISO avec fuseau (Z ou +hh:mm), renvoyé normalisé en UTC. Les dates impossibles (30 février, 24 h…) sont refusées au lieu d'être « corrigées » en silence. */
export function instant(value: unknown, field: string): string {
  const s = text(value, field, 40)
  const invalid = new AppError('VALIDATION', `${field} est invalide.`)
  const m = INSTANT_RE.exec(s)
  if (!m) throw invalid
  const [y, mo, d, h, mi, sec] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)]
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d || h > 23 || mi > 59 || sec > 59) throw invalid
  if (m[7] !== 'Z' && (+m[7].slice(1, 3) > 14 || +m[7].slice(4, 6) > 59)) throw invalid
  const dt = new Date(s)
  if (Number.isNaN(dt.getTime())) throw invalid
  if (y < 1970 || y > 2100) throw new AppError('VALIDATION', `${field} est hors limites (1970–2100).`)
  return dt.toISOString()
}

export function eventInput(raw: unknown): EventInput {
  const o = record(raw, 'L’événement')
  if (o.allDay !== undefined && typeof o.allDay !== 'boolean') throw new AppError('VALIDATION', 'L’option « journée entière » est invalide.')
  const allDay = o.allDay === true
  const start = allDay ? dateOnly(o.start) : instant(o.start, 'Le début')
  const end = o.end === null || o.end === undefined || o.end === '' ? null : allDay ? dateOnly(o.end) : instant(o.end, 'La fin')
  if (end !== null) {
    if (end < start) throw new AppError('VALIDATION', 'La fin doit être après le début.')
    const span = allDay ? diffDays(start, end) : (new Date(end).getTime() - new Date(start).getTime()) / 86_400_000
    if (span > CALENDAR_LIMITS.maxSpanDays) throw new AppError('VALIDATION', `Un événement ne peut pas dépasser ${CALENDAR_LIMITS.maxSpanDays} jours.`)
  }
  let reminderMinutes: number | null = null
  if (o.reminderMinutes !== null && o.reminderMinutes !== undefined) {
    const r = o.reminderMinutes
    if (typeof r !== 'number' || !(REMINDER_MINUTES as readonly number[]).includes(r)) throw new AppError('VALIDATION', 'Le rappel est invalide.')
    if (allDay && r % 1440 !== 0) throw new AppError('VALIDATION', 'Pour un événement sur la journée entière, choisis le jour même, la veille ou l’avant-veille.')
    reminderMinutes = r
  }
  return {
    title: text(o.title, 'Le titre', CALENDAR_LIMITS.title).trim(),
    description: text(o.description ?? '', 'La description', CALENDAR_LIMITS.description, true),
    allDay,
    start,
    end,
    projectId: nullableId(o.projectId),
    categoryId: nullableId(o.categoryId),
    reminderMinutes
  }
}

// ───────── Statistiques, recherche, sauvegardes ─────────

export function statsPeriod(value: unknown): StatsPeriod {
  if (!isStatsPeriod(value)) throw new AppError('VALIDATION', 'Période invalide.')
  return value
}

export function globalSearchQuery(value: unknown): string {
  return text(value ?? '', 'La recherche', SEARCH_LIMITS.query, true).trim()
}

export function searchFilter(raw: unknown): SearchFilter {
  if (raw === undefined || raw === null) return { types: [], projectId: null }
  const o = record(raw, 'Le filtre')
  if (!Array.isArray(o.types) || o.types.length > SEARCH_TYPES.length) throw new AppError('VALIDATION', 'Filtre de recherche invalide.')
  const types = o.types.map((t) => oneOf<SearchType>(t, SEARCH_TYPES, 'Le type'))
  return { types: [...new Set(types)], projectId: nullableId(o.projectId) }
}

export function backupConfig(raw: unknown): BackupConfig {
  const o = record(raw, 'La configuration')
  const folder = o.folder === null ? null : text(o.folder, 'Le dossier', 1000)
  if (folder !== null && !isAbsolute(folder)) throw new AppError('VALIDATION', 'Le dossier de sauvegarde doit être un chemin complet.')
  const keep = o.keep
  if (typeof keep !== 'number' || !(KEEP_CHOICES as readonly number[]).includes(keep)) throw new AppError('VALIDATION', 'Nombre de sauvegardes à garder invalide.')
  return { folder, auto: oneOf(o.auto, AUTO_FREQUENCIES, 'La fréquence'), keep }
}

/** Nom d'une sauvegarde de l'historique : un simple nom de fichier, jamais un chemin. */
export function backupName(value: unknown): string {
  const name = text(value, 'Le nom de la sauvegarde', 200)
  if (!/^[\w.-]+\.zip$/.test(name) || parseBackupKind(name) === null) throw new AppError('VALIDATION', 'Nom de sauvegarde invalide.')
  return name
}

export function exportChoice(scope: unknown, format: unknown): { scope: ExportScope; format: ExportFormat } {
  const s = oneOf(scope, EXPORT_SCOPES, 'Le type d’export')
  const f = oneOf(format, EXPORT_FORMATS, 'Le format')
  if (!EXPORT_ALLOWED[s].includes(f)) throw new AppError('VALIDATION', 'Ce format n’est pas proposé pour cet export.')
  return { scope: s, format: f }
}

export function importMode(value: unknown): ImportMode {
  return oneOf<ImportMode>(value, ['merge-skip', 'merge-replace', 'replace-all'], 'Le mode d’import')
}

export function token(value: unknown): string {
  const v = text(value, 'Le jeton', 64)
  if (!/^[a-f0-9-]{36}$/.test(v)) throw new AppError('VALIDATION', 'Jeton invalide.')
  return v
}

// Sauvegardes, exportations et importations : types partagés et règles pures (CSV, noms de fichiers…).

export const BACKUP_FORMAT = 'suivi-projets-ia-backup'
export const EXPORT_FORMAT = 'suivi-projets-ia-export'
export const BACKUP_FORMAT_VERSION = 1

export const AUTO_FREQUENCIES = ['off', 'daily', 'weekly'] as const
export type AutoFrequency = (typeof AUTO_FREQUENCIES)[number]
export const AUTO_LABELS: Record<AutoFrequency, string> = { off: 'Désactivée', daily: 'Chaque jour', weekly: 'Chaque semaine' }
export const AUTO_INTERVAL_MS: Record<Exclude<AutoFrequency, 'off'>, number> = { daily: 86_400_000, weekly: 7 * 86_400_000 }
/** Nombre de sauvegardes AUTOMATIQUES conservées (les sauvegardes manuelles ne sont jamais supprimées automatiquement). 0 = toutes. */
export const KEEP_CHOICES = [5, 10, 20, 50, 0] as const

export type BackupKind = 'manual' | 'auto' | 'safety'
export const BACKUP_KIND_LABELS: Record<BackupKind, string> = {
  manual: 'Manuelle',
  auto: 'Automatique',
  safety: 'Sécurité (avant restauration ou import)'
}

export interface BackupConfig {
  /** Dossier de destination ; null = dossier par défaut (<données>/backups). */
  folder: string | null
  auto: AutoFrequency
  keep: number
}
export const DEFAULT_BACKUP_CONFIG: BackupConfig = { folder: null, auto: 'daily', keep: 10 }

export interface ManifestEntry { path: string; size: number; sha256: string }
export interface BackupManifest {
  format: typeof BACKUP_FORMAT
  formatVersion: number
  kind: BackupKind
  createdAt: string
  appVersion: string
  schemaVersion: number
  counts: Record<string, number>
  entries: ManifestEntry[]
}

export interface BackupInfo {
  path: string
  fileName: string
  sizeBytes: number
  createdAt: string
  kind: BackupKind | null
  schemaVersion: number | null
  counts: Record<string, number> | null
}

export interface VerifyReport {
  ok: boolean
  /** Problèmes bloquants (la restauration est refusée). */
  problems: string[]
  /** Remarques non bloquantes. */
  warnings: string[]
  manifest: BackupManifest | null
  counts: Record<string, number> | null
}

export const EXPORT_SCOPES = ['projects', 'tasks', 'sessions', 'notes', 'all'] as const
export type ExportScope = (typeof EXPORT_SCOPES)[number]
export const EXPORT_SCOPE_LABELS: Record<ExportScope, string> = {
  projects: 'Projets', tasks: 'Tâches', sessions: 'Sessions', notes: 'Notes', all: 'Toutes les données'
}
export const EXPORT_FORMATS = ['json', 'csv', 'zip'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

/** Formats proposés pour chaque type d'export (ZIP = sauvegarde complète avec les fichiers). */
export const EXPORT_ALLOWED: Record<ExportScope, ExportFormat[]> = {
  projects: ['json', 'csv'],
  tasks: ['json', 'csv'],
  sessions: ['json', 'csv'],
  notes: ['json', 'csv'],
  all: ['json', 'zip']
}

export interface ExportResult { canceled: boolean; path: string | null; count: number }

export const IMPORT_TABLES = ['categories', 'projects', 'folders', 'tasks', 'sessions', 'documents', 'events'] as const
export type ImportTable = (typeof IMPORT_TABLES)[number]
export const IMPORT_TABLE_LABELS: Record<ImportTable, string> = {
  categories: 'Catégories', projects: 'Projets', folders: 'Dossiers', tasks: 'Tâches', sessions: 'Sessions', documents: 'Notes et documents', events: 'Événements'
}

export interface ImportTableReport {
  /** Lignes valides dans le fichier. */
  total: number
  /** Absentes de l'application : seront ajoutées. */
  added: number
  /** Déjà présentes (même identifiant, ou même nom pour une catégorie). */
  duplicates: number
  /** Parmi les doublons, ceux dont le contenu est différent de la version actuelle. */
  changed: number
  /** Lignes refusées (invalides ou liées à un élément introuvable). */
  rejected: number
}

export interface ImportAnalysis {
  /** Jeton de l'analyse, à renvoyer pour appliquer l'import. */
  token: string
  source: 'zip' | 'json'
  fileName: string
  ok: boolean
  problems: string[]
  warnings: string[]
  tables: Record<ImportTable, ImportTableReport>
  /** ZIP uniquement : la sauvegarde peut aussi remplacer toutes les données (restauration). */
  canReplaceAll: boolean
}

export type ImportMode = 'merge-skip' | 'merge-replace' | 'replace-all'
export interface ImportOutcome { mode: ImportMode; added: number; replaced: number; skipped: number; safetyBackup: string | null; restartRequired: boolean }

// ───────── Noms de fichiers ─────────

const pad = (n: number): string => String(n).padStart(2, '0')

/** Nom d'une sauvegarde : jamais réutilisé grâce à l'horodatage à la seconde (+ suffixe si besoin, voir uniqueName). */
export function backupFileName(kind: BackupKind, d: Date): string {
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  return `suivi-projets-ia_${kind}_${stamp}.zip`
}

export function parseBackupKind(fileName: string): BackupKind | null {
  const m = /^suivi-projets-ia_(manual|auto|safety)_/.exec(fileName)
  return m ? (m[1] as BackupKind) : null
}

/** Ajoute -2, -3… avant l'extension tant que le nom est déjà pris : une sauvegarde n'en écrase jamais une autre. */
export function uniqueName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let i = 2; i < 10_000; i++) {
    const n = `${base}-${i}${ext}`
    if (!taken(n)) return n
  }
  throw new Error('Impossible de trouver un nom de fichier libre.')
}

/** Sauvegardes automatiques à supprimer pour n'en garder que `keep` (les plus récentes). Les autres types ne sont jamais concernés. */
export function autoBackupsToPrune(items: { fileName: string; createdAt: string }[], keep: number): string[] {
  if (keep <= 0) return []
  const autos = items.filter((i) => parseBackupKind(i.fileName) === 'auto').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return autos.slice(keep).map((i) => i.fileName)
}

/** Une sauvegarde automatique est-elle due ? */
export function autoBackupDue(freq: AutoFrequency, lastIso: string | null, now: Date): boolean {
  if (freq === 'off') return false
  if (!lastIso) return true
  const last = new Date(lastIso).getTime()
  if (Number.isNaN(last)) return true
  return now.getTime() - last >= AUTO_INTERVAL_MS[freq]
}

/** Chemin interne d'une archive accepté à la restauration : uniquement nos dossiers, jamais de « .. » ni de chemin absolu. */
export function isSafeArchivePath(p: string): boolean {
  if (p.length === 0 || p.length > 400 || p.includes('\\') || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return false
  const parts = p.split('/')
  if (parts.some((s) => s === '' || s === '.' || s === '..')) return false
  if (p === 'manifest.json' || p === 'data.json' || p === 'data/suivi-projets.db') return true
  return parts[0] === 'files' && parts.length >= 2
}

// ───────── CSV ─────────

/** Cellule CSV (séparateur « ; » pour Excel en français). Les cellules qui commencent par = + - @ sont neutralisées (injection de formules). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Tableau CSV complet, encodé avec BOM pour qu'Excel lise correctement les accents. */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(';'), ...rows.map((r) => r.map(csvCell).join(';'))]
  return '﻿' + lines.join('\r\n') + '\r\n'
}

// Documents, notes, liens, fichiers : types, règles de chemins, recherche. Fonctions pures et testables.

export const DOC_KINDS = ['NOTE', 'FILE', 'LINK'] as const
export type DocKind = (typeof DOC_KINDS)[number]
export const DOC_KIND_LABELS: Record<DocKind, string> = { NOTE: 'Note', FILE: 'Fichier', LINK: 'Lien' }

export const DOC_TYPES = ['SPEC', 'TECH', 'IDEA', 'SCRIPT', 'DEVNOTES', 'LINKS', 'OTHER'] as const
export type DocType = (typeof DOC_TYPES)[number]
export const DOC_TYPE_LABELS: Record<DocType, string> = {
  SPEC: 'Cahier des charges',
  TECH: 'Documentation technique',
  IDEA: 'Idées',
  SCRIPT: 'Scripts',
  DEVNOTES: 'Notes de développement',
  LINKS: 'Liens utiles',
  OTHER: 'Autre'
}

export const DOC_LIMITS = {
  title: 200,
  description: 5_000,
  content: 500_000,
  url: 2_000,
  folderName: 80,
  query: 200,
  fileBytes: 200 * 1024 * 1024,
  importFiles: 50,
  folderDepth: 8
} as const

export interface DocProjectRef { id: string; name: string; color: string; icon: string }
export interface DocCategoryRef { id: string; name: string; color: string }

export interface DocumentDTO {
  id: string
  kind: DocKind
  docType: DocType
  title: string
  description: string
  /** Contenu complet d'une note. Vide dans les listes (voir `excerpt`). */
  content: string
  excerpt: string
  url: string
  originalName: string
  mimeType: string
  sizeBytes: number
  sha256: string
  favorite: boolean
  /** Fichier enregistré mais introuvable sur le disque. */
  fileMissing: boolean
  /** Le fichier peut être ouvert directement avec l'application par défaut (liste blanche de types sûrs). */
  openable: boolean
  projectId: string | null
  project: DocProjectRef | null
  folderId: string | null
  categoryId: string | null
  category: DocCategoryRef | null
  createdAt: string
  updatedAt: string
}

export interface DocumentInput {
  docType: DocType
  title: string
  description: string
  content: string
  url: string
  favorite: boolean
  projectId: string | null
  folderId: string | null
  categoryId: string | null
}
export type DocumentCreateInput = DocumentInput & { kind: 'NOTE' | 'LINK' }

export interface FolderDTO { id: string; name: string; parentId: string | null; projectId: string | null; createdAt: string; updatedAt: string }
export interface FolderInput { name: string; parentId: string | null; projectId: string | null }

export interface ImportOptions { projectId: string | null; folderId: string | null; docType: DocType; categoryId: string | null }
export interface ImportResult {
  canceled: boolean
  imported: DocumentDTO[]
  /** Fichiers dont le contenu était déjà stocké : réutilisés, aucun doublon sur le disque. */
  reused: number
  skipped: { name: string; reason: string }[]
}
export interface SearchHit { id: string; snippet: string }

// ───────── Texte ─────────

export const normalizeText = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} Ko`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} Mo`
  return `${(n / 1024 ** 3).toFixed(1)} Go`
}

/** Début d'une note sans la mise en forme Markdown, pour les listes. */
export function excerptOf(content: string, max = 200): string {
  const plain = content
    .replace(/```\w*/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? plain.slice(0, max).trimEnd() + '…' : plain
}

// ───────── Fichiers : extensions et ouverture ─────────

/** Extension en minuscules. Les points et espaces finaux sont ignorés (Windows les ignore aussi : « a.exe. » est « a.exe »). */
export function fileExtension(name: string): string {
  const base = name.replace(/[\s.]+$/, '')
  const i = base.lastIndexOf('.')
  return i < 0 ? '' : base.slice(i + 1).toLowerCase()
}

// Types ouverts directement avec l'application par défaut. Tout le reste (exécutables, scripts, macros, pages web…)
// n'est jamais lancé automatiquement : on propose « Afficher dans le dossier ».
const OPENABLE = new Set([
  'pdf', 'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yml', 'yaml', 'log',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp',
  'mp3', 'wav', 'ogg', 'm4a', 'mp4', 'mov', 'webm'
])

/** Vrai seulement si TOUS les noms fournis ont une extension de la liste blanche. */
export function canOpenDirectly(...names: string[]): boolean {
  return names.length > 0 && names.every((n) => OPENABLE.has(fileExtension(n)))
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', xml: 'application/xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm'
}
export const mimeFromName = (name: string): string => MIME[fileExtension(name)] ?? 'application/octet-stream'

// ───────── Fichiers : chemins de stockage ─────────
// Organisation sur le disque : files/<2 premiers caractères du hash>/<hash SHA-256>/<nom du fichier>.
// Le même contenu n'est stocké qu'une fois. Le chemin enregistré en base est relatif (déplacer le dossier de données ne casse rien).

/** Nom de fichier sûr pour tous les systèmes : sans séparateurs, sans caractères réservés, sans nom d'appareil Windows. */
export function safeStoredName(original: string): string {
  const base = original.split(/[\\/]/).pop() ?? ''
  let name = base.normalize('NFC').replace(/[\u0000-\u001f<>:"|?*\\/]/g, '_').replace(/^[\s.]+/, '').replace(/[\s.]+$/, '')
  if (name === '') name = 'fichier'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)) name = '_' + name
  if (name.length > 100) {
    const ext = /\.[A-Za-z0-9]{1,10}$/.exec(name)?.[0] ?? ''
    name = name.slice(0, 100 - ext.length) + ext
  }
  return name
}

export function storageRelPath(sha256: string, storedName: string): string {
  return `${sha256.slice(0, 2)}/${sha256}/${storedName}`
}

/** Un chemin enregistré en base est accepté seulement s'il a exactement la forme produite par l'application. */
export function isValidStoredPath(rel: string): boolean {
  const m = /^([0-9a-f]{2})\/([0-9a-f]{64})\/([^\\/:*?"<>|\u0000-\u001f]{1,120})$/.exec(rel)
  if (!m || m[2].slice(0, 2) !== m[1]) return false
  const name = m[3]
  return name !== '.' && name !== '..' && !/[\s.]$/.test(name)
}

// ───────── Recherche ─────────

export interface SearchableDoc {
  id: string
  kind: DocKind
  docType: DocType
  title: string
  description: string
  content: string
  url: string
  originalName: string
  categoryName: string
  projectName: string
}

function makeSnippet(doc: SearchableDoc, tokens: string[]): string {
  const source = doc.content || doc.description || doc.url || doc.originalName
  const norm = normalizeText(source)
  let idx = -1
  if (norm.length === source.length) {
    for (const t of tokens) {
      const i = norm.indexOf(t)
      if (i >= 0 && (idx < 0 || i < idx)) idx = i
    }
  }
  const from = Math.max(0, idx - 50)
  const to = Math.min(source.length, (idx < 0 ? 0 : idx) + 110 + (idx < 0 ? 40 : 0))
  const piece = source.slice(from, to).replace(/\s+/g, ' ').trim()
  return (from > 0 ? '…' : '') + piece + (to < source.length ? '…' : '')
}

/** Recherche tous les mots (sans tenir compte des accents ni des majuscules) dans le titre, le contenu, l'URL, le nom du fichier, la catégorie, le projet et le type. */
export function searchDocuments<T extends SearchableDoc>(docs: T[], query: string): { doc: T; snippet: string; score: number }[] {
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return []
  const out: { doc: T; snippet: string; score: number }[] = []
  for (const doc of docs) {
    const title = normalizeText(doc.title)
    const body = normalizeText(`${doc.description} ${doc.content} ${doc.url} ${doc.originalName}`)
    const meta = normalizeText(`${doc.categoryName} ${doc.projectName} ${DOC_TYPE_LABELS[doc.docType]}`)
    let score = 0
    let all = true
    for (const t of tokens) {
      const a = title.includes(t)
      const b = body.includes(t)
      const c = meta.includes(t)
      if (!a && !b && !c) { all = false; break }
      score += (a ? 5 : 0) + (b ? 2 : 0) + (c ? 1 : 0)
    }
    if (all) out.push({ doc, snippet: makeSnippet(doc, tokens), score })
  }
  return out.sort((x, y) => y.score - x.score)
}

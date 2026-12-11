// Opérations sur les notes d'un coffre, communes à l'application et au serveur MCP.
// Toute écriture passe par TrackedStore : journalisée (qui, quand, quoi), versionnée et annulable.
import { copyFile, lstat, mkdir, readdir, rmdir, stat } from 'fs/promises'
import { basename, extname, join } from 'path'
import type {
  SbBacklink, SbChange, SbCreateInput, SbGraph, SbLink, SbNote, SbNoteSummary, SbTreeNode, SbValue
} from '../../shared/secondbrain'
import {
  INTERNAL_DIR, SecondBrainError, normalizeNotePath, normalizeRelPath, parseNote, patchFrontmatter,
  resolveInside, rewriteWikilinks, sanitizeFileName, type ChangeContext, type FmValue
} from './core'
import type { SbVault } from './vault'

export const DAILY_FOLDER = '05_Notes quotidiennes'
export const TEMPLATE_FOLDER = '06_Templates'
export const ATTACH_FOLDER = '07_Ressources'
export const DAILY_TEMPLATE = `${TEMPLATE_FOLDER}/Note quotidienne.md`
const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024

const stem = (p: string): string => basename(p).replace(/\.md$/i, '')
const pad = (n: number): string => String(n).padStart(2, '0')
export const localDate = (d = new Date()): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const localTime = (d = new Date()): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`

/* -- favoris (.secondbrain/app-state.json) ------------------------------------ */

interface AppState { favorites: string[] }

export async function getFavorites(v: SbVault): Promise<Set<string>> {
  const s = await v.readJson<AppState>('app-state.json', { favorites: [] })
  return new Set(Array.isArray(s.favorites) ? s.favorites.filter((x) => typeof x === 'string') : [])
}

export async function setFavorite(v: SbVault, path: string, favorite: boolean): Promise<void> {
  const rel = normalizeNotePath(path)
  const favs = await getFavorites(v)
  if (favorite) favs.add(rel)
  else favs.delete(rel)
  await v.writeJson('app-state.json', { favorites: [...favs].sort() })
}

async function renameFavorite(v: SbVault, from: string, to: string | null): Promise<void> {
  const favs = await getFavorites(v)
  if (!favs.has(from)) return
  favs.delete(from)
  if (to) favs.add(to)
  await v.writeJson('app-state.json', { favorites: [...favs].sort() })
}

/* -- arborescence ---------------------------------------------------------------- */

export async function tree(v: SbVault): Promise<SbTreeNode[]> {
  await v.index.idle()
  const titles = new Map(v.index.listNotes({ includeObsolete: true, limit: 100000 }).map((n) => [n.path, n.title]))
  const favs = await getFavorites(v)
  const walk = async (rel: string, depth: number): Promise<SbTreeNode[]> => {
    if (depth > 20) return []
    const abs = rel ? join(v.root, ...rel.split('/')) : v.root
    const entries = await readdir(abs, { withFileTypes: true })
    const folders: SbTreeNode[] = []
    const files: SbTreeNode[] = []
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) folders.push({ name: e.name, path: p, kind: 'folder', children: await walk(p, depth + 1) })
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        files.push({ name: e.name.slice(0, -3), path: p, kind: 'note', title: titles.get(p) ?? e.name.slice(0, -3), favorite: favs.has(p) })
      } else if (e.isFile()) files.push({ name: e.name, path: p, kind: 'file' })
    }
    const byName = (a: SbTreeNode, b: SbTreeNode): number => a.name.localeCompare(b.name, 'fr', { numeric: true })
    return [...folders.sort(byName), ...files.sort(byName)]
  }
  return walk('', 0)
}

/* -- lecture ------------------------------------------------------------------- */

const asValue = (v: FmValue): SbValue => v

export async function readNote(v: SbVault, path: string): Promise<SbNote> {
  const rel = normalizeNotePath(path)
  const file = await v.tracked.store.read(rel)
  await v.index.idle()
  const parsed = parseNote(file.content)
  const props: Record<string, SbValue> = {}
  for (const [k, val] of Object.entries(parsed.fm.toObject())) props[k] = asValue(val)
  const indexed = v.index.getNote(file.path)
  let outlinks: SbLink[] = []
  let backlinks: SbBacklink[] = []
  if (indexed) {
    outlinks = v.index.outlinks(file.path).filter((l) => !l.embed).map((l) => ({ raw: l.raw, target: l.target, alias: l.alias, line: l.line }))
    const seen = new Set<string>()
    backlinks = v.index.backlinks(file.path).filter((b) => (seen.has(b.path) ? false : (seen.add(b.path), true)))
      .map((b) => ({ path: b.path, title: b.title, line: b.line }))
  }
  const favs = await getFavorites(v)
  const st = await stat(join(v.root, ...file.path.split('/')))
  return {
    path: file.path, title: indexed?.title ?? stem(file.path), content: file.content, hash: file.hash, props,
    tags: indexed?.tags ?? [], outlinks, backlinks, favorite: favs.has(file.path), mtimeMs: st.mtimeMs
  }
}

export function toSummary(n: { path: string; title: string; type: string | null; statut: string | null; projet: string | null; importance: string | null; tags: string[]; mtimeMs: number }): SbNoteSummary {
  return { path: n.path, title: n.title, type: n.type, statut: n.statut, projet: n.projet, importance: n.importance, tags: n.tags, mtimeMs: n.mtimeMs }
}

/* -- création / modification ----------------------------------------------------- */

export function renderTemplate(text: string, vars: { title: string; date?: string; time?: string }): string {
  const date = vars.date ?? localDate()
  const time = vars.time ?? localTime()
  // Variables des modèles d'Obsidian : {{title}}, {{date}}, {{time}} (formats simples).
  return text.replace(/\{\{\s*(title|date|time)(?::[^}]*)?\s*\}\}/gi, (_m, name: string) =>
    name.toLowerCase() === 'title' ? vars.title : name.toLowerCase() === 'date' ? date : time)
}

async function uniquePath(v: SbVault, folder: string, title: string): Promise<string> {
  const base = sanitizeFileName(title)
  for (let i = 1; i < 1000; i++) {
    const rel = `${folder ? folder + '/' : ''}${i === 1 ? base : `${base} ${i}`}.md`
    if (!(await v.tracked.store.exists(rel))) return rel
  }
  throw new SecondBrainError('ALREADY_EXISTS', 'Trop de notes portent déjà ce nom.')
}

function cleanProps(props: Record<string, SbValue | null> | undefined): Record<string, FmValue | undefined> {
  const out: Record<string, FmValue | undefined> = {}
  for (const [k, val] of Object.entries(props ?? {})) {
    if (!/^[\p{L}\p{N}_\- ]{1,60}$/u.test(k)) throw new SecondBrainError('INVALID_METADATA', `Nom de propriété invalide : « ${k} ».`)
    if (val === null) out[k] = undefined
    else if (Array.isArray(val)) out[k] = val.map(String)
    else if (['string', 'number', 'boolean'].includes(typeof val)) out[k] = val
    else throw new SecondBrainError('INVALID_METADATA', `Valeur invalide pour « ${k} ».`)
  }
  return out
}

export async function createNote(v: SbVault, input: SbCreateInput, ctx: ChangeContext): Promise<SbNote> {
  const folder = input.folder.trim() === '' ? '' : normalizeRelPath(input.folder)
  if (folder.split('/')[0] === INTERNAL_DIR) throw new SecondBrainError('FORBIDDEN_PATH', 'Dossier interne interdit.')
  const title = input.title.trim() || 'Sans titre'
  const rel = await uniquePath(v, folder, title)
  let content: string
  if (input.template) {
    const tpl = await v.tracked.store.read(normalizeNotePath(input.template))
    content = renderTemplate(tpl.content, { title })
  } else {
    content = input.body && input.body.trim() !== '' ? input.body : `# ${title}\n\n`
  }
  const props = cleanProps(input.props)
  if (Object.keys(props).length > 0) content = patchFrontmatter(content, props)
  if (folder) await v.tracked.store.createFolder(folder)
  await v.tracked.create(rel, content, ctx)
  await v.index.idle()
  return readNote(v, rel)
}

export async function updateNote(v: SbVault, path: string, content: string, expectedHash: string, ctx: ChangeContext): Promise<SbNote> {
  const rel = normalizeNotePath(path)
  await v.tracked.update(rel, content, expectedHash, ctx)
  await v.index.idle()
  return readNote(v, rel)
}

export async function setProps(v: SbVault, path: string, props: Record<string, SbValue | null>, expectedHash: string, ctx: ChangeContext): Promise<SbNote> {
  const rel = normalizeNotePath(path)
  const current = await v.tracked.store.read(rel)
  if (current.hash !== expectedHash) throw new SecondBrainError('CONFLICT', 'La note a été modifiée entre-temps : rouvre-la avant de changer ses propriétés.')
  return updateNote(v, rel, patchFrontmatter(current.content, cleanProps(props)), expectedHash, ctx)
}

/**
 * Déplace ou renomme une note. Si son nom change, les liens [[Ancien nom]] des autres notes sont mis à jour
 * (comme Obsidian) ; chaque note modifiée est journalisée dans la même session, donc annulable d'un coup.
 */
export async function moveNote(v: SbVault, from: string, to: string, ctx: ChangeContext): Promise<{ note: SbNote; relinked: number }> {
  const src = normalizeNotePath(from)
  let dest = normalizeRelPath(to)
  if (!dest.toLowerCase().endsWith('.md')) dest += '.md'
  dest = normalizeNotePath(dest)
  if (dest.split('/')[0] === INTERNAL_DIR) throw new SecondBrainError('FORBIDDEN_PATH', 'Dossier interne interdit.')
  await v.index.idle()
  const backlinks = v.index.getNote(src) ? v.index.backlinks(src) : []
  const session = ctx.sessionId ?? `move_${Date.now().toString(36)}`
  const c = { ...ctx, sessionId: session }
  const folder = dest.includes('/') ? dest.slice(0, dest.lastIndexOf('/')) : ''
  if (folder) await v.tracked.store.createFolder(folder)
  await v.tracked.move(src, dest, c)
  let relinked = 0
  const oldName = stem(src)
  const newName = stem(dest)
  if (oldName !== newName) {
    for (const source of [...new Set(backlinks.map((b) => (b.path === src ? dest : b.path)))]) {
      const file = await v.tracked.store.read(source)
      const r = rewriteWikilinks(file.content, (name) => (name.split('/').pop()?.toLowerCase() === oldName.toLowerCase() ? newName : null))
      if (r.replaced > 0) {
        await v.tracked.update(source, r.text, file.hash, c)
        relinked += r.replaced
      }
    }
  }
  await renameFavorite(v, src, dest)
  await v.index.idle()
  return { note: await readNote(v, dest), relinked }
}

export async function removeNote(v: SbVault, path: string, expectedHash: string, ctx: ChangeContext): Promise<void> {
  const rel = normalizeNotePath(path)
  await v.tracked.remove(rel, expectedHash, ctx)
  await renameFavorite(v, rel, null)
  await v.index.idle()
}

export async function createFolder(v: SbVault, path: string): Promise<string> {
  const rel = normalizeRelPath(path)
  if (rel.split('/')[0] === INTERNAL_DIR) throw new SecondBrainError('FORBIDDEN_PATH', 'Dossier interne interdit.')
  return v.tracked.store.createFolder(rel)
}

/** Supprime un dossier VIDE uniquement (les notes se suppriment une par une, avec confirmation). */
export async function removeFolder(v: SbVault, path: string): Promise<void> {
  const { abs } = resolveInside(v.root, normalizeRelPath(path))
  const entries = await readdir(abs)
  if (entries.length > 0) throw new SecondBrainError('CONFLICT', 'Le dossier n’est pas vide : déplace ou supprime d’abord ses notes.')
  await rmdir(abs)
}

/* -- notes quotidiennes et modèles -------------------------------------------------- */

const DEFAULT_DAILY = `# {{date}}\n\n## À faire\n\n- \n\n## Notes\n\n## Décisions\n\n## Prochaine étape\n\n`

export async function dailyNote(v: SbVault, date: string | undefined, ctx: ChangeContext): Promise<SbNote> {
  const d = date ?? localDate()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new SecondBrainError('INVALID_METADATA', 'Date attendue au format AAAA-MM-JJ.')
  const rel = `${DAILY_FOLDER}/${d}.md`
  if (await v.tracked.store.exists(rel)) return readNote(v, rel)
  const tpl = await v.tracked.store.readIfExists(DAILY_TEMPLATE)
  const content = patchFrontmatter(renderTemplate(tpl?.content ?? DEFAULT_DAILY, { title: d, date: d }), { date: d, tags: ['quotidien'] })
  await v.tracked.store.createFolder(DAILY_FOLDER)
  await v.tracked.create(rel, content, ctx)
  await v.index.idle()
  return readNote(v, rel)
}

export async function listTemplates(v: SbVault): Promise<{ path: string; title: string }[]> {
  await v.index.idle()
  return v.index.listNotes({ folder: TEMPLATE_FOLDER, includeObsolete: true }).map((n) => ({ path: n.path, title: n.title }))
}

/** Modèles proposés à la création d'un coffre (jamais écrasés s'ils existent). */
export const STARTER_TEMPLATES: Record<string, string> = {
  'Note quotidienne.md': DEFAULT_DAILY,
  'Décision.md': `---\ntype: décision\nstatut: proposé\nprojet: \nsujet: \n---\n# {{title}}\n\n## Contexte\n\n## Décision\n\n## Conséquences\n\n## Alternatives écartées\n\n`,
  'Bug.md': `---\ntype: bug\nstatut: proposé\nimportance: normale\nprojet: \n---\n# {{title}}\n\n## Symptôme\n\n## Étapes pour reproduire\n\n## Cause\n\n## Correction\n\n`,
  'Fonctionnalité.md': `---\ntype: fonction-à-faire\nstatut: proposé\nprojet: \n---\n# {{title}}\n\n## Objectif\n\n## Critères de réussite\n\n## Notes techniques\n\n`,
  'Session IA.md': `---\ntags: [session-ia]\nprojet: \noutil: Claude\ndate: {{date}}\n---\n# {{title}}\n\n## Objectif de la session\n\n## Ce qui a été fait\n\n## Décisions\n\n## Prochaine étape\n\n`
}

export async function ensureStarterTemplates(v: SbVault): Promise<void> {
  await v.tracked.store.createFolder(TEMPLATE_FOLDER)
  for (const [name, content] of Object.entries(STARTER_TEMPLATES)) {
    const rel = `${TEMPLATE_FOLDER}/${name}`
    if (!(await v.tracked.store.exists(rel))) await v.tracked.create(rel, content, { actor: 'systeme' })
  }
}

/* -- historique ---------------------------------------------------------------- */

export async function history(v: SbVault, path: string | null, limit: number, actor?: string): Promise<SbChange[]> {
  const { changes } = await v.tracked.changes({
    ...(path ? { path: normalizeNotePath(path) } : {}), ...(actor ? { actor } : {}), limit
  })
  return changes.map((c) => ({
    id: c.id, ts: c.ts, actor: c.actor, action: c.action, path: c.path, ...(c.fromPath ? { fromPath: c.fromPath } : {}),
    beforeHash: c.beforeHash, afterHash: c.afterHash, undone: c.undone, ...(c.note ? { note: c.note } : {})
  }))
}

/* -- graphe ------------------------------------------------------------------- */

export async function graph(v: SbVault): Promise<SbGraph> {
  await v.index.idle()
  const notes = v.index.listNotes({ includeObsolete: true, limit: 100000 })
  const edges = v.index.graphEdges()
  const degree = new Map<string, number>()
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1)
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1)
  }
  return {
    nodes: notes.map((n) => ({
      id: n.path, title: n.title, folder: n.path.includes('/') ? n.path.split('/')[0] : '', projet: n.projet,
      type: n.type, importance: n.importance, tags: n.tags, degree: degree.get(n.path) ?? 0
    })),
    edges: edges.map((e) => ({ source: e.source, target: e.target }))
  }
}

/* -- pièces jointes ---------------------------------------------------------------- */

/** Copie des fichiers choisis par l'utilisateur dans 07_Ressources ; renvoie les liens Obsidian à insérer. */
export async function attachFiles(v: SbVault, sources: string[], ctx: ChangeContext): Promise<string[]> {
  const links: string[] = []
  await mkdir(join(v.root, ATTACH_FOLDER), { recursive: true })
  for (const src of sources) {
    const info = await lstat(src)
    if (!info.isFile()) continue
    if (info.size > MAX_ATTACHMENT_BYTES) throw new SecondBrainError('TOO_LARGE', `${basename(src)} dépasse 200 Mo.`)
    const ext = extname(src)
    const base = sanitizeFileName(basename(src, ext)) + ext.toLowerCase().replace(/[^a-z0-9.]/g, '')
    let name = base
    for (let i = 2; i < 1000; i++) {
      const { abs } = resolveInside(v.root, `${ATTACH_FOLDER}/${name}`)
      try { await lstat(abs) } catch { break }
      name = `${sanitizeFileName(basename(src, ext))} ${i}${ext.toLowerCase()}`
    }
    const { abs } = resolveInside(v.root, `${ATTACH_FOLDER}/${name}`)
    await copyFile(src, abs)
    await v.appendLine('attachments.log', { ts: new Date().toISOString(), actor: ctx.actor ?? 'user', path: `${ATTACH_FOLDER}/${name}` })
    links.push(`![[${name}]]`)
  }
  return links
}

export function attachmentPath(v: SbVault, rel: string): string {
  const clean = normalizeRelPath(rel)
  if (clean.split('/')[0] === INTERNAL_DIR) throw new SecondBrainError('FORBIDDEN_PATH', 'Dossier interne interdit.')
  return resolveInside(v.root, clean).abs
}

/** Trouve une pièce jointe par son nom (lien ![[nom]]), d'abord dans 07_Ressources puis partout. */
export async function findAttachment(v: SbVault, name: string): Promise<string | null> {
  const wanted = basename(name).toLowerCase()
  const walk = async (rel: string, depth: number): Promise<string | null> => {
    if (depth > 20) return null
    const entries = await readdir(rel ? join(v.root, ...rel.split('/')) : v.root, { withFileTypes: true })
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isFile() && e.name.toLowerCase() === wanted) return p
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink() || !e.isDirectory()) continue
      const found = await walk(rel ? `${rel}/${e.name}` : e.name, depth + 1)
      if (found) return found
    }
    return null
  }
  try {
    await stat(join(v.root, ATTACH_FOLDER, basename(name)))
    return `${ATTACH_FOLDER}/${basename(name)}`
  } catch {
    return walk('', 0)
  }
}

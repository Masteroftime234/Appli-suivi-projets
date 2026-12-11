// Canaux IPC du Second Brain. Toutes les entrées viennent de l'interface : elles sont validées ici,
// et tous les chemins sont revalidés par le moteur (jamais de sortie du coffre).
import { app, BrowserWindow, dialog, shell } from 'electron'
import { handle } from './handle'
import { text } from './validate'
import { AppError } from '../errors'
import { SB_IPC, type SbApproval, type SbBackup, type SbClaudeAction, type SbCreateInput, type SbMcpInfo, type SbSearchOptions, type SbValue } from '../../shared/secondbrain'
import { canOpenDirectly } from '../../shared/documents'
import { getVault, sbStatus, toAppError, useRoot } from '../secondbrain/service'
import {
  attachFiles, attachmentPath, createFolder, createNote, dailyNote, findAttachment, graph, history, listTemplates,
  moveNote, readNote, removeFolder, removeNote, setFavorite, setProps, toSummary, tree, updateNote
} from '../secondbrain/notes'
import { ensureProjectHome, notesOfProject, projectSummary, requireProject } from '../secondbrain/projects'
import { decide, listApprovals } from '../secondbrain/approvals'
import { listProjects } from '../secondbrain/projectsDb'

const USER = { actor: 'user' }
const path = (v: unknown, field = 'Le chemin'): string => text(v, field, 400)
const hash = (v: unknown): string => {
  const h = text(v, 'L’empreinte', 64)
  if (!/^[a-f0-9]{64}$/.test(h)) throw new AppError('VALIDATION', 'Empreinte invalide.')
  return h
}
const optStr = (v: unknown, field: string, max = 200): string | undefined => (v === undefined || v === null || v === '' ? undefined : text(v, field, max))

function props(raw: unknown): Record<string, SbValue | null> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('VALIDATION', 'Propriétés invalides.')
  const out: Record<string, SbValue | null> = {}
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > 50) throw new AppError('VALIDATION', 'Trop de propriétés.')
  for (const [k, v] of entries) {
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v as SbValue
    else if (typeof v === 'string') out[k] = text(v, `La propriété ${k}`, 2000, true)
    else if (Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string' && x.length <= 200)) out[k] = v as string[]
    else throw new AppError('VALIDATION', `Valeur invalide pour la propriété « ${k} ».`)
  }
  return out
}

/** Exécute une opération du Second Brain et traduit les erreurs du moteur. */
function sb<R>(channel: string, fn: (...args: unknown[]) => Promise<R>): void {
  handle(channel, async (...args) => {
    try {
      return await fn(...args)
    } catch (e) {
      throw toAppError(e)
    }
  })
}

const focused = (): BrowserWindow | undefined => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

export function registerSecondBrainHandlers(): void {
  sb(SB_IPC.status, () => sbStatus())

  sb(SB_IPC.chooseRoot, async () => {
    const win = focused()
    const opts = { title: 'Dossier du Second Brain', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    await useRoot(r.filePaths[0])
    return sbStatus()
  })

  sb(SB_IPC.revealRoot, async () => {
    const v = await getVault()
    await shell.openPath(v.root)
    return null
  })

  sb(SB_IPC.sync, async () => {
    const v = await getVault()
    await v.index.sync()
    return sbStatus()
  })

  sb(SB_IPC.tree, async () => tree(await getVault()))
  sb(SB_IPC.read, async (p) => readNote(await getVault(), path(p)))

  sb(SB_IPC.create, async (raw) => {
    if (typeof raw !== 'object' || raw === null) throw new AppError('VALIDATION', 'Données invalides.')
    const r = raw as Record<string, unknown>
    const input: SbCreateInput = {
      folder: text(r.folder ?? '', 'Le dossier', 400, true),
      title: text(r.title, 'Le titre', 200),
      body: r.body === undefined ? undefined : text(r.body, 'Le contenu', 2_000_000, true),
      template: r.template ? path(r.template, 'Le modèle') : null,
      props: props(r.props) as Record<string, SbValue>
    }
    return createNote(await getVault(), input, USER)
  })

  sb(SB_IPC.update, async (p, content, h) => updateNote(await getVault(), path(p), text(content, 'Le contenu', 5_000_000, true), hash(h), USER))
  sb(SB_IPC.setProps, async (p, raw, h) => setProps(await getVault(), path(p), props(raw), hash(h), USER))
  sb(SB_IPC.move, async (from, to) => (await moveNote(await getVault(), path(from), path(to, 'La destination'), USER)).note)
  sb(SB_IPC.remove, async (p, h) => { await removeNote(await getVault(), path(p), hash(h), USER); return null })
  sb(SB_IPC.createFolder, async (p) => { await createFolder(await getVault(), path(p)); return null })
  sb(SB_IPC.removeFolder, async (p) => { await removeFolder(await getVault(), path(p)); return null })

  sb(SB_IPC.search, async (q, rawOpts) => {
    const v = await getVault()
    const query = text(q, 'La recherche', 300, true)
    const o = (typeof rawOpts === 'object' && rawOpts !== null ? rawOpts : {}) as Record<string, unknown>
    const opts: SbSearchOptions = {
      folder: optStr(o.folder, 'Le dossier', 400), tag: optStr(o.tag, 'Le tag'), type: optStr(o.type, 'Le type'),
      projet: optStr(o.projet, 'Le projet'), includeObsolete: o.includeObsolete === true
    }
    await v.index.idle()
    if (query.trim() === '') {
      return v.index.listNotes({ ...opts, limit: 200 }).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 100)
        .map((n) => ({ path: n.path, title: n.title, snippet: '', tags: n.tags, type: n.type, statut: n.statut }))
    }
    return v.index.search(query, { ...opts, limit: 100 }).map((h) => ({ path: h.path, title: h.title, snippet: h.snippet, tags: h.tags, type: h.type, statut: h.statut }))
  })

  sb(SB_IPC.tags, async () => { const v = await getVault(); await v.index.idle(); return v.index.tags() })
  sb(SB_IPC.linkTargets, async () => {
    const v = await getVault()
    await v.index.idle()
    return v.index.listNotes({ includeObsolete: true, limit: 100000 }).map((n) => ({ path: n.path, title: n.title }))
  })
  sb(SB_IPC.resolve, async (t) => {
    const v = await getVault()
    await v.index.idle()
    return v.index.resolveLink(text(t, 'Le lien', 400))?.path ?? null
  })

  sb(SB_IPC.daily, async (d) => dailyNote(await getVault(), d === undefined || d === null ? undefined : text(d, 'La date', 10), USER))
  sb(SB_IPC.templates, async () => listTemplates(await getVault()))
  sb(SB_IPC.setFavorite, async (p, f) => { await setFavorite(await getVault(), path(p), f === true); return null })

  sb(SB_IPC.history, async (p, limit) => {
    const n = typeof limit === 'number' && Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 500) : 100
    return history(await getVault(), p === undefined || p === null ? null : path(p), n)
  })
  sb(SB_IPC.version, async (h) => (await getVault()).tracked.getVersion(hash(h)))
  sb(SB_IPC.restoreVersion, async (p, h) => {
    const v = await getVault()
    const rel = path(p)
    await v.tracked.restoreVersion(rel, hash(h), USER)
    await v.index.idle()
    return readNote(v, rel)
  })
  sb(SB_IPC.undo, async (id) => {
    const v = await getVault()
    const changeId = text(id, 'La modification', 80)
    if (!/^chg_[a-z0-9_]+$/.test(changeId)) throw new AppError('VALIDATION', 'Identifiant invalide.')
    await v.tracked.undo(changeId, USER)
    await v.index.idle()
    return null
  })

  sb(SB_IPC.graph, async () => graph(await getVault()))

  sb(SB_IPC.projectNotes, async (id) => {
    const p = requireProject(text(id, 'Le projet', 64))
    return (await notesOfProject(await getVault(), p)).map(toSummary).sort((a, b) => b.mtimeMs - a.mtimeMs)
  })
  sb(SB_IPC.projectFolder, async (id) => ensureProjectHome(await getVault(), requireProject(text(id, 'Le projet', 64)), USER))
  sb(SB_IPC.summary, async (id) => projectSummary(await getVault(), text(id, 'Le projet', 64)))

  sb(SB_IPC.attach, async () => {
    const v = await getVault()
    const win = focused()
    const opts = { title: 'Ajouter des pièces jointes', properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled) return []
    return attachFiles(v, r.filePaths.slice(0, 20), USER)
  })
  sb(SB_IPC.openAttachment, async (p) => {
    const v = await getVault()
    const raw = path(p)
    const rel = raw.includes('/') ? raw : await findAttachment(v, raw)
    if (!rel) throw new AppError('NOT_FOUND', 'Pièce jointe introuvable dans le coffre.')
    const abs = attachmentPath(v, rel)
    if (!canOpenDirectly(rel)) {
      shell.showItemInFolder(abs)
      return null
    }
    const failure = await shell.openPath(abs)
    if (failure) throw new AppError('OPEN_FAILED', 'Impossible d’ouvrir le fichier avec l’application par défaut.')
    return null
  })

  sb(SB_IPC.approvals, async (): Promise<SbApproval[]> => listApprovals(await getVault()))
  sb(SB_IPC.decide, async (id, approve) => { await decide(await getVault(), text(id, 'La demande', 80), approve === true); return null })
  sb(SB_IPC.claudeLog, async (limit) => {
    const n = typeof limit === 'number' && Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 500) : 100
    return (await getVault()).readLines<SbClaudeAction>('claude-actions.log', n)
  })
  sb(SB_IPC.mcpInfo, async (): Promise<SbMcpInfo> => {
    const command = process.execPath
    const args = app.isPackaged ? ['--mcp'] : [app.getAppPath(), '--mcp']
    const config = JSON.stringify({ mcpServers: { 'second-brain': { command, args } } }, null, 2)
    return { command, args, config, packaged: app.isPackaged }
  })

  sb(SB_IPC.backups, async (): Promise<SbBackup[]> => {
    const { snapshots } = await (await getVault()).backups.list()
    return snapshots.map((s) => ({ id: s.id, createdAt: s.createdAt, reason: s.reason, label: s.label ?? null, files: s.files, pinned: s.pinned }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  })
  sb(SB_IPC.backupCreate, async (label) => {
    const r = await (await getVault()).backups.createSnapshot({ reason: 'manual', label: optStr(label, 'Le libellé', 100) })
    const s = r.snapshot
    return { id: s.id, createdAt: s.createdAt, reason: s.reason, label: s.label ?? null, files: s.files, pinned: s.pinned }
  })
  sb(SB_IPC.backupVerify, async (id) => {
    const r = await (await getVault()).backups.verify(text(id, 'La sauvegarde', 100), { deep: true })
    return { ok: r.ok, problems: [...r.missing.map((m) => `Manquant : ${m.path}`), ...r.corrupt.map((c) => `Abîmé : ${c.path}`)] }
  })
  sb(SB_IPC.backupRestoreTo, async (id) => {
    const v = await getVault()
    const win = focused()
    const opts = { title: 'Dossier VIDE où restaurer la sauvegarde', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    await v.backups.restore(text(id, 'La sauvegarde', 100), { to: r.filePaths[0] })
    return r.filePaths[0]
  })

  // Liste des projets (lecture seule) pour les filtres du Second Brain.
  sb(SB_IPC.projects, async () => listProjects().map((p) => ({ id: p.id, name: p.name, category: p.category })))
}

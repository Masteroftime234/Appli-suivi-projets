import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Brain, CalendarDays, DatabaseBackup, FilePlus, FolderOpen, FolderPlus, Network, NotebookText, RefreshCw, Search, Sparkles, Star
} from 'lucide-react'
import {
  SB_FOLDERS, SB_TYPES, SB_TYPE_LABELS, type SbGraph, type SbGraphNode, type SbNote, type SbStatus, type SbTreeNode
} from '../../../shared/secondbrain'
import { errorMessage } from '../lib/api'
import { folderOf, noteName, sbApi } from '../lib/sbApi'
import SbFileTree from '../components/secondbrain/SbFileTree'
import SbNoteView from '../components/secondbrain/SbNoteView'
import SbSidePanel from '../components/secondbrain/SbSidePanel'
import SbGraphView from '../components/secondbrain/SbGraph'
import SbHistoryDialog from '../components/secondbrain/SbHistoryDialog'
import SbClaudePanel from '../components/secondbrain/SbClaudePanel'
import SbBackupsPanel from '../components/secondbrain/SbBackupsPanel'
import SbSearchPanel from '../components/secondbrain/SbSearchPanel'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import Modal from '../components/ui/Modal'
import { btnGhost, btnPrimary, inputCls } from '../components/ui/styles'

type Tab = 'notes' | 'search' | 'graph' | 'claude' | 'backups'

const PALETTE = ['#818cf8', '#34d399', '#fbbf24', '#f472b6', '#38bdf8', '#a78bfa', '#fb923c', '#2dd4bf', '#f87171', '#a3e635']
const colorFor = (key: string, keys: string[]): string => PALETTE[Math.max(keys.indexOf(key), 0) % PALETTE.length]

/** Liste à plat des notes favorites de l'arborescence. */
function favorites(nodes: SbTreeNode[]): SbTreeNode[] {
  return nodes.flatMap((n) => (n.kind === 'folder' ? favorites(n.children ?? []) : n.favorite ? [n] : []))
}

function Setup({ status, onReady }: { status: SbStatus | null; onReady: (s: SbStatus) => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function choose(): Promise<void> {
    setBusy(true)
    try { const s = await sbApi.chooseRoot(); if (s) onReady(s) } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-2xl space-y-5 py-10">
      <div className="flex items-center gap-3"><Brain size={28} className="text-indigo-400" /><h1 className="text-2xl font-semibold">Second Brain</h1></div>
      <p className="text-sm leading-relaxed text-zinc-400">
        Une base de connaissances locale, en fichiers Markdown compatibles Obsidian : vos notes restent des fichiers <code>.md</code> lisibles partout,
        dans le dossier de votre choix. L’application ajoute un index de recherche (reconstruit à partir des fichiers), l’historique des modifications,
        le graphe des liens et la connexion avec Claude Desktop.
      </p>
      <div className="rounded-lg border border-zinc-800 p-4 text-sm text-zinc-400">
        <p className="mb-2 font-medium text-zinc-200">Choisissez un dossier :</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>un dossier <strong>vide</strong> (ou nouveau) : l’arborescence {SB_FOLDERS[0]} … {SB_FOLDERS[SB_FOLDERS.length - 1]} et des modèles y sont créés ;</li>
          <li>ou un <strong>coffre Obsidian</strong> existant : rien n’est supprimé ni écrasé, seuls les dossiers manquants sont ajoutés.</li>
        </ul>
      </div>
      {status?.error && <p className="rounded bg-red-500/10 px-3 py-2 text-sm text-red-400">Le dossier précédent ({status.root}) ne s’ouvre pas : {status.error}</p>}
      {error && <p className="rounded bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
      <button className={btnPrimary} onClick={choose} disabled={busy}><FolderOpen size={16} />{busy ? 'Préparation…' : 'Choisir le dossier du Second Brain'}</button>
    </div>
  )
}

/** Liste déroulante compacte (inputCls impose toute la largeur). */
const selectCls = `${inputCls.replace('w-full ', '')} w-auto py-1.5`

export default function SecondBrainPage({ focusPath }: { focusPath?: string }) {
  const [status, setStatus] = useState<SbStatus | null>(null)
  const [tab, setTab] = useState<Tab>('notes')
  const [tree, setTree] = useState<SbTreeNode[]>([])
  const [note, setNote] = useState<SbNote | null>(null)
  const [targets, setTargets] = useState<{ path: string; title: string }[]>([])
  const [projects, setProjects] = useState<{ id: string; name: string; category: string | null }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [historyOf, setHistoryOf] = useState<string | null>(null)
  const [creating, setCreating] = useState<{ folder: string; title: string; template: string } | null>(null)
  const [templates, setTemplates] = useState<{ path: string; title: string }[]>([])
  const [newFolder, setNewFolder] = useState<{ parent: string; name: string } | null>(null)
  const [removingFolder, setRemovingFolder] = useState<string | null>(null)
  const [searchTag, setSearchTag] = useState<string | null>(null)
  const [graph, setGraph] = useState<SbGraph | null>(null)
  const [gf, setGf] = useState({ local: false, depth: 1, projet: '', category: '', folder: '', type: '', important: true, hideIsolated: false, colorBy: 'folder' as 'folder' | 'type' })

  const refresh = useCallback(async () => {
    try {
      const [t, lt] = await Promise.all([sbApi.tree(), sbApi.linkTargets()])
      setTree(t); setTargets(lt)
      setStatus(await sbApi.status())
    } catch (e) { setError(errorMessage(e)) }
  }, [])

  const open = useCallback(async (path: string) => {
    try { setNote(await sbApi.read(path)); setTab('notes'); setError(null) } catch (e) { setError(errorMessage(e)) }
  }, [])

  useEffect(() => {
    sbApi.status().then(async (s) => {
      setStatus(s)
      if (!s.ready) return
      await sbApi.sync().then(setStatus).catch(() => undefined)
      await refresh()
      if (focusPath) await open(focusPath)
    }).catch((e) => setError(errorMessage(e)))
    sbApi.projects().then(setProjects).catch(() => undefined)
  }, [focusPath, refresh, open])

  // Les modifications faites ailleurs (Obsidian, Claude) apparaissent toutes seules.
  useEffect(() => {
    if (!status?.ready) return
    const t = window.setInterval(() => { void sbApi.sync().then(setStatus).then(refresh).catch(() => undefined) }, 30_000)
    return () => window.clearInterval(t)
  }, [status?.ready, refresh])

  useEffect(() => {
    if (tab === 'graph' && status?.ready) sbApi.graph().then(setGraph).catch((e) => setError(errorMessage(e)))
  }, [tab, status?.ready])

  async function openLink(target: string): Promise<void> {
    try {
      const path = await sbApi.resolve(target)
      if (path) return open(path)
      // Lien vers une note qui n'existe pas encore : on la crée dans le même dossier (comme Obsidian).
      const created = await sbApi.create({ folder: note ? folderOf(note.path) : '00_Inbox', title: noteName(target) })
      await refresh()
      setNote(created)
    } catch (e) { setError(errorMessage(e)) }
  }

  async function daily(): Promise<void> {
    try { setNote(await sbApi.daily()); setTab('notes'); await refresh() } catch (e) { setError(errorMessage(e)) }
  }

  async function startCreate(folder: string): Promise<void> {
    setCreating({ folder, title: '', template: '' })
    sbApi.templates().then(setTemplates).catch(() => undefined)
  }
  async function create(): Promise<void> {
    if (!creating) return
    try {
      const n = await sbApi.create({ folder: creating.folder, title: creating.title.trim() || 'Sans titre', template: creating.template || null })
      setCreating(null); await refresh(); setNote(n); setTab('notes')
    } catch (e) { setError(errorMessage(e)) }
  }
  async function createFolder(): Promise<void> {
    if (!newFolder?.name.trim()) return
    try { await sbApi.createFolder(`${newFolder.parent ? newFolder.parent + '/' : ''}${newFolder.name.trim()}`); setNewFolder(null); await refresh() } catch (e) { setError(errorMessage(e)) }
  }
  async function dropNote(path: string, folder: string): Promise<void> {
    if (folderOf(path) === folder) return
    try { const moved = await sbApi.move(path, `${folder}/${noteName(path)}`); await refresh(); if (note?.path === path) setNote(moved) } catch (e) { setError(errorMessage(e)) }
  }
  async function openFile(path: string): Promise<void> {
    try { await sbApi.openAttachment(path) } catch (e) { setError(errorMessage(e)) }
  }

  // Graphe : filtres (projet, catégorie de projet, dossier, type) et vue locale autour de la note ouverte.
  const shownGraph = useMemo((): SbGraph | null => {
    if (!graph) return null
    const catOf = new Map(projects.map((p) => [p.name.toLowerCase(), p.category ?? '']))
    // Les modèles (06_Templates) ne sont pas de vraies notes : masqués, sauf si on choisit ce dossier.
    let nodes = graph.nodes.filter((n) => (gf.folder === '06_Templates' || n.folder !== '06_Templates') &&
      (!gf.projet || n.projet === gf.projet) && (!gf.folder || n.folder === gf.folder) && (!gf.type || n.type === gf.type) &&
      (!gf.category || (n.projet !== null && catOf.get(n.projet.toLowerCase()) === gf.category)))
    if (gf.local && note) {
      const keep = new Set([note.path])
      for (let d = 0; d < gf.depth; d++) {
        for (const e of graph.edges) {
          if (keep.has(e.source)) keep.add(e.target)
          if (keep.has(e.target)) keep.add(e.source)
        }
      }
      nodes = graph.nodes.filter((n) => keep.has(n.id))
    }
    const ids = new Set(nodes.map((n) => n.id))
    const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target))
    if (gf.hideIsolated && !gf.local) {
      const linked = new Set(edges.flatMap((e) => [e.source, e.target]))
      nodes = nodes.filter((n) => linked.has(n.id))
    }
    return { nodes, edges }
  }, [graph, gf, note, projects])
  const folderKeys = useMemo(() => [...new Set((graph?.nodes ?? []).map((n) => n.folder))].sort(), [graph])
  const colorOf = useCallback((n: SbGraphNode): string =>
    gf.colorBy === 'type' ? (n.type ? colorFor(n.type, [...SB_TYPES]) : '#71717a') : colorFor(n.folder, folderKeys), [gf.colorBy, folderKeys])
  const openFromGraph = useCallback((p: string) => { void open(p) }, [open])

  if (!status) return <p className="text-sm text-zinc-500">Chargement…</p>
  if (!status.ready) return <Setup status={status} onReady={(s) => { setStatus(s); void refresh() }} />

  const favs = favorites(tree)
  const TABS: [Tab, string, typeof Brain][] = [['notes', 'Notes', NotebookText], ['search', 'Recherche', Search], ['graph', 'Graphe', Network], ['claude', 'Claude', Sparkles], ['backups', 'Sauvegardes', DatabaseBackup]]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <Brain size={20} className="text-indigo-400" />
        <h1 className="mr-2 text-xl font-semibold">Second Brain</h1>
        <nav className="flex rounded-md border border-zinc-800 p-0.5" aria-label="Vues du Second Brain">
          {TABS.map(([id, label, Icon]) => (
            <button key={id} onClick={() => setTab(id)} aria-pressed={tab === id}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-sm ${tab === id ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-100'}`}>
              <Icon size={14} />{label}
              {id === 'claude' && status.pendingApprovals > 0 && <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-semibold text-black">{status.pendingApprovals}</span>}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex flex-wrap gap-2">
          <button className={btnGhost} onClick={daily} title="Note du jour"><CalendarDays size={15} />Aujourd’hui</button>
          <button className={btnGhost} onClick={() => startCreate(note ? folderOf(note.path) : '00_Inbox')}><FilePlus size={15} />Nouvelle note</button>
          <button className={btnGhost} onClick={() => setNewFolder({ parent: '', name: '' })} title="Nouveau dossier"><FolderPlus size={15} /></button>
          <button className={btnGhost} onClick={() => { void sbApi.sync().then(setStatus).then(refresh).catch((e) => setError(errorMessage(e))) }} title={`Synchroniser avec les fichiers (dernière : ${status.lastSync ? new Date(status.lastSync).toLocaleTimeString('fr-FR') : '—'})`}><RefreshCw size={15} /></button>
          <button className={btnGhost} onClick={() => { void sbApi.revealRoot().catch((e) => setError(errorMessage(e))) }} title={status.root ?? ''}><FolderOpen size={15} /></button>
        </div>
      </header>
      <p className="mb-2 truncate text-xs text-zinc-500" title={status.root ?? ''}>
        {status.root} · {status.notes} notes · {status.links} liens · {status.tags} tags{status.isObsidianVault ? ' · coffre Obsidian' : ''}
      </p>
      {error && <p className="mb-2 flex justify-between rounded bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}<button onClick={() => setError(null)} aria-label="Fermer">✕</button></p>}

      {tab === 'notes' && (
        <div className="grid min-h-0 flex-1 grid-cols-[230px_1fr_250px] gap-4">
          <aside className="min-h-0 overflow-y-auto border-r border-zinc-800 pr-2" aria-label="Explorateur">
            {favs.length > 0 && (
              <div className="mb-3">
                <h3 className="mb-1 flex items-center gap-1 px-1 text-xs font-semibold uppercase tracking-wide text-zinc-500"><Star size={11} />Favoris</h3>
                {favs.map((f) => (
                  <button key={f.path} onClick={() => open(f.path)} className={`block w-full truncate rounded px-2 py-1 text-left text-sm ${note?.path === f.path ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-800/60'}`}>{f.name}</button>
                ))}
              </div>
            )}
            <SbFileTree nodes={tree} selected={note?.path ?? null} onOpen={open} onOpenFile={openFile}
              onNewNote={(f) => void startCreate(f)} onNewFolder={(p) => setNewFolder({ parent: p, name: '' })}
              onRemoveFolder={setRemovingFolder} onDropNote={dropNote} />
          </aside>
          <section className="min-h-0 min-w-0">
            {note ? (
              <SbNoteView key={note.path} note={note} linkTargets={targets}
                onSaved={(n) => { setNote(n) }}
                onOpenLink={openLink}
                onTag={(t) => { setSearchTag(t); setTab('search') }}
                onDeleted={() => { setNote(null); void refresh() }}
                onMoved={(n) => { setNote(n); void refresh() }}
                onHistory={() => setHistoryOf(note.path)}
                onChanged={() => { void open(note.path); void refresh() }} />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-zinc-500">
                <NotebookText size={32} className="text-zinc-700" />
                <p>Ouvre une note dans l’explorateur, ou crée-en une.</p>
                <div className="flex gap-2">
                  <button className={btnGhost} onClick={daily}><CalendarDays size={15} />Note du jour</button>
                  <button className={btnPrimary} onClick={() => startCreate('00_Inbox')}><FilePlus size={15} />Nouvelle note</button>
                </div>
              </div>
            )}
          </section>
          <aside className="min-h-0 overflow-y-auto border-l border-zinc-800 pl-3" aria-label="Propriétés et liens">
            {note ? <SbSidePanel note={note} projects={projects} onSaved={setNote} onOpen={open} onTag={(t) => { setSearchTag(t); setTab('search') }}
              onLocalGraph={() => { setGf({ ...gf, local: true }); setTab('graph') }} /> : <p className="text-xs text-zinc-600">Aucune note ouverte.</p>}
          </aside>
        </div>
      )}

      {tab === 'search' && <div className="min-h-0 flex-1 overflow-y-auto"><SbSearchPanel initialTag={searchTag} projects={projects} onOpen={open} /></div>}

      {tab === 'graph' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <div className="flex rounded-md border border-zinc-800 p-0.5" role="group" aria-label="Portée du graphe">
              <button aria-pressed={!gf.local} onClick={() => setGf({ ...gf, local: false })} className={`rounded px-2.5 py-1 ${!gf.local ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400'}`}>Global</button>
              <button aria-pressed={gf.local} disabled={!note} title={note ? `Autour de ${noteName(note.path)}` : 'Ouvre d’abord une note'} onClick={() => setGf({ ...gf, local: true })} className={`rounded px-2.5 py-1 disabled:opacity-40 ${gf.local ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400'}`}>Local</button>
            </div>
            {gf.local && (
              <select className={selectCls} value={gf.depth} onChange={(e) => setGf({ ...gf, depth: Number(e.target.value) })} aria-label="Profondeur">
                <option value={1}>1 niveau</option><option value={2}>2 niveaux</option><option value={3}>3 niveaux</option>
              </select>
            )}
            <select className={selectCls} value={gf.projet} onChange={(e) => setGf({ ...gf, projet: e.target.value })} aria-label="Projet">
              <option value="">Tous les projets</option>{projects.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
            </select>
            <select className={selectCls} value={gf.category} onChange={(e) => setGf({ ...gf, category: e.target.value })} aria-label="Catégorie">
              <option value="">Toutes les catégories</option>{[...new Set(projects.map((p) => p.category).filter(Boolean))].map((c) => <option key={c!} value={c!}>{c}</option>)}
            </select>
            <select className={selectCls} value={gf.folder} onChange={(e) => setGf({ ...gf, folder: e.target.value })} aria-label="Dossier">
              <option value="">Tous les dossiers</option>{folderKeys.map((f) => <option key={f} value={f}>{f || '(racine)'}</option>)}
            </select>
            <select className={selectCls} value={gf.type} onChange={(e) => setGf({ ...gf, type: e.target.value })} aria-label="Type">
              <option value="">Tous les types</option>{SB_TYPES.map((t) => <option key={t} value={t}>{SB_TYPE_LABELS[t]}</option>)}
            </select>
            <select className={selectCls} value={gf.colorBy} onChange={(e) => setGf({ ...gf, colorBy: e.target.value as 'folder' | 'type' })} aria-label="Couleurs">
              <option value="folder">Couleur : dossier</option><option value="type">Couleur : type</option>
            </select>
            <label className="flex items-center gap-1.5 text-zinc-400"><input type="checkbox" checked={gf.important} onChange={(e) => setGf({ ...gf, important: e.target.checked })} />Notes importantes en évidence</label>
            <label className="flex items-center gap-1.5 text-zinc-400"><input type="checkbox" checked={gf.hideIsolated} onChange={(e) => setGf({ ...gf, hideIsolated: e.target.checked })} />Masquer les notes isolées</label>
          </div>
          <p className="text-xs text-zinc-500">Glisser un nœud pour le déplacer · glisser le fond pour naviguer · molette pour zoomer · clic pour ouvrir la note. Taille = nombre de liens ; contour rouge = importance critique.</p>
          <div className="min-h-0 flex-1">
            {shownGraph ? <SbGraphView graph={shownGraph} focus={gf.local ? note?.path ?? null : note?.path ?? null} onOpen={openFromGraph} colorOf={colorOf} highlightImportant={gf.important} /> : <p className="text-sm text-zinc-500">Chargement…</p>}
          </div>
        </div>
      )}

      {tab === 'claude' && <div className="min-h-0 flex-1 overflow-y-auto"><SbClaudePanel onOpen={open} onChanged={() => { void refresh(); if (note) void open(note.path) }} /></div>}
      {tab === 'backups' && <div className="min-h-0 flex-1 overflow-y-auto"><SbBackupsPanel /></div>}

      {historyOf && <SbHistoryDialog path={historyOf} onClose={() => setHistoryOf(null)} onRestored={() => { void open(historyOf); void refresh() }} />}
      {creating && (
        <Modal title="Nouvelle note" onClose={() => setCreating(null)}>
          <div className="space-y-3">
            <label className="block text-sm text-zinc-400">Titre
              <input className={`${inputCls} mt-1`} autoFocus value={creating.title} onChange={(e) => setCreating({ ...creating, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void create() }} />
            </label>
            <label className="block text-sm text-zinc-400">Dossier
              <input className={`${inputCls} mt-1`} value={creating.folder} onChange={(e) => setCreating({ ...creating, folder: e.target.value })} list="sb-folders" />
              <datalist id="sb-folders">{SB_FOLDERS.map((f) => <option key={f} value={f} />)}</datalist>
            </label>
            <label className="block text-sm text-zinc-400">Modèle
              <select className={`${inputCls} mt-1`} value={creating.template} onChange={(e) => setCreating({ ...creating, template: e.target.value })}>
                <option value="">Aucun (note vide)</option>
                {templates.map((t) => <option key={t.path} value={t.path}>{noteName(t.path)}</option>)}
              </select>
            </label>
            <div className="flex justify-end gap-2">
              <button className={btnGhost} onClick={() => setCreating(null)}>Annuler</button>
              <button className={btnPrimary} onClick={create}>Créer</button>
            </div>
          </div>
        </Modal>
      )}
      {newFolder && (
        <Modal title="Nouveau dossier" onClose={() => setNewFolder(null)}>
          <label className="block text-sm text-zinc-400">Nom du dossier{newFolder.parent ? ` (dans ${newFolder.parent})` : ''}
            <input className={`${inputCls} mt-1`} autoFocus value={newFolder.name} onChange={(e) => setNewFolder({ ...newFolder, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void createFolder() }} />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <button className={btnGhost} onClick={() => setNewFolder(null)}>Annuler</button>
            <button className={btnPrimary} onClick={createFolder} disabled={!newFolder.name.trim()}>Créer</button>
          </div>
        </Modal>
      )}
      {removingFolder && (
        <ConfirmDialog title="Supprimer le dossier" message={`Supprimer le dossier vide « ${removingFolder} » ?`} confirmLabel="Supprimer" danger
          onConfirm={() => { void sbApi.removeFolder(removingFolder).then(refresh).catch((e) => setError(errorMessage(e))); setRemovingFolder(null) }}
          onCancel={() => setRemovingFolder(null)} />
      )}
    </div>
  )
}

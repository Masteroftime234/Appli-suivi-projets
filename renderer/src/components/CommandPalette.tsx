import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarDays, CheckSquare, Clock, FileText, FolderKanban, Link2, MessageSquare, Search, Sparkles, StickyNote, X, type LucideIcon
} from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import {
  SEARCH_TYPES, SEARCH_TYPE_LABELS, SEARCH_TYPE_SINGULAR, parseHistory, pushHistory,
  type SearchHitItem, type SearchResults, type SearchType
} from '../../../shared/search'
import { errorMessage, projectsApi, searchApi, settingsApi } from '../lib/api'
import { overlay } from '../lib/overlay'
import { modKey } from '../lib/prefs'

const HISTORY_KEY = 'search.history'

const ICONS: Record<SearchType, LucideIcon> = {
  PROJECT: FolderKanban, TASK: CheckSquare, CLAUDE: Sparkles, CHATGPT: MessageSquare, NOTE: StickyNote, DOCUMENT: Link2, EVENT: CalendarDays
}

interface Props {
  onClose: () => void
  onOpen: (hit: SearchHitItem) => void
}

/** Recherche universelle façon « palette de commandes » : tout est cherché dans la base locale, rien ne part sur Internet. */
export default function CommandPalette({ onClose, onOpen }: Props) {
  const [query, setQuery] = useState('')
  const [types, setTypes] = useState<SearchType[]>([])
  const [projectId, setProjectId] = useState<string | null>(null)
  const [projects, setProjects] = useState<ProjectDTO[]>([])
  const [results, setResults] = useState<SearchResults | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  // Entrée tapée avant la fin de la recherche : le premier résultat s'ouvrira dès qu'il arrive.
  const enterPending = useRef(false)
  const [searchedFor, setSearchedFor] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  // La vue Claude/ChatGPT (native, au-dessus de la page) se masque tant que la palette est ouverte.
  useEffect(() => { overlay.open(); return () => overlay.close() }, [])
  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => {
    projectsApi.list().then(setProjects).catch(() => undefined)
    settingsApi.get(HISTORY_KEY).then((v) => setHistory(parseHistory(v))).catch(() => undefined)
  }, [])

  // Recherche instantanée : 80 ms après la dernière frappe ; une réponse dépassée est ignorée.
  useEffect(() => {
    const q = query.trim()
    if (q === '') { setResults(null); return }
    let alive = true
    const t = window.setTimeout(() => {
      searchApi.query(q, { types, projectId })
        .then((r) => { if (alive) { setResults(r); setSearchedFor(q); setActive(0); setError(null) } })
        .catch((e) => { if (alive) setError(errorMessage(e)) })
    }, 80)
    return () => { alive = false; window.clearTimeout(t) }
  }, [query, types, projectId])

  const flat = useMemo(() => results?.groups.flatMap((g) => g.items) ?? [], [results])

  useEffect(() => {
    if (enterPending.current && searchedFor === query.trim()) {
      enterPending.current = false
      if (flat[0]) open(flat[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat, searchedFor])

  function remember(q: string): void {
    const next = pushHistory(history, q)
    setHistory(next)
    void settingsApi.set(HISTORY_KEY, JSON.stringify(next)).catch(() => undefined)
  }

  function open(hit: SearchHitItem): void {
    remember(query)
    onOpen(hit)
  }

  function clearHistory(): void {
    setHistory([])
    void settingsApi.set(HISTORY_KEY, '[]').catch(() => undefined)
  }

  function onKey(e: React.KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(flat.length - 1, i + 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (searchedFor === query.trim() && flat[active]) open(flat[active])
      else enterPending.current = true
    }
  }

  // Garde l'élément actif visible pendant la navigation au clavier.
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const toggleType = (t: SearchType): void => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))

  let index = -1
  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 px-4 pt-[12vh]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      role="dialog" aria-modal="true" aria-label="Recherche universelle"
    >
      <div className="flex max-h-[70vh] w-full max-w-2xl animate-pop flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 shadow-2xl" onKeyDown={onKey}>
        <div className="flex items-center gap-3 border-b border-zinc-800 px-4">
          <Search size={18} className="shrink-0 text-zinc-500" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un projet, une tâche, une session, une note, un événement…"
            className="h-12 flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            aria-label="Rechercher"
            maxLength={200}
          />
          {query && <button onClick={() => setQuery('')} className="rounded p-1 text-zinc-500 hover:text-zinc-200" aria-label="Effacer"><X size={15} /></button>}
          <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-500">Échap</kbd>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-800 px-4 py-2">
          {SEARCH_TYPES.map((t) => {
            const on = types.includes(t)
            return (
              <button key={t} onClick={() => toggleType(t)} aria-pressed={on}
                className={`rounded-full px-2.5 py-1 text-xs transition-colors ${on ? 'bg-indigo-500 text-white' : 'bg-zinc-800/70 text-zinc-400 hover:text-zinc-100'}`}>
                {SEARCH_TYPE_LABELS[t]}
              </button>
            )
          })}
          <select value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value || null)}
            className="ml-auto max-w-[180px] rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-300 focus:border-indigo-500 focus:outline-none" aria-label="Filtrer par projet">
            <option value="">Tous les projets</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>

        <div ref={listRef} className="min-h-[120px] overflow-y-auto py-2">
          {error && <p className="mx-4 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
          {query.trim() === '' ? (
            <div className="px-4 py-2">
              <div className="mb-2 flex items-center justify-between text-xs font-medium text-zinc-500">
                <span>Recherches récentes</span>
                {history.length > 0 && <button onClick={clearHistory} className="hover:text-zinc-300">Effacer l’historique</button>}
              </div>
              {history.length === 0 ? (
                <p className="py-6 text-center text-sm text-zinc-500">Tape quelques lettres pour chercher dans toute l’application.</p>
              ) : (
                <ul>
                  {history.map((h) => (
                    <li key={h}>
                      <button onClick={() => setQuery(h)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-300 hover:bg-zinc-800">
                        <Clock size={14} className="text-zinc-500" /> {h}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : results && results.total === 0 ? (
            <p className="py-10 text-center text-sm text-zinc-500">Aucun résultat pour « {query.trim()} ».</p>
          ) : results ? (
            results.groups.map((g) => (
              <section key={g.type} className="px-2 pb-2">
                <h3 className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  {SEARCH_TYPE_LABELS[g.type]} <span className="font-normal normal-case">· {g.total}{g.total > g.items.length ? ` (${g.items.length} affichés)` : ''}</span>
                </h3>
                {g.items.map((it) => {
                  index += 1
                  const i = index
                  const Icon = it.type === 'DOCUMENT' && !it.meta.startsWith('Lien') ? FileText : ICONS[it.type]
                  return (
                    <button
                      key={`${it.type}:${it.id}`}
                      data-index={i}
                      onMouseMove={() => setActive(i)}
                      onClick={() => open(it)}
                      className={`flex w-full items-start gap-3 rounded-md px-2 py-2 text-left ${i === active ? 'bg-zinc-800' : ''}`}
                    >
                      <Icon size={16} className="mt-0.5 shrink-0 text-zinc-500" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-zinc-100">{it.title}</span>
                        <span className="block truncate text-xs text-zinc-500">
                          {SEARCH_TYPE_SINGULAR[it.type]}
                          {it.projectName && it.type !== 'PROJECT' ? ` · ${it.projectName}` : ''}
                          {it.meta ? ` · ${it.meta}` : ''}
                        </span>
                        {it.snippet && <span className="mt-0.5 block truncate text-xs text-zinc-400">{it.snippet}</span>}
                      </span>
                    </button>
                  )
                })}
              </section>
            ))
          ) : (
            <p className="py-10 text-center text-sm text-zinc-500">Recherche…</p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-zinc-800 px-4 py-2 text-[11px] text-zinc-500">
          <span>↑ ↓ pour choisir · Entrée pour ouvrir · {modKey()} + K pour rouvrir</span>
          <span>{results ? `${results.total} résultat${results.total > 1 ? 's' : ''} · ${results.tookMs} ms · recherche locale` : 'Recherche locale, rien n’est envoyé sur Internet'}</span>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { SB_TYPES, SB_TYPE_LABELS, type SbSearchHit } from '../../../../shared/secondbrain'
import { errorMessage } from '../../lib/api'
import { sbApi } from '../../lib/sbApi'
import { inputCls } from '../ui/styles'

interface Props {
  initialTag: string | null
  projects: { id: string; name: string }[]
  onOpen: (path: string) => void
}

/** Extrait avec les mots trouvés (entourés de « » par le moteur) mis en évidence. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/«([^»]*)»/)
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded bg-amber-400/20 px-0.5 text-amber-200">{p}</mark> : <span key={i}>{p}</span>))}</>
}

/** Liste déroulante compacte (inputCls impose toute la largeur). */
const selectCls = `${inputCls.replace('w-full ', '')} w-auto py-1.5`

export default function SbSearchPanel({ initialTag, projects, onOpen }: Props) {
  const [q, setQ] = useState('')
  const [tag, setTag] = useState(initialTag ?? '')
  const [type, setType] = useState('')
  const [projet, setProjet] = useState('')
  const [obsolete, setObsolete] = useState(false)
  const [hits, setHits] = useState<SbSearchHit[]>([])
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { sbApi.tags().then(setTags).catch(() => undefined) }, [])
  useEffect(() => { setTag(initialTag ?? '') }, [initialTag])
  useEffect(() => {
    const t = window.setTimeout(() => {
      sbApi.search(q, { tag: tag || undefined, type: type || undefined, projet: projet || undefined, includeObsolete: obsolete })
        .then((r) => { setHits(r); setError(null) }).catch((e) => setError(errorMessage(e)))
    }, 150)
    return () => window.clearTimeout(t)
  }, [q, tag, type, projet, obsolete])

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_240px]">
      <div className="space-y-3">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input autoFocus className={`${inputCls} pl-9`} placeholder="Chercher dans toutes les notes (sans accents ; &quot;deux mots&quot; pour une expression)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Recherche dans le Second Brain" />
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <select className={selectCls} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
            <option value="">Tous les types</option>
            {SB_TYPES.map((t) => <option key={t} value={t}>{SB_TYPE_LABELS[t]}</option>)}
          </select>
          <select className={selectCls} value={projet} onChange={(e) => setProjet(e.target.value)} aria-label="Projet">
            <option value="">Tous les projets</option>
            {projects.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
          </select>
          {tag && <button className="rounded bg-indigo-500/15 px-2 text-indigo-300" onClick={() => setTag('')}>#{tag} ✕</button>}
          <label className="flex items-center gap-1.5 text-zinc-400"><input type="checkbox" checked={obsolete} onChange={(e) => setObsolete(e.target.checked)} />Inclure les notes obsolètes</label>
        </div>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <p className="text-xs text-zinc-500">{q.trim() ? `${hits.length} résultat(s)` : 'Notes modifiées récemment'}</p>
        <ul className="space-y-1.5">
          {hits.map((h) => (
            <li key={h.path}>
              <button onClick={() => onOpen(h.path)} className="block w-full rounded-md border border-zinc-800 px-3 py-2 text-left hover:border-zinc-700 hover:bg-zinc-900">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-zinc-100">{h.title}</span>
                  {h.type && <span className="rounded bg-zinc-800 px-1.5 text-[11px] text-zinc-400">{SB_TYPE_LABELS[h.type] ?? h.type}{h.statut ? ` · ${h.statut}` : ''}</span>}
                </div>
                <div className="truncate text-xs text-zinc-500">{h.path}</div>
                {h.snippet && <div className="mt-1 text-xs text-zinc-400"><Snippet text={h.snippet} /></div>}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <aside>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Tags</h3>
        <div className="flex flex-wrap gap-1">
          {tags.length === 0 && <span className="text-xs text-zinc-600">Aucun tag.</span>}
          {tags.map((t) => (
            <button key={t.tag} onClick={() => setTag(t.tag)} aria-pressed={tag === t.tag}
              className={`rounded px-1.5 py-0.5 text-xs ${tag === t.tag ? 'bg-indigo-500 text-white' : 'bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20'}`}>
              #{t.tag} <span className="opacity-60">{t.count}</span>
            </button>
          ))}
        </div>
      </aside>
    </div>
  )
}

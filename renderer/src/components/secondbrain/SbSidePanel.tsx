import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Network, Plus, Tag, X } from 'lucide-react'
import { SB_IMPORTANCES, SB_STATUTS, SB_TYPES, SB_TYPE_LABELS, type SbNote, type SbValue } from '../../../../shared/secondbrain'
import { errorMessage } from '../../lib/api'
import { noteName, sbApi } from '../../lib/sbApi'
import { inputCls } from '../ui/styles'

interface Props {
  note: SbNote
  projects: { id: string; name: string }[]
  onSaved: (note: SbNote) => void
  onOpen: (path: string) => void
  onTag: (tag: string) => void
  onLocalGraph: () => void
}

const KNOWN = ['type', 'statut', 'importance', 'projet', 'sujet', 'tags', 'aliases']
const display = (v: SbValue): string => (Array.isArray(v) ? v.join(', ') : v === null ? '' : String(v))

function Section({ title, children, icon }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b border-zinc-800/70 py-3 last:border-0">
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">{icon}{title}</h3>
      {children}
    </section>
  )
}

export default function SbSidePanel({ note, projects, onSaved, onOpen, onTag, onLocalGraph }: Props) {
  const [error, setError] = useState<string | null>(null)
  const [newKey, setNewKey] = useState('')
  const [newTag, setNewTag] = useState('')
  const [draft, setDraft] = useState<Record<string, string>>({})
  useEffect(() => { setDraft({}); setError(null) }, [note.path, note.hash])

  async function setProp(key: string, value: SbValue | null): Promise<void> {
    try {
      const patch: Record<string, SbValue | null> = { [key]: value }
      if (key === 'projet') {
        const p = projects.find((x) => x.name === value)
        patch.projet_id = p ? p.id : null
      }
      onSaved(await sbApi.setProps(note.path, patch, note.hash))
      setError(null)
    } catch (e) { setError(errorMessage(e)) }
  }

  const fmTags = Array.isArray(note.props.tags) ? note.props.tags : typeof note.props.tags === 'string' && note.props.tags ? [note.props.tags] : []
  const select = (key: string, values: readonly string[], labels?: Record<string, string>) => (
    <select className={`${inputCls} py-1 text-xs`} value={typeof note.props[key] === 'string' ? (note.props[key] as string) : ''} aria-label={key}
      onChange={(e) => void setProp(key, e.target.value === '' ? null : e.target.value)}>
      <option value="">—</option>
      {values.map((v) => <option key={v} value={v}>{labels?.[v] ?? v}</option>)}
    </select>
  )
  const others = Object.entries(note.props).filter(([k]) => !KNOWN.includes(k) && k !== 'projet_id')

  return (
    <div className="text-sm">
      {error && <p className="mb-2 rounded bg-red-500/10 px-2 py-1 text-xs text-red-400">{error}</p>}
      <Section title="Propriétés">
        <div className="grid grid-cols-[80px_1fr] items-center gap-x-2 gap-y-1.5 text-xs">
          <span className="text-zinc-500">Type</span>{select('type', SB_TYPES, SB_TYPE_LABELS)}
          <span className="text-zinc-500">Statut</span>{select('statut', SB_STATUTS)}
          <span className="text-zinc-500">Importance</span>{select('importance', SB_IMPORTANCES)}
          <span className="text-zinc-500">Projet</span>{select('projet', projects.map((p) => p.name))}
          <span className="text-zinc-500">Sujet</span>
          <input className={`${inputCls} py-1 text-xs`} value={draft.sujet ?? display(note.props.sujet ?? null)} aria-label="Sujet"
            onChange={(e) => setDraft({ ...draft, sujet: e.target.value })}
            onBlur={() => { if (draft.sujet !== undefined) void setProp('sujet', draft.sujet.trim() || null) }} />
          {others.map(([k, v]) => (
            <div key={k} className="contents">
              <span className="truncate text-zinc-500" title={k}>{k}</span>
              <div className="flex items-center gap-1">
                <input className={`${inputCls} py-1 text-xs`} value={draft[k] ?? display(v)} aria-label={k}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                  onBlur={() => { if (draft[k] !== undefined) void setProp(k, Array.isArray(v) ? draft[k].split(',').map((s) => s.trim()).filter(Boolean) : draft[k]) }} />
                <button onClick={() => void setProp(k, null)} title={`Retirer ${k}`} aria-label={`Retirer ${k}`} className="text-zinc-600 hover:text-red-400"><X size={12} /></button>
              </div>
            </div>
          ))}
        </div>
        <form className="mt-2 flex gap-1" onSubmit={(e) => { e.preventDefault(); const k = newKey.trim(); if (k) { void setProp(k, ''); setNewKey('') } }}>
          <input className={`${inputCls} py-1 text-xs`} placeholder="Nouvelle propriété" value={newKey} onChange={(e) => setNewKey(e.target.value)} aria-label="Nom de la nouvelle propriété" />
          <button className="rounded border border-zinc-800 px-2 text-zinc-400 hover:text-zinc-100" aria-label="Ajouter la propriété"><Plus size={12} /></button>
        </form>
      </Section>

      <Section title="Tags" icon={<Tag size={12} />}>
        <div className="flex flex-wrap gap-1">
          {note.tags.length === 0 && <span className="text-xs text-zinc-600">Aucun tag.</span>}
          {note.tags.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded bg-indigo-500/10 px-1.5 py-0.5 text-xs text-indigo-300">
              <button onClick={() => onTag(t)}>#{t}</button>
              {fmTags.includes(t) && <button aria-label={`Retirer le tag ${t}`} onClick={() => void setProp('tags', fmTags.filter((x) => x !== t))} className="hover:text-red-400"><X size={10} /></button>}
            </span>
          ))}
        </div>
        <form className="mt-2" onSubmit={(e) => { e.preventDefault(); const t = newTag.trim().replace(/^#/, ''); if (t) { void setProp('tags', [...new Set([...fmTags, t])]); setNewTag('') } }}>
          <input className={`${inputCls} py-1 text-xs`} placeholder="Ajouter un tag + Entrée" value={newTag} onChange={(e) => setNewTag(e.target.value)} aria-label="Nouveau tag" />
        </form>
      </Section>

      <Section title={`Liens sortants (${note.outlinks.length})`} icon={<ArrowUpRight size={12} />}>
        <ul className="space-y-0.5">
          {note.outlinks.length === 0 && <li className="text-xs text-zinc-600">Aucun lien. Tape [[ dans la note.</li>}
          {note.outlinks.map((l, i) => (
            <li key={`${l.raw}-${i}`}>
              {l.target
                ? <button className="truncate text-left text-indigo-400 hover:underline" onClick={() => onOpen(l.target!)}>{noteName(l.target)}</button>
                : <span className="text-zinc-500" title="Aucune note ne porte ce nom">{l.raw} <span className="text-xs">(à créer)</span></span>}
            </li>
          ))}
        </ul>
      </Section>

      <Section title={`Backlinks (${note.backlinks.length})`} icon={<ArrowDownLeft size={12} />}>
        <ul className="space-y-0.5">
          {note.backlinks.length === 0 && <li className="text-xs text-zinc-600">Aucune note ne cite celle-ci.</li>}
          {note.backlinks.map((b) => (
            <li key={b.path}><button className="truncate text-left text-indigo-400 hover:underline" title={b.path} onClick={() => onOpen(b.path)}>{noteName(b.path)}</button></li>
          ))}
        </ul>
      </Section>

      <Section title="Graphe" icon={<Network size={12} />}>
        <button className="text-xs text-indigo-400 hover:underline" onClick={onLocalGraph}>Voir le graphe local de cette note</button>
      </Section>
    </div>
  )
}

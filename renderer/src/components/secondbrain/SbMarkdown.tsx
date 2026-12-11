import { useMemo, type ReactNode } from 'react'
import { Paperclip } from 'lucide-react'
import { parseMarkdown, type Block, type Inline } from '../../../../shared/markdown'
import { stripFrontmatter } from '../../lib/sbApi'

// Aperçu d'une note du Second Brain : Markdown sûr (aucun HTML interprété) + liens [[…]], intégrations ![[…]] et #tags.
interface Props {
  source: string
  onLink: (target: string) => void
  onTag?: (tag: string) => void
  onEmbed?: (name: string) => void
  /** Cibles résolues : un lien sans note correspondante est affiché autrement. */
  exists?: (target: string) => boolean
}

const TOKEN = /(!?)\[\[([^[\]\n]+?)\]\]|(^|[\s(])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu

function richText(text: string, key: string, p: Props): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(TOKEN)) {
    const start = m.index ?? 0
    if (m[2] !== undefined) {
      if (start > last) out.push(text.slice(last, start))
      const inner = m[2]
      const pipe = inner.indexOf('|')
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim()
      const label = pipe >= 0 ? inner.slice(pipe + 1) : target.split('#')[0].split('/').pop()
      const k = `${key}.l${i++}`
      if (m[1] === '!') {
        out.push(
          <button key={k} type="button" onClick={() => p.onEmbed?.(target)} className="mx-0.5 inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800/60 px-1.5 py-0.5 text-xs text-zinc-300 hover:border-indigo-500">
            <Paperclip size={11} />{target}
          </button>
        )
      } else {
        const ok = p.exists ? p.exists(target.split('#')[0]) : true
        out.push(
          <button key={k} type="button" onClick={() => p.onLink(target.split('#')[0])} title={ok ? `Ouvrir ${target}` : `« ${target} » n’existe pas encore : cliquer pour la créer`}
            className={ok ? 'text-indigo-400 underline decoration-indigo-500/40 hover:text-indigo-300' : 'text-zinc-500 underline decoration-dashed hover:text-zinc-300'}>
            {label}
          </button>
        )
      }
      last = start + m[0].length
    } else if (m[4] !== undefined) {
      const tagStart = start + m[3].length
      if (tagStart > last) out.push(text.slice(last, tagStart))
      const tag = m[4]
      out.push(
        <button key={`${key}.t${i++}`} type="button" onClick={() => p.onTag?.(tag)} className="rounded bg-indigo-500/10 px-1 text-indigo-300 hover:bg-indigo-500/20">#{tag}</button>
      )
      last = start + m[0].length
    }
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function inline(nodes: Inline[], key: string, p: Props): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`
    switch (n.t) {
      case 'text': return <span key={k}>{richText(n.v, k, p)}</span>
      case 'br': return <br key={k} />
      case 'bold': return <strong key={k} className="font-semibold text-zinc-50">{inline(n.c, k, p)}</strong>
      case 'italic': return <em key={k}>{inline(n.c, k, p)}</em>
      case 'code': return <code key={k} className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[0.85em] text-amber-200">{n.v}</code>
      case 'link': return <a key={k} href={n.href} target="_blank" rel="noopener noreferrer" className="text-indigo-400 underline hover:text-indigo-300">{inline(n.c, k, p)}</a>
    }
  })
}

const HEADING: Record<number, string> = {
  1: 'mt-6 mb-3 text-2xl font-semibold text-zinc-50 first:mt-0',
  2: 'mt-5 mb-2 text-xl font-semibold text-zinc-100 first:mt-0',
  3: 'mt-4 mb-2 text-lg font-semibold text-zinc-100 first:mt-0',
  4: 'mt-3 mb-1.5 text-base font-semibold text-zinc-200 first:mt-0'
}

function block(b: Block, i: number, p: Props): ReactNode {
  const key = `b${i}`
  switch (b.t) {
    case 'h': {
      const Tag = `h${b.level}` as 'h1' | 'h2' | 'h3' | 'h4'
      return <Tag key={key} className={HEADING[b.level]}>{inline(b.c, key, p)}</Tag>
    }
    case 'p': return <p key={key} className="my-3 leading-relaxed text-zinc-300">{inline(b.c, key, p)}</p>
    case 'ul': return <ul key={key} className="my-3 list-disc space-y-1 pl-6 text-zinc-300">{b.items.map((it, j) => <li key={j}>{inline(it, `${key}.${j}`, p)}</li>)}</ul>
    case 'ol': return <ol key={key} className="my-3 list-decimal space-y-1 pl-6 text-zinc-300">{b.items.map((it, j) => <li key={j}>{inline(it, `${key}.${j}`, p)}</li>)}</ol>
    case 'quote': return <blockquote key={key} className="my-3 border-l-2 border-indigo-500/60 pl-4 text-zinc-400">{inline(b.c, key, p)}</blockquote>
    case 'code': return <pre key={key} className="my-3 overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200">{b.v}</pre>
    case 'hr': return <hr key={key} className="my-5 border-zinc-800" />
  }
}

export default function SbMarkdown(props: Props) {
  const blocks = useMemo(() => parseMarkdown(stripFrontmatter(props.source)), [props.source])
  if (blocks.length === 0) return <p className="text-sm text-zinc-600">Note vide.</p>
  return <div className="text-sm">{blocks.map((b, i) => block(b, i, props))}</div>
}

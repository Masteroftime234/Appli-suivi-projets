import { useMemo, type ReactNode } from 'react'
import { parseMarkdown, type Block, type Inline } from '../../../shared/markdown'

function inline(nodes: Inline[], key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`
    switch (n.t) {
      case 'text': return <span key={k}>{n.v}</span>
      case 'br': return <br key={k} />
      case 'bold': return <strong key={k} className="font-semibold text-zinc-50">{inline(n.c, k)}</strong>
      case 'italic': return <em key={k}>{inline(n.c, k)}</em>
      case 'code': return <code key={k} className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[0.85em] text-amber-200">{n.v}</code>
      case 'link': return <a key={k} href={n.href} target="_blank" rel="noopener noreferrer" className="text-indigo-400 underline hover:text-indigo-300">{inline(n.c, k)}</a>
    }
  })
}

const HEADING: Record<number, string> = {
  1: 'mt-6 mb-3 text-2xl font-semibold text-zinc-50 first:mt-0',
  2: 'mt-5 mb-2 text-xl font-semibold text-zinc-100 first:mt-0',
  3: 'mt-4 mb-2 text-lg font-semibold text-zinc-100 first:mt-0',
  4: 'mt-3 mb-1.5 text-base font-semibold text-zinc-200 first:mt-0'
}

function block(b: Block, i: number): ReactNode {
  const key = `b${i}`
  switch (b.t) {
    case 'h': {
      const Tag = `h${b.level}` as 'h1' | 'h2' | 'h3' | 'h4'
      return <Tag key={key} className={HEADING[b.level]}>{inline(b.c, key)}</Tag>
    }
    case 'p': return <p key={key} className="my-3 leading-relaxed text-zinc-300">{inline(b.c, key)}</p>
    case 'ul': return <ul key={key} className="my-3 list-disc space-y-1 pl-6 text-zinc-300">{b.items.map((it, j) => <li key={j}>{inline(it, `${key}.${j}`)}</li>)}</ul>
    case 'ol': return <ol key={key} className="my-3 list-decimal space-y-1 pl-6 text-zinc-300">{b.items.map((it, j) => <li key={j}>{inline(it, `${key}.${j}`)}</li>)}</ol>
    case 'quote': return <blockquote key={key} className="my-3 border-l-2 border-indigo-500/60 pl-4 text-zinc-400">{inline(b.c, key)}</blockquote>
    case 'code': return <pre key={key} className="my-3 overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200">{b.v}</pre>
    case 'hr': return <hr key={key} className="my-5 border-zinc-800" />
  }
}

export default function MarkdownView({ source }: { source: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source])
  if (blocks.length === 0) return <p className="text-sm text-zinc-600">L’aperçu apparaît ici.</p>
  return <div className="text-sm">{blocks.map(block)}</div>
}

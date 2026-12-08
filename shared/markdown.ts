// Mise en forme basique (Markdown) : analyse sûre (aucun HTML n'est jamais interprété) et actions de la barre d'outils.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'br' }
  | { t: 'bold'; c: Inline[] }
  | { t: 'italic'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] }

export type Block =
  | { t: 'h'; level: 1 | 2 | 3 | 4; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; items: Inline[][] }
  | { t: 'quote'; c: Inline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'hr' }

// Seuls les liens https sont cliquables ; tout le reste (javascript:, http:, file:…) est affiché comme du texte.
function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && u.username === '' && u.password === '' ? u.href : null
  } catch {
    return null
  }
}

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c)

export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  let buf = ''
  let i = 0
  const flush = (): void => { if (buf) { out.push({ t: 'text', v: buf }); buf = '' } }

  while (i < src.length) {
    const ch = src[i]
    if (ch === '\n') { flush(); out.push({ t: 'br' }); i++; continue }
    if (ch === '\\' && i + 1 < src.length && /[\\`*_[\]()#>-]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i + 1) { flush(); out.push({ t: 'code', v: src.slice(i + 1, end) }); i = end + 1; continue }
    }
    if (ch === '*' && src[i + 1] === '*') {
      const end = src.indexOf('**', i + 2)
      if (end > i + 2) { flush(); out.push({ t: 'bold', c: parseInline(src.slice(i + 2, end)) }); i = end + 2; continue }
    }
    if (ch === '*' && src[i + 1] !== ' ' && src[i + 1] !== '*') {
      const end = src.indexOf('*', i + 1)
      if (end > i + 1 && src[end - 1] !== ' ') { flush(); out.push({ t: 'italic', c: parseInline(src.slice(i + 1, end)) }); i = end + 1; continue }
    }
    if (ch === '_' && !isWordChar(src[i - 1]) && src[i + 1] !== ' ' && src[i + 1] !== '_') {
      const end = src.indexOf('_', i + 1)
      if (end > i + 1 && src[end - 1] !== ' ' && !isWordChar(src[end + 1])) { flush(); out.push({ t: 'italic', c: parseInline(src.slice(i + 1, end)) }); i = end + 1; continue }
    }
    if (ch === '[') {
      const m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(src.slice(i))
      if (m) {
        const href = safeHref(m[2])
        flush()
        if (href) out.push({ t: 'link', href, c: parseInline(m[1]) })
        else out.push({ t: 'text', v: m[1] })
        i += m[0].length
        continue
      }
    }
    buf += ch
    i++
  }
  flush()
  return out
}

const RE = {
  fence: /^```\s*([\w+-]*)\s*$/,
  fenceEnd: /^```\s*$/,
  heading: /^(#{1,4})\s+(.+?)\s*$/,
  hr: /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/,
  ul: /^\s*[-*+]\s+(.*)$/,
  ol: /^\s*\d+[.)]\s+(.*)$/,
  quote: /^>\s?(.*)$/
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  const blank = (l: string): boolean => l.trim() === ''
  const starter = (l: string): boolean => RE.fence.test(l) || RE.heading.test(l) || RE.hr.test(l) || RE.ul.test(l) || RE.ol.test(l) || RE.quote.test(l)
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (blank(line)) { i++; continue }

    const fence = RE.fence.exec(line)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !RE.fenceEnd.test(lines[i])) { body.push(lines[i]); i++ }
      i++
      blocks.push({ t: 'code', lang: fence[1], v: body.join('\n') })
      continue
    }
    const h = RE.heading.exec(line)
    if (h) { blocks.push({ t: 'h', level: h[1].length as 1 | 2 | 3 | 4, c: parseInline(h[2]) }); i++; continue }
    if (RE.hr.test(line)) { blocks.push({ t: 'hr' }); i++; continue }

    if (RE.ul.test(line) || RE.ol.test(line)) {
      const ordered = RE.ol.test(line) && !RE.ul.test(line)
      const re = ordered ? RE.ol : RE.ul
      const items: Inline[][] = []
      while (i < lines.length && re.test(lines[i])) { items.push(parseInline((re.exec(lines[i]) as RegExpExecArray)[1])); i++ }
      blocks.push({ t: ordered ? 'ol' : 'ul', items })
      continue
    }
    if (RE.quote.test(line)) {
      const parts: string[] = []
      while (i < lines.length && RE.quote.test(lines[i])) { parts.push((RE.quote.exec(lines[i]) as RegExpExecArray)[1]); i++ }
      blocks.push({ t: 'quote', c: parseInline(parts.join('\n')) })
      continue
    }
    const para: string[] = []
    while (i < lines.length && !blank(lines[i]) && (para.length === 0 || !starter(lines[i]))) { para.push(lines[i]); i++ }
    blocks.push({ t: 'p', c: parseInline(para.join('\n')) })
  }
  return blocks
}

// ───────── Barre d'outils de l'éditeur ─────────

export type FormatAction = 'bold' | 'italic' | 'code' | 'link' | 'h1' | 'h2' | 'ul' | 'ol' | 'quote' | 'codeblock' | 'hr'
export interface EditState { text: string; start: number; end: number }

function wrapInline(s: EditState, mark: string, placeholder: string): EditState {
  const { text, start, end } = s
  const m = mark.length
  if (start === end) {
    return { text: text.slice(0, start) + mark + placeholder + mark + text.slice(end), start: start + m, end: start + m + placeholder.length }
  }
  const sel = text.slice(start, end)
  const outerBold = mark === '*' && text[start - 2] === '*' && text[end + 1] === '*'
  if (start >= m && !outerBold && text.slice(start - m, start) === mark && text.slice(end, end + m) === mark) {
    return { text: text.slice(0, start - m) + sel + text.slice(end + m), start: start - m, end: end - m }
  }
  if (sel.length >= 2 * m && sel.startsWith(mark) && sel.endsWith(mark) && !(mark === '*' && sel.startsWith('**'))) {
    const inner = sel.slice(m, sel.length - m)
    return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length }
  }
  return { text: text.slice(0, start) + mark + sel + mark + text.slice(end), start: start + m, end: end + m }
}

function linePrefix(s: EditState, action: 'h1' | 'h2' | 'ul' | 'ol' | 'quote'): EditState {
  const { text, start, end } = s
  const a = text.lastIndexOf('\n', start - 1) + 1
  const stop = end > start && text[end - 1] === '\n' ? end - 1 : end
  let b = text.indexOf('\n', stop)
  if (b === -1) b = text.length
  const lines = text.slice(a, b).split('\n')
  const filled = lines.filter((l) => l.trim() !== '')
  const detect = { h1: /^# /, h2: /^## /, ul: /^[-*+] /, ol: /^\d+\. /, quote: /^> ?/ }[action]
  const strip = { h1: /^#{1,6} /, h2: /^#{1,6} /, ul: /^[-*+] /, ol: /^\d+\. /, quote: /^> ?/ }[action]
  const remove = filled.length > 0 && filled.every((l) => detect.test(l))
  let n = 0
  const next = lines.map((l) => {
    if (l.trim() === '') return l
    if (remove) return l.replace(strip, '')
    const bare = l.replace(strip, '')
    n += 1
    return ({ h1: '# ', h2: '## ', ul: '- ', ol: `${n}. `, quote: '> ' }[action]) + bare
  })
  const block = next.join('\n')
  return { text: text.slice(0, a) + block + text.slice(b), start: a, end: a + block.length }
}

export function applyFormat(s: EditState, action: FormatAction): EditState {
  switch (action) {
    case 'bold': return wrapInline(s, '**', 'texte en gras')
    case 'italic': return wrapInline(s, '*', 'texte en italique')
    case 'code': return wrapInline(s, '`', 'code')
    case 'link': {
      const { text, start, end } = s
      const sel = text.slice(start, end)
      if (sel === '') {
        const ins = '[texte du lien](https://)'
        return { text: text.slice(0, start) + ins + text.slice(end), start: start + 1, end: start + 1 + 'texte du lien'.length }
      }
      if (/^https:\/\/\S+$/.test(sel)) {
        const ins = `[lien](${sel})`
        return { text: text.slice(0, start) + ins + text.slice(end), start: start + 1, end: start + 5 }
      }
      const ins = `[${sel}](https://)`
      const urlStart = start + 1 + sel.length + 2
      return { text: text.slice(0, start) + ins + text.slice(end), start: urlStart, end: urlStart + 8 }
    }
    case 'h1': case 'h2': case 'ul': case 'ol': case 'quote': return linePrefix(s, action)
    case 'codeblock': {
      const { text, start, end } = s
      const sel = text.slice(start, end) || 'code'
      const lead = start > 0 && text[start - 1] !== '\n' ? '\n' : ''
      const ins = `${lead}\`\`\`\n${sel}\n\`\`\``
      const from = start + lead.length + 4
      return { text: text.slice(0, start) + ins + text.slice(end), start: from, end: from + sel.length }
    }
    case 'hr': {
      const { text, end } = s
      let b = text.indexOf('\n', end)
      if (b === -1) b = text.length
      const ins = '\n\n---\n'
      return { text: text.slice(0, b) + ins + text.slice(b), start: b + ins.length, end: b + ins.length }
    }
  }
}

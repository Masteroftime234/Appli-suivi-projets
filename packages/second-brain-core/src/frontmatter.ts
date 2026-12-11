import { SecondBrainError } from './errors.ts';

export type FmScalar = string | number | boolean | null;
export type FmValue = FmScalar | string[];

interface Entry {
  /** Nom de la propriété, ou null pour une ligne « opaque » (commentaire, ligne vide, clé exotique). */
  key: string | null;
  lines: string[];
}

const KEY_RE = /^([^\s#:'"[\]{}&*!|>%@`,?-][^:#]*?)\s*:(?:[ \t]+(.*)|[ \t]*)$/;
const VALID_KEY_RE = /^[\p{L}_][\p{L}\p{N}_ -]*$/u;

/* ------------------------------------------------------------------ */
/* Lecture                                                             */
/* ------------------------------------------------------------------ */

function findClosingQuote(s: string, quote: string): number {
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (quote === '"' && c === '\\') {
      i++;
      continue;
    }
    if (c === quote) {
      if (quote === "'" && s[i + 1] === "'") {
        i++;
        continue;
      }
      return i;
    }
  }
  return -1;
}

function parseScalar(input: string): FmScalar {
  const s = input.trim();
  if (s.startsWith('"')) {
    const end = findClosingQuote(s, '"');
    if (end > 0) {
      try {
        return JSON.parse(s.slice(0, end + 1)) as string;
      } catch {
        return s.slice(1, end);
      }
    }
  }
  if (s.startsWith("'")) {
    const end = findClosingQuote(s, "'");
    if (end > 0) return s.slice(1, end).replace(/''/g, "'");
  }
  const plain = s.replace(/\s+#.*$/, '').trim();
  if (plain === '' || plain === '~' || plain === 'null') return null;
  if (plain === 'true') return true;
  if (plain === 'false') return false;
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(plain)) return Number(plain);
  return plain;
}

function scalarToString(v: FmScalar): string {
  return v === null ? '' : String(v);
}

function parseInlineList(text: string): string[] | undefined {
  const items: string[] = [];
  let buf = '';
  let quote: string | null = null;
  let closed = false;
  let i = 1;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      buf += c;
      if (quote === '"' && c === '\\') {
        buf += text[++i] ?? '';
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      buf += c;
      continue;
    }
    if (c === '[' || c === '{') return undefined;
    if (c === ',') {
      items.push(buf);
      buf = '';
      continue;
    }
    if (c === ']') {
      closed = true;
      break;
    }
    buf += c;
  }
  if (!closed || quote) return undefined;
  const tail = text.slice(i + 1).trim();
  if (tail !== '' && !tail.startsWith('#')) return undefined;
  if (buf.trim() !== '') items.push(buf);
  return items.map((item) => scalarToString(parseScalar(item)));
}

/** Retourne la valeur si elle est simple (scalaire ou liste de scalaires), sinon undefined. */
function interpret(entry: Entry): FmValue | undefined {
  const match = KEY_RE.exec(entry.lines[0]);
  if (!match) return undefined;
  const rest = (match[2] ?? '').trim();
  const more = entry.lines.slice(1);

  if (rest === '' || rest.startsWith('#')) {
    const items: string[] = [];
    let sawItem = false;
    for (const line of more) {
      if (line.trim() === '' || /^\s*#/.test(line)) continue;
      const item = /^\s*-\s+(.*)$/.exec(line);
      if (!item) return undefined;
      const raw = item[1].trim();
      const quoted = raw.startsWith('"') || raw.startsWith("'");
      if (!quoted && /:(\s|$)/.test(raw)) return undefined; // élément de type « clé: valeur »
      sawItem = true;
      items.push(scalarToString(parseScalar(raw)));
    }
    return sawItem ? items : null;
  }

  if (more.length > 0) return undefined;
  if (/^[|>{&*!]/.test(rest)) return undefined;
  if (rest.startsWith('[')) return parseInlineList(rest);
  return parseScalar(rest);
}

function parseEntries(lines: string[]): Entry[] {
  const entries: Entry[] = [];
  for (const line of lines) {
    const continuation = /^[ \t]+\S/.test(line) || /^-(\s|$)/.test(line);
    const last = entries[entries.length - 1];
    if (continuation && last && last.key !== null) {
      last.lines.push(line);
      continue;
    }
    const match = KEY_RE.exec(line);
    entries.push({ key: match ? match[1].trim() : null, lines: [line] });
  }
  return entries;
}

/* ------------------------------------------------------------------ */
/* Écriture                                                            */
/* ------------------------------------------------------------------ */

function needsQuotes(s: string): boolean {
  if (s === '') return true;
  if (/^\s|\s$/.test(s)) return true;
  if (/[\n\r\t]/.test(s)) return true;
  if (/^[[\]{}&*!|>'"%@`#,?:-]/.test(s)) return true;
  if (/:\s|:$|\s#/.test(s)) return true;
  if (/^(true|false|null|~|yes|no|on|off)$/i.test(s)) return true;
  if (/^[-+]?(\d|\.\d)/.test(s) && !Number.isNaN(Number(s))) return true;
  return false;
}

function renderScalar(v: FmScalar): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) {
      throw new SecondBrainError('INVALID_FRONTMATTER', 'Nombre invalide dans les propriétés.');
    }
    return String(v);
  }
  return needsQuotes(v) ? JSON.stringify(v) : v;
}

function renderEntry(key: string, value: FmValue): string[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${key}: []`];
    return [`${key}:`, ...value.map((item) => `  - ${renderScalar(String(item))}`)];
  }
  return [`${key}: ${renderScalar(value)}`];
}

function sameValue(a: FmValue, b: FmValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => x === b[i]);
  }
  return a === b;
}

export class Frontmatter {
  private entries: Entry[];
  /** Vrai dès qu'une propriété a été modifiée ; sinon la note est réécrite à l'identique. */
  dirty = false;

  constructor(entries: Entry[] = []) {
    this.entries = entries;
  }

  keys(): string[] {
    return this.entries.filter((e) => e.key !== null).map((e) => e.key as string);
  }

  has(key: string): boolean {
    return this.entries.some((e) => e.key === key);
  }

  /** Valeur simple (texte, nombre, booléen, null, liste de textes) ; undefined si absente ou complexe. */
  get(key: string): FmValue | undefined {
    const entry = this.entries.find((e) => e.key === key);
    return entry ? interpret(entry) : undefined;
  }

  toObject(): Record<string, FmValue> {
    const out: Record<string, FmValue> = {};
    for (const entry of this.entries) {
      if (entry.key === null || entry.key in out) continue;
      const value = interpret(entry);
      if (value !== undefined) out[entry.key] = value;
    }
    return out;
  }

  set(key: string, value: FmValue): void {
    if (!VALID_KEY_RE.test(key)) {
      throw new SecondBrainError('INVALID_FRONTMATTER', `Nom de propriété invalide : « ${key} ».`);
    }
    const index = this.entries.findIndex((e) => e.key === key);
    if (index >= 0) {
      const current = interpret(this.entries[index]);
      if (current !== undefined && sameValue(current, value)) return;
      this.entries[index] = { key, lines: renderEntry(key, value) };
    } else {
      this.entries.push({ key, lines: renderEntry(key, value) });
    }
    this.dirty = true;
  }

  delete(key: string): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.key !== key);
    const removed = this.entries.length !== before;
    if (removed) this.dirty = true;
    return removed;
  }

  toLines(): string[] {
    return this.entries.flatMap((e) => e.lines);
  }
}

export interface ParsedNote {
  bom: string;
  eol: string;
  /** Texte d'origine du bloc d'en-tête (fences comprises), ou '' s'il n'y en a pas. */
  head: string;
  hasFrontmatter: boolean;
  fm: Frontmatter;
  body: string;
}

export function parseNote(raw: string): ParsedNote {
  let text = raw;
  let bom = '';
  if (text.charCodeAt(0) === 0xfeff) {
    bom = '\ufeff';
    text = text.slice(1);
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';

  const open = /^---[ \t]*\r?\n/.exec(text);
  if (open) {
    const closeRe = /^(---|\.\.\.)[ \t]*(\r?\n|$)/gm;
    closeRe.lastIndex = open[0].length;
    const close = closeRe.exec(text);
    if (close) {
      const inner = text.slice(open[0].length, close.index);
      const lines = inner === '' ? [] : inner.replace(/\r?\n$/, '').split(/\r?\n/);
      const headLength = close.index + close[0].length;
      return {
        bom,
        eol,
        head: text.slice(0, headLength),
        hasFrontmatter: true,
        fm: new Frontmatter(parseEntries(lines)),
        body: text.slice(headLength),
      };
    }
  }
  return { bom, eol, head: '', hasFrontmatter: false, fm: new Frontmatter(), body: text };
}

export function serializeNote(note: ParsedNote): string {
  if (!note.fm.dirty) return note.bom + note.head + note.body;
  const lines = note.fm.toLines();
  if (lines.length === 0 && !note.hasFrontmatter) return note.bom + note.body;
  const head =
    lines.length === 0
      ? `---${note.eol}---${note.eol}`
      : `---${note.eol}${lines.join(note.eol)}${note.eol}---${note.eol}`;
  return note.bom + head + note.body;
}

/** Modifie des propriétés dans le texte d'une note (undefined = supprimer) sans toucher au reste. */
export function patchFrontmatter(raw: string, patch: Record<string, FmValue | undefined>): string {
  const note = parseNote(raw);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) note.fm.delete(key);
    else note.fm.set(key, value);
  }
  return serializeNote(note);
}

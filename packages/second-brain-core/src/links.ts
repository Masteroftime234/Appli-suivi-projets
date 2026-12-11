import type { FmValue } from './frontmatter.ts';
import { parseNote } from './frontmatter.ts';

/** Lien `[[cible]]` extrait d'une note. */
export interface ParsedLink {
  /** Texte de la cible tel qu'écrit (sans section ni alias, sans `.md`). */
  raw: string;
  /** Clé de résolution : minuscules, Unicode NFC. */
  key: string;
  /** Dernier segment de la clé (nom de fichier sans extension). */
  base: string;
  /** Texte affiché (`[[cible|texte]]`), le cas échéant. */
  alias: string | null;
  /** Section ou bloc (`[[cible#Titre]]`, `[[cible#^bloc]]`), le cas échéant. */
  section: string | null;
  /** Vrai pour `![[cible]]` (intégration). */
  embed: boolean;
  /** Numéro de ligne (1 = première ligne du fichier). */
  line: number;
}

export interface ParsedForIndex {
  title: string;
  aliases: string[];
  tags: string[];
  links: ParsedLink[];
  /** Texte de la note sans l'en-tête YAML (c'est ce qui est cherché en plein texte). */
  body: string;
  /** Propriétés YAML simples (texte, nombre, booléen, liste de textes). */
  props: Record<string, FmValue>;
}

/** Clé de nom de fichier : sans `.md`, minuscules, NFC. */
export function normalizeKey(text: string): string {
  return text
    .normalize('NFC')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.md$/i, '')
    .toLowerCase();
}

export function baseOfKey(key: string): string {
  const i = key.lastIndexOf('/');
  return i < 0 ? key : key.slice(i + 1);
}

/** Remplace par des espaces (en gardant les retours à la ligne) ce qui ne doit pas contenir de liens : code, commentaires. */
export function stripNonContent(text: string): string {
  const blank = (s: string): string => s.replace(/[^\n]/g, ' ');
  // Blocs de code (``` ou ~~~), ligne par ligne.
  const lines = text.split('\n');
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (fence === null) {
      if (m) {
        fence = m[1][0].repeat(m[1].length);
        lines[i] = blank(lines[i]);
      }
    } else {
      const closes = m && m[1][0] === fence[0] && m[1].length >= fence.length && /^\s{0,3}[`~]+\s*$/.test(lines[i]);
      lines[i] = blank(lines[i]);
      if (closes) fence = null;
    }
  }
  let out = lines.join('\n');
  // Commentaires Obsidian %% … %% et HTML <!-- … -->, code en ligne `…`.
  out = out.replace(/%%[\s\S]*?%%/g, blank);
  out = out.replace(/<!--[\s\S]*?-->/g, blank);
  out = out.replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, (m) => (m.includes('\n\n') ? m : blank(m)));
  return out;
}

/** Intégrations de fichiers (images, PDF…) : ce ne sont pas des notes, elles ne sont pas retenues comme liens. */
const ATTACHMENT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|pdf|mp3|wav|ogg|m4a|flac|mp4|webm|mov|mkv|csv|xlsx?|docx?|pptx?|zip|canvas|base)$/i;

const LINK_RE = /(!?)\[\[([^[\]\n|]+?)(?:\|([^[\]\n]*?))?\]\]/g;
const TAG_RE = /(?<![\p{L}\p{N}_/&#])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

export function extractLinks(text: string): ParsedLink[] {
  const clean = stripNonContent(text);
  const links: ParsedLink[] = [];
  let line = 1;
  let lastIndex = 0;
  LINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LINK_RE.exec(clean)) !== null) {
    for (let i = lastIndex; i < m.index; i++) if (clean.charCodeAt(i) === 10) line++;
    lastIndex = m.index;
    const target = m[2];
    const hash = target.indexOf('#');
    const page = (hash < 0 ? target : target.slice(0, hash)).trim();
    const section = hash < 0 ? null : target.slice(hash + 1).trim() || null;
    if (page === '') continue; // [[#Section]] : lien interne à la note
    if (ATTACHMENT_RE.test(page)) continue;
    const key = normalizeKey(page);
    if (key === '') continue;
    links.push({
      raw: page.normalize('NFC').replace(/\.md$/i, ''),
      key,
      base: baseOfKey(key),
      alias: m[3] !== undefined && m[3].trim() !== '' ? m[3].trim() : null,
      section,
      embed: m[1] === '!',
      line,
    });
  }
  return links;
}

function splitList(value: FmValue | undefined): string[] {
  if (value === undefined || value === null) return [];
  const items = Array.isArray(value) ? value : String(value).split(/[,\n]/);
  return items.map((s) => String(s).trim()).filter((s) => s !== '');
}

export function extractTags(body: string, fmTags: FmValue | undefined): string[] {
  const set = new Set<string>();
  const add = (t: string): void => {
    const tag = t.normalize('NFC').replace(/^#/, '').replace(/\/+$/g, '').toLowerCase();
    if (tag !== '' && /[\p{L}_-]/u.test(tag)) set.add(tag);
  };
  for (const item of splitList(fmTags)) for (const part of item.split(/\s+/)) add(part);
  const clean = stripNonContent(body);
  TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(clean)) !== null) add(m[1]);
  return [...set].sort();
}

function fileStem(notePath: string): string {
  const name = notePath.slice(notePath.lastIndexOf('/') + 1);
  return name.replace(/\.md$/i, '');
}

/** Tout ce que l'index retient d'une note. Ne lève jamais d'erreur : une note mal formée est indexée au mieux. */
export function parseForIndex(notePath: string, content: string): ParsedForIndex {
  let note;
  try {
    note = parseNote(content);
  } catch {
    note = null;
  }
  const body = note ? note.body : content;
  let props: Record<string, FmValue> = {};
  if (note) {
    try {
      props = note.fm.toObject();
    } catch {
      props = {};
    }
  }

  const fmTitle = props.titre ?? props.title;
  let title = typeof fmTitle === 'string' && fmTitle.trim() !== '' ? fmTitle.trim() : '';
  if (title === '') {
    const h1 = /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(stripNonContent(body));
    if (h1) title = h1[1].trim();
  }
  if (title === '') title = fileStem(notePath);

  const aliases = [...new Set([...splitList(props.aliases), ...splitList(props.alias)])];
  const tags = extractTags(body, props.tags ?? props.tag);
  return { title, aliases, tags, links: extractLinks(content.charCodeAt(0) === 0xfeff ? content.slice(1) : content), body, props };
}

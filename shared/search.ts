// Recherche universelle : types partagés et moteur de classement (fonctions pures, testées seules).
// Tout se passe sur l'ordinateur : aucune donnée n'est envoyée sur Internet.

export const SEARCH_TYPES = ['PROJECT', 'TASK', 'CLAUDE', 'CHATGPT', 'NOTE', 'DOCUMENT', 'EVENT'] as const
export type SearchType = (typeof SEARCH_TYPES)[number]

export const SEARCH_TYPE_LABELS: Record<SearchType, string> = {
  PROJECT: 'Projets',
  TASK: 'Tâches',
  CLAUDE: 'Sessions Claude',
  CHATGPT: 'Sessions ChatGPT',
  NOTE: 'Notes',
  DOCUMENT: 'Documents',
  EVENT: 'Événements'
}

export const SEARCH_TYPE_SINGULAR: Record<SearchType, string> = {
  PROJECT: 'Projet',
  TASK: 'Tâche',
  CLAUDE: 'Session Claude',
  CHATGPT: 'Session ChatGPT',
  NOTE: 'Note',
  DOCUMENT: 'Document',
  EVENT: 'Événement'
}

export const SEARCH_LIMITS = { query: 200, perType: 8, history: 10 } as const

export interface SearchFilter {
  /** Types recherchés ; vide = tous. */
  types: SearchType[]
  /** Limiter à un projet ; null = tous. */
  projectId: string | null
}

/** Élément indexé : les champs texte sont déjà normalisés (sans accents, en minuscules). */
export interface IndexEntry {
  type: SearchType
  id: string
  title: string
  projectId: string | null
  projectName: string | null
  /** Information courte affichée à droite (statut, date, type de document…). */
  meta: string
  /** Pour ouvrir le résultat : date d'un événement, adresse d'une session… */
  target: string | null
  /** Texte d'origine utilisé pour l'extrait. */
  body: string
  nTitle: string
  nBody: string
  nMeta: string
  /** Date de dernière modification (ISO) : départage les résultats de même score. */
  updatedAt: string
}

export interface SearchHitItem {
  type: SearchType
  id: string
  title: string
  projectId: string | null
  projectName: string | null
  meta: string
  target: string | null
  snippet: string
}

export interface SearchGroup { type: SearchType; total: number; items: SearchHitItem[] }
export interface SearchResults { query: string; groups: SearchGroup[]; total: number; tookMs: number }

export const normalize = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function tokenize(query: string): string[] {
  return normalize(query).split(/\s+/).filter(Boolean).slice(0, 12)
}

/** Extrait autour du premier mot trouvé dans le texte (rien si le mot n'est que dans le titre). */
export function snippetOf(body: string, nBody: string, tokens: string[]): string {
  if (!body) return ''
  let idx = -1
  // Les positions ne correspondent que si la normalisation n'a pas changé la longueur (cas courant en français : NFD puis retrait des accents).
  if (nBody.length === body.length) {
    for (const t of tokens) {
      const i = nBody.indexOf(t)
      if (i >= 0 && (idx < 0 || i < idx)) idx = i
    }
  }
  const from = Math.max(0, idx - 40)
  const to = Math.min(body.length, Math.max(0, idx) + 100)
  const piece = body.slice(from, to).replace(/\s+/g, ' ').trim()
  if (!piece) return ''
  return (from > 0 ? '…' : '') + piece + (to < body.length ? '…' : '')
}

/**
 * Tous les mots doivent être présents (titre, texte ou informations). Score : titre qui commence par la recherche > mot dans le titre > texte > infos.
 * Résultats groupés par type, dans l'ordre de SEARCH_TYPES.
 */
export function runSearch(entries: IndexEntry[], query: string, filter: SearchFilter, perType: number = SEARCH_LIMITS.perType): Omit<SearchResults, 'tookMs'> {
  const tokens = tokenize(query)
  if (tokens.length === 0) return { query, groups: [], total: 0 }
  const types = new Set(filter.types.length > 0 ? filter.types : SEARCH_TYPES)
  const whole = tokens.join(' ')
  const scored = new Map<SearchType, { e: IndexEntry; score: number }[]>()
  for (const e of entries) {
    if (!types.has(e.type)) continue
    if (filter.projectId !== null && e.projectId !== filter.projectId) continue
    let score = 0
    let ok = true
    for (const t of tokens) {
      const a = e.nTitle.includes(t)
      const b = !a && e.nBody.includes(t)
      const c = !a && !b && e.nMeta.includes(t)
      if (!a && !b && !c) { ok = false; break }
      score += a ? 10 : b ? 3 : 1
    }
    if (!ok) continue
    if (e.nTitle === whole) score += 30
    else if (e.nTitle.startsWith(whole)) score += 15
    const list = scored.get(e.type) ?? []
    list.push({ e, score })
    scored.set(e.type, list)
  }
  const groups: SearchGroup[] = []
  let total = 0
  for (const type of SEARCH_TYPES) {
    const list = scored.get(type)
    if (!list || list.length === 0) continue
    list.sort((x, y) => y.score - x.score || (x.e.updatedAt < y.e.updatedAt ? 1 : x.e.updatedAt > y.e.updatedAt ? -1 : 0))
    total += list.length
    groups.push({
      type,
      total: list.length,
      items: list.slice(0, perType).map(({ e }) => ({
        type: e.type, id: e.id, title: e.title, projectId: e.projectId, projectName: e.projectName,
        meta: e.meta, target: e.target, snippet: snippetOf(e.body, e.nBody, tokens)
      }))
    })
  }
  return { query, groups, total }
}

/** Historique des recherches récentes : la plus récente en premier, sans doublon (accents et majuscules ignorés), 10 au plus. */
export function pushHistory(history: string[], query: string, max: number = SEARCH_LIMITS.history): string[] {
  const q = query.trim()
  if (q === '') return history.slice(0, max)
  const n = normalize(q)
  return [q, ...history.filter((h) => normalize(h) !== n)].slice(0, max)
}

export function parseHistory(raw: string | null): string[] {
  if (!raw) return []
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, SEARCH_LIMITS.history) : []
  } catch {
    return []
  }
}

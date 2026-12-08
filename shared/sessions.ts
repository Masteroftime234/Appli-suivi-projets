// Outils IA, règles sur les liens et types du journal de conversations.
// Fonctions pures : mêmes règles dans l'interface et dans le processus principal.

export const AI_TOOLS = ['CLAUDE', 'CHATGPT'] as const
export type AiTool = (typeof AI_TOOLS)[number]

export const AI_LABELS: Record<AiTool, string> = { CLAUDE: 'Claude', CHATGPT: 'ChatGPT' }
export const AI_HOME: Record<AiTool, string> = { CLAUDE: 'https://claude.ai', CHATGPT: 'https://chatgpt.com' }

// Adresses de conversation acceptées dans le journal (correspondance exacte du nom d'hôte).
export const AI_HOSTS: Record<AiTool, readonly string[]> = {
  CLAUDE: ['claude.ai', 'www.claude.ai'],
  CHATGPT: ['chatgpt.com', 'www.chatgpt.com', 'chat.openai.com']
}

// Domaines que la vue intégrée a le droit de charger (connexion comprise). Tout le reste s'ouvre dans le navigateur externe.
const VIEW_DOMAINS: Record<AiTool, readonly string[]> = {
  CLAUDE: ['claude.ai', 'anthropic.com'],
  CHATGPT: ['chatgpt.com', 'openai.com']
}

export const SESSION_LIMITS = { title: 200, url: 2000, summary: 20_000, changes: 20_000, nextSteps: 20_000 } as const
export const CONTEXT_LIMIT = 5000

export interface SessionProjectRef { id: string; name: string; color: string; icon: string }

export interface SessionDTO {
  id: string
  tool: AiTool
  title: string
  url: string
  /** Résumé personnel, rédigé par l'utilisateur. */
  summary: string
  /** Modifications réalisées pendant la conversation. */
  changes: string
  nextSteps: string
  /** Date de la conversation (AAAA-MM-JJ). */
  occurredAt: string
  projectId: string | null
  project: SessionProjectRef | null
  createdAt: string
  updatedAt: string
}

export interface SessionInput {
  tool: AiTool
  title: string
  url: string
  summary: string
  changes: string
  nextSteps: string
  occurredAt: string
  projectId: string | null
}

export interface SessionFilter { tool?: AiTool; projectId?: string }

export interface ProjectContextInput { currentGoal: string; knownIssues: string }

export interface AiViewBounds { x: number; y: number; width: number; height: number }
export interface AiViewState { ready: boolean; url: string; loading: boolean; canGoBack: boolean; canGoForward: boolean }
export const AI_COMMANDS = ['back', 'forward', 'reload', 'home'] as const
export type AiCommand = (typeof AI_COMMANDS)[number]

export interface ResumeResult { text: string; generatedAt: string }
export interface ResumeOptions { includeInstructions: boolean }

// ───────── Liens ─────────

// https uniquement, sans identifiants ni port : écarte javascript:, http:, file:, et les astuces du type https://claude.ai@site.com
function parseSafeHttps(raw: string): URL | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '') return null
  return u
}

export type UrlCheck = { ok: true; url: string } | { ok: false; error: string }

/** Vérifie l'adresse d'une conversation pour un outil donné. Une adresse vide est acceptée (champ facultatif). */
export function checkConversationUrl(tool: AiTool, raw: string): UrlCheck {
  const value = raw.trim()
  if (value === '') return { ok: true, url: '' }
  if (value.length > SESSION_LIMITS.url) return { ok: false, error: 'L’adresse est trop longue.' }
  const u = parseSafeHttps(value)
  if (!u) return { ok: false, error: 'Adresse invalide : elle doit commencer par https://' }
  if (!AI_HOSTS[tool].includes(u.hostname)) return { ok: false, error: `Cette adresse n’appartient pas à ${AI_LABELS[tool]}.` }
  return { ok: true, url: u.href }
}

/** Devine l'outil à partir d'une adresse (null si elle n'appartient à aucun des deux). */
export function detectTool(raw: string): AiTool | null {
  for (const tool of AI_TOOLS) {
    const c = checkConversationUrl(tool, raw)
    if (c.ok && c.url !== '') return tool
  }
  return null
}

/** Une page peut-elle être chargée dans la vue intégrée de cet outil ? */
export function isViewUrlAllowed(tool: AiTool, raw: string): boolean {
  const u = parseSafeHttps(raw)
  if (!u) return false
  return VIEW_DOMAINS[tool].some((d) => u.hostname === d || u.hostname.endsWith('.' + d))
}

/** Adresse sûre à ouvrir dans le navigateur externe (https uniquement). */
export function safeExternalUrl(raw: string): string | null {
  const u = parseSafeHttps(raw)
  return u ? u.href : null
}

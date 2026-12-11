// Préférences d'apparence et de navigation : lues dans la base au démarrage, appliquées sur <html>, partagées dans l'interface.
import { useSyncExternalStore } from 'react'
import type { PageId } from './nav'

export const THEMES = ['dark', 'light', 'system'] as const
export type Theme = (typeof THEMES)[number]
export const THEME_LABELS: Record<Theme, string> = { dark: 'Sombre', light: 'Clair', system: 'Comme le système' }

export const ACCENTS = ['indigo', 'blue', 'teal', 'emerald', 'violet', 'rose', 'amber'] as const
export type Accent = (typeof ACCENTS)[number]
export const ACCENT_LABELS: Record<Accent, string> = {
  indigo: 'Indigo', blue: 'Bleu', teal: 'Sarcelle', emerald: 'Émeraude', violet: 'Violet', rose: 'Rose', amber: 'Ambre'
}
/** Couleur d'aperçu de chaque accent (nuance 500). */
export const ACCENT_SWATCH: Record<Accent, string> = {
  indigo: '#6366f1', blue: '#3b82f6', teal: '#14b8a6', emerald: '#10b981', violet: '#8b5cf6', rose: '#f43f5e', amber: '#f59e0b'
}

export interface Prefs {
  theme: Theme
  accent: Accent
  compact: boolean
  animations: boolean
  startPage: PageId
  navShortcuts: boolean
}

export const DEFAULT_PREFS: Prefs = { theme: 'dark', accent: 'indigo', compact: false, animations: true, startPage: 'dashboard', navShortcuts: true }

const KEYS: Record<keyof Prefs, string> = {
  theme: 'ui.theme', accent: 'ui.accent', compact: 'ui.compact', animations: 'ui.animations', startPage: 'ui.startPage', navShortcuts: 'ui.navShortcuts'
}

const PAGES: PageId[] = ['dashboard', 'projects', 'tasks', 'claude', 'chatgpt', 'documents', 'calendar', 'stats', 'settings']

let current: Prefs = { ...DEFAULT_PREFS }
const listeners = new Set<() => void>()

function parse(raw: Partial<Record<keyof Prefs, string | null>>): Prefs {
  const p = { ...DEFAULT_PREFS }
  if (raw.theme && (THEMES as readonly string[]).includes(raw.theme)) p.theme = raw.theme as Theme
  if (raw.accent && (ACCENTS as readonly string[]).includes(raw.accent)) p.accent = raw.accent as Accent
  if (raw.compact) p.compact = raw.compact === 'on'
  if (raw.animations) p.animations = raw.animations !== 'off'
  if (raw.startPage && (PAGES as string[]).includes(raw.startPage)) p.startPage = raw.startPage as PageId
  if (raw.navShortcuts) p.navShortcuts = raw.navShortcuts !== 'off'
  return p
}

const systemDark = (): boolean => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true

export function applyPrefs(p: Prefs): void {
  const root = document.documentElement
  const dark = p.theme === 'dark' || (p.theme === 'system' && systemDark())
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
  root.dataset.accent = p.accent
  root.classList.toggle('compact', p.compact)
  root.classList.toggle('no-motion', !p.animations)
}

/** Charge les préférences (une seule requête par réglage, en parallèle) et les applique. Ne lève jamais d'erreur. */
export async function loadPrefs(): Promise<Prefs> {
  try {
    const entries = await Promise.all(
      (Object.keys(KEYS) as (keyof Prefs)[]).map(async (k) => {
        const r = await window.api?.settings.get(KEYS[k])
        return [k, r && r.ok ? r.data : null] as const
      })
    )
    current = parse(Object.fromEntries(entries))
  } catch {
    current = { ...DEFAULT_PREFS }
  }
  applyPrefs(current)
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => applyPrefs(current))
  return current
}

export async function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): Promise<void> {
  current = { ...current, [key]: value }
  applyPrefs(current)
  listeners.forEach((l) => l())
  const stored = typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value)
  const r = await window.api?.settings.set(KEYS[key], stored)
  if (r && !r.ok) throw new Error(r.error.message)
}

export const getPrefs = (): Prefs => current

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l) } },
    () => current
  )
}

/** Mac : ⌘, sinon Ctrl. */
export const isMac = (): boolean => (window.api?.platform ?? navigator.platform).toLowerCase().includes('darwin') || /mac/i.test(navigator.platform)
export const modKey = (): string => (isMac() ? '⌘' : 'Ctrl')

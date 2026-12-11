// Accès au Second Brain depuis l'interface : chaque appel renvoie la donnée ou lève une ApiError lisible.
import type { IpcResult } from '../../../shared/ipc'
import type { SecondBrainApi } from '../../../shared/secondbrain'
import { ApiError } from './api'

type Unwrapped<F> = F extends (...a: infer A) => Promise<IpcResult<infer R>> ? (...a: A) => Promise<R> : never
type Sb = { [K in keyof SecondBrainApi]: Unwrapped<SecondBrainApi[K]> }

export const sbApi: Sb = new Proxy({} as Sb, {
  get(_t, key: string) {
    return async (...args: unknown[]) => {
      const bridge = window.api?.secondBrain as unknown as Record<string, (...a: unknown[]) => Promise<IpcResult<unknown>>> | undefined
      if (!bridge || typeof bridge[key] !== 'function') throw new ApiError('NO_BRIDGE', 'Le pont sécurisé de l’application est indisponible.')
      const r = await bridge[key](...args)
      if (!r.ok) throw new ApiError(r.error.code, r.error.message)
      return r.data
    }
  }
})

/** Nom affiché d'une note à partir de son chemin. */
export const noteName = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/i, '')
export const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/** Retire l'en-tête YAML (affiché à part, dans le panneau Propriétés). */
export function stripFrontmatter(text: string): string {
  const m = /^﻿?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text)
  return m ? text.slice(m[0].length) : text
}

export const ACTOR_LABELS: Record<string, string> = {
  user: 'Vous', 'ia:claude': 'Claude', 'ia:chatgpt': 'ChatGPT', externe: 'Modification externe (Obsidian…)', systeme: 'Application'
}
export const actorLabel = (a: string): string => ACTOR_LABELS[a] ?? a
export const ACTION_LABELS: Record<string, string> = { create: 'Création', update: 'Modification', delete: 'Suppression', move: 'Déplacement' }

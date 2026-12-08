import { useSyncExternalStore } from 'react'

// Les vues Claude / ChatGPT sont des vues natives posées PAR-DESSUS l'interface : une fenêtre modale serait cachée derrière.
// Chaque fenêtre ouverte s'enregistre ici, et la vue intégrée se masque tant qu'il en reste une.
let count = 0
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())

export const overlay = {
  open(): void { count += 1; emit() },
  close(): void { count = Math.max(0, count - 1); emit() }
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useOverlayCount(): number {
  return useSyncExternalStore(subscribe, () => count)
}

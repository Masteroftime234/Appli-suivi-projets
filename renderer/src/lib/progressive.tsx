import { useEffect, useState } from 'react'

/**
 * Affichage progressif des longues listes : seuls les `step` premiers éléments sont dessinés,
 * puis « Afficher plus ». Évite de bloquer l'interface avec des milliers de lignes.
 * Revient au début quand la liste change de taille (nouveau filtre, nouvelle recherche…).
 */
export function useProgressive<T>(items: T[], step = 150): { shown: T[]; more: JSX.Element | null } {
  const [limit, setLimit] = useState(step)
  useEffect(() => { setLimit(step) }, [items.length, step])
  const shown = items.length > limit ? items.slice(0, limit) : items
  const rest = items.length - shown.length
  const more = rest > 0 ? (
    <div className="mt-3 text-center">
      <button
        onClick={() => setLimit((l) => l + step)}
        className="rounded-md border border-zinc-800 px-3.5 py-2 text-sm text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-50"
      >
        Afficher plus ({rest} restant{rest > 1 ? 's' : ''})
      </button>
    </div>
  ) : null
  return { shown, more }
}

import { useEffect, useState } from 'react'

// L'heure actuelle, rafraîchie chaque minute : la ligne « maintenant » et le jour courant restent justes.
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

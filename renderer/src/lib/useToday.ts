import { useEffect, useState } from 'react'
import { todayStr } from './taskUi'

// Renvoie la date du jour et se met à jour si l'application reste ouverte après minuit : les retards restent justes.
export function useToday(): string {
  const [today, setToday] = useState(todayStr())
  useEffect(() => {
    const id = setInterval(() => setToday((prev) => (todayStr() === prev ? prev : todayStr())), 60_000)
    return () => clearInterval(id)
  }, [])
  return today
}

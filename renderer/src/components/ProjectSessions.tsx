import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { aiApi, errorMessage, sessionsApi } from '../lib/api'
import { formatDate } from '../lib/format'
import type { SessionDTO } from '../../../shared/sessions'
import ToolBadge from './ToolBadge'

// Conversations Claude / ChatGPT associées à un projet (lecture seule : on les modifie depuis leur espace).
export default function ProjectSessions({ projectId }: { projectId: string }) {
  const [sessions, setSessions] = useState<SessionDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    sessionsApi.list({ projectId })
      .then((s) => { if (alive) setSessions(s) })
      .catch((e) => { if (alive) setError(errorMessage(e)) })
    return () => { alive = false }
  }, [projectId])

  if (error) return <p className="text-sm text-red-400">{error}</p>
  if (sessions === null) return <p className="text-sm text-zinc-500">Chargement…</p>
  if (sessions.length === 0) {
    return <p className="rounded-lg border border-dashed border-zinc-800 py-8 text-center text-sm text-zinc-500">Aucune conversation associée. Enregistre-les depuis les espaces Claude et ChatGPT.</p>
  }
  return (
    <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-900/40">
      {sessions.map((s) => (
        <li key={s.id} className="flex items-start gap-3 px-4 py-3">
          <ToolBadge tool={s.tool} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{s.title}</div>
            <div className="text-xs text-zinc-500">{formatDate(`${s.occurredAt}T12:00:00`)}</div>
            {s.nextSteps && <div className="mt-1 text-xs text-indigo-300">Prochaine étape : {s.nextSteps}</div>}
          </div>
          {s.url && (
            <button className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Ouvrir dans le navigateur" title="Ouvrir dans le navigateur"
              onClick={() => void aiApi.openExternal(s.tool, s.url).catch((e) => setError(errorMessage(e)))}>
              <ExternalLink size={15} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

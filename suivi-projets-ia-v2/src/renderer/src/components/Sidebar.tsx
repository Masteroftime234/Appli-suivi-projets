import { useEffect, useState } from 'react'
import { NAV, type PageId } from '../lib/nav'

interface Props { page: PageId; onChange: (p: PageId) => void }

type DbState = { state: 'loading' | 'ok' | 'error'; detail: string }

export default function Sidebar({ page, onChange }: Props) {
  const [db, setDb] = useState<DbState>({ state: 'loading', detail: '' })

  useEffect(() => {
    let alive = true
    if (!window.api) {
      setDb({ state: 'error', detail: 'Pont sécurisé indisponible' })
      return
    }
    window.api.db.status().then((r) => {
      if (!alive) return
      if (r.ok && r.data.ready) setDb({ state: 'ok', detail: `Schéma v${r.data.schemaVersion}` })
      else setDb({ state: 'error', detail: r.ok ? (r.data.error ?? 'Erreur inconnue') : r.error.message })
    })
    return () => { alive = false }
  }, [])

  const dot = db.state === 'ok' ? 'bg-emerald-500' : db.state === 'error' ? 'bg-red-500' : 'bg-zinc-600'
  const label = db.state === 'ok' ? 'Base de données prête' : db.state === 'error' ? 'Base de données en erreur' : 'Base de données…'

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900/40 p-3">
      <div className="px-3 py-3 text-sm font-semibold tracking-tight text-zinc-100">Suivi Projets IA</div>
      <nav className="mt-2 flex flex-1 flex-col gap-1">
        {NAV.map(({ id, label, icon: Icon }) => {
          const active = id === page
          return (
            <button
              key={id}
              onClick={() => onChange(id)}
              className={`flex items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors ${
                active ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'
              }`}
            >
              <Icon size={17} />
              {label}
            </button>
          )
        })}
      </nav>
      <div className="space-y-1 px-3 pt-3 text-xs text-zinc-500">
        <div className="flex items-center gap-2" title={db.detail}>
          <span className={`h-2 w-2 rounded-full ${dot}`} />
          {label}
        </div>
        <div>v2.1.0 · {window.api?.platform ?? 'web'}</div>
      </div>
    </aside>
  )
}

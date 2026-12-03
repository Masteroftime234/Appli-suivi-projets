import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import { StatusBadge } from '../components/Badges'
import ProjectAvatar from '../components/ProjectAvatar'
import { errorMessage, projectsApi } from '../lib/api'
import { formatDate } from '../lib/format'
import { CURRENT_STEP, ROADMAP } from '../lib/nav'

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-sm text-zinc-500">{text}</p>
}

export default function Dashboard({ onOpenProject }: { onOpenProject: (id: string) => void }) {
  const [projects, setProjects] = useState<ProjectDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    projectsApi.list()
      .then((p) => { if (alive) setProjects(p.filter((x) => !x.archived)) })
      .catch((e) => { if (alive) setError(errorMessage(e)) })
    return () => { alive = false }
  }, [])

  const stats = [
    { label: 'Projets en cours', value: projects ? String(projects.filter((p) => p.status === 'ACTIVE').length) : '—' },
    { label: 'Projets terminés', value: projects ? String(projects.filter((p) => p.status === 'COMPLETED').length) : '—' },
    { label: 'Tâches ouvertes', value: '—' },
    { label: 'Sessions IA', value: '—' }
  ]
  const recent = projects?.slice(0, 5) ?? []

  return (
    <div>
      <h1 className="text-xl font-semibold">Tableau de bord</h1>
      <p className="mt-1 text-sm text-zinc-500">Vue d’ensemble de tes projets.</p>

      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
            <div className="text-xs text-zinc-500">{s.label}</div>
            <div className="mt-2 text-2xl font-semibold">{s.value}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
          <h2 className="text-sm font-medium">Projets récents</h2>
          {error ? (
            <Empty text={error} />
          ) : projects === null ? (
            <Empty text="Chargement…" />
          ) : recent.length === 0 ? (
            <Empty text="Aucun projet pour l’instant." />
          ) : (
            <ul className="mt-3 divide-y divide-zinc-800">
              {recent.map((p) => (
                <li key={p.id}>
                  <button onClick={() => onOpenProject(p.id)} className="flex w-full items-center gap-3 rounded-md py-2.5 text-left transition-colors hover:bg-zinc-800/50">
                    <ProjectAvatar project={p} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{p.name}</span>
                      <span className="block text-xs text-zinc-500">Modifié le {formatDate(p.updatedAt)}</span>
                    </span>
                    <StatusBadge status={p.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
          <h2 className="text-sm font-medium">Prochaines échéances</h2>
          <Empty text="Le calendrier arrive à l’étape 7." />
        </section>
      </div>

      <section className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
        <h2 className="text-sm font-medium">Avancement du développement de l’application</h2>
        <ul className="mt-3 space-y-2">
          {ROADMAP.map((r) => {
            const done = r.step <= CURRENT_STEP
            return (
              <li key={r.step} className="flex items-center gap-3 text-sm">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                  done ? 'bg-indigo-500 text-white' : 'border border-zinc-700 text-zinc-500'
                }`}>
                  {done ? <Check size={12} /> : r.step}
                </span>
                <span className={done ? 'text-zinc-100' : 'text-zinc-500'}>{r.label}</span>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}

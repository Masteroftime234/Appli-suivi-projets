import { useCallback, useEffect, useState } from 'react'
import Sidebar from './components/Sidebar'
import CommandPalette from './components/CommandPalette'
import AiSpace from './pages/AiSpace'
import CalendarPage from './pages/CalendarPage'
import Dashboard from './pages/Dashboard'
import DocumentsPage from './pages/DocumentsPage'
import ProjectDetail from './pages/ProjectDetail'
import ProjectsPage from './pages/ProjectsPage'
import SecondBrainPage from './pages/SecondBrainPage'
import SettingsPage from './pages/SettingsPage'
import StatsPage from './pages/StatsPage'
import TasksPage from './pages/TasksPage'
import type { SearchHitItem } from '../../shared/search'
import { DEFAULT_FILTERS, type ProjectFilters } from './lib/filters'
import { NAV, type PageId } from './lib/nav'
import { getPrefs, isMac } from './lib/prefs'

/** Page affichée + élément à ouvrir directement (recherche universelle, tableau de bord). */
export interface View { page: PageId; projectId: string | null; focus?: string; nonce?: number }

export type Navigate = (target: { page: PageId; projectId?: string | null; focus?: string }) => void

export default function App({ startPage = 'dashboard' }: { startPage?: PageId }) {
  const [view, setView] = useState<View>({ page: startPage, projectId: null })
  const [palette, setPalette] = useState(false)
  // Les filtres vivent ici pour être conservés quand on ouvre un projet puis qu'on revient à la liste.
  const [filters, setFilters] = useState<ProjectFilters>(DEFAULT_FILTERS)

  // Un clic sur la page déjà ouverte la recharge (données à jour).
  const go = (page: PageId): void => setView({ page, projectId: null, nonce: Date.now() })
  const openProject = (id: string): void => setView({ page: 'projects', projectId: id })
  const navigate: Navigate = useCallback(({ page, projectId = null, focus }) => {
    setView({ page, projectId, focus, nonce: Date.now() })
  }, [])

  // Ouvre le résultat choisi dans la recherche universelle, au bon endroit de l'application.
  const openHit = useCallback((hit: SearchHitItem) => {
    setPalette(false)
    switch (hit.type) {
      case 'PROJECT': navigate({ page: 'projects', projectId: hit.id }); break
      case 'TASK': navigate({ page: 'projects', projectId: hit.projectId, focus: hit.id }); break
      case 'CLAUDE': navigate({ page: 'claude', focus: hit.id }); break
      case 'CHATGPT': navigate({ page: 'chatgpt', focus: hit.id }); break
      case 'NOTE':
      case 'DOCUMENT': navigate({ page: 'documents', focus: hit.id }); break
      case 'EVENT': navigate({ page: 'calendar', focus: hit.id }); break
    }
  }, [navigate])

  // Raccourcis : Ctrl/Cmd + K (recherche), Ctrl/Cmd + 1…9 (pages, désactivables dans les paramètres).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = isMac() ? e.metaKey : e.ctrlKey
      if (!mod || e.altKey) return
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); return }
      if (getPrefs().navShortcuts && /^[1-9]$/.test(e.key) && !e.shiftKey) {
        const item = NAV[Number(e.key) - 1]
        if (item) { e.preventDefault(); setPalette(false); go(item.id) }
      }
    }
    window.addEventListener('keydown', onKey)
    const off = window.api?.onShortcut((s) => { if (s === 'search') setPalette(true) })
    return () => { window.removeEventListener('keydown', onKey); off?.() }
  }, [])

  let content
  const f = view.focus
  if (view.page === 'dashboard') content = <Dashboard onNavigate={navigate} />
  else if (view.page === 'projects' && view.projectId) content = <ProjectDetail id={view.projectId} onBack={() => go('projects')} focusTaskId={f} onOpenNote={(path) => navigate({ page: 'secondbrain', focus: path })} />
  else if (view.page === 'projects') content = <ProjectsPage onOpen={openProject} filters={filters} setFilters={setFilters} />
  else if (view.page === 'tasks') content = <TasksPage />
  else if (view.page === 'calendar') content = <CalendarPage onOpenProject={openProject} focusId={f} />
  else if (view.page === 'documents') content = <DocumentsPage focusId={f} />
  else if (view.page === 'secondbrain') content = <SecondBrainPage focusPath={f} />
  else if (view.page === 'claude') content = <AiSpace tool="CLAUDE" focusSessionId={f} />
  else if (view.page === 'chatgpt') content = <AiSpace tool="CHATGPT" focusSessionId={f} />
  else if (view.page === 'stats') content = <StatsPage onNavigate={navigate} />
  else content = <SettingsPage />

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100">
      <Sidebar page={view.page} onChange={go} onSearch={() => setPalette(true)} />
      <main className="flex-1 overflow-y-auto">
        {/* Le Second Brain (3 colonnes) utilise toute la largeur et toute la hauteur. */}
        <div key={`${view.page}:${view.projectId ?? ''}:${view.nonce ?? ''}`} className={view.page === 'secondbrain' ? 'h-full animate-fade p-5' : 'mx-auto max-w-6xl animate-fade p-8'}>
          {content}
        </div>
      </main>
      {palette && <CommandPalette onClose={() => setPalette(false)} onOpen={openHit} />}
    </div>
  )
}

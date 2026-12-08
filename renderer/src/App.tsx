import { useState } from 'react'
import Sidebar from './components/Sidebar'
import AiSpace from './pages/AiSpace'
import CalendarPage from './pages/CalendarPage'
import Dashboard from './pages/Dashboard'
import DocumentsPage from './pages/DocumentsPage'
import Placeholder from './pages/Placeholder'
import ProjectDetail from './pages/ProjectDetail'
import ProjectsPage from './pages/ProjectsPage'
import TasksPage from './pages/TasksPage'
import { DEFAULT_FILTERS, type ProjectFilters } from './lib/filters'
import { NAV, type PageId } from './lib/nav'

interface View { page: PageId; projectId: string | null }

export default function App() {
  const [view, setView] = useState<View>({ page: 'dashboard', projectId: null })
  // Les filtres vivent ici pour être conservés quand on ouvre un projet puis qu'on revient à la liste.
  const [filters, setFilters] = useState<ProjectFilters>(DEFAULT_FILTERS)

  const go = (page: PageId): void => setView({ page, projectId: null })
  const openProject = (id: string): void => setView({ page: 'projects', projectId: id })
  const item = NAV.find((n) => n.id === view.page)!

  let content
  if (view.page === 'dashboard') content = <Dashboard onOpenProject={openProject} onOpenCalendar={() => go('calendar')} />
  else if (view.page === 'projects' && view.projectId) content = <ProjectDetail id={view.projectId} onBack={() => go('projects')} />
  else if (view.page === 'projects') content = <ProjectsPage onOpen={openProject} filters={filters} setFilters={setFilters} />
  else if (view.page === 'tasks') content = <TasksPage />
  else if (view.page === 'calendar') content = <CalendarPage onOpenProject={openProject} />
  else if (view.page === 'documents') content = <DocumentsPage />
  else if (view.page === 'claude') content = <AiSpace tool="CLAUDE" />
  else if (view.page === 'chatgpt') content = <AiSpace tool="CHATGPT" />
  else content = <Placeholder item={item} />

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100">
      <Sidebar page={view.page} onChange={go} />
      <main className="flex-1 overflow-y-auto">
        <div key={`${view.page}:${view.projectId ?? ''}`} className="mx-auto max-w-6xl animate-fade p-8">
          {content}
        </div>
      </main>
    </div>
  )
}

import {
  BarChart3, Brain, CalendarDays, CheckSquare, FileText, FolderKanban,
  LayoutDashboard, MessageSquare, Settings, Sparkles, type LucideIcon
} from 'lucide-react'

export type PageId = 'dashboard' | 'projects' | 'tasks' | 'claude' | 'chatgpt' | 'documents' | 'secondbrain' | 'calendar' | 'stats' | 'settings'

export interface NavItem { id: PageId; label: string; icon: LucideIcon; step: number }

export const NAV: NavItem[] = [
  { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard, step: 8 },
  { id: 'projects', label: 'Projets', icon: FolderKanban, step: 3 },
  { id: 'tasks', label: 'Tâches', icon: CheckSquare, step: 4 },
  { id: 'claude', label: 'Claude', icon: Sparkles, step: 5 },
  { id: 'chatgpt', label: 'ChatGPT', icon: MessageSquare, step: 5 },
  { id: 'documents', label: 'Documents & notes', icon: FileText, step: 6 },
  { id: 'secondbrain', label: 'Second Brain', icon: Brain, step: 12 },
  { id: 'calendar', label: 'Calendrier', icon: CalendarDays, step: 7 },
  { id: 'stats', label: 'Statistiques', icon: BarChart3, step: 8 },
  { id: 'settings', label: 'Paramètres', icon: Settings, step: 10 }
]

// Dernière étape terminée et validée.
export const CURRENT_STEP = 10

export const ROADMAP: { step: number; label: string }[] = [
  { step: 1, label: 'Structure Electron + React + TypeScript + interface' },
  { step: 2, label: 'Base de données SQLite + Prisma + canaux IPC' },
  { step: 3, label: 'Gestion des projets' },
  { step: 4, label: 'Tâches et avancement automatique' },
  { step: 5, label: 'Espaces Claude / ChatGPT, liens et résumés de contexte' },
  { step: 6, label: 'Documents et notes' },
  { step: 7, label: 'Calendrier' },
  { step: 8, label: 'Statistiques et tableau de bord réel' },
  { step: 9, label: 'Recherche universelle' },
  { step: 10, label: 'Paramètres, sauvegardes, import / export' },
  { step: 11, label: 'Finitions, sécurité, installateurs' },
  { step: 12, label: 'Second Brain : notes Markdown, graphe, connexion MCP avec Claude' }
]

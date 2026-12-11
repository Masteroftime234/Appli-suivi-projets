// Génération du « résumé de reprise » : tout vient des données saisies dans l'application, rien n'est lu sur les sites.
import { PRIORITY_LABELS, STATUS_LABELS, type ProjectPriority, type ProjectStatus } from './projects'
import { AI_LABELS, type AiTool, type ResumeOptions } from './sessions'
import {
  TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, computeProgress, daysLate, isOverdue,
  type TaskPriority, type TaskStatus
} from './tasks'

export interface ResumeTask {
  title: string
  status: TaskStatus
  priority: TaskPriority
  dueDate: string | null
  completedAt: string | null
}

export interface ResumeSession {
  tool: AiTool
  title: string
  occurredAt: string
  changes: string
  nextSteps: string
}

export interface ResumeData {
  project: {
    name: string
    description: string
    status: ProjectStatus
    priority: ProjectPriority
    categoryName: string | null
    currentGoal: string
    knownIssues: string
  }
  tasks: ResumeTask[]
  sessions: ResumeSession[]
  /** Date du jour, AAAA-MM-JJ. */
  today: string
}

export const RESUME_SECTIONS = [
  'Présentation du projet',
  'Objectif actuel',
  'Fonctionnalités terminées',
  'Fonctionnalités restantes',
  'Dernières modifications',
  'Problèmes connus',
  'Prochaine mission'
] as const

const MAX_DONE = 25
const MAX_OPEN = 30
const MAX_CHANGES = 5
const MAX_DESCRIPTION = 3000

const STATUS_ORDER: Record<TaskStatus, number> = { IN_PROGRESS: 0, ON_HOLD: 1, TODO: 2, DONE: 3 }
const PRIORITY_ORDER: Record<TaskPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 }

const frDate = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const clean = (s: string): string => s.trim()
// Un texte sur plusieurs lignes reste rattaché à sa puce.
const bullet = (s: string): string => '- ' + clean(s).replace(/\r?\n/g, '\n  ')
const truncate = (s: string, max: number): string => (s.length > max ? s.slice(0, max).trimEnd() + '…' : s)

function openOrder(a: ResumeTask, b: ResumeTask): number {
  const byDue = a.dueDate === b.dueDate ? 0 : a.dueDate === null ? 1 : b.dueDate === null ? -1 : a.dueDate < b.dueDate ? -1 : 1
  return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || byDue
}

function limited(lines: string[], max: number): string[] {
  return lines.length > max ? [...lines.slice(0, max), `- … et ${lines.length - max} autre${lines.length - max > 1 ? 's' : ''}`] : lines
}

export function buildResume(data: ResumeData, options: ResumeOptions = { includeInstructions: true }): string {
  const { project: p, today } = data
  const done = data.tasks.filter((t) => t.status === 'DONE')
  const open = data.tasks.filter((t) => t.status !== 'DONE').sort(openOrder)
  const progress = computeProgress(done.length, data.tasks.length)
  const sessions = [...data.sessions].sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : 0))
  const out: string[] = []

  out.push(`# Reprise du projet « ${p.name} »`)
  if (options.includeInstructions) {
    out.push('', 'Tu reprends un projet en cours avec moi. Voici le contexte à jour. Lis-le attentivement, ne suppose rien qui n’y figure pas, puis commence par la prochaine mission.')
  }

  // 1. Présentation
  out.push('', `## 1. ${RESUME_SECTIONS[0]}`, `- Nom : ${p.name}`)
  if (p.categoryName) out.push(`- Catégorie : ${p.categoryName}`)
  out.push(`- Statut : ${STATUS_LABELS[p.status]} · Priorité : ${PRIORITY_LABELS[p.priority]}`)
  out.push(
    data.tasks.length === 0
      ? '- Avancement : aucune tâche enregistrée'
      : `- Avancement : ${progress} % (${done.length} tâche${done.length > 1 ? 's' : ''} terminée${done.length > 1 ? 's' : ''} sur ${data.tasks.length})`
  )
  out.push(clean(p.description) ? `- Description : ${truncate(clean(p.description), MAX_DESCRIPTION).replace(/\r?\n/g, '\n  ')}` : '- Description : non renseignée')

  // 2. Objectif actuel
  out.push('', `## 2. ${RESUME_SECTIONS[1]}`)
  const inProgress = open.filter((t) => t.status === 'IN_PROGRESS')
  if (clean(p.currentGoal)) out.push(clean(p.currentGoal))
  else if (inProgress.length > 0) out.push(`Aucun objectif saisi. Tâches en cours : ${inProgress.map((t) => t.title).join(' ; ')}.`)
  else out.push('Non renseigné.')

  // 3. Terminé
  out.push('', `## 3. ${RESUME_SECTIONS[2]}`)
  if (done.length === 0) out.push('Aucune pour l’instant.')
  else {
    const recent = [...done].sort((a, b) => (a.completedAt ?? '') < (b.completedAt ?? '') ? 1 : (a.completedAt ?? '') > (b.completedAt ?? '') ? -1 : 0)
    out.push(...limited(recent.map((t) => `- ${t.title}`), MAX_DONE))
  }

  // 4. Restant
  out.push('', `## 4. ${RESUME_SECTIONS[3]}`)
  if (open.length === 0) out.push('Aucune : toutes les tâches sont terminées.')
  else {
    out.push(
      ...limited(
        open.map((t) => {
          let line = `- [${TASK_STATUS_LABELS[t.status]} · ${TASK_PRIORITY_LABELS[t.priority]}] ${t.title}`
          if (t.dueDate) line += ` — échéance ${frDate(t.dueDate)}`
          if (isOverdue(t, today)) line += ` (EN RETARD de ${daysLate(t.dueDate as string, today)} j)`
          return line
        }),
        MAX_OPEN
      )
    )
  }

  // 5. Dernières modifications
  out.push('', `## 5. ${RESUME_SECTIONS[4]}`)
  const withChanges = sessions.filter((s) => clean(s.changes)).slice(0, MAX_CHANGES)
  if (withChanges.length === 0) out.push('Aucune modification enregistrée.')
  else out.push(...withChanges.map((s) => bullet(`${frDate(s.occurredAt)} · ${AI_LABELS[s.tool]} · ${s.title} : ${clean(s.changes)}`)))

  // 6. Problèmes connus
  out.push('', `## 6. ${RESUME_SECTIONS[5]}`)
  const onHold = open.filter((t) => t.status === 'ON_HOLD')
  const late = open.filter((t) => isOverdue(t, today))
  const issues: string[] = []
  if (clean(p.knownIssues)) issues.push(clean(p.knownIssues))
  if (onHold.length > 0) issues.push(`Tâches en attente : ${onHold.map((t) => t.title).join(' ; ')}.`)
  if (late.length > 0) issues.push(`Tâches en retard : ${late.map((t) => t.title).join(' ; ')}.`)
  out.push(...(issues.length > 0 ? issues : ['Aucun problème connu.']))

  // 7. Prochaine mission
  out.push('', `## 7. ${RESUME_SECTIONS[6]}`)
  const next = sessions.find((s) => clean(s.nextSteps))
  if (next) out.push(clean(next.nextSteps), `(Source : ${AI_LABELS[next.tool]}, ${frDate(next.occurredAt)}, « ${next.title} »)`)
  else if (open.length > 0) out.push(`Reprendre la tâche : ${open[0].title}.`)
  else out.push('Non renseignée.')

  if (options.includeInstructions) {
    out.push('', '---', 'Confirme en une phrase que tu as compris le contexte, puis propose un plan pour la prochaine mission.')
  }
  return out.join('\n') + '\n'
}

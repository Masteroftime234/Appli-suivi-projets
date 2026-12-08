import { IPC } from '../../shared/ipc'
import { buildResume } from '../../shared/resume'
import type { AiTool, ResumeResult } from '../../shared/sessions'
import type { ProjectPriority, ProjectStatus } from '../../shared/projects'
import type { TaskPriority, TaskStatus } from '../../shared/tasks'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { handle } from './handle'
import { entityId, resumeOptions } from './validate'

function todayLocal(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// Le résumé est construit uniquement à partir des données de l'application (projet, tâches, journal).
export function registerResumeHandlers(): void {
  handle<ResumeResult>(IPC.resume.generate, async (projectId, rawOptions) => {
    const id = entityId(projectId)
    const options = resumeOptions(rawOptions)
    const db = getPrisma()
    const project = await db.project.findUnique({
      where: { id },
      include: { category: true, tasks: true, sessions: { orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }] } }
    })
    if (!project) throw new AppError('NOT_FOUND', 'Projet introuvable.')

    const text = buildResume(
      {
        project: {
          name: project.name,
          description: project.description,
          status: project.status as ProjectStatus,
          priority: project.priority as ProjectPriority,
          categoryName: project.category?.name ?? null,
          currentGoal: project.currentGoal,
          knownIssues: project.knownIssues
        },
        tasks: project.tasks.map((t) => ({
          title: t.title,
          status: t.status as TaskStatus,
          priority: t.priority as TaskPriority,
          dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
          completedAt: t.completedAt ? t.completedAt.toISOString() : null
        })),
        sessions: project.sessions.map((s) => ({
          tool: s.tool as AiTool,
          title: s.title,
          occurredAt: s.occurredAt.toISOString().slice(0, 10),
          changes: s.changes,
          nextSteps: s.nextSteps
        })),
        today: todayLocal()
      },
      options
    )
    return { text, generatedAt: new Date().toISOString() }
  })
}

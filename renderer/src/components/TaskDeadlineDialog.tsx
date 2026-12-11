import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { TASK_STATUSES, TASK_STATUS_LABELS, type TaskDTO, type TaskStatus } from '../../../shared/tasks'
import { errorMessage, tasksApi } from '../lib/api'
import { formatDue } from '../lib/taskUi'
import { DueBadge, TaskPriorityBadge } from './TaskBadges'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Props { task: TaskDTO; today: string; onClose: () => void; onChanged: () => void; onOpenProject: (id: string) => void }

// Date limite d'une tâche, vue depuis le calendrier : on peut changer son statut sans quitter la page.
export default function TaskDeadlineDialog({ task, today, onClose, onChanged, onOpenProject }: Props) {
  const [status, setStatus] = useState<TaskStatus>(task.status)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function change(next: TaskStatus): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await tasksApi.setStatus(task.id, next)
      setStatus(next)
      onChanged()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Date limite de tâche" onClose={onClose} width="max-w-md">
      <div className="space-y-4">
        <div>
          <h3 className={`text-base font-semibold ${status === 'DONE' ? 'text-zinc-500 line-through' : ''}`}>{task.title}</h3>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-zinc-500">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: task.project.color }} />{task.project.name}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-zinc-300">Date limite : {task.dueDate ? formatDue(task.dueDate) : '—'}</span>
          <DueBadge status={status} dueDate={task.dueDate} today={today} />
          <TaskPriorityBadge priority={task.priority} />
        </div>
        {task.description && <p className="whitespace-pre-wrap text-sm text-zinc-400">{task.description}</p>}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-zinc-400">Statut</label>
          <select className={inputCls} value={status} disabled={busy} onChange={(e) => void change(e.target.value as TaskStatus)}>
            {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}
          </select>
        </div>
        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        <div className="flex justify-between gap-2 pt-1">
          <button className={btnGhost} onClick={() => { onClose(); onOpenProject(task.projectId) }}><ExternalLink size={14} /> Ouvrir le projet</button>
          <div className="flex gap-2">
            <button className={btnGhost} onClick={onClose}>Fermer</button>
            <button className={btnPrimary} disabled={busy} onClick={() => void change(status === 'DONE' ? 'TODO' : 'DONE')}>{status === 'DONE' ? 'Rouvrir' : 'Marquer comme terminée'}</button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

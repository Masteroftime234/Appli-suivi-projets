import { useState, type FormEvent } from 'react'
import { Trash2 } from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import {
  TASK_LIMITS, TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_STATUSES, TASK_STATUS_LABELS,
  type TaskDTO, type TaskInput, type TaskPriority, type TaskStatus
} from '../../../shared/tasks'
import { errorMessage, tasksApi } from '../lib/api'
import Field from './ui/Field'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Props {
  task?: TaskDTO
  defaultProjectId: string
  defaultStatus?: TaskStatus
  projects: ProjectDTO[]
  onClose: () => void
  onSaved: () => void
  onDelete?: (task: TaskDTO) => void
}

export default function TaskForm({ task, defaultProjectId, defaultStatus = 'TODO', projects, onClose, onSaved, onDelete }: Props) {
  const [title, setTitle] = useState(task?.title ?? '')
  const [projectId, setProjectId] = useState(task?.projectId ?? defaultProjectId)
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? defaultStatus)
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'NORMAL')
  const [due, setDue] = useState(task?.dueDate ?? '')
  const [description, setDescription] = useState(task?.description ?? '')
  const [notes, setNotes] = useState(task?.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Les projets archivés ne sont proposés que s'ils sont déjà celui de la tâche.
  const choices = projects.filter((p) => !p.archived || p.id === task?.projectId)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!title.trim()) { setError('Le titre de la tâche est obligatoire.'); return }
    if (!projectId) { setError('Choisis le projet de la tâche.'); return }
    setSaving(true)
    setError(null)
    const input: TaskInput = {
      title: title.trim(), description, notes, status, priority, projectId,
      dueDate: due === '' ? null : due
    }
    try {
      if (task) await tasksApi.update(task.id, input)
      else await tasksApi.create(input)
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  return (
    <Modal title={task ? 'Modifier la tâche' : 'Nouvelle tâche'} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Titre">
          <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={TASK_LIMITS.title} placeholder="Ex. Corriger le bug de connexion" autoFocus />
        </Field>
        <Field label="Projet">
          <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {!projectId && <option value="">Choisir un projet…</option>}
            {choices.map((p) => <option key={p.id} value={p.id}>{p.name}{p.archived ? ' (archivé)' : ''}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Statut">
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}
            </select>
          </Field>
          <Field label="Priorité">
            <select className={inputCls} value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
              {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABELS[p]}</option>)}
            </select>
          </Field>
          <Field
            label="Date limite"
            action={due !== '' ? <button type="button" className="text-xs text-indigo-400 hover:underline" onClick={() => setDue('')}>Effacer</button> : undefined}
          >
            <input type="date" className={`${inputCls} [color-scheme:dark]`} value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>
        <Field label="Description">
          <textarea className={`${inputCls} resize-y`} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={TASK_LIMITS.description} placeholder="Ce qu’il faut faire, critères de réussite…" />
        </Field>
        <Field label="Notes">
          <textarea className={`${inputCls} resize-y`} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={TASK_LIMITS.notes} placeholder="Remarques, liens, idées, avancement…" />
        </Field>

        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        <div className="flex items-center justify-between pt-1">
          {task && onDelete ? (
            <button type="button" className={`${btnGhost} hover:!text-red-400`} onClick={() => onDelete(task)} disabled={saving}>
              <Trash2 size={14} /> Supprimer
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" className={btnGhost} onClick={onClose} disabled={saving}>Annuler</button>
            <button type="submit" className={btnPrimary} disabled={saving}>
              {saving ? 'Enregistrement…' : task ? 'Enregistrer' : 'Créer la tâche'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

import { useState, type FormEvent } from 'react'
import type { ProjectDTO } from '../../../shared/projects'
import {
  AI_LABELS, SESSION_LIMITS, checkConversationUrl,
  type AiTool, type SessionDTO, type SessionInput
} from '../../../shared/sessions'
import { errorMessage, sessionsApi } from '../lib/api'
import { todayStr } from '../lib/taskUi'
import Field from './ui/Field'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

// Dernier projet utilisé : proposé par défaut pour la conversation suivante.
let lastProjectId: string | null = null

interface Props {
  tool: AiTool
  session?: SessionDTO
  projects: ProjectDTO[]
  initialUrl?: string
  onClose: () => void
  onSaved: (s: SessionDTO) => void
}

export default function SessionForm({ tool, session, projects, initialUrl = '', onClose, onSaved }: Props) {
  const label = AI_LABELS[tool]
  const [title, setTitle] = useState(session?.title ?? '')
  const [url, setUrl] = useState(session?.url ?? initialUrl)
  const [projectId, setProjectId] = useState(session?.projectId ?? (projects.some((p) => p.id === lastProjectId && !p.archived) ? lastProjectId : '') ?? '')
  const [date, setDate] = useState(session?.occurredAt ?? todayStr())
  const [summary, setSummary] = useState(session?.summary ?? '')
  const [changes, setChanges] = useState(session?.changes ?? '')
  const [nextSteps, setNextSteps] = useState(session?.nextSteps ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const urlCheck = checkConversationUrl(tool, url)
  const choices = projects.filter((p) => !p.archived || p.id === session?.projectId)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!title.trim()) { setError('Donne un titre à la conversation.'); return }
    if (!urlCheck.ok) { setError(urlCheck.error); return }
    if (!date) { setError('Choisis la date de la conversation.'); return }
    setSaving(true)
    setError(null)
    const input: SessionInput = {
      tool, title: title.trim(), url: urlCheck.url, summary, changes, nextSteps,
      occurredAt: date, projectId: projectId === '' ? null : projectId
    }
    try {
      const saved = session ? await sessionsApi.update(session.id, input) : await sessionsApi.create(input)
      lastProjectId = saved.projectId
      onSaved(saved)
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  return (
    <Modal title={session ? `Modifier la conversation ${label}` : `Enregistrer une conversation ${label}`} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Titre">
          <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={SESSION_LIMITS.title} placeholder="Ex. Étape 4 : gestion des tâches" autoFocus />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <Field label="Projet associé">
              <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Aucun projet</option>
                {choices.map((p) => <option key={p.id} value={p.id}>{p.name}{p.archived ? ' (archivé)' : ''}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Date">
            <input type="date" className={`${inputCls} [color-scheme:dark]`} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Adresse de la conversation (URL)">
          <input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} maxLength={SESSION_LIMITS.url} placeholder={`https://${tool === 'CLAUDE' ? 'claude.ai/chat/…' : 'chatgpt.com/c/…'}`} />
          {url.trim() !== '' && !urlCheck.ok && <p className="mt-1.5 text-xs text-red-400">{urlCheck.error}</p>}
          {url.trim() === '' && <p className="mt-1.5 text-xs text-zinc-500">Facultatif. Copie l’adresse depuis la barre du navigateur quand la conversation est ouverte.</p>}
        </Field>
        <Field label="Résumé personnel">
          <textarea className={`${inputCls} resize-y`} rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={SESSION_LIMITS.summary} placeholder="Ce dont on a parlé, ce que tu as retenu…" />
        </Field>
        <Field label="Modifications réalisées">
          <textarea className={`${inputCls} resize-y`} rows={3} value={changes} onChange={(e) => setChanges(e.target.value)} maxLength={SESSION_LIMITS.changes} placeholder="Fichiers créés ou modifiés, fonctionnalités ajoutées…" />
        </Field>
        <Field label="Prochaine étape">
          <textarea className={`${inputCls} resize-y`} rows={3} value={nextSteps} onChange={(e) => setNextSteps(e.target.value)} maxLength={SESSION_LIMITS.nextSteps} placeholder="Ce qu’il faudra faire à la reprise…" />
        </Field>
        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btnGhost} onClick={onClose} disabled={saving}>Annuler</button>
          <button type="submit" className={btnPrimary} disabled={saving}>{saving ? 'Enregistrement…' : session ? 'Enregistrer' : 'Enregistrer la conversation'}</button>
        </div>
      </form>
    </Modal>
  )
}

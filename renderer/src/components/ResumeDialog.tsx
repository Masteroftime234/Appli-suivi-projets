import { useEffect, useState } from 'react'
import { Check, ClipboardCopy, Sparkles } from 'lucide-react'
import type { ProjectDTO } from '../../../shared/projects'
import { CONTEXT_LIMIT } from '../../../shared/sessions'
import { errorMessage, projectsApi, resumeApi } from '../lib/api'
import { copyText } from '../lib/clipboard'
import Field from './ui/Field'
import Modal from './ui/Modal'
import { btnGhost, btnPrimary, inputCls } from './ui/styles'

interface Props {
  projects: ProjectDTO[]
  /** Projet imposé (ouverture depuis la page d'un projet). */
  projectId?: string
  onClose: () => void
  onProjectUpdated?: (p: ProjectDTO) => void
}

export default function ResumeDialog({ projects, projectId, onClose, onProjectUpdated }: Props) {
  const choices = projects.filter((p) => !p.archived || p.id === projectId)
  const [selected, setSelected] = useState(projectId ?? choices[0]?.id ?? '')
  const project = projects.find((p) => p.id === selected)
  const [goal, setGoal] = useState(project?.currentGoal ?? '')
  const [issues, setIssues] = useState(project?.knownIssues ?? '')
  const [instructions, setInstructions] = useState(true)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // Changer de projet recharge son contexte et efface le résumé précédent.
  useEffect(() => {
    const p = projects.find((x) => x.id === selected)
    setGoal(p?.currentGoal ?? '')
    setIssues(p?.knownIssues ?? '')
    setText('')
    setError(null)
    setCopied(false)
  }, [selected]) // eslint-disable-line react-hooks/exhaustive-deps

  async function generate(): Promise<void> {
    if (!selected) return
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      // L'objectif et les problèmes sont enregistrés dans le projet : ils servent aussi aux prochains résumés.
      const updated = await projectsApi.setContext(selected, { currentGoal: goal, knownIssues: issues })
      onProjectUpdated?.(updated)
      const result = await resumeApi.generate(selected, { includeInstructions: instructions })
      setText(result.text)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function copy(): Promise<void> {
    const done = await copyText(text)
    setCopied(done)
    if (!done) setError('Copie impossible : sélectionne le texte et utilise Ctrl+C.')
    else window.setTimeout(() => setCopied(false), 2500)
  }

  return (
    <Modal title="Résumé de reprise" onClose={onClose} width="max-w-2xl">
      {choices.length === 0 ? (
        <p className="py-6 text-center text-sm text-zinc-400">Crée d’abord un projet pour pouvoir générer un résumé de reprise.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-zinc-500">
            Le résumé est construit à partir de tes projets, tâches et conversations enregistrées. Rien n’est lu sur Claude ou ChatGPT.
            Colle-le au début d’une nouvelle conversation pour que l’autre IA reprenne le travail.
          </p>
          {projectId === undefined && (
            <Field label="Projet">
              <select className={inputCls} value={selected} onChange={(e) => setSelected(e.target.value)}>
                {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Objectif actuel">
            <textarea className={`${inputCls} resize-y`} rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={CONTEXT_LIMIT} placeholder="Ce sur quoi tu travailles en ce moment…" />
          </Field>
          <Field label="Problèmes connus">
            <textarea className={`${inputCls} resize-y`} rows={2} value={issues} onChange={(e) => setIssues(e.target.value)} maxLength={CONTEXT_LIMIT} placeholder="Bugs, blocages, points d’attention…" />
          </Field>
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={instructions} onChange={(e) => setInstructions(e.target.checked)} className="h-4 w-4 accent-indigo-500" />
            Ajouter une consigne de reprise pour l’IA
          </label>

          <button className={btnPrimary} onClick={() => void generate()} disabled={busy || !selected}>
            <Sparkles size={15} /> {busy ? 'Génération…' : text ? 'Régénérer le résumé' : 'Générer un résumé de reprise'}
          </button>

          {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}

          {text && (
            <div className="space-y-2">
              <textarea
                className={`${inputCls} resize-y font-mono text-xs leading-relaxed`}
                rows={16}
                value={text}
                onChange={(e) => { setText(e.target.value); setCopied(false) }}
                aria-label="Résumé de reprise"
              />
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-500">Tu peux modifier le texte avant de le copier.</span>
                <button className={btnGhost} onClick={() => void copy()}>
                  {copied ? <><Check size={15} className="text-emerald-400" /> Copié</> : <><ClipboardCopy size={15} /> Copier le résumé</>}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

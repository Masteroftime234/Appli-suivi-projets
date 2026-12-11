import { useEffect, useState } from 'react'
import { Brain, ClipboardCopy, FileText, FolderOpen, Sparkles } from 'lucide-react'
import { SB_TYPE_LABELS, type SbNoteSummary } from '../../../../shared/secondbrain'
import { errorMessage } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import { formatDateTime } from '../../lib/format'
import { sbApi } from '../../lib/sbApi'
import Modal from '../ui/Modal'
import { btnGhost, btnPrimary } from '../ui/styles'
import SbMarkdown from './SbMarkdown'

// Encart « Second Brain » de la page d'un projet : notes liées au projet, dossier du projet et résumé intelligent.
export default function ProjectBrain({ projectId, onOpenNote }: { projectId: string; onOpenNote?: (path: string) => void }) {
  const [notes, setNotes] = useState<SbNoteSummary[] | null>(null)
  const [ready, setReady] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    sbApi.status().then((s) => {
      setReady(s.ready)
      if (s.ready) sbApi.projectNotes(projectId).then(setNotes).catch((e) => setError(errorMessage(e)))
    }).catch(() => setReady(false))
  }, [projectId])

  async function openHome(): Promise<void> {
    try { const path = await sbApi.projectFolder(projectId); onOpenNote?.(path) } catch (e) { setError(errorMessage(e)) }
  }
  async function makeSummary(): Promise<void> {
    setBusy(true)
    try { setSummary((await sbApi.summary(projectId)).markdown); setError(null) } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium"><Brain size={15} className="text-indigo-400" />Second Brain</h2>
        {ready && (
          <div className="flex gap-2">
            <button className={btnGhost} onClick={openHome}><FolderOpen size={14} />Note du projet</button>
            <button className={btnPrimary} onClick={makeSummary} disabled={busy}><Sparkles size={14} />{busy ? 'Génération…' : 'Résumé intelligent'}</button>
          </div>
        )}
      </div>
      {ready === false && <p className="mt-3 text-sm text-zinc-500">Le Second Brain n’est pas encore configuré : ouvre la rubrique « Second Brain » dans la barre latérale pour choisir son dossier.</p>}
      {error && <p className="mt-3 rounded bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
      {ready && notes && (
        notes.length === 0
          ? <p className="mt-3 text-sm text-zinc-500">Aucune note liée à ce projet. « Note du projet » crée son dossier dans 01_Projets ; une note est aussi liée au projet par sa propriété « projet ».</p>
          : (
            <ul className="mt-3 grid gap-1 sm:grid-cols-2">
              {notes.slice(0, 12).map((n) => (
                <li key={n.path}>
                  <button onClick={() => onOpenNote?.(n.path)} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-zinc-800/60" title={n.path}>
                    <FileText size={13} className="shrink-0 text-zinc-500" />
                    <span className="truncate text-zinc-200">{n.title}</span>
                    {n.type && <span className="ml-auto shrink-0 rounded bg-zinc-800 px-1.5 text-[11px] text-zinc-400">{SB_TYPE_LABELS[n.type] ?? n.type}</span>}
                  </button>
                </li>
              ))}
              {notes.length > 12 && <li className="px-2 text-xs text-zinc-500">… et {notes.length - 12} autre(s). Dernière modification : {formatDateTime(new Date(notes[0].mtimeMs).toISOString())}</li>}
            </ul>
          )
      )}
      {summary && (
        <Modal title="Résumé intelligent du projet" onClose={() => setSummary(null)} width="max-w-3xl">
          <p className="mb-3 text-xs text-zinc-500">Construit uniquement à partir des notes du Second Brain et des données du projet : rien n’est inventé. Copie-le puis colle-le au début d’une conversation avec Claude ou ChatGPT.</p>
          <div className="max-h-[55vh] overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950/60 p-4">
            <SbMarkdown source={summary} onLink={(t) => onOpenNote?.(t.endsWith('.md') ? t : `${t}.md`)} />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button className={btnGhost} onClick={() => setSummary(null)}>Fermer</button>
            <button className={btnPrimary} onClick={async () => { setCopied(await copyText(summary)); window.setTimeout(() => setCopied(false), 2500) }}>
              <ClipboardCopy size={14} />{copied ? 'Copié !' : 'Copier le résumé'}
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}

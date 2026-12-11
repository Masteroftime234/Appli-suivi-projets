import { useEffect, useState } from 'react'
import { RotateCcw, Undo2 } from 'lucide-react'
import type { SbChange } from '../../../../shared/secondbrain'
import { errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { ACTION_LABELS, actorLabel, noteName, sbApi } from '../../lib/sbApi'
import Modal from '../ui/Modal'
import { btnGhost } from '../ui/styles'

// Historique d'une note : chaque version est conservée ; on peut la lire, la restaurer, ou annuler une modification.
export default function SbHistoryDialog({ path, onClose, onRestored }: { path: string; onClose: () => void; onRestored: () => void }) {
  const [changes, setChanges] = useState<SbChange[] | null>(null)
  const [preview, setPreview] = useState<{ hash: string; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = (): void => { sbApi.history(path, 200).then(setChanges).catch((e) => setError(errorMessage(e))) }
  useEffect(load, [path])

  async function show(hash: string): Promise<void> {
    try { setPreview({ hash, text: await sbApi.version(hash) }) } catch (e) { setError(errorMessage(e)) }
  }
  async function restore(hash: string): Promise<void> {
    setBusy(true)
    try { await sbApi.restoreVersion(path, hash); onRestored(); load(); setError(null) } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  async function undo(id: string): Promise<void> {
    setBusy(true)
    try { await sbApi.undo(id); onRestored(); load(); setError(null) } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  return (
    <Modal title={`Historique — ${noteName(path)}`} onClose={onClose} width="max-w-4xl">
      {error && <p className="mb-3 rounded bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <ul className="max-h-[60vh] space-y-1 overflow-y-auto">
          {changes === null && <li className="text-sm text-zinc-500">Chargement…</li>}
          {changes?.length === 0 && <li className="text-sm text-zinc-500">Aucune modification enregistrée.</li>}
          {changes?.map((c) => (
            <li key={c.id} className={`rounded-md border px-3 py-2 text-sm ${c.undone ? 'border-zinc-800/50 opacity-60' : 'border-zinc-800'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-zinc-200">{ACTION_LABELS[c.action]}{c.undone && ' (annulée)'}</span>
                <span className="text-xs text-zinc-500">{formatDateTime(c.ts)}</span>
              </div>
              <div className="text-xs text-zinc-500">{actorLabel(c.actor)}{c.fromPath ? ` · depuis ${c.fromPath}` : ''}{c.note ? ` · ${c.note}` : ''}</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {c.afterHash && <button className="text-xs text-indigo-400 hover:underline" onClick={() => show(c.afterHash!)}>Voir cette version</button>}
                {c.beforeHash && <button className="text-xs text-indigo-400 hover:underline" onClick={() => show(c.beforeHash!)}>Voir la version d’avant</button>}
                {!c.undone && <button disabled={busy} className="inline-flex items-center gap-1 text-xs text-amber-400 hover:underline" onClick={() => undo(c.id)}><Undo2 size={11} />Annuler</button>}
              </div>
            </li>
          ))}
        </ul>
        <div className="min-h-[200px] rounded-md border border-zinc-800 bg-zinc-950/60 p-3">
          {preview ? (
            <>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs text-zinc-500">Version {preview.hash.slice(0, 10)}</span>
                <button className={btnGhost} disabled={busy} onClick={() => restore(preview.hash)}><RotateCcw size={14} />Restaurer cette version</button>
              </div>
              <pre className="max-h-[52vh] overflow-auto whitespace-pre-wrap font-mono text-xs text-zinc-300">{preview.text}</pre>
            </>
          ) : <p className="text-sm text-zinc-500">Choisis une version pour l’afficher. Restaurer crée une nouvelle modification : rien n’est perdu.</p>}
        </div>
      </div>
    </Modal>
  )
}

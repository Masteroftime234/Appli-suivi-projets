import { useEffect, useState } from 'react'
import { DatabaseBackup, FolderOutput, ShieldCheck } from 'lucide-react'
import type { SbBackup } from '../../../../shared/secondbrain'
import { errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { sbApi } from '../../lib/sbApi'
import { btnGhost, btnPrimary, inputCls } from '../ui/styles'

const REASONS: Record<string, string> = { manual: 'Manuelle', startup: 'Au démarrage', auto: 'Automatique', 'pre-bulk': 'Avant annulation groupée', 'pre-restore': 'Avant restauration' }

// Sauvegardes du COFFRE (notes, pièces jointes, journal, versions). Celles des données de l'application sont dans Paramètres.
export default function SbBackupsPanel() {
  const [list, setList] = useState<SbBackup[] | null>(null)
  const [label, setLabel] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const load = (): void => { sbApi.backups().then(setList).catch((e) => setMsg({ ok: false, text: errorMessage(e) })) }
  useEffect(load, [])

  async function run(fn: () => Promise<string>): Promise<void> {
    setBusy(true)
    try { setMsg({ ok: true, text: await fn() }); load() } catch (e) { setMsg({ ok: false, text: errorMessage(e) }) } finally { setBusy(false) }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-zinc-400">
        Sauvegardes du Second Brain : toutes les notes, les pièces jointes, l’historique et la configuration Obsidian. Elles sont rangées dans le dossier
        caché <code className="text-xs">.secondbrain/backups</code> du coffre ; un même fichier n’est stocké qu’une fois. Une sauvegarde automatique est faite au démarrage
        si quelque chose a changé, puis toutes les 6 heures. Pour vous protéger d’une panne de disque, copiez aussi le coffre ailleurs.
      </p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { const b = await sbApi.backupCreate(label.trim() || undefined); setLabel(''); return b ? `Sauvegarde créée (${b.files} fichiers).` : 'Rien n’a changé depuis la dernière sauvegarde.' }) }}>
        <input className={inputCls} placeholder="Libellé (facultatif), ex. avant réorganisation" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Libellé de la sauvegarde" />
        <button className={btnPrimary} disabled={busy}><DatabaseBackup size={15} />Sauvegarder maintenant</button>
      </form>
      {msg && <p className={`rounded px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'}`}>{msg.text}</p>}
      <ul className="space-y-1.5">
        {list?.length === 0 && <li className="text-sm text-zinc-500">Aucune sauvegarde pour l’instant.</li>}
        {list?.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800 px-3 py-2 text-sm">
            <span>
              <span className="text-zinc-200">{formatDateTime(b.createdAt)}</span>
              <span className="text-zinc-500"> · {REASONS[b.reason] ?? b.reason} · {b.files} fichiers{b.label ? ` · ${b.label}` : ''}{b.pinned ? ' · épinglée' : ''}</span>
            </span>
            <span className="flex gap-2">
              <button className={btnGhost} disabled={busy} onClick={() => run(async () => { const r = await sbApi.backupVerify(b.id); return r.ok ? 'Sauvegarde intacte.' : `Problèmes : ${r.problems.join(', ')}` })}><ShieldCheck size={14} />Vérifier</button>
              <button className={btnGhost} disabled={busy} title="Copie complète dans un nouveau dossier vide : le coffre actuel n’est pas modifié"
                onClick={() => run(async () => { const to = await sbApi.backupRestoreTo(b.id); return to ? `Restaurée dans ${to}. Ouvre ce dossier dans Obsidian ou choisis-le comme coffre pour l’utiliser.` : 'Restauration annulée.' })}>
                <FolderOutput size={14} />Restaurer dans un dossier…
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { Check, Copy, ShieldCheck, Undo2, X } from 'lucide-react'
import type { SbApproval, SbChange, SbClaudeAction, SbMcpInfo } from '../../../../shared/secondbrain'
import { errorMessage } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import { formatDateTime } from '../../lib/format'
import { ACTION_LABELS, noteName, sbApi } from '../../lib/sbApi'
import { btnDanger, btnGhost, btnPrimary } from '../ui/styles'

const APPROVAL_LABELS: Record<SbApproval['action'], string> = {
  delete: 'Supprimer la note', replace: 'Modifier une note protégée ou la remplacer', move: 'Déplacer la note', status: 'Changer le statut'
}

// Tout ce que Claude fait dans le Second Brain : demandes à approuver, modifications (annulables), journal des appels, connexion.
export default function SbClaudePanel({ onOpen, onChanged }: { onOpen: (path: string) => void; onChanged: () => void }) {
  const [approvals, setApprovals] = useState<SbApproval[]>([])
  const [changes, setChanges] = useState<SbChange[]>([])
  const [log, setLog] = useState<SbClaudeAction[]>([])
  const [mcp, setMcp] = useState<SbMcpInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const load = (): void => {
    Promise.all([sbApi.approvals(), sbApi.history(null, 500), sbApi.claudeLog(100), sbApi.mcpInfo()])
      .then(([a, h, l, m]) => { setApprovals(a); setChanges(h.filter((c) => c.actor.startsWith('ia:')).slice(0, 50)); setLog(l); setMcp(m) })
      .catch((e) => setError(errorMessage(e)))
  }
  useEffect(load, [])

  async function decide(id: string, approve: boolean): Promise<void> {
    setBusy(id)
    try { await sbApi.decide(id, approve); setError(null); load(); onChanged() } catch (e) { setError(errorMessage(e)) } finally { setBusy(null) }
  }
  async function undo(id: string): Promise<void> {
    setBusy(id)
    try { await sbApi.undo(id); setError(null); load(); onChanged() } catch (e) { setError(errorMessage(e)) } finally { setBusy(null) }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {error && <p className="rounded bg-red-500/10 px-3 py-2 text-sm text-red-400 lg:col-span-2">{error}</p>}
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={16} className="text-amber-400" />Demandes à approuver ({approvals.length})</h3>
        {approvals.length === 0 && <p className="text-sm text-zinc-500">Aucune demande en attente. Claude ne peut ni supprimer, ni déplacer, ni valider, ni remplacer une note sans votre accord.</p>}
        {approvals.map((a) => (
          <div key={a.id} className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-medium text-zinc-100">{APPROVAL_LABELS[a.action]}{a.action === 'status' && a.target ? ` → ${a.target}` : ''}</div>
                <button className="text-xs text-indigo-400 hover:underline" onClick={() => onOpen(a.path)}>{a.path}</button>
                {a.action === 'move' && a.target && <div className="text-xs text-zinc-400">vers {a.target}</div>}
              </div>
              <span className="text-xs text-zinc-500">{formatDateTime(a.ts)}</span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">Raison donnée : {a.reason}</p>
            {a.preview && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-zinc-950/70 p-2 font-mono text-xs text-zinc-300">{a.preview}</pre>}
            <div className="mt-2 flex justify-end gap-2">
              <button className={btnGhost} disabled={busy === a.id} onClick={() => decide(a.id, false)}><X size={14} />Refuser</button>
              <button className={a.action === 'delete' ? btnDanger : btnPrimary} disabled={busy === a.id} onClick={() => decide(a.id, true)}><Check size={14} />Accepter</button>
            </div>
          </div>
        ))}

        <h3 className="pt-3 text-sm font-semibold">Modifications faites par une IA</h3>
        {changes.length === 0 && <p className="text-sm text-zinc-500">Aucune pour l’instant.</p>}
        <ul className="space-y-1">
          {changes.map((c) => (
            <li key={c.id} className={`flex items-center justify-between gap-2 rounded border border-zinc-800 px-2.5 py-1.5 text-xs ${c.undone ? 'opacity-50' : ''}`}>
              <span className="min-w-0 truncate"><span className="text-zinc-500">{formatDateTime(c.ts)} · </span>{ACTION_LABELS[c.action]} · <button className="text-indigo-400 hover:underline" onClick={() => onOpen(c.path)}>{noteName(c.path)}</button>{c.undone && ' (annulée)'}</span>
              {!c.undone && <button disabled={busy === c.id} title="Annuler cette modification" className="inline-flex shrink-0 items-center gap-1 text-amber-400 hover:underline" onClick={() => undo(c.id)}><Undo2 size={11} />Annuler</button>}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Connecter Claude Desktop (MCP)</h3>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-400">
          <li>Dans Claude Desktop : <em>Paramètres → Développeur → Modifier la configuration</em> (fichier <code className="text-xs">claude_desktop_config.json</code>).</li>
          <li>Ajoute le bloc ci-dessous dans <code className="text-xs">mcpServers</code> (ou colle-le tel quel si le fichier est vide).</li>
          <li>Redémarre Claude Desktop : l’outil « second-brain » apparaît. Le serveur tourne en local, sans Internet, et ne voit que le dossier du Second Brain.</li>
        </ol>
        {mcp && (
          <div className="relative">
            <pre className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950/70 p-3 font-mono text-xs text-zinc-200">{mcp.config}</pre>
            <button className={`${btnGhost} absolute right-2 top-2 py-1`} onClick={async () => { setCopied(await copyText(mcp.config)); window.setTimeout(() => setCopied(false), 2000) }}>
              <Copy size={13} />{copied ? 'Copié' : 'Copier'}
            </button>
            {!mcp.packaged && <p className="mt-1 text-xs text-amber-400">Version de développement : ce chemin change si tu déplaces le projet. Avec l’application installée, le chemin sera celui de l’exécutable.</p>}
          </div>
        )}

        <h3 className="pt-3 text-sm font-semibold">Journal des appels de Claude</h3>
        {log.length === 0 && <p className="text-sm text-zinc-500">Aucun appel enregistré. Les lectures et les écritures de Claude apparaîtront ici (sans le texte des notes).</p>}
        <ul className="max-h-80 space-y-1 overflow-y-auto">
          {log.map((l, i) => (
            <li key={`${l.ts}-${i}`} className="rounded border border-zinc-800 px-2.5 py-1.5 text-xs">
              <span className={l.ok ? 'text-emerald-400' : 'text-red-400'}>{l.ok ? '✓' : '✗'}</span> <span className="text-zinc-500">{formatDateTime(l.ts)}</span> · <span className="font-mono text-zinc-300">{l.tool}</span> <span className="text-zinc-400">{l.summary}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

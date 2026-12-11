// Demandes d'approbation : une IA (Claude via MCP) ne supprime, ne remplace, ne déplace et ne valide jamais seule.
// Elle dépose une demande dans .secondbrain/pending ; l'utilisateur l'accepte ou la refuse dans l'application.
import { SecondBrainError, normalizeNotePath } from './core'
import type { SbApproval } from '../../shared/secondbrain'
import type { SbVault } from './vault'

export type PendingAction = 'delete' | 'replace' | 'append' | 'section' | 'move' | 'status'

export interface PendingRequest {
  id: string
  ts: string
  actor: string
  action: PendingAction
  path: string
  /** Destination (move) ou statut demandé (status). */
  target?: string
  /** Nouveau contenu (replace), texte à ajouter (append) ou contenu de section (section). */
  content?: string
  heading?: string
  /** Empreinte de la note au moment de la demande : si elle a changé depuis, l'approbation est refusée. */
  expectedHash?: string
  reason: string
}

export async function requestApproval(v: SbVault, req: Omit<PendingRequest, 'id' | 'ts'>): Promise<string> {
  return v.addPending({ ts: new Date().toISOString(), ...req })
}

export async function listApprovals(v: SbVault): Promise<SbApproval[]> {
  const items = await v.listPending<PendingRequest>()
  return items.map((r) => ({
    id: r.id, ts: r.ts, actor: r.actor, action: r.action === 'append' || r.action === 'section' ? 'replace' : r.action,
    path: r.path, ...(r.target ? { target: r.target } : {}), reason: r.reason,
    ...(r.content ? { preview: (r.action === 'section' ? `Section « ${r.heading} » :\n` : r.action === 'append' ? 'Ajout :\n' : '') + r.content.slice(0, 4000) } : {})
  }))
}

/** Applique (approve = true) ou refuse une demande. Tout est journalisé ; une modification appliquée reste annulable. */
export async function decide(v: SbVault, id: string, approve: boolean): Promise<void> {
  const req = (await v.listPending<PendingRequest>()).find((r) => r.id === id)
  if (!req) throw new SecondBrainError('NOT_FOUND', 'Demande introuvable (déjà traitée ?).')
  const ctx = { actor: 'user', note: `Approuvé : demande de ${req.actor} du ${req.ts.slice(0, 16).replace('T', ' ')} (${req.reason.slice(0, 200)})` }
  if (approve) {
    const path = normalizeNotePath(req.path)
    const current = await v.tracked.store.readIfExists(path)
    if (!current) throw new SecondBrainError('NOT_FOUND', 'La note n’existe plus.')
    if (req.expectedHash && current.hash !== req.expectedHash) {
      throw new SecondBrainError('CONFLICT', 'La note a changé depuis la demande : refuse-la, puis redemande à Claude de la refaire.')
    }
    switch (req.action) {
      case 'delete': await v.tracked.remove(path, current.hash, ctx); break
      case 'replace': await v.tracked.update(path, req.content ?? '', current.hash, ctx); break
      case 'append': await v.memory.appendToNote(path, req.content ?? '', ctx); break
      case 'section': await v.memory.replaceSection(path, req.heading ?? '', req.content ?? '', ctx); break
      case 'move': await v.tracked.move(path, normalizeNotePath(req.target ?? ''), ctx); break
      case 'status': await v.memory.setStatus(path, req.target ?? '', ctx, { reason: req.reason }); break
    }
    await v.index.idle()
  }
  await v.appendLine('approvals.log', { ts: new Date().toISOString(), id, decision: approve ? 'approuvée' : 'refusée', action: req.action, path: req.path, actor: req.actor })
  await v.removePending(id)
}

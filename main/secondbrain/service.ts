// Second Brain côté application : ouverture du coffre choisi, synchronisation régulière, fermeture propre.
import { checkVault, initVault, SecondBrainError } from './core'
import { getVaultRoot, saveVaultRoot } from './config'
import { ensureStarterTemplates } from './notes'
import { SbVault } from './vault'
import { logger } from '../logger'
import { AppError } from '../errors'
import type { SbStatus } from '../../shared/secondbrain'

let vault: SbVault | null = null
let openError: string | null = null
let timer: NodeJS.Timeout | null = null
let opening: Promise<void> | null = null
const SYNC_EVERY_MS = 30_000

/** Erreurs du moteur → erreurs affichables (les messages du moteur sont déjà en français). */
export function toAppError(e: unknown): unknown {
  if (e instanceof SecondBrainError) return new AppError(e.code, e.message)
  if (e instanceof Error && /ENOENT/.test(e.message)) return new AppError('NOT_FOUND', 'Fichier ou dossier introuvable.')
  return e
}

async function openRoot(root: string): Promise<void> {
  closeSecondBrain()
  try {
    vault = await SbVault.open(root)
    openError = null
    vault.startAutoBackups((e) => logger.warn(`Sauvegarde automatique du Second Brain : ${e.message}`))
    timer = setInterval(() => {
      if (!vault) return
      vault.index.sync().catch((e: unknown) => logger.warn(`Synchronisation du Second Brain : ${String(e)}`))
    }, SYNC_EVERY_MS)
    logger.info(`Second Brain ouvert : ${root}`)
  } catch (e) {
    vault = null
    openError = e instanceof Error ? e.message : String(e)
    logger.error('Ouverture du Second Brain impossible', e)
  }
}

/** Au démarrage : rouvre le coffre choisi la dernière fois (ne lève jamais d'exception). */
export function startSecondBrain(): void {
  const root = getVaultRoot()
  if (root) opening = openRoot(root).finally(() => { opening = null })
}

export function closeSecondBrain(): void {
  if (timer) clearInterval(timer)
  timer = null
  try { vault?.close() } catch (e) { logger.warn(`Fermeture du Second Brain : ${String(e)}`) }
  vault = null
}

export async function getVault(): Promise<SbVault> {
  if (opening) await opening
  if (!vault) throw new AppError('SB_NOT_READY', openError ? `Second Brain indisponible : ${openError}` : 'Choisis d’abord le dossier du Second Brain.')
  return vault
}

/** Initialise (si besoin) puis ouvre un dossier comme coffre. Ne supprime ni n'écrase jamais rien. */
export async function useRoot(root: string): Promise<void> {
  try {
    const status = await checkVault(root)
    if (!status.complete) await initVault(root, { createRoot: true })
  } catch (e) {
    throw toAppError(e)
  }
  await openRoot(root)
  if (!vault) throw new AppError('SB_OPEN_FAILED', openError ?? 'Ouverture impossible.')
  await ensureStarterTemplates(vault)
  saveVaultRoot(root)
}

export async function sbStatus(): Promise<SbStatus> {
  if (opening) await opening
  const root = getVaultRoot()
  if (!vault) {
    return { root, ready: false, error: root ? openError : null, notes: 0, links: 0, tags: 0, lastSync: null, isObsidianVault: false, pendingApprovals: 0 }
  }
  const s = vault.index.stats()
  const check = await checkVault(vault.root).catch(() => null)
  return {
    root: vault.root, ready: true, error: s.lastError, notes: s.notes, links: s.links, tags: s.tags, lastSync: s.lastSync,
    isObsidianVault: check?.isObsidianVault ?? false, pendingApprovals: (await vault.listPending()).length
  }
}

import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { Prisma } from '@prisma/client'
import { AppError } from '../errors'
import { logger } from '../logger'
import { markDataChanged } from '../core/search'
import type { IpcErrorInfo, IpcResult } from '../../shared/ipc'

// Seules les pages de l'application elle-même (fichier local ou serveur de dev) peuvent appeler le processus principal.
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? ''
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (dev) return url.startsWith(new URL(dev).origin)
  return url.startsWith('file://')
}

function toIpcError(channel: string, e: unknown): IpcErrorInfo {
  if (e instanceof AppError) return { code: e.code, message: e.message }
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    logger.error(`Erreur Prisma ${e.code} sur ${channel}`, e)
    if (e.code === 'P2002') return { code: 'CONFLICT', message: 'Cet élément existe déjà.' }
    if (e.code === 'P2003') return { code: 'INVALID_REFERENCE', message: 'Référence invalide.' }
    if (e.code === 'P2025') return { code: 'NOT_FOUND', message: 'Élément introuvable.' }
    return { code: 'DB_ERROR', message: 'Erreur de base de données.' }
  }
  logger.error(`Erreur inattendue sur ${channel}`, e)
  return { code: 'INTERNAL', message: 'Une erreur inattendue est survenue.' }
}

// Canaux qui modifient les données : après eux, l'index de la recherche universelle est reconstruit à la demande.
const MUTATING = /:(create|update|remove|set[A-Z]\w*|move|import|rename|restore|importApply)$/

// Les arguments viennent du renderer : ils sont de type `unknown` et chaque gestionnaire doit les valider.
export function handle<R>(channel: string, fn: (...args: unknown[]) => Promise<R> | R): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<IpcResult<R>> => {
    if (!isTrustedSender(event)) {
      logger.warn(`Appel IPC refusé (expéditeur non fiable) : ${channel}`)
      return { ok: false, error: { code: 'FORBIDDEN', message: 'Appel refusé.' } }
    }
    try {
      const data = await fn(...args)
      if (MUTATING.test(channel)) markDataChanged()
      return { ok: true, data }
    } catch (e) {
      // Une écriture a pu être partiellement faite avant l'erreur : l'index de recherche sera reconstruit par prudence.
      if (MUTATING.test(channel)) markDataChanged()
      return { ok: false, error: toIpcError(channel, e) }
    }
  })
}

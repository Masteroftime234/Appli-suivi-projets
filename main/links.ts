import { shell } from 'electron'
import { safeExternalUrl } from '../shared/sessions'
import { logger } from './logger'

// Seules les adresses https s'ouvrent dans le navigateur : jamais file:, javascript:, ni un protocole d'application.
export function openExternalSafe(raw: string): boolean {
  const url = safeExternalUrl(raw)
  if (!url) {
    logger.warn('Ouverture externe refusée (adresse non https ou invalide).')
    return false
  }
  void shell.openExternal(url)
  return true
}

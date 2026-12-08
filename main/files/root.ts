import { app } from 'electron'
import { mkdirSync } from 'fs'
import { join } from 'path'
import { logger } from '../logger'
import { cleanupTmp } from './store'

// Dossier des fichiers importés : <données de l'application>/files
export const filesRoot = (): string => join(app.getPath('userData'), 'files')

export function prepareFileStore(): void {
  try {
    mkdirSync(filesRoot(), { recursive: true })
    void cleanupTmp(filesRoot())
  } catch (e) {
    logger.error('Préparation du dossier des fichiers impossible', e)
  }
}

// Mode serveur MCP : l'exécutable de l'application lancé avec `--mcp` (par Claude Desktop) ne crée aucune fenêtre
// et dialogue sur stdin/stdout. Les fusibles de sécurité de l'application installée restent intacts
// (ELECTRON_RUN_AS_NODE reste désactivé).
import { app } from 'electron'
import { join } from 'path'
import { logger } from '../logger'
import { runMcpServer } from './mcp'

export const isMcpMode = (): boolean => process.argv.includes('--mcp')

export function startMcpMode(): void {
  // stdout est réservé au protocole MCP : tout autre affichage part sur stderr.
  console.log = console.error
  console.info = console.error
  console.warn = console.error
  // Cache et stockage Chromium séparés : aucun conflit avec la fenêtre de l'application si elle est ouverte.
  app.setPath('sessionData', join(app.getPath('userData'), 'mcp-session'))
  app.disableHardwareAcceleration()
  app.dock?.hide()
  process.on('uncaughtException', (e) => logger.error('MCP uncaughtException', e))
  process.on('unhandledRejection', (e) => logger.error('MCP unhandledRejection', e))
  // Sans fenêtre, Electron ne doit pas s'arrêter tant que Claude Desktop est connecté.
  app.on('window-all-closed', () => undefined)
  logger.info('Serveur MCP du Second Brain démarré.')
  runMcpServer()
    .catch((e) => logger.error('Serveur MCP arrêté sur une erreur', e))
    .finally(() => {
      logger.info('Serveur MCP du Second Brain arrêté.')
      app.exit(0)
    })
}

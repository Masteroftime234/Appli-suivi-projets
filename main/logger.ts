import { app } from 'electron'
import { appendFileSync, mkdirSync } from 'fs'
import { join } from 'path'

type Level = 'INFO' | 'WARN' | 'ERROR'

function write(level: Level, message: string, err?: unknown): void {
  const detail = err === undefined ? '' : ' | ' + (err instanceof Error ? (err.stack ?? err.message) : String(err))
  const line = `${new Date().toISOString()} [${level}] ${message}${detail}`
  try {
    const dir = join(app.getPath('userData'), 'logs')
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, 'main.log'), line + '\n')
  } catch {
    // Le journal ne doit jamais faire planter l'application.
  }
  if (level === 'ERROR') console.error(line)
  else console.log(line)
}

export const logger = {
  info: (message: string): void => write('INFO', message),
  warn: (message: string): void => write('WARN', message),
  error: (message: string, err?: unknown): void => write('ERROR', message, err)
}

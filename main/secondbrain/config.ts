// Emplacement du coffre Second Brain choisi par l'utilisateur.
// Noté dans <appHome>/secondbrain.json (et non dans la base) : le serveur MCP le lit sans ouvrir la base,
// et une restauration des données de l'application ne change pas le coffre utilisé.
import { app } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { isAbsolute, join } from 'path'

const configFile = (): string => join(app.getPath('userData'), 'secondbrain.json')

export function getVaultRoot(): string | null {
  try {
    if (!existsSync(configFile())) return null
    const v: unknown = JSON.parse(readFileSync(configFile(), 'utf8'))
    const root = typeof v === 'object' && v !== null ? (v as { root?: unknown }).root : null
    return typeof root === 'string' && isAbsolute(root) ? root : null
  } catch {
    return null
  }
}

export function saveVaultRoot(root: string | null): void {
  const tmp = configFile() + '.tmp'
  writeFileSync(tmp, JSON.stringify({ root }, null, 2))
  renameSync(tmp, configFile())
}

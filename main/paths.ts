// Emplacements des données. Tout le reste du code passe par ces fonctions.
//
// • appHome : dossier propre à l'application (réglages Electron, sessions Claude/ChatGPT, journaux). Ne bouge jamais.
// • dataRoot : dossier des DONNÉES (base, fichiers importés, sauvegardes par défaut). Par défaut = appHome,
//   mais il peut être déplacé depuis Paramètres → Dossier de stockage (le choix est noté dans appHome/location.json).

import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'fs'
import { isAbsolute, join } from 'path'

let root: string | null = null

export const appHome = (): string => app.getPath('userData')
const locationFile = (): string => join(appHome(), 'location.json')

/** Lit le dossier de données choisi par l'utilisateur ; s'il est introuvable, on revient au dossier par défaut. */
export function dataRoot(): string {
  if (root) return root
  root = appHome()
  try {
    if (existsSync(locationFile())) {
      const v: unknown = JSON.parse(readFileSync(locationFile(), 'utf8'))
      const dir = typeof v === 'object' && v !== null ? (v as { dataRoot?: unknown }).dataRoot : null
      if (typeof dir === 'string' && isAbsolute(dir) && existsSync(join(dir, 'data', 'suivi-projets.db'))) root = dir
    }
  } catch {
    // Fichier illisible : dossier par défaut.
  }
  return root
}

export const isDefaultDataRoot = (): boolean => dataRoot() === appHome()
export const dataDir = (): string => join(dataRoot(), 'data')
export const dbFile = (): string => join(dataDir(), 'suivi-projets.db')
export const filesDir = (): string => join(dataRoot(), 'files')
export const defaultBackupDir = (): string => join(dataRoot(), 'backups')

/** Enregistre le nouveau dossier de données (pris en compte au prochain démarrage). Écriture atomique. */
export function saveDataRoot(dir: string | null): void {
  const tmp = locationFile() + '.tmp'
  writeFileSync(tmp, JSON.stringify({ dataRoot: dir }, null, 2))
  renameSync(tmp, locationFile())
}

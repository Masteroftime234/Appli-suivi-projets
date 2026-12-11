import type { FolderDTO } from '../../../shared/documents'

/** « Parent / Enfant » pour chaque dossier. */
export function folderPaths(folders: FolderDTO[]): Map<string, string> {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const path = (f: FolderDTO, guard = 0): string => {
    const parent = f.parentId ? byId.get(f.parentId) : undefined
    return parent && guard < 20 ? `${path(parent, guard + 1)} / ${f.name}` : f.name
  }
  return new Map(folders.map((f) => [f.id, path(f)]))
}

/** Dossiers proposés pour un projet (ou pour l'espace général quand projectId est null), triés par chemin. */
export function folderOptions(folders: FolderDTO[], projectId: string | null): { id: string; label: string }[] {
  const paths = folderPaths(folders)
  return folders
    .filter((f) => f.projectId === projectId)
    .map((f) => ({ id: f.id, label: paths.get(f.id) ?? f.name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'))
}

import { IPC } from '../../shared/ipc'
import { DOC_LIMITS, type FolderDTO } from '../../shared/documents'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { handle } from './handle'
import { entityId, folderInput, folderName } from './validate'

type Row = { id: string; name: string; parentId: string | null; projectId: string | null; createdAt: Date; updatedAt: Date }
const toDto = (f: Row): FolderDTO => ({
  id: f.id, name: f.name, parentId: f.parentId, projectId: f.projectId,
  createdAt: f.createdAt.toISOString(), updatedAt: f.updatedAt.toISOString()
})

// Deux dossiers du même endroit ne portent pas le même nom (sans tenir compte des majuscules).
async function assertNameFree(name: string, parentId: string | null, projectId: string | null, exceptId: string | null): Promise<void> {
  const siblings = await getPrisma().folder.findMany({ where: { parentId, projectId }, select: { id: true, name: true } })
  if (siblings.some((s) => s.id !== exceptId && s.name.toLowerCase() === name.toLowerCase())) {
    throw new AppError('CONFLICT', 'Un dossier porte déjà ce nom à cet endroit.')
  }
}

export function registerFolderHandlers(): void {
  handle<FolderDTO[]>(IPC.folders.list, async () => {
    const rows = await getPrisma().folder.findMany({ orderBy: { name: 'asc' } })
    return rows.map(toDto)
  })

  handle<FolderDTO>(IPC.folders.create, async (raw) => {
    const input = folderInput(raw)
    const db = getPrisma()
    if (input.projectId && !(await db.project.findUnique({ where: { id: input.projectId }, select: { id: true } }))) {
      throw new AppError('VALIDATION', 'Projet introuvable.')
    }
    if (input.parentId) {
      let depth = 1
      let cursor = await db.folder.findUnique({ where: { id: input.parentId } })
      if (!cursor) throw new AppError('VALIDATION', 'Dossier parent introuvable.')
      if (cursor.projectId !== input.projectId) throw new AppError('VALIDATION', 'Le dossier parent n’appartient pas à ce projet.')
      while (cursor?.parentId) {
        depth += 1
        cursor = await db.folder.findUnique({ where: { id: cursor.parentId } })
      }
      if (depth >= DOC_LIMITS.folderDepth) throw new AppError('VALIDATION', `Les dossiers ne peuvent pas dépasser ${DOC_LIMITS.folderDepth} niveaux.`)
    }
    await assertNameFree(input.name, input.parentId, input.projectId, null)
    return toDto(await db.folder.create({ data: input }))
  })

  handle<FolderDTO>(IPC.folders.rename, async (id, rawName) => {
    const folderId = entityId(id)
    const name = folderName(rawName)
    const db = getPrisma()
    const f = await db.folder.findUnique({ where: { id: folderId } })
    if (!f) throw new AppError('NOT_FOUND', 'Dossier introuvable.')
    await assertNameFree(name, f.parentId, f.projectId, folderId)
    return toDto(await db.folder.update({ where: { id: folderId }, data: { name } }))
  })

  // Supprimer un dossier ne supprime JAMAIS son contenu : documents et sous-dossiers remontent d'un niveau.
  handle<null>(IPC.folders.remove, async (id) => {
    const folderId = entityId(id)
    const db = getPrisma()
    const f = await db.folder.findUnique({ where: { id: folderId } })
    if (!f) throw new AppError('NOT_FOUND', 'Dossier introuvable.')
    await db.$transaction([
      db.folder.updateMany({ where: { parentId: folderId }, data: { parentId: f.parentId } }),
      db.document.updateMany({ where: { folderId }, data: { folderId: f.parentId } }),
      db.folder.delete({ where: { id: folderId } })
    ])
    return null
  })
}

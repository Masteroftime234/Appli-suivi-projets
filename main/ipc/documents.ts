import type { Prisma } from '@prisma/client'
import { BrowserWindow, dialog, shell } from 'electron'
import { basename } from 'path'
import { IPC } from '../../shared/ipc'
import {
  DOC_LIMITS, canOpenDirectly, excerptOf, mimeFromName, searchDocuments,
  type DocKind, type DocType, type DocumentDTO, type ImportResult, type SearchHit
} from '../../shared/documents'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { blobExists, importFileTo, removeBlob, resolveInside, StoreError } from '../files/store'
import { filesRoot } from '../files/root'
import { openExternalSafe } from '../links'
import { logger } from '../logger'
import { handle } from './handle'
import {
  documentCreateInput, documentInput, entityId, importOptions, nullableEntityId, searchQuery
} from './validate'
import { bool } from './validate'

const include = {
  project: { select: { id: true, name: true, color: true, icon: true } },
  category: { select: { id: true, name: true, color: true } }
} satisfies Prisma.DocumentInclude
type Row = Prisma.DocumentGetPayload<{ include: typeof include }>

function toDto(d: Row, withContent: boolean): DocumentDTO {
  const isFile = d.kind === 'FILE'
  return {
    id: d.id,
    kind: d.kind as DocKind,
    docType: d.docType as DocType,
    title: d.title,
    description: d.description,
    content: withContent ? d.content : '',
    excerpt: d.kind === 'NOTE' ? excerptOf(d.content) : '',
    url: d.url,
    originalName: d.originalName,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    favorite: d.favorite,
    fileMissing: isFile ? !blobExists(filesRoot(), d.storedPath) : false,
    openable: isFile ? canOpenDirectly(d.originalName, basename(d.storedPath)) : d.kind === 'LINK',
    projectId: d.projectId,
    project: d.project,
    folderId: d.folderId,
    categoryId: d.categoryId,
    category: d.category,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString()
  }
}

// Le projet, le dossier et la catégorie doivent exister, et le dossier doit appartenir au même projet que le document.
async function assertPlacement(projectId: string | null, folderId: string | null, categoryId: string | null): Promise<void> {
  const db = getPrisma()
  if (projectId && !(await db.project.findUnique({ where: { id: projectId }, select: { id: true } }))) throw new AppError('VALIDATION', 'Projet introuvable.')
  if (categoryId && !(await db.category.findUnique({ where: { id: categoryId }, select: { id: true } }))) throw new AppError('VALIDATION', 'Catégorie introuvable.')
  if (folderId) {
    const f = await db.folder.findUnique({ where: { id: folderId }, select: { projectId: true } })
    if (!f) throw new AppError('VALIDATION', 'Dossier introuvable.')
    if (f.projectId !== projectId) throw new AppError('VALIDATION', 'Ce dossier n’appartient pas à ce projet.')
  }
}

async function getRow(id: string): Promise<Row> {
  const row = await getPrisma().document.findUnique({ where: { id }, include })
  if (!row) throw new AppError('NOT_FOUND', 'Document introuvable.')
  return row
}

// Après la suppression d'un document : le fichier n'est effacé du disque que si plus aucun document ne l'utilise.
async function releaseFile(storedPath: string): Promise<void> {
  if (!storedPath) return
  const stillUsed = await getPrisma().document.count({ where: { kind: 'FILE', storedPath } })
  if (stillUsed === 0) {
    try {
      await removeBlob(filesRoot(), storedPath)
    } catch (e) {
      logger.error('Suppression du fichier stocké impossible', e)
    }
  }
}

export function registerDocumentHandlers(): void {
  handle<DocumentDTO[]>(IPC.documents.list, async () => {
    const rows = await getPrisma().document.findMany({ include, orderBy: { updatedAt: 'desc' } })
    return rows.map((r) => toDto(r, false))
  })

  handle<DocumentDTO>(IPC.documents.get, async (id) => toDto(await getRow(entityId(id)), true))

  handle<DocumentDTO>(IPC.documents.create, async (raw) => {
    const input = documentCreateInput(raw)
    await assertPlacement(input.projectId, input.folderId, input.categoryId)
    const row = await getPrisma().document.create({ data: input, include })
    return toDto(row, true)
  })

  handle<DocumentDTO>(IPC.documents.update, async (id, raw) => {
    const docId = entityId(id)
    const existing = await getRow(docId)
    const input = documentInput(raw, existing.kind as DocKind)
    await assertPlacement(input.projectId, input.folderId, input.categoryId)
    // Un fichier garde son contenu et son lien : seules ses informations changent.
    const data: Prisma.DocumentUncheckedUpdateInput = {
      docType: input.docType, title: input.title || existing.title, description: input.description, favorite: input.favorite,
      projectId: input.projectId, folderId: input.folderId, categoryId: input.categoryId
    }
    if (existing.kind === 'NOTE') data.content = input.content
    if (existing.kind === 'LINK') data.url = input.url
    return toDto(await getPrisma().document.update({ where: { id: docId }, data, include }), true)
  })

  // Favori et déplacement ne changent pas la date de dernière modification (la liste ne saute pas).
  handle<DocumentDTO>(IPC.documents.setFavorite, async (id, favorite) => {
    const existing = await getRow(entityId(id))
    const row = await getPrisma().document.update({
      where: { id: existing.id }, data: { favorite: bool(favorite, 'Le favori'), updatedAt: existing.updatedAt }, include
    })
    return toDto(row, false)
  })

  handle<DocumentDTO>(IPC.documents.move, async (id, folderId) => {
    const existing = await getRow(entityId(id))
    const target = nullableEntityId(folderId)
    await assertPlacement(existing.projectId, target, null)
    const row = await getPrisma().document.update({ where: { id: existing.id }, data: { folderId: target, updatedAt: existing.updatedAt }, include })
    return toDto(row, false)
  })

  handle<null>(IPC.documents.remove, async (id) => {
    const existing = await getRow(entityId(id))
    await getPrisma().document.delete({ where: { id: existing.id } })
    if (existing.kind === 'FILE') await releaseFile(existing.storedPath)
    return null
  })

  handle<ImportResult>(IPC.documents.import, async (rawOptions) => {
    const opts = importOptions(rawOptions)
    await assertPlacement(opts.projectId, opts.folderId, opts.categoryId)
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const picked = await dialog.showOpenDialog(win, { title: 'Importer des fichiers', properties: ['openFile', 'multiSelections'] })
    const result: ImportResult = { canceled: picked.canceled, imported: [], reused: 0, skipped: [] }
    if (picked.canceled) return result

    const paths = picked.filePaths.slice(0, DOC_LIMITS.importFiles)
    for (const extra of picked.filePaths.slice(DOC_LIMITS.importFiles)) {
      result.skipped.push({ name: basename(extra), reason: `Trop de fichiers (maximum ${DOC_LIMITS.importFiles} à la fois).` })
    }
    for (const path of paths) {
      const name = basename(path)
      let stored: Awaited<ReturnType<typeof importFileTo>> | null = null
      try {
        stored = await importFileTo(filesRoot(), path, DOC_LIMITS.fileBytes)
        const dot = name.lastIndexOf('.')
        const row = await getPrisma().document.create({
          data: {
            kind: 'FILE', docType: opts.docType, title: (dot > 0 ? name.slice(0, dot) : name).slice(0, DOC_LIMITS.title),
            originalName: name, storedPath: stored.rel, sha256: stored.sha256, sizeBytes: stored.sizeBytes, mimeType: mimeFromName(name),
            projectId: opts.projectId, folderId: opts.folderId, categoryId: opts.categoryId
          },
          include
        })
        if (stored.reused) result.reused += 1
        result.imported.push(toDto(row, false))
      } catch (e) {
        // Si le fichier vient d'être copié mais que l'enregistrement a échoué, on ne laisse pas de fichier orphelin.
        if (stored && !stored.reused) await removeBlob(filesRoot(), stored.rel).catch(() => undefined)
        if (!(e instanceof StoreError)) logger.error(`Importation impossible : ${name}`, e)
        result.skipped.push({ name, reason: e instanceof StoreError ? e.message : 'Enregistrement impossible.' })
      }
    }
    return result
  })

  handle<null>(IPC.documents.open, async (id) => {
    const d = await getRow(entityId(id))
    if (d.kind === 'LINK') {
      if (!openExternalSafe(d.url)) throw new AppError('OPEN_FAILED', 'Ce lien ne peut pas être ouvert (https uniquement).')
      return null
    }
    if (d.kind === 'NOTE') throw new AppError('VALIDATION', 'Les notes s’ouvrent dans l’éditeur.')
    if (!canOpenDirectly(d.originalName, basename(d.storedPath))) {
      throw new AppError('NOT_OPENABLE', 'Par sécurité, ce type de fichier ne s’ouvre pas automatiquement. Utilise « Afficher dans le dossier ».')
    }
    const abs = resolveInside(filesRoot(), d.storedPath)
    if (!blobExists(filesRoot(), d.storedPath)) throw new AppError('FILE_MISSING', 'Le fichier est introuvable sur le disque.')
    const failure = await shell.openPath(abs)
    if (failure) throw new AppError('OPEN_FAILED', 'Impossible d’ouvrir le fichier avec l’application par défaut.')
    return null
  })

  handle<null>(IPC.documents.reveal, async (id) => {
    const d = await getRow(entityId(id))
    if (d.kind !== 'FILE') throw new AppError('VALIDATION', 'Seuls les fichiers peuvent être affichés dans le dossier.')
    if (!blobExists(filesRoot(), d.storedPath)) throw new AppError('FILE_MISSING', 'Le fichier est introuvable sur le disque.')
    shell.showItemInFolder(resolveInside(filesRoot(), d.storedPath))
    return null
  })

  // Recherche dans le titre, le contenu, l'adresse, le nom du fichier, la catégorie et le projet (accents et majuscules ignorés).
  handle<SearchHit[]>(IPC.documents.search, async (query) => {
    const q = searchQuery(query)
    if (q === '') return []
    const rows = await getPrisma().document.findMany({ include })
    const docs = rows.map((r) => ({
      id: r.id, kind: r.kind as DocKind, docType: r.docType as DocType, title: r.title, description: r.description, content: r.content,
      url: r.url, originalName: r.originalName, categoryName: r.category?.name ?? '', projectName: r.project?.name ?? ''
    }))
    return searchDocuments(docs, q).slice(0, 300).map((h) => ({ id: h.doc.id, snippet: h.snippet }))
  })
}

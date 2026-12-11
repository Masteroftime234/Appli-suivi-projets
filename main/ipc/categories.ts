import { IPC } from '../../shared/ipc'
import type { CategoryDTO } from '../../shared/projects'
import { getPrisma } from '../db/client'
import { AppError } from '../errors'
import { handle } from './handle'
import { categoryInput, entityId } from './validate'

interface Row {
  id: string
  name: string
  color: string
  _count: { projects: number; documents: number; events: number }
}

const toDto = (c: Row): CategoryDTO => ({ id: c.id, name: c.name, color: c.color, projectCount: c._count.projects, documentCount: c._count.documents, eventCount: c._count.events })
const include = { _count: { select: { projects: true, documents: true, events: true } } } as const

// Les noms sont uniques sans tenir compte des majuscules (SQLite ne le fait pas nativement).
async function assertNameFree(name: string, exceptId: string | null): Promise<void> {
  const all = await getPrisma().category.findMany({ select: { id: true, name: true } })
  const taken = all.some((c) => c.id !== exceptId && c.name.toLowerCase() === name.toLowerCase())
  if (taken) throw new AppError('CONFLICT', 'Une catégorie porte déjà ce nom.')
}

export function registerCategoryHandlers(): void {
  handle<CategoryDTO[]>(IPC.categories.list, async () => {
    const rows = await getPrisma().category.findMany({ include, orderBy: { name: 'asc' } })
    return rows.map(toDto)
  })

  handle<CategoryDTO>(IPC.categories.create, async (raw) => {
    const input = categoryInput(raw)
    await assertNameFree(input.name, null)
    return toDto(await getPrisma().category.create({ data: input, include }))
  })

  handle<CategoryDTO>(IPC.categories.update, async (id, raw) => {
    const input = categoryInput(raw)
    const categoryId = entityId(id)
    await assertNameFree(input.name, categoryId)
    return toDto(await getPrisma().category.update({ where: { id: categoryId }, data: input, include }))
  })

  // Les projets de la catégorie sont conservés (leur catégorie devient « aucune »).
  handle<null>(IPC.categories.remove, async (id) => {
    await getPrisma().category.delete({ where: { id: entityId(id) } })
    return null
  })
}

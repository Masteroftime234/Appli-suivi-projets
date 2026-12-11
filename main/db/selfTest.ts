import type { PrismaClient } from '@prisma/client'
import type { SelfTestResult, SelfTestStep } from '../../shared/ipc'

// Écrit, relit et supprime de vraies données pour prouver que SQLite, Prisma et les relations fonctionnent.
export async function runSelfTest(db: PrismaClient): Promise<SelfTestResult> {
  const steps: SelfTestStep[] = []
  const token = `selftest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  let projectId = ''

  const step = async (name: string, fn: () => Promise<void>): Promise<void> => {
    const t0 = Date.now()
    try {
      await fn()
      steps.push({ name, ok: true, ms: Date.now() - t0 })
    } catch (e) {
      steps.push({ name, ok: false, ms: Date.now() - t0, detail: e instanceof Error ? e.message : String(e) })
    }
  }

  await step('Écriture', async () => {
    await db.setting.upsert({
      where: { key: '__selftest__' },
      update: { value: token },
      create: { key: '__selftest__', value: token }
    })
  })

  await step('Lecture', async () => {
    const row = await db.setting.findUnique({ where: { key: '__selftest__' } })
    if (row?.value !== token) throw new Error('La valeur relue ne correspond pas à la valeur écrite.')
  })

  await step('Relation projet → tâches', async () => {
    const p = await db.project.create({
      data: { name: token, tasks: { create: [{ title: 'tâche 1' }, { title: 'tâche 2' }] } },
      include: { tasks: true }
    })
    projectId = p.id
    if (p.tasks.length !== 2) throw new Error(`2 tâches attendues, ${p.tasks.length} trouvée(s).`)
  })

  await step('Suppression en cascade', async () => {
    if (!projectId) throw new Error('Projet de test absent.')
    await db.project.delete({ where: { id: projectId } })
    const left = await db.task.count({ where: { projectId } })
    if (left !== 0) throw new Error(`${left} tâche(s) orpheline(s) après suppression.`)
  })

  await step('Nettoyage', async () => {
    await db.project.deleteMany({ where: { name: token } })
    await db.setting.deleteMany({ where: { key: '__selftest__' } })
  })

  return { ok: steps.every((s) => s.ok), steps }
}

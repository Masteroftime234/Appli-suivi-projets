import { PrismaClient } from '@prisma/client'
import { copyFileSync, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import { dataDir, dataRoot, dbFile } from '../paths'
import { AppError } from '../errors'
import { logger } from '../logger'
import { LATEST_VERSION, MIGRATIONS } from './migrations'
import { runSelfTest } from './selfTest'
import type { DbStatus, SelfTestResult } from '../../shared/ipc'

let prisma: PrismaClient | null = null
let dbPath = ''
let schemaVersion = 0
let initError: string | null = null
let lastSelfTest: SelfTestResult | null = null

export function getPrisma(): PrismaClient {
  if (!prisma) throw new AppError('DB_NOT_READY', 'La base de données n’est pas disponible.')
  return prisma
}

async function migrate(client: PrismaClient): Promise<void> {
  await client.$executeRawUnsafe(
    'CREATE TABLE IF NOT EXISTS "_AppMigration" ("version" INTEGER NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "appliedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)'
  )
  const rows = await client.$queryRawUnsafe<{ v: bigint | number | null }[]>(
    'SELECT MAX("version") AS v FROM "_AppMigration"'
  )
  const applied = Number(rows[0]?.v ?? 0)

  if (applied > LATEST_VERSION) {
    throw new AppError(
      'DB_TOO_NEW',
      'Cette base de données a été créée par une version plus récente de l’application. Mets l’application à jour.'
    )
  }

  const pending = MIGRATIONS.filter((m) => m.version > applied)
  if (pending.length > 0 && applied > 0 && existsSync(dbPath)) {
    const dir = join(dataRoot(), 'backups')
    mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    copyFileSync(dbPath, join(dir, `avant-migration-v${applied}-${stamp}.db`))
    logger.info(`Sauvegarde de sécurité créée avant migration depuis la version ${applied}.`)
  }

  for (const m of pending) {
    // Toutes les instructions d'une migration + l'enregistrement de sa version : tout ou rien.
    await client.$transaction([
      ...m.statements.map((s) => client.$executeRawUnsafe(s)),
      client.$executeRawUnsafe('INSERT INTO "_AppMigration" ("version", "name") VALUES (?, ?)', m.version, m.name)
    ])
    logger.info(`Migration ${m.version} (${m.name}) appliquée.`)
  }
  schemaVersion = LATEST_VERSION
}

// Ne lève jamais d'exception : en cas d'échec, l'application démarre quand même et expose l'erreur via db:status.
export async function initDatabase(): Promise<void> {
  let client: PrismaClient | null = null
  try {
    mkdirSync(dataDir(), { recursive: true })
    dbPath = dbFile()
    client = new PrismaClient({
      datasources: { db: { url: 'file:' + dbPath.replace(/\\/g, '/') } },
      log: ['error']
    })
    await client.$connect()
    await migrate(client)
    const test = await runSelfTest(client)
    lastSelfTest = test
    if (!test.ok) throw new AppError('DB_SELFTEST', 'Le test automatique de la base de données a échoué.')
    prisma = client
    initError = null
    logger.info(`Base de données prête (schéma v${schemaVersion}).`)
  } catch (e) {
    initError = e instanceof AppError ? e.message : 'Erreur inattendue lors de l’initialisation de la base de données.'
    logger.error('Initialisation de la base de données impossible', e)
    prisma = null
    if (client) await client.$disconnect().catch(() => undefined)
  }
}

export async function rerunSelfTest(): Promise<SelfTestResult> {
  lastSelfTest = await runSelfTest(getPrisma())
  return lastSelfTest
}

export async function getStatus(): Promise<DbStatus> {
  const counts: Record<string, number> = {}
  if (prisma) {
    const p = prisma
    const [projects, categories, tasks, sessions, folders, documents, calendarEvents, settings] = await Promise.all([
      p.project.count(), p.category.count(), p.task.count(), p.session.count(), p.folder.count(),
      p.document.count(), p.calendarEvent.count(), p.setting.count()
    ])
    Object.assign(counts, { projects, categories, tasks, sessions, folders, documents, calendarEvents, settings })
  }
  return { ready: prisma !== null && initError === null, schemaVersion, path: dbPath, counts, error: initError, selfTest: lastSelfTest }
}

export async function closeDatabase(): Promise<void> {
  if (!prisma) return
  const p = prisma
  prisma = null
  await p.$disconnect().catch(() => undefined)
}

/** Version du schéma de la base ouverte (0 si la base n'est pas prête). */
export const currentSchemaVersion = (): number => schemaVersion

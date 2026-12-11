// Outils de test : crée une VRAIE base SQLite temporaire avec toutes les migrations de l'application.
import { PrismaClient } from '@prisma/client'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { MIGRATIONS, LATEST_VERSION } from '../src/main/db/migrations'

export interface TestDb { db: PrismaClient; dir: string; dbPath: string; cleanup: () => Promise<void> }

export async function openDb(path: string): Promise<PrismaClient> {
  const db = new PrismaClient({ datasources: { db: { url: 'file:' + path.replace(/\\/g, '/') } }, log: [] })
  await db.$connect()
  return db
}

export async function migrateDb(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "_AppMigration" ("version" INTEGER NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "appliedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)')
  for (const m of MIGRATIONS) {
    await db.$transaction([
      ...m.statements.map((s) => db.$executeRawUnsafe(s)),
      db.$executeRawUnsafe('INSERT INTO "_AppMigration" ("version", "name") VALUES (?, ?)', m.version, m.name)
    ])
  }
}

export async function createTestDb(): Promise<TestDb> {
  const dir = mkdtempSync(join(tmpdir(), 'spia-test-'))
  const dbPath = join(dir, 'data', 'suivi-projets.db')
  const { mkdirSync } = await import('fs')
  mkdirSync(join(dir, 'data'), { recursive: true })
  mkdirSync(join(dir, 'files'), { recursive: true })
  const db = await openDb(dbPath)
  await migrateDb(db)
  return {
    db, dir, dbPath,
    cleanup: async () => { await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) }
  }
}

export { LATEST_VERSION }

/** Date locale à minuit + n jours (pour fabriquer des données datées). */
export function daysAgo(n: number, hour = 12, base = new Date()): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, 0, 0)
  d.setDate(d.getDate() - n)
  return d
}
export const utcDay = (ymd: string): Date => new Date(`${ymd}T00:00:00.000Z`)

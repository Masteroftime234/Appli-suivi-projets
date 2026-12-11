// Mise à jour : l'ANCIENNE version (2.5.0) crée des données, puis la NOUVELLE version s'ouvre sur le même dossier.
// Usage : node tests/e2e/upgrade.e2e.mjs <dossier-ancienne-version-compilée>
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, readdirSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import electronPath from 'electron'

const oldDir = resolve(process.argv[2])
const home = mkdtempSync(join(tmpdir(), 'spia-upgrade-'))
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData') }
const run = async (dir, fn) => {
  const app = await electron.launch({ executablePath: electronPath, args: ['--no-sandbox', dir], env })
  const page = await app.firstWindow()
  await page.waitForSelector('text=Base de données prête', { timeout: 30_000 })
  const r = await page.evaluate(fn)
  await app.close()
  return r
}
const created = await run(oldDir, async () => {
  const ok = (r) => { if (!r.ok) throw new Error(r.error.message); return r.data }
  const p = ok(await window.api.projects.create({ name: 'Créé avec la v2.5.0', description: 'ancien', status: 'ACTIVE', priority: 'HIGH', icon: '', color: '#6366f1', image: null, categoryId: null }))
  ok(await window.api.tasks.create({ title: 'Tâche ancienne', description: '', notes: '', status: 'DONE', priority: 'NORMAL', dueDate: null, projectId: p.id }))
  ok(await window.api.sessions.create({ tool: 'CLAUDE', title: 'Session ancienne', url: '', summary: '', changes: '', nextSteps: '', occurredAt: '2026-12-01', projectId: p.id }))
  ok(await window.api.documents.create({ kind: 'NOTE', docType: 'IDEA', title: 'Note ancienne', description: '', content: 'texte', url: '', favorite: false, projectId: p.id, folderId: null, categoryId: null }))
  return (await window.api.db.status()).data
})
console.log('Ancienne version : schéma', created.schemaVersion, JSON.stringify(created.counts))
const after = await run(resolve('.'), async () => {
  const s = await window.api.stats.get('all')
  const st = (await window.api.db.status()).data
  const projects = (await window.api.projects.list()).data
  return { schema: st.schemaVersion, counts: st.counts, totals: s.data.totals, names: projects.map((p) => p.name), progress: projects[0]?.progress }
})
console.log('Nouvelle version : schéma', after.schema, JSON.stringify(after.counts))
const ok = after.names.includes('Créé avec la v2.5.0') && after.counts.tasks === 1 && after.counts.sessions === 1 && after.counts.documents === 1 && after.progress === 100 && after.totals.tasksDone === 1
console.log(ok ? '✔ Données conservées après la mise à jour' : '✘ Données perdues ou modifiées')
const dataDir = join(home, '.config', 'SuiviProjetsIA')
console.log('Contenu du dossier de données :', existsSync(dataDir) ? readdirSync(dataDir).join(', ') : '(absent)')
process.exit(ok ? 0 : 1)

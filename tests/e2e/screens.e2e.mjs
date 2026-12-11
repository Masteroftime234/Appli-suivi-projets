// Captures de toutes les pages, thème clair et sombre, à la taille minimale de fenêtre (960 × 600) et en grand.
// Usage : node tests/e2e/screens.e2e.mjs <dossier>
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import electronPath from 'electron'

const out = resolve(process.argv[2] ?? 'captures'); mkdirSync(out, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'spia-shots-'))
const app = await electron.launch({ executablePath: electronPath, args: ['--no-sandbox', resolve('.')], env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config') } })
const page = await app.firstWindow()
await page.waitForSelector('text=Base de données prête', { timeout: 30_000 })
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))
await page.evaluate(async () => {
  const ok = (r) => { if (!r.ok) throw new Error(r.error.message); return r.data }
  const base = { description: 'Description du projet', priority: 'NORMAL', icon: '', color: '#6366f1', image: null, categoryId: null }
  const ids = []
  for (const [name, status, color] of [['Application Météo', 'ACTIVE', '#6366f1'], ['Site vitrine', 'COMPLETED', '#f43f5e'], ['Second Brain', 'ON_HOLD', '#f59e0b'], ['Outil de factures', 'ACTIVE', '#10b981']]) ids.push(ok(await window.api.projects.create({ ...base, name, status, color })).id)
  const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
  for (let i = 0; i < 14; i++) ok(await window.api.tasks.create({ title: `Tâche ${i + 1}`, description: '', notes: '', status: ['TODO', 'IN_PROGRESS', 'ON_HOLD', 'DONE'][i % 4], priority: 'NORMAL', dueDate: i % 3 ? d(i - 4) : null, projectId: ids[i % 4] }))
  for (let i = 0; i < 6; i++) ok(await window.api.sessions.create({ tool: i % 3 ? 'CLAUDE' : 'CHATGPT', title: `Session ${i + 1}`, url: '', summary: 'Résumé', changes: '', nextSteps: '', occurredAt: d(-i * 2), projectId: ids[i % 4] }))
  ok(await window.api.documents.create({ kind: 'NOTE', docType: 'IDEA', title: 'Idées', description: '', content: '# Idées\n- une\n- deux', url: '', favorite: true, projectId: ids[0], folderId: null, categoryId: null }))
  const s = new Date(); s.setDate(s.getDate() + 1); s.setHours(10, 0, 0, 0)
  ok(await window.api.events.create({ title: 'Réunion', description: '', allDay: false, start: s.toISOString(), end: null, projectId: ids[0], categoryId: null, reminderMinutes: null }))
})
const pages = ['Tableau de bord', 'Projets', 'Tâches', 'Documents & notes', 'Calendrier', 'Statistiques', 'Paramètres']
for (const theme of ['dark', 'light']) {
  await page.evaluate(async (t) => { await window.api.settings.set('ui.theme', t) }, theme)
  await page.evaluate((t) => { document.documentElement.classList.toggle('light', t === 'light'); document.documentElement.classList.toggle('dark', t === 'dark') }, theme)
  for (const [w, h] of [[960, 600], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h })
    for (const [i, p] of pages.entries()) {
      await page.click(`nav >> text=${p}`)
      await page.waitForTimeout(700)
      await page.screenshot({ path: join(out, `${theme}-${w}-${i + 1}-${p.replace(/[^a-zA-Zé]+/g, '_')}.png`) })
    }
  }
}
// Fiche projet et Kanban
await page.click('nav >> text=Projets'); await page.waitForTimeout(400)
await page.click('text=Application Météo'); await page.waitForTimeout(600)
await page.screenshot({ path: join(out, 'light-1440-projet.png'), fullPage: true })
console.log(errors.length ? `Erreurs console :\n${errors.join('\n')}` : 'Aucune erreur dans la console.')
await app.close()

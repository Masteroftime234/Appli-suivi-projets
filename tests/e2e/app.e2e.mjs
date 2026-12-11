// Test de bout en bout : lance la VRAIE application Electron compilée (npm run build), remplit des données via l'interface sécurisée,
// vérifie le tableau de bord, la recherche, les exports, la sauvegarde et la restauration, et prend des captures d'écran.
// Usage : node tests/e2e/app.e2e.mjs <dossier-captures>   (sous Linux sans écran : xvfb-run -a node …)
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import electronPath from 'electron'

const shots = resolve(process.argv[2] ?? 'e2e-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'spia-e2e-'))
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData') }
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ' — ' + detail : ''}`) }

async function launch() {
  const app = await electron.launch({ executablePath: electronPath, args: ['--no-sandbox', resolve('.')], env })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.waitForSelector('text=Base de données prête', { timeout: 30_000 })
  // En test, un redémarrage demandé par l'application est simplement ignoré (on relance nous-mêmes).
  await app.evaluate(({ app }) => { app.relaunch = () => {}; app.exit = () => {} })
  return { app, page }
}
const api = (page, fn, ...args) => page.evaluate(([src, a]) => new Function('api', 'args', `return (${src})(api, ...args)`)(window.api, a), [fn.toString(), args])

let { app, page } = await launch()
check('L’application démarre et la base est prête', true)

// ── Données réalistes via l'API sécurisée (mêmes chemins que l'interface) ──
const seed = await api(page, async (api) => {
  const ok = (r) => { if (!r.ok) throw new Error(r.error.message); return r.data }
  const cat = ok(await api.categories.create({ name: 'Perso', color: '#10b981' }))
  const base = { description: '', priority: 'NORMAL', icon: '', color: '#6366f1', image: null, categoryId: null }
  const p1 = ok(await api.projects.create({ ...base, name: 'Application Météo', status: 'ACTIVE', icon: '🌦️', categoryId: cat.id }))
  const p2 = ok(await api.projects.create({ ...base, name: 'Site vitrine', status: 'COMPLETED', color: '#f43f5e' }))
  const p3 = ok(await api.projects.create({ ...base, name: 'Second Brain', status: 'ON_HOLD', color: '#f59e0b' }))
  const today = new Date()
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const plus = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return ymd(d) }
  const t = (title, projectId, status, dueDate = null) => api.tasks.create({ title, description: '', notes: '', status, priority: 'NORMAL', dueDate, projectId })
  ok(await t('Écran des prévisions', p1.id, 'DONE'))
  ok(await t('Corriger le cache météo', p1.id, 'IN_PROGRESS', plus(-2)))
  ok(await t('Publier la bêta', p1.id, 'TODO', plus(3)))
  ok(await t('Page contact', p2.id, 'DONE'))
  ok(await t('Maquette du graphe', p3.id, 'TODO', plus(8)))
  const s = (tool, title, projectId, day, url = '') => api.sessions.create({ tool, title, url, summary: 'Résumé de la session sur la météo', changes: '', nextSteps: '', occurredAt: day, projectId })
  ok(await s('CLAUDE', 'Architecture de l’app météo', p1.id, plus(0), 'https://claude.ai/chat/abc'))
  ok(await s('CLAUDE', 'Idées Second Brain', p3.id, plus(-3)))
  ok(await s('CHATGPT', 'Logo du site', p2.id, plus(-10)))
  ok(await api.documents.create({ kind: 'NOTE', docType: 'IDEA', title: 'Idées météo', description: '', content: '# Idées\nAjouter un mode sombre à l’application météo.', url: '', favorite: true, projectId: p1.id, folderId: null, categoryId: null }))
  ok(await api.documents.create({ kind: 'LINK', docType: 'LINKS', title: 'API Météo-France', description: '', content: '', url: 'https://example.com/api', favorite: false, projectId: null, folderId: null, categoryId: null }))
  const start = new Date(today); start.setDate(start.getDate() + 1); start.setHours(10, 0, 0, 0)
  ok(await api.events.create({ title: 'Démo météo', description: '', allDay: false, start: start.toISOString(), end: null, projectId: p1.id, categoryId: null, reminderMinutes: 15 }))
  return { p1: p1.id }
})
check('Données de test créées via l’API sécurisée', !!seed.p1)

// ── Étape 8 : statistiques ──
const stats = await api(page, async (api) => api.stats.get('30d'))
const T = stats.ok ? stats.data.totals : null
check('Statistiques : totaux exacts', !!T && T.projects === 3 && T.projectsActive === 1 && T.projectsCompleted === 1 && T.projectsOnHold === 1 && T.tasks === 5 && T.tasksDone === 2 && T.tasksRemaining === 3 && T.tasksOverdue === 1 && T.sessionsClaude === 2 && T.sessionsChatgpt === 1 && T.documents === 2, JSON.stringify(T))
await page.click('text=Tableau de bord')
await page.waitForSelector('text=Évolution des projets')
await page.waitForTimeout(600)
await page.screenshot({ path: join(shots, '01-tableau-de-bord-sombre.png'), fullPage: true })
await page.click('button:has-text("7 derniers jours")')
await page.waitForTimeout(400)
check('Filtre de période : 7 jours', (await page.locator('button[aria-pressed="true"]:has-text("7 derniers jours")').count()) === 1)
await page.click('nav >> text=Statistiques')
await page.waitForSelector('text=Résumé de la période')
await page.waitForTimeout(400)
await page.screenshot({ path: join(shots, '02-statistiques.png'), fullPage: true })

// ── Étape 9 : recherche universelle ──
await page.keyboard.press('Control+K')
await page.waitForSelector('[aria-label="Recherche universelle"]')
await page.keyboard.type('meteo')
await page.waitForSelector('text=Sessions Claude')
await page.waitForTimeout(300)
await page.screenshot({ path: join(shots, '03-recherche.png') })
const groups = await page.locator('[aria-label="Recherche universelle"] h3').allTextContents()
check('Recherche : résultats classés par catégorie', groups.length >= 5, groups.join(' | '))
await page.keyboard.press('Enter') // premier résultat : le projet
await page.waitForSelector('text=Application Météo')
check('Recherche : navigation directe vers le résultat', (await page.locator('h1:has-text("Application Météo")').count()) === 1)
await page.keyboard.press('Control+K')
await page.waitForSelector('text=Recherches récentes')
check('Recherche : historique des recherches récentes', (await page.locator('[aria-label="Recherche universelle"] >> text=meteo').count()) >= 1)
await page.keyboard.type('Démo')
await page.keyboard.press('Enter') // tout de suite : le premier résultat doit s'ouvrir dès qu'il arrive
await page.waitForSelector('[role="dialog"]')
await page.waitForTimeout(300)
await page.screenshot({ path: join(shots, '03b-evenement-ouvert.png') })
check('Recherche : un événement s’ouvre dans le calendrier', await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] input')].some((i) => i.value === 'Démo météo')))
await page.keyboard.press('Escape')

// ── Étape 10 : paramètres, thème clair ──
await page.click('nav >> text=Paramètres')
await page.waitForSelector('text=Couleur d’accentuation')
await page.click('button:has-text("Clair")')
await page.click('[aria-label="Émeraude"]')
await page.waitForTimeout(300)
check('Thème clair appliqué', await page.evaluate(() => document.documentElement.classList.contains('light') && document.documentElement.dataset.accent === 'emerald'))
await page.screenshot({ path: join(shots, '04-parametres-clair.png'), fullPage: true })
await page.click('nav >> text=Tableau de bord')
await page.waitForSelector('text=Évolution des projets')
await page.waitForTimeout(500)
await page.screenshot({ path: join(shots, '05-tableau-de-bord-clair.png'), fullPage: true })

// ── Exports (la boîte « Enregistrer sous » est simulée) ──
const exportDir = join(home, 'exports')
mkdirSync(exportDir)
await app.evaluate(({ dialog }, dir) => {
  let i = 0
  dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: `${dir}/${i++}-${o.defaultPath}` })
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
}, exportDir)
for (const [scope, format] of [['projects', 'csv'], ['tasks', 'csv'], ['sessions', 'json'], ['notes', 'csv'], ['all', 'json'], ['all', 'zip']]) {
  const r = await api(page, async (api, s, f) => api.transfer.exportData(s, f), scope, format)
  check(`Export ${scope} en ${format.toUpperCase()}`, r.ok && !r.data.canceled && existsSync(r.data.path), r.ok ? `${r.data.count} élément(s)` : r.error.message)
}
const csv = readFileSync(join(exportDir, readdirSync(exportDir).find((n) => n.includes('projets'))), 'utf8')
check('CSV des projets lisible (accents, séparateur ;)', csv.includes('Application Météo;En cours'))

// ── Sauvegarde, vérification, restauration réelle ──
const bk = await api(page, async (api) => api.backup.create())
check('Sauvegarde manuelle créée', bk.ok, bk.ok ? bk.data.fileName : bk.error.message)
const ver = await api(page, async (api, n) => api.backup.verify(n), bk.data.fileName)
check('Vérification d’intégrité de la sauvegarde', ver.ok && ver.data.ok, ver.ok ? JSON.stringify(ver.data.counts) : '')
// On modifie les données APRÈS la sauvegarde…
await api(page, async (api, id) => api.projects.remove(id), seed.p1)
const after = await api(page, async (api) => api.projects.list())
check('Projet supprimé après la sauvegarde', after.ok && after.data.length === 2)
// …puis on restaure : l'application se ferme et redémarre.
const rest = await api(page, async (api, n) => api.backup.restore(n), bk.data.fileName)
check('Restauration lancée', rest.ok, rest.ok ? '' : rest.error.message)
await page.waitForTimeout(800)
await app.close().catch(() => {})
;({ app, page } = await launch())
const restored = await api(page, async (api) => api.projects.list())
check('Après redémarrage : données restaurées (3 projets)', restored.ok && restored.data.length === 3 && restored.data.some((p) => p.name === 'Application Météo'))
const listAfter = await api(page, async (api) => api.backup.list())
check('Une sauvegarde de sécurité a été faite avant la restauration', listAfter.ok && listAfter.data.some((b) => b.kind === 'safety'))

// ── Import fusion d'un export JSON ──
const allJson = join(exportDir, readdirSync(exportDir).find((n) => n.includes('toutes-les-donnees')))
await app.evaluate(({ dialog }, file) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
}, allJson)
const an = await api(page, async (api) => api.transfer.importAnalyze())
check('Import : fichier vérifié et doublons détectés', an.ok && an.data.ok && an.data.tables.projects.duplicates === 3 && an.data.tables.projects.added === 0, an.ok ? JSON.stringify(an.data.tables.projects) : an.error.message)
const ap = await api(page, async (api, t) => api.transfer.importApply(t, 'merge-skip'), an.data.token)
check('Import « ajouter ce qui manque » : rien n’est écrasé', ap.ok && ap.data.added === 0 && ap.data.replaced === 0, ap.ok ? JSON.stringify(ap.data) : ap.error.message)

// ── Sécurité : un appel IPC avec des données invalides est refusé proprement ──
const bad = await api(page, async (api) => api.projects.create({ name: 123 }))
check('Validation : entrée invalide refusée', !bad.ok && bad.error.code === 'VALIDATION')
const badSearch = await api(page, async (api) => api.search.query('x'.repeat(500), { types: [], projectId: null }))
check('Validation : recherche trop longue refusée', !badSearch.ok)
const noNode = await page.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined')
check('L’interface n’a pas accès à Node.js', noNode)

await app.close()
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} vérifications réussies`)
process.exit(failed.length > 0 ? 1 : 0)

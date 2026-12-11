// Serveur MCP du Second Brain : l'application est lancée avec --mcp (comme par Claude Desktop) et chaque outil est appelé
// par un vrai client MCP. Usage : npm run test:mcp (Linux sans écran : xvfb-run -a npm run test:mcp)
import { _electron as electron } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import electronPath from 'electron'
const appDir = resolve('.')
const home = mkdtempSync(join(tmpdir(), 'sb-mcp-'))
const vaultDir = join(home, 'Second Brain')
// Préparation : un projet dans l'application et un coffre choisi (boîte de dialogue simulée).
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData') }
delete env.NODE_OPTIONS
const app = await electron.launch({ executablePath: electronPath, args: ['--no-sandbox', appDir], env })
const page = await app.firstWindow()
await page.waitForSelector('text=Base de données prête', { timeout: 30000 })
await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, vaultDir)
const out = await page.evaluate(async () => {
  const ok = (r) => { if (!r.ok) throw new Error(r.error.code + ' ' + r.error.message); return r.data }
  const p = ok(await window.api.projects.create({ name: 'Application Météo', description: 'Appli météo locale.', status: 'ACTIVE', priority: 'HIGH', icon: '', color: '#6366f1', image: null, categoryId: null }))
  ok(await window.api.tasks.create({ title: 'Ajouter les alertes', description: '', notes: '', status: 'TODO', priority: 'HIGH', dueDate: null, projectId: p.id }))
  ok(await window.api.tasks.create({ title: 'Écran d’accueil', description: '', notes: '', status: 'DONE', priority: 'NORMAL', dueDate: null, projectId: p.id }))
  const st = ok(await window.api.secondBrain.chooseRoot())
  const home = ok(await window.api.secondBrain.projectFolder(p.id))
  const tree = ok(await window.api.secondBrain.tree())
  return { projectId: p.id, st, home, top: tree.map((t) => t.name) }
})
await app.close()

// Claude Desktop : le client MCP lance l'application en mode serveur.
const transport = new StdioClientTransport({ command: electronPath, args: [appDir, '--mcp', '--no-sandbox'], env, stderr: 'ignore' })
const client = new Client({ name: 'test', version: '1.0.0' })
await client.connect(transport)
const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ' — ' + detail : ''}`) }
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args })
  return { text: r.content.map((c) => c.text).join('\n'), error: r.isError === true }
}
const tools = (await client.listTools()).tools.map((t) => t.name)
const required = ['search_notes', 'read_note', 'create_note', 'update_note', 'list_notes', 'create_folder', 'search_projects', 'get_project_context', 'create_daily_note', 'link_notes', 'get_recent_changes']
check('Les 11 outils demandés sont présents', required.every((t) => tools.includes(t)), `${tools.length} outils`)
check('Instructions transmises à Claude', (client.getInstructions() ?? '').includes('Cherche TOUJOURS'))

let r = await call('search_projects', { query: 'meteo' })
check('search_projects', !r.error && r.text.includes('Application Météo'), r.text.split('\n')[0])
r = await call('record_memory', { type: 'decision', title: 'Stockage des notes en Markdown', content: 'Les notes sont des fichiers .md ; SQLite sert d’index.', projet: 'meteo', sujet: 'stockage-notes' })
check('record_memory : décision créée en « proposé »', !r.error && /proposé/.test(r.text), r.text.split('\n')[0])
r = await call('record_memory', { type: 'décision', title: 'Stockage des notes en markdown', content: 'Doublon.', projet: 'Application Météo' })
check('record_memory : doublon refusé', !r.error && r.text.includes('Doublon probable'))
r = await call('record_memory', { type: 'bug', title: 'Alerte affichée deux fois', content: 'La notification apparaît en double.', projet: 'Application Météo', importance: 'critique' })
check('record_memory : bug', !r.error && r.text.includes('Enregistré'))
r = await call('create_note', { title: 'Architecture technique', folder: '01_Projets/Application Météo', body: 'Electron + React.', projet: 'Application Météo', tags: ['architecture'] })
check('create_note', !r.error && r.text.includes('Note créée'), r.text)
r = await call('link_notes', { from: 'Architecture technique', to: 'Stockage des notes en Markdown', reason: 'choix de stockage' })
check('link_notes', !r.error && r.text.includes('Lien ajouté'), r.text)
r = await call('read_note', { path: 'Stockage des notes en Markdown' })
check('read_note + backlink', !r.error && r.text.includes('Cité par : 01_Projets/Application Météo/Architecture technique.md'))
r = await call('search_notes', { query: 'fichiers md' })
check('search_notes', !r.error && r.text.includes('Stockage des notes'), r.text.split('\n')[0])
r = await call('list_notes', { type: 'bug' })
check('list_notes (filtre type)', !r.error && r.text.includes('Alerte affichée deux fois'))
r = await call('update_note', { path: 'Architecture technique', mode: 'append', text: 'Index SQLite reconstructible.' })
check('update_note append', !r.error && r.text.startsWith('Ajouté'), r.text)
r = await call('update_note', { path: 'Architecture technique', mode: 'replace', text: '# Tout effacé', reason: 'test' })
check('update_note replace → demande d’approbation', !r.error && r.text.includes('Demande'), r.text.slice(0, 80))
r = await call('set_note_status', { path: 'Stockage des notes en Markdown', statut: 'validé', reason: 'confirmé par l’utilisateur' })
check('set_note_status validé → demande d’approbation', !r.error && r.text.includes('Demande d\'approbation'), r.text.slice(0, 90))
r = await call('delete_note', { path: 'Alerte affichée deux fois', reason: 'corrigé' })
check('delete_note → demande d’approbation', !r.error && r.text.includes('Demande de suppression'))
r = await call('create_folder', { path: '02_Connaissances/Electron' })
check('create_folder', !r.error, r.text)
r = await call('create_folder', { path: '../dehors' })
check('Chemin hors du coffre refusé', r.error, r.text)
r = await call('read_note', { path: '.secondbrain/config.json' })
check('Dossier interne refusé', r.error, r.text.slice(0, 80))
r = await call('create_daily_note', { text: 'Travail sur le MCP.' })
check('create_daily_note', !r.error && r.text.includes('05_Notes quotidiennes/'), r.text)
r = await call('update_next_step', { project: 'Application Météo', text: 'Corriger l’alerte en double.' })
check('update_next_step', !r.error, r.text)
r = await call('get_project_context', { project: 'Application Météo' })
check('get_project_context : rubriques', !r.error && ['## Présentation', '## Objectifs', '## Architecture', '## Fonctionnalités réalisées', '## Fonctionnalités restantes', '## Décisions', '## Problèmes connus', '## Dernières modifications', '## Prochaines étapes'].every((h) => r.text.includes(h)))
check('get_project_context : contenu', r.text.includes('Stockage des notes') && r.text.includes('Alerte affichée deux fois') && r.text.includes('Corriger l’alerte en double') && r.text.includes('Ajouter les alertes'))
r = await call('get_recent_changes', { limit: 5 })
check('get_recent_changes', !r.error && r.text.includes('ia:claude'), r.text.split('\n')[0])
r = await call('get_conflicts', {})
check('get_conflicts', !r.error, r.text.split('\n')[0])
await client.close()
console.log(`${results.filter(Boolean).length}/${results.length} vérifications MCP réussies`)
if (results.some((r) => !r)) process.exit(1)

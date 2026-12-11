// Second Brain : test de bout en bout dans la vraie application, puis Claude via le serveur MCP.
// Usage : npm run test:sb:e2e (Linux sans écran : xvfb-run -a npm run test:sb:e2e)
import { _electron as electron } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync, mkdirSync, readFileSync, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import electronPath from 'electron'
const appDir = resolve('.')
const shots = resolve(process.argv[2] ?? 'e2e-captures/second-brain')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'sb-ui-'))
const vault = join(home, 'Mon Second Brain')
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData') }
delete env.NODE_OPTIONS
const results = []
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ' — ' + detail : ''}`) }
const errors = []
const app = await electron.launch({ executablePath: electronPath, args: ['--no-sandbox', appDir], env })
const page = await app.firstWindow()
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error' && !/claude\.ai|chatgpt|ERR_|net::/.test(m.text())) errors.push(m.text()) })
await page.setViewportSize({ width: 1400, height: 860 }).catch(() => undefined)
await page.waitForSelector('text=Base de données prête', { timeout: 30000 })
await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, vault)
const ok = (r) => { if (!r.ok) throw new Error(r.error.message); return r.data }

// Projet existant de l'application
const project = await page.evaluate(async () => {
  const r = await window.api.projects.create({ name: 'Application Météo', description: 'Appli météo locale avec alertes.', status: 'ACTIVE', priority: 'HIGH', icon: '', color: '#6366f1', image: null, categoryId: null })
  await window.api.tasks.create({ title: 'Ajouter les alertes', description: '', notes: '', status: 'TODO', priority: 'HIGH', dueDate: null, projectId: r.data.id })
  return r.data
})

// 1. Rubrique + premier lancement
await page.click('nav >> text=Second Brain')
await page.waitForSelector('text=Choisir le dossier du Second Brain')
await page.screenshot({ path: join(shots, '01-premier-lancement.png') })
check('Rubrique « Second Brain » dans la barre latérale + écran de premier lancement', true)
await page.click('text=Choisir le dossier du Second Brain')
await page.waitForSelector('[aria-label="Explorateur"]')
const dirs = readdirSync(vault).filter((d) => !d.startsWith('.')).sort()
check('Arborescence 00 à 99 créée', dirs.length === 9 && dirs[0] === '00_Inbox' && dirs[8] === '99_Archives', dirs.join(', '))
check('Modèles créés dans 06_Templates', existsSync(join(vault, '06_Templates', 'Décision.md')))

// 2. Créer deux notes, lien [[…]] avec suggestion, tag
async function newNote(title, folder) {
  await page.click('button:has-text("Nouvelle note")')
  await page.fill('[role="dialog"] input >> nth=0', title)
  await page.fill('[role="dialog"] input >> nth=1', folder)
  await page.click('[role="dialog"] button:has-text("Créer")')
  await page.waitForSelector(`h2:has-text("${title}")`)
}
await newNote('Architecture', '02_Connaissances')
const ta = page.locator('textarea[aria-label="Contenu de la note (Markdown)"]')
await ta.click(); await page.keyboard.press('Control+End')
await page.keyboard.type('Electron + React. #technique\n')
await page.waitForTimeout(1500)
await newNote('Choix du stockage', '04_Décisions')
await ta.click(); await page.keyboard.press('Control+End')
await page.keyboard.type('Les notes sont en Markdown. Voir [[Archi')
await page.waitForSelector('[role="listbox"][aria-label="Notes à lier"]')
check('Suggestion de lien pendant la saisie de [[', (await page.locator('[role="option"]').allTextContents()).some((t) => t.includes('Architecture')))
await page.keyboard.press('Enter')
await page.waitForTimeout(1500)
const fileB = readFileSync(join(vault, '04_Décisions', 'Choix du stockage.md'), 'utf8')
check('Note enregistrée en .md avec le lien [[Architecture]]', fileB.includes('[[Architecture]]'), JSON.stringify(fileB.slice(-60)))
await page.screenshot({ path: join(shots, '02-editeur.png') })

// 3. Propriétés YAML depuis le panneau
await page.selectOption('[aria-label="Propriétés et liens"] select[aria-label="type"]', 'décision')
await page.waitForTimeout(500)
await page.selectOption('[aria-label="Propriétés et liens"] select[aria-label="projet"]', 'Application Météo')
await page.waitForTimeout(800)
const fileB2 = readFileSync(join(vault, '04_Décisions', 'Choix du stockage.md'), 'utf8')
check('Propriétés écrites en YAML (type, projet, projet_id)', /^---\n[\s\S]*type: décision[\s\S]*projet: Application Météo[\s\S]*projet_id: /.test(fileB2), fileB2.split('\n').slice(0, 6).join(' | '))

// 4. Backlinks : ouvrir Architecture
await page.click('[aria-label="Explorateur"] button[title="02_Connaissances/Architecture.md"]')
await page.waitForSelector('h2:has-text("Architecture")')
await page.waitForTimeout(400)
const side = await page.locator('[aria-label="Propriétés et liens"]').innerText()
check('Backlink affiché (Choix du stockage → Architecture)', /Backlinks \(1\)[\s\S]*Choix du stockage/i.test(side))
check('Tag #technique indexé', side.includes('#technique'))
// Clic sur un lien dans l'aperçu
await page.click('[aria-label="Propriétés et liens"] button:has-text("Choix du stockage")')
await page.waitForSelector('h2:has-text("Choix du stockage")')
await page.click('.overflow-y-auto button:has-text("Architecture")')
await page.waitForSelector('h2:has-text("Architecture")')
check('Navigation par lien [[…]] dans l’aperçu', true)

// 5. Favori
await page.click('button[title="Ajouter aux favoris"]')
await page.waitForSelector('text=Favoris')
check('Favori ajouté', (await page.locator('aside[aria-label="Explorateur"]').innerText()).toLowerCase().includes("favoris"))

// 6. Note quotidienne + modèle
await page.click('button:has-text("Aujourd’hui")')
await page.waitForSelector('h2:text-matches("\\\\d{4}-\\\\d{2}-\\\\d{2}")')
const day = readdirSync(join(vault, '05_Notes quotidiennes'))
check('Note quotidienne créée depuis le modèle', day.length === 1 && readFileSync(join(vault, '05_Notes quotidiennes', day[0]), 'utf8').includes('## À faire'), day[0])
await page.click('button:has-text("Nouvelle note")')
await page.fill('[role="dialog"] input >> nth=0', 'Alerte en double')
await page.fill('[role="dialog"] input >> nth=1', '00_Inbox')
await page.selectOption('[role="dialog"] select', { label: 'Bug' })
await page.click('[role="dialog"] button:has-text("Créer")')
await page.waitForSelector('h2:has-text("Alerte en double")')
check('Création depuis un modèle (Bug)', readFileSync(join(vault, '00_Inbox', 'Alerte en double.md'), 'utf8').includes('## Étapes pour reproduire'))

// 7. Historique : modifier puis restaurer
await ta.click(); await page.keyboard.press('Control+End'); await page.keyboard.type('Ligne ajoutée.')
await page.waitForTimeout(1500)
await page.click('button[title="Historique des modifications"]')
await page.waitForSelector('[role="dialog"] >> text=Modification')
await page.screenshot({ path: join(shots, '03-historique.png') })
await page.click('[role="dialog"] button:has-text("Voir la version d’avant") >> nth=0')
await page.click('[role="dialog"] button:has-text("Restaurer cette version")')
await page.waitForTimeout(800)
check('Restauration d’une ancienne version', !readFileSync(join(vault, '00_Inbox', 'Alerte en double.md'), 'utf8').includes('Ligne ajoutée.'))
await page.keyboard.press('Escape')

// 8. Déplacement (renommage met à jour les liens)
await page.click('[aria-label="Explorateur"] button[title="02_Connaissances/Architecture.md"]')
await page.waitForSelector('h2:has-text("Architecture")')
await page.click('button[title="Renommer ou déplacer"]')
await page.fill('[role="dialog"] input', '02_Connaissances/Architecture technique')
await page.click('[role="dialog"] button:has-text("Déplacer")')
await page.waitForSelector('h2:has-text("Architecture technique")')
check('Renommage + liens mis à jour dans les autres notes', readFileSync(join(vault, '04_Décisions', 'Choix du stockage.md'), 'utf8').includes('[[Architecture technique]]'))

// 9. Recherche
await page.click('nav[aria-label="Vues du Second Brain"] button:has-text("Recherche")')
await page.fill('input[aria-label="Recherche dans le Second Brain"]', 'markdown')
await page.waitForTimeout(600)
const found = await page.locator('main li button').allTextContents()
check('Recherche dans toutes les notes', found.some((t) => t.includes('Choix du stockage')), `${found.length} résultat(s)`)
await page.screenshot({ path: join(shots, '04-recherche.png') })

// 10. Graphe
await page.click('nav[aria-label="Vues du Second Brain"] button:has-text("Graphe")')
await page.waitForSelector('canvas[aria-label^="Graphe des notes"]')
await page.waitForTimeout(2500)
await page.click('button[aria-label="Tout afficher"]')
await page.waitForTimeout(500)
await page.screenshot({ path: join(shots, '05-graphe.png') })
const nodes = await page.locator('canvas + button + span.sr-only, .sr-only').first().innerText().catch(() => '')
check('Graphe global affiché', nodes.includes('Choix du stockage') && nodes.includes('Architecture technique'), nodes.slice(0, 80))
await page.click('button:has-text("Local")')
await page.waitForTimeout(800)
const local = await page.locator('.sr-only').first().innerText()
check('Graphe local autour de la note ouverte', local.includes('Architecture technique') && local.includes('Choix du stockage') && !local.includes('Alerte en double'), local)
// Clic sur un nœud : ouvre la note
const box = await page.locator('canvas').boundingBox()
await page.click('button[aria-label="Tout afficher"]'); await page.waitForTimeout(400)
let opened = false
for (let i = 0; i < 40 && !opened; i++) {
  const x = box.x + box.width / 2 + (i % 8 - 4) * 20, y = box.y + box.height / 2 + (Math.floor(i / 8) - 2) * 20
  await page.mouse.click(x, y)
  await page.waitForTimeout(150)
  opened = await page.locator('nav[aria-label="Vues du Second Brain"] button[aria-pressed="true"]:has-text("Notes")').count() > 0
}
check('Clic sur un nœud → ouvre la note', opened)

// 11. Lien avec les projets + résumé intelligent
await page.click('nav >> text=Projets')
await page.click('text=Application Météo')
await page.waitForSelector('text=Résumé intelligent')
await page.waitForTimeout(500)
check('Page projet : notes du Second Brain liées', (await page.locator('section:has(h2:has-text("Second Brain"))').innerText()).includes('Choix du stockage'))
await page.click('button:has-text("Résumé intelligent")')
await page.waitForSelector('[role="dialog"] >> text=Prochaines étapes')
const summary = await page.locator('[role="dialog"]').innerText()
check('Résumé intelligent : 9 rubriques', ['Présentation', 'Objectifs', 'Architecture', 'Fonctionnalités réalisées', 'Fonctionnalités restantes', 'Décisions', 'Problèmes connus', 'Dernières modifications', 'Prochaines étapes'].every((h) => summary.includes(h)))
check('Résumé : contenu réel (décision, tâche)', summary.includes('Choix du stockage') && summary.includes('Ajouter les alertes'))
await page.screenshot({ path: join(shots, '06-resume.png') })
await page.click('[role="dialog"] button:has-text("Copier le résumé")')
await page.waitForSelector('text=Copié !')
const clip = await app.evaluate(({ clipboard }) => clipboard.readText())
check('Bouton Copier : résumé dans le presse-papiers', clip.startsWith('# Résumé du projet « Application Météo »'))
await page.keyboard.press('Escape')
await page.click('button:has-text("Note du projet")')
await page.waitForSelector('h2:has-text("Application Météo")')
check('Ouvrir la note du projet depuis la page projet', existsSync(join(vault, '01_Projets', 'Application Météo', 'Application Météo.md')))

// 12. Claude via MCP pendant que l'application est ouverte : demande d'approbation
const transport = new StdioClientTransport({ command: electronPath, args: [appDir, '--mcp', '--no-sandbox'], env, stderr: 'ignore' })
const client = new Client({ name: 'test', version: '1.0.0' })
await client.connect(transport)
const call = async (name, args) => (await client.callTool({ name, arguments: args })).content.map((c) => c.text).join('\n')
const rec = await call('record_memory', { type: 'idée', title: 'Mode hors ligne', content: 'Garder les prévisions en cache.', projet: 'Application Météo' })
check('MCP pendant que l’app est ouverte : record_memory', rec.includes('Enregistré'), rec.split('\n')[0])
const del = await call('delete_note', { path: 'Alerte en double', reason: 'Bug corrigé' })
check('MCP : demande de suppression', del.includes('Demande de suppression'))
await client.close()
await page.click('nav >> text=Second Brain')
await page.waitForSelector('nav[aria-label="Vues du Second Brain"]')
await page.click('nav[aria-label="Vues du Second Brain"] button:has-text("Claude")')
await page.waitForSelector('text=Supprimer la note')
await page.screenshot({ path: join(shots, '07-claude.png'), fullPage: true })
const claude = await page.locator('main').innerText()
check('Journal des appels de Claude', claude.includes('record_memory') && claude.includes('delete_note'))
check('Configuration Claude Desktop affichée', claude.includes('"--mcp"'))
await page.click('button:has-text("Accepter")')
await page.waitForTimeout(800)
check('Approbation → note supprimée', !existsSync(join(vault, '00_Inbox', 'Alerte en double.md')))
const undoBtn = page.locator('li:has-text("Mode hors ligne") button:has-text("Annuler")').first()
await undoBtn.click(); await page.waitForTimeout(600)
check('Annulation d’une modification de Claude', !existsSync(join(vault, '00_Inbox', 'Mode hors ligne.md')) && !existsSync(join(vault, '01_Projets', 'Application Météo', 'Mode hors ligne.md')))

// 13. Sauvegardes du coffre
await page.click('nav[aria-label="Vues du Second Brain"] button:has-text("Sauvegardes")')
await page.click('button:has-text("Sauvegarder maintenant")')
await page.waitForSelector('text=Sauvegarde créée')
await page.click('button:has-text("Vérifier") >> nth=0')
await page.waitForSelector('text=Sauvegarde intacte')
check('Sauvegarde du coffre + vérification', true)

// 14. Suppression avec confirmation
await page.click('nav[aria-label="Vues du Second Brain"] button:has-text("Notes")')
await page.click('[aria-label="Explorateur"] button[title="04_Décisions/Choix du stockage.md"]')
await page.click('button[title="Supprimer"]')
await page.waitForSelector('[role="dialog"] >> text=Supprimer la note')
await page.click('[role="dialog"] button:has-text("Supprimer")')
await page.waitForTimeout(600)
check('Suppression avec confirmation', !existsSync(join(vault, '04_Décisions', 'Choix du stockage.md')))

// 15. Thème clair conservé
await page.evaluate(() => document.documentElement.classList.add('light'))
await page.click('nav[aria-label="Vues du Second Brain"] button:has-text("Graphe")')
await page.waitForTimeout(1200)
await page.screenshot({ path: join(shots, '08-graphe-clair.png') })
await page.evaluate(() => document.documentElement.classList.remove('light'))

check('Aucune erreur dans l’interface', errors.length === 0, errors.slice(0, 3).join(' | '))
await app.close()
console.log(`${results.filter(Boolean).length}/${results.length} vérifications réussies`)
if (results.some((r) => !r)) process.exit(1)

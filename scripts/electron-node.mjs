// Lance Node.js INTÉGRÉ à Electron (même version que l'application), sans ouvrir de fenêtre.
// Sert aux tests du Second Brain et, plus tard, au serveur MCP : aucun Node.js à installer en plus.
// Usage : node scripts/electron-node.mjs <arguments passés à Node>
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const electronBinary = require('electron') // le paquet npm « electron » renvoie le chemin du binaire

const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
// Certaines options Node (ex. --use-openssl-ca) sont refusées par Electron : on ne les transmet pas.
delete env.NODE_OPTIONS

const child = spawn(electronBinary, process.argv.slice(2), { stdio: 'inherit', env })
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
child.on('error', (e) => {
  console.error(`Impossible de lancer Electron : ${e.message}`)
  process.exit(1)
})

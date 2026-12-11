import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import type { Plugin } from 'vite'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// Politique de sécurité du contenu (CSP) ajoutée à la page de l'application compilée :
// seuls les scripts et styles de l'application elle-même sont autorisés, aucune connexion réseau n'est possible depuis l'interface.
// (En développement, Vite a besoin de scripts en ligne et d'une connexion locale : la CSP n'est ajoutée qu'à la compilation.)
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'"
].join('; ')

const csp = (): Plugin => ({
  name: 'csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
})

export default defineConfig({
  // fflate (archives ZIP), le SDK MCP et zod sont intégrés au code compilé : rien de plus à embarquer dans l'installateur.
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['fflate', '@modelcontextprotocol/sdk', 'zod'] })],
    build: {
      rollupOptions: {
        // Plusieurs points d'entrée : l'application, et des programmes Node autonomes (vérification du Second Brain ; serveur MCP plus tard).
        input: {
          index: resolve('src/main/index.ts'),
          'sb-check': resolve('src/main/secondbrain/selfCheck.ts')
        },
        // Module intégré à Node (Electron ≥ 37) : jamais empaqueté.
        external: ['node:sqlite']
      }
    }
  },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    plugins: [react(), csp()],
    define: { __APP_VERSION__: JSON.stringify(pkg.version) }
  }
})

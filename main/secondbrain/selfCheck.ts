// Vérification autonome du moteur Second Brain DANS l'environnement d'Electron.
// Construit à part (out/main/sb-check.js) et lancé par `npm run sb:check`.
// Travaille uniquement dans un dossier temporaire, supprimé à la fin : aucune donnée réelle n'est touchée.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TrackedStore, VAULT_FOLDERS, VaultIndex, checkVault, initVault } from './core'

type Step = { name: string; ok: boolean; detail?: string }

async function main(): Promise<number> {
  const steps: Step[] = []
  const step = async (name: string, fn: () => Promise<string | void>): Promise<void> => {
    try {
      const detail = await fn()
      steps.push({ name, ok: true, ...(detail ? { detail } : {}) })
    } catch (e) {
      steps.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) })
    }
  }

  const base = await mkdtemp(join(tmpdir(), 'sb-check-'))
  const root = join(base, 'Second Brain')
  let index: VaultIndex | null = null

  try {
    await step('Moteur SQLite intégré (node:sqlite)', async () => {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(':memory:')
      db.exec("CREATE VIRTUAL TABLE t USING fts5(x, tokenize = 'unicode61 remove_diacritics 2')")
      db.close()
      return `Node ${process.versions.node}, Electron ${process.versions.electron ?? '?'}`
    })

    await step('Création du coffre (dossiers 00 à 99)', async () => {
      await initVault(root, { createRoot: true })
      const status = await checkVault(root)
      if (!status.complete) throw new Error(`Coffre incomplet : ${JSON.stringify(status)}`)
      return `${VAULT_FOLDERS.length} dossiers`
    })

    const tracked = await TrackedStore.open(root)

    await step('Écriture de notes Markdown avec YAML et liens', async () => {
      await tracked.create(
        '02_Connaissances/Électron.md',
        '---\ntags: [technique]\n---\n# Électron\n\nLe moteur de l’application. Voir [[Second Brain]].\n',
        { actor: 'systeme' }
      )
      await tracked.create('00_Inbox/Second Brain.md', '# Second Brain\n\nNotes en Markdown.\n', { actor: 'systeme' })
    })

    await step('Index : recherche sans accents', async () => {
      index = await VaultIndex.open(tracked)
      await index.sync()
      const hits = index.search('electron')
      if (!hits.some((h) => h.path === '02_Connaissances/Électron.md')) throw new Error('Note introuvable par la recherche.')
      return `${hits.length} résultat(s)`
    })

    await step('Index : backlinks', async () => {
      const back = index!.backlinks('00_Inbox/Second Brain.md')
      if (!back.some((b) => b.path === '02_Connaissances/Électron.md')) throw new Error('Backlink absent.')
    })

    await step('Historique : modification puis annulation', async () => {
      const before = await tracked.store.read('00_Inbox/Second Brain.md')
      const { entry } = await tracked.update('00_Inbox/Second Brain.md', '# Second Brain\n\nVersion 2.\n', before.hash, { actor: 'user' })
      if (!entry) throw new Error('Modification non journalisée.')
      await tracked.undo(entry.id, { actor: 'user' })
      const after = await tracked.store.read('00_Inbox/Second Brain.md')
      if (after.content !== before.content) throw new Error('Le contenu d’origine n’a pas été rétabli.')
    })
  } finally {
    ;(index as VaultIndex | null)?.close()
    await rm(base, { recursive: true, force: true })
  }

  for (const s of steps) console.log(`${s.ok ? 'OK    ' : 'ÉCHEC '} ${s.name}${s.detail ? ` — ${s.detail}` : ''}`)
  const failed = steps.filter((s) => !s.ok).length
  console.log(failed ? `\n${failed} vérification(s) en échec.` : '\nSecond Brain : toutes les vérifications ont réussi.')
  return failed ? 1 : 0
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e)
    process.exit(1)
  }
)

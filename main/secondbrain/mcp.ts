// Serveur MCP local du Second Brain, pour Claude Desktop.
// • Transport stdio uniquement : aucun port réseau, rien n'est exposé sur Internet.
// • Limité au dossier du coffre : chaque chemin est revalidé par le moteur (anti `..`, liens symboliques, dossier interne).
// • Chaque écriture est signée `ia:claude`, journalisée et annulable ; chaque appel d'outil est noté dans
//   .secondbrain/claude-actions.log (sans le texte des notes).
// • Suppression, remplacement complet, déplacement, validation : jamais directement. Une demande d'approbation
//   est déposée et l'utilisateur décide dans l'application.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { SecondBrainError, canonicalType, foldText, normalizeNotePath, type ChangeContext } from './core'
import { getVaultRoot } from './config'
import { SbVault } from './vault'
import { createFolder, createNote, dailyNote, readNote } from './notes'
import { ensureProjectHome, notesOfProject, projectHomeOf, projectSummary } from './projects'
import { listProjects, type SbProject } from './projectsDb'
import { requestApproval, type PendingAction } from './approvals'
import { SB_TYPE_LABELS } from '../../shared/secondbrain'

export const MCP_INSTRUCTIONS = `Second Brain de l'utilisateur (application « Suivi Projets IA ») : notes Markdown locales compatibles Obsidian.

Règles à suivre :
1. Cherche TOUJOURS avant d'écrire (search_notes) : mets à jour une note existante plutôt que d'en créer une nouvelle. Le serveur refuse les doublons probables.
2. Classe chaque connaissance avec record_memory et le bon type : information (validée par l'utilisateur), idée, hypothèse, décision, fonction-terminée, fonction-à-faire, bug (problème connu). Ne transforme jamais une idée ou une hypothèse en décision sans que l'utilisateur l'ait dit.
3. Tu crées en statut « proposé ». Seul l'utilisateur valide. Pour valider, supprimer, déplacer ou remplacer entièrement une note, tu ne peux que déposer une demande d'approbation : dis-le à l'utilisateur.
4. N'invente rien. Tu ne lis pas les conversations automatiquement : n'enregistre que ce que l'utilisateur t'a dit ou ce qui figure dans la conversation en cours.
5. Relie les nouvelles informations aux anciennes avec des liens [[Nom de note]] (link_notes) et indique le projet (projet) quand il est connu.
6. Pour un décision, renseigne « sujet » (ex. stockage-notes) : cela permet de repérer les contradictions.
7. Pour reprendre un projet, commence par get_project_context.`

const ACTOR = 'ia:claude'

interface Ctx { vault: SbVault; ctx: ChangeContext }

const text = (s: string): { content: { type: 'text'; text: string }[] } => ({ content: [{ type: 'text', text: s }] })

function findProject(ref: string): SbProject {
  const all = listProjects()
  const byId = all.find((p) => p.id === ref)
  if (byId) return byId
  const wanted = foldText(ref)
  const exact = all.filter((p) => foldText(p.name) === wanted)
  if (exact.length === 1) return exact[0]
  const partial = all.filter((p) => foldText(p.name).includes(wanted))
  if (partial.length === 1) return partial[0]
  if (partial.length > 1) throw new SecondBrainError('CONFLICT', `Plusieurs projets correspondent : ${partial.map((p) => `${p.name} (${p.id})`).join(', ')}. Précise l'id.`)
  throw new SecondBrainError('NOT_FOUND', `Aucun projet « ${ref} ». Utilise search_projects.`)
}

async function resolveNote(v: SbVault, ref: string): Promise<string> {
  await v.index.idle()
  if (/\.md$/i.test(ref) && (await v.tracked.store.exists(ref))) return normalizeNotePath(ref)
  const found = v.index.resolveLink(ref.replace(/^\[\[|\]\]$/g, '').replace(/\.md$/i, ''))
  if (!found) throw new SecondBrainError('NOT_FOUND', `Note introuvable : « ${ref} ». Utilise search_notes.`)
  return found.path
}

/** Une action refusée par les règles (APPROVAL_REQUIRED) devient une demande d'approbation. */
async function orApproval(c: Ctx, run: () => Promise<string>, req: { action: PendingAction; path: string; content?: string; heading?: string; target?: string; reason: string }): Promise<string> {
  try {
    return await run()
  } catch (e) {
    if (!(e instanceof SecondBrainError) || e.code !== 'APPROVAL_REQUIRED') throw e
    const current = await c.vault.tracked.store.read(req.path)
    const id = await requestApproval(c.vault, { actor: ACTOR, expectedHash: current.hash, ...req })
    return `Cette modification demande l'accord de l'utilisateur (${e.message}). Demande d'approbation ${id} créée : l'utilisateur doit l'accepter dans l'application (Second Brain → Claude).`
  }
}

const formatDup = (r: { blocking: { path: string; title: string; score: number; reasons: string[] }[]; hint: string }): string =>
  `Doublon probable, rien n'a été créé.\n${r.blocking.map((d) => `- ${d.path} (« ${d.title} », ressemblance ${Math.round(d.score * 100)} % : ${d.reasons.join(', ')})`).join('\n')}\n${r.hint}\nMets plutôt à jour la note existante (update_note), ou recommence avec force=true et une justification.`

export function buildServer(getCtx: () => Promise<Ctx>, log: (tool: string, ok: boolean, summary: string) => Promise<void>): McpServer {
  const server = new McpServer({ name: 'second-brain', version: '1.0.0' }, { instructions: MCP_INSTRUCTIONS })

  const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, summary: (a: z.infer<z.ZodObject<S>>) => string,
    fn: (a: z.infer<z.ZodObject<S>>, c: Ctx) => Promise<string>, readOnly = false): void => {
    server.registerTool(name, { description, inputSchema: shape, annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false } } as never,
      (async (args: z.infer<z.ZodObject<S>>) => {
        const what = summary(args).slice(0, 300)
        try {
          const out = await fn(args, await getCtx())
          await log(name, true, what).catch(() => undefined)
          return text(out)
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          await log(name, false, `${what} → ${msg}`.slice(0, 400)).catch(() => undefined)
          return { ...text(`Erreur : ${msg}`), isError: true }
        }
      }) as never)
  }

  const typeEnum = z.string().describe('information | idée | hypothèse | décision | fonction-terminée | fonction-à-faire | bug')

  tool('search_notes', 'Recherche plein texte dans toutes les notes (sans accents ni majuscules ; "deux mots" pour une expression). Filtres possibles.',
    { query: z.string().min(1).max(300), folder: z.string().max(400).optional(), tag: z.string().max(100).optional(), type: z.string().max(40).optional(),
      projet: z.string().max(200).optional(), include_obsolete: z.boolean().optional(), limit: z.number().int().min(1).max(50).optional() },
    (a) => `« ${a.query} »`,
    async (a, { vault }) => {
      await vault.index.idle()
      const hits = vault.index.search(a.query, { folder: a.folder, tag: a.tag, type: a.type, projet: a.projet, includeObsolete: a.include_obsolete, limit: a.limit ?? 15 })
      if (hits.length === 0) return 'Aucun résultat.'
      return hits.map((h) => `- ${h.path} — ${h.title}${h.type ? ` [${h.type}${h.statut ? `, ${h.statut}` : ''}]` : ''}\n  ${h.snippet}`).join('\n')
    }, true)

  tool('read_note', 'Lit une note (chemin relatif `dossier/Nom.md` ou simple nom de note) avec ses propriétés, liens et backlinks.',
    { path: z.string().min(1).max(400) }, (a) => a.path,
    async (a, { vault }) => {
      const n = await readNote(vault, await resolveNote(vault, a.path))
      return [`Chemin : ${n.path}`, `Tags : ${n.tags.join(', ') || 'aucun'}`,
        `Liens vers : ${n.outlinks.map((l) => l.target ?? `${l.raw} (sans cible)`).join(', ') || 'aucun'}`,
        `Cité par : ${n.backlinks.map((b) => b.path).join(', ') || 'aucune note'}`, '', n.content].join('\n')
    }, true)

  tool('list_notes', 'Liste les notes, avec filtres (dossier, tag, type, statut, projet).',
    { folder: z.string().max(400).optional(), tag: z.string().max(100).optional(), type: z.string().max(40).optional(), statut: z.string().max(40).optional(),
      projet: z.string().max(200).optional(), include_obsolete: z.boolean().optional(), limit: z.number().int().min(1).max(500).optional() },
    (a) => JSON.stringify(a),
    async (a, { vault }) => {
      await vault.index.idle()
      const list = vault.index.listNotes({ folder: a.folder, tag: a.tag, type: a.type, statut: a.statut, projet: a.projet, includeObsolete: a.include_obsolete, limit: a.limit ?? 100 })
      return list.length ? list.map((n) => `- ${n.path} — ${n.title}${n.type ? ` [${n.type}${n.statut ? `, ${n.statut}` : ''}]` : ''}`).join('\n') : 'Aucune note.'
    }, true)

  tool('create_note', 'Crée une note libre (connaissance générale, documentation technique, cahier des charges…). Pour une décision, un bug, une idée… utilise plutôt record_memory. Refusé si une note très proche existe déjà.',
    { title: z.string().min(1).max(200), folder: z.string().max(400).optional().describe('Par défaut 00_Inbox'), body: z.string().max(200_000).optional(),
      projet: z.string().max(200).optional(), tags: z.array(z.string().max(60)).max(20).optional(),
      force: z.boolean().optional(), justification: z.string().max(500).optional() },
    (a) => `« ${a.title} » dans ${a.folder ?? '00_Inbox'}`,
    async (a, { vault, ctx }) => {
      if (!a.force) {
        const similar = (await vault.memory.findSimilar({ title: a.title, body: a.body, projet: a.projet })).filter((d) => !d.obsolete && d.score >= 0.75)
        if (similar.length) return formatDup({ blocking: similar, hint: 'Une note proche existe.' })
      } else if (!a.justification || a.justification.trim().length < 10) {
        throw new SecondBrainError('INVALID_METADATA', 'force=true exige une justification (10 caractères minimum).')
      }
      const props: Record<string, string | string[]> = { statut: 'proposé', source: ACTOR }
      if (a.projet) props.projet = findProjectName(a.projet)
      if (a.tags?.length) props.tags = a.tags
      const n = await createNote(vault, { folder: a.folder ?? '00_Inbox', title: a.title, body: a.body ? `# ${a.title}\n\n${a.body}\n` : undefined, props },
        a.force ? { ...ctx, note: `Doublon assumé : ${a.justification}` } : ctx)
      return `Note créée : ${n.path}`
    })

  tool('record_memory', 'Enregistre une connaissance typée (décision, bug, idée, hypothèse, fonctionnalité terminée ou à faire, information) avec détection des doublons et des contradictions. La note est créée en statut « proposé ».',
    { type: typeEnum, title: z.string().min(1).max(200), content: z.string().max(100_000), projet: z.string().max(200).optional(),
      sujet: z.string().max(100).optional().describe('Thème, surtout pour les décisions (ex. stockage-notes)'), importance: z.string().max(20).optional(),
      tags: z.array(z.string().max(60)).max(20).optional(), force: z.boolean().optional(), justification: z.string().max(500).optional() },
    (a) => `${a.type} « ${a.title} »${a.projet ? ` (${a.projet})` : ''}`,
    async (a, { vault, ctx }) => {
      if (!canonicalType(a.type)) throw new SecondBrainError('INVALID_METADATA', `Type inconnu « ${a.type} ». Valeurs : ${Object.keys(SB_TYPE_LABELS).join(', ')}.`)
      const r = await vault.memory.createNote({ type: a.type, title: a.title, body: a.content, projet: a.projet ? findProjectName(a.projet) : undefined, sujet: a.sujet,
        importance: a.importance, tags: a.tags, force: a.force, justification: a.justification }, ctx)
      if (r.status === 'duplicate') return formatDup(r)
      const extra = [
        ...r.warnings.map((w) => `Avertissement : ${w}`),
        ...r.conflicts.map((c) => `Contradiction possible (${c.level}) avec ${c.paths.filter((p) => p !== r.path).join(', ')} : ${c.message}`)
      ]
      return [`Enregistré (${r.statut}) : ${r.path}`, ...extra].join('\n')
    })

  tool('update_note', 'Met à jour une note. mode=append ajoute un paragraphe daté (recommandé) ; mode=replace_section remplace le contenu d\'une section ## ; mode=replace remplace toute la note (demande d\'approbation obligatoire).',
    { path: z.string().min(1).max(400), mode: z.enum(['append', 'replace_section', 'replace']), text: z.string().max(200_000),
      heading: z.string().max(200).optional(), reason: z.string().max(500).optional() },
    (a) => `${a.mode} ${a.path}${a.heading ? ` § ${a.heading}` : ''}`,
    async (a, c) => {
      const path = await resolveNote(c.vault, a.path)
      const reason = a.reason ?? 'Mise à jour demandée par Claude'
      if (a.mode === 'replace') {
        const current = await c.vault.tracked.store.read(path)
        const id = await requestApproval(c.vault, { actor: ACTOR, action: 'replace', path, content: a.text, expectedHash: current.hash, reason })
        return `Le remplacement complet d'une note demande l'accord de l'utilisateur. Demande ${id} créée (Second Brain → Claude dans l'application). Conseil : préfère mode=append ou replace_section.`
      }
      if (a.mode === 'replace_section') {
        if (!a.heading) throw new SecondBrainError('INVALID_METADATA', 'heading est obligatoire avec mode=replace_section.')
        return orApproval(c, async () => {
          const r = await c.vault.memory.replaceSection(path, a.heading!, a.text, c.ctx)
          return r.status === 'unchanged' ? 'Aucun changement.' : `Section « ${a.heading} » mise à jour : ${path}`
        }, { action: 'section', path, heading: a.heading, content: a.text, reason })
      }
      return orApproval(c, async () => {
        const r = await c.vault.memory.appendToNote(path, a.text, c.ctx)
        return r.status === 'unchanged' ? 'Ce texte figure déjà dans la note : rien n\'a été ajouté.' : `Ajouté à ${path}`
      }, { action: 'append', path, content: a.text, reason })
    })

  tool('set_note_status', 'Change le statut d\'une note (brouillon, proposé, validé, obsolète). Valider ou rendre obsolète demande l\'approbation de l\'utilisateur.',
    { path: z.string().min(1).max(400), statut: z.string().max(20), reason: z.string().min(3).max(500) },
    (a) => `${a.path} → ${a.statut}`,
    async (a, c) => {
      const path = await resolveNote(c.vault, a.path)
      return orApproval(c, async () => {
        const r = await c.vault.memory.setStatus(path, a.statut, c.ctx, { reason: a.reason })
        return r.status === 'unchanged' ? 'Statut inchangé.' : `Statut de ${path} : ${a.statut}`
      }, { action: 'status', path, target: a.statut, reason: a.reason })
    })

  tool('delete_note', 'Demande la suppression d\'une note. Rien n\'est supprimé directement : une demande d\'approbation est créée pour l\'utilisateur.',
    { path: z.string().min(1).max(400), reason: z.string().min(3).max(500) }, (a) => a.path,
    async (a, { vault }) => {
      const path = await resolveNote(vault, a.path)
      const current = await vault.tracked.store.read(path)
      const id = await requestApproval(vault, { actor: ACTOR, action: 'delete', path, expectedHash: current.hash, reason: a.reason })
      return `Demande de suppression ${id} créée : l'utilisateur doit l'accepter dans l'application.`
    })

  tool('move_note', 'Demande le déplacement ou le renommage d\'une note (approbation de l\'utilisateur requise).',
    { path: z.string().min(1).max(400), to: z.string().min(1).max(400).describe('Nouveau chemin, ex. 99_Archives/Ancienne.md'), reason: z.string().min(3).max(500) },
    (a) => `${a.path} → ${a.to}`,
    async (a, { vault }) => {
      const path = await resolveNote(vault, a.path)
      const to = normalizeNotePath(/\.md$/i.test(a.to) ? a.to : `${a.to}.md`)
      const current = await vault.tracked.store.read(path)
      const id = await requestApproval(vault, { actor: ACTOR, action: 'move', path, target: to, expectedHash: current.hash, reason: a.reason })
      return `Demande de déplacement ${id} créée : l'utilisateur doit l'accepter dans l'application.`
    })

  tool('create_folder', 'Crée un dossier dans le Second Brain.', { path: z.string().min(1).max(400) }, (a) => a.path,
    async (a, { vault }) => `Dossier prêt : ${await createFolder(vault, a.path)}`)

  tool('search_projects', 'Retrouve les projets de l\'application Suivi Projets IA (lecture seule).',
    { query: z.string().max(200).optional() }, (a) => a.query ?? '(tous)',
    async (a) => {
      const q = a.query ? foldText(a.query) : ''
      const list = listProjects().filter((p) => !q || foldText(`${p.name} ${p.description}`).includes(q))
      if (!list.length) return 'Aucun projet.'
      return list.map((p) => `- ${p.name} (id ${p.id}) — ${p.status === 'COMPLETED' ? 'terminé' : p.status === 'ON_HOLD' ? 'en pause' : 'en cours'}${p.archived ? ', archivé' : ''}${p.category ? `, ${p.category}` : ''}${p.description ? `\n  ${p.description.split('\n')[0].slice(0, 200)}` : ''}`).join('\n')
    }, true)

  tool('get_project_context', 'Contexte complet d\'un projet (par nom ou id) : résumé (présentation, objectifs, architecture, fonctionnalités, décisions, problèmes, dernières modifications, prochaines étapes) et liste de ses notes.',
    { project: z.string().min(1).max(200) }, (a) => a.project,
    async (a, { vault }) => {
      const p = findProject(a.project)
      const summary = await projectSummary(vault, p.id)
      const notes = await notesOfProject(vault, p)
      return `${summary.markdown}\n## Notes du projet (${notes.length})\n\n${notes.map((n) => `- ${n.path}${n.type ? ` [${n.type}${n.statut ? `, ${n.statut}` : ''}]` : ''}`).join('\n') || '_Aucune._'}\n\nNote d'accueil du projet : ${projectHomeOf(p)}`
    }, true)

  tool('update_next_step', 'Met à jour la section « Prochaine étape » de la note d\'accueil d\'un projet (créée si besoin).',
    { project: z.string().min(1).max(200), text: z.string().min(1).max(20_000) }, (a) => a.project,
    async (a, c) => {
      const p = findProject(a.project)
      const home = await ensureProjectHome(c.vault, p, c.ctx)
      const body = (await c.vault.tracked.store.read(home)).content
      const date = new Date().toISOString().slice(0, 10)
      const content = `${a.text.trim()}\n\n_Mis à jour le ${date} par Claude._`
      if (!/^##\s+Prochaine étape\s*$/m.test(body)) {
        return orApproval(c, async () => { await c.vault.memory.appendToNote(home, `## Prochaine étape\n\n${content}`, c.ctx); return `Prochaine étape ajoutée : ${home}` },
          { action: 'append', path: home, content: `## Prochaine étape\n\n${content}`, reason: 'Prochaine étape du projet' })
      }
      return orApproval(c, async () => { await c.vault.memory.replaceSection(home, 'Prochaine étape', content, c.ctx); return `Prochaine étape mise à jour : ${home}` },
        { action: 'section', path: home, heading: 'Prochaine étape', content, reason: 'Prochaine étape du projet' })
    })

  tool('create_daily_note', 'Ouvre (ou crée) la note quotidienne d\'une date (AAAA-MM-JJ, aujourd\'hui par défaut) et peut y ajouter un texte.',
    { date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), text: z.string().max(50_000).optional() }, (a) => a.date ?? 'aujourd\'hui',
    async (a, c) => {
      const n = await dailyNote(c.vault, a.date, c.ctx)
      if (a.text && a.text.trim()) {
        await orApproval(c, async () => { await c.vault.memory.appendToNote(n.path, a.text!, c.ctx); return '' }, { action: 'append', path: n.path, content: a.text, reason: 'Ajout à la note quotidienne' })
        return `Note quotidienne : ${n.path} (texte ajouté)`
      }
      return `Note quotidienne : ${n.path}\n\n${n.content}`
    })

  tool('link_notes', 'Relie deux notes : ajoute un lien [[cible]] dans la note source (avec une raison).',
    { from: z.string().min(1).max(400), to: z.string().min(1).max(400), reason: z.string().max(300).optional() }, (a) => `${a.from} → ${a.to}`,
    async (a, c) => {
      const from = await resolveNote(c.vault, a.from)
      const to = await resolveNote(c.vault, a.to)
      if (from === to) throw new SecondBrainError('INVALID_METADATA', 'Une note ne peut pas être reliée à elle-même.')
      const n = await readNote(c.vault, from)
      if (n.outlinks.some((l) => l.target === to)) return `${from} contient déjà un lien vers ${to}.`
      const name = to.replace(/\.md$/i, '').split('/').pop()!
      const line = `Lien : [[${name}]]${a.reason ? ` — ${a.reason}` : ''}`
      return orApproval(c, async () => { await c.vault.memory.appendToNote(from, line, c.ctx); return `Lien ajouté : ${from} → ${to}` },
        { action: 'append', path: from, content: line, reason: a.reason ?? 'Relier deux notes' })
    })

  tool('get_recent_changes', 'Modifications récentes du Second Brain (qui, quand, quoi), y compris celles faites dans Obsidian.',
    { limit: z.number().int().min(1).max(200).optional(), actor: z.string().max(40).optional(), path: z.string().max(400).optional() },
    (a) => JSON.stringify(a),
    async (a, { vault }) => {
      const { changes } = await vault.tracked.changes({ limit: a.limit ?? 30, actor: a.actor, ...(a.path ? { path: await resolveNote(vault, a.path) } : {}) })
      if (!changes.length) return 'Aucune modification.'
      const label = { create: 'création', update: 'modification', delete: 'suppression', move: 'déplacement' }
      return changes.map((c) => `- ${c.ts.slice(0, 16).replace('T', ' ')} · ${c.actor} · ${label[c.action]} · ${c.path}${c.fromPath ? ` (depuis ${c.fromPath})` : ''}${c.undone ? ' · annulée' : ''}`).join('\n')
    }, true)

  tool('get_conflicts', 'Contradictions possibles entre notes (décisions sur le même sujet, quasi-doublons, liens vers des notes remplacées).',
    { projet: z.string().max(200).optional() }, (a) => a.projet ?? '(tout)',
    async (a, { vault }) => {
      const r = await vault.memory.conflicts(a.projet ? { projet: findProjectName(a.projet) } : {})
      if (!r.conflicts.length) return 'Aucune contradiction repérée.'
      return r.conflicts.map((c) => `- [${c.level}] ${c.paths.join(' ↔ ')} : ${c.message}`).join('\n')
    }, true)

  return server
}

/** Le projet indiqué par Claude doit exister dans l'application : on garde son nom exact. */
function findProjectName(ref: string): string {
  try { return findProject(ref).name } catch { return ref }
}

/** Démarre le serveur sur stdin/stdout. Résout quand la connexion est fermée par Claude Desktop. */
export async function runMcpServer(): Promise<void> {
  let vault: SbVault | null = null
  let openedRoot: string | null = null
  const sessionId = `claude_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`
  const getCtx = async (): Promise<Ctx> => {
    const root = getVaultRoot()
    if (!root) throw new SecondBrainError('INVALID_ROOT', 'Le Second Brain n’est pas configuré : ouvre l’application Suivi Projets IA → Second Brain et choisis un dossier.')
    if (!vault || openedRoot !== root) {
      vault?.close()
      vault = await SbVault.open(root)
      openedRoot = root
    } else {
      await vault.index.sync().catch(() => undefined)
    }
    return { vault, ctx: { actor: ACTOR, sessionId } }
  }
  const log = async (tool: string, ok: boolean, summary: string): Promise<void> => {
    if (vault) await vault.appendLine('claude-actions.log', { ts: new Date().toISOString(), tool, ok, summary, session: sessionId })
  }
  const server = buildServer(getCtx, log)
  const transport = new StdioServerTransport()
  await new Promise<void>((resolve, reject) => {
    transport.onclose = () => resolve()
    server.connect(transport).catch(reject)
    process.stdin.on('end', () => resolve())
  })
  const v = vault as SbVault | null
  v?.close()
}

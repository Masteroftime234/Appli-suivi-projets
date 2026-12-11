// Lien entre les projets de l'application et les notes du coffre, et résumé intelligent d'un projet.
// Une note appartient à un projet si : propriété `projet_id` = id du projet, OU `projet` = nom du projet,
// OU elle est rangée dans 01_Projets/<Nom du projet>/.
import { SecondBrainError, foldText, parseNote, patchFrontmatter, sanitizeFileName, type ChangeContext, type NoteSummary } from './core'
import { getProject, projectSessions, projectTasks, type SbProject } from './projectsDb'
import { readNote } from './notes'
import type { SbVault } from './vault'
import { SB_TYPE_LABELS } from '../../shared/secondbrain'

export const PROJECTS_FOLDER = '01_Projets'

export const projectFolderOf = (p: { name: string }): string => `${PROJECTS_FOLDER}/${sanitizeFileName(p.name)}`
export const projectHomeOf = (p: { name: string }): string => `${projectFolderOf(p)}/${sanitizeFileName(p.name)}.md`

export function requireProject(id: string): SbProject {
  const p = getProject(id)
  if (!p) throw new SecondBrainError('NOT_FOUND', 'Projet introuvable dans l’application.')
  return p
}

export async function notesOfProject(v: SbVault, p: SbProject): Promise<NoteSummary[]> {
  await v.index.idle()
  const folder = projectFolderOf(p) + '/'
  const name = foldText(p.name)
  return v.index.listNotes({ includeObsolete: true, limit: 100000 }).filter((n) =>
    n.props.projet_id === p.id || (n.projet !== null && foldText(n.projet) === name) || n.path.startsWith(folder))
}

/** Crée le dossier du projet et sa note d'accueil s'ils n'existent pas. Renvoie le chemin de la note d'accueil. */
export async function ensureProjectHome(v: SbVault, p: SbProject, ctx: ChangeContext): Promise<string> {
  const home = projectHomeOf(p)
  if (await v.tracked.store.exists(home)) return home
  await v.tracked.store.createFolder(projectFolderOf(p))
  const body = [
    `# ${p.name}`, '',
    '## Présentation', '', p.description.trim() || '_À compléter._', '',
    '## Objectifs', '', p.currentGoal.trim() || '_À compléter._', '',
    '## Architecture', '', '_À compléter._', '',
    '## Prochaine étape', '', '_À compléter._', ''
  ].join('\n')
  await v.tracked.create(home, patchFrontmatter(body, { projet: p.name, projet_id: p.id, tags: ['projet'] }), ctx)
  await v.index.idle()
  return home
}

/** Contenu d'une section `## Titre` (comparaison sans accents ni majuscules), sans le titre. */
export function section(body: string, ...headings: string[]): string {
  const wanted = headings.map((h) => foldText(h))
  const lines = body.split('\n')
  let start = -1
  let level = 0
  let fenced = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\s{0,3}(```|~~~)/.test(lines[i])) fenced = !fenced
    const m = fenced ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i])
    if (!m) continue
    if (start === -1) {
      if (wanted.includes(foldText(m[2]))) { start = i + 1; level = m[1].length }
    } else if (m[1].length <= level) {
      return lines.slice(start, i).join('\n').trim()
    }
  }
  return start === -1 ? '' : lines.slice(start).join('\n').trim()
}

const isPlaceholder = (s: string): boolean => s === '' || /^_?à compléter\._?$/i.test(s.trim())
const ACTIVE = (n: NoteSummary): boolean => n.statut !== 'obsolète' && n.statut !== 'remplacé'
const mark = (n: NoteSummary): string => (n.statut && n.statut !== 'validé' ? ` _(${n.statut})_` : '')
const link = (n: NoteSummary): string => `[[${n.path.replace(/\.md$/i, '')}|${n.title}]]`
const STATUS_FR: Record<string, string> = { TODO: 'à faire', IN_PROGRESS: 'en cours', ON_HOLD: 'en attente', DONE: 'terminé' }
const PRIORITY_RANK: Record<string, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 }

/**
 * Résumé complet d'un projet, construit UNIQUEMENT à partir des notes du coffre et des données de l'application.
 * Rien n'est inventé : une rubrique sans information le dit. Les éléments non validés sont marqués.
 */
export async function projectSummary(v: SbVault, projectId: string): Promise<{ markdown: string; notes: number }> {
  const p = requireProject(projectId)
  const notes = await notesOfProject(v, p)
  const active = notes.filter(ACTIVE)
  const byType = (t: string): NoteSummary[] => active.filter((n) => n.type === t)
  const homePath = projectHomeOf(p)
  let homeBody = ''
  if (notes.some((n) => n.path === homePath)) homeBody = parseNote((await readNote(v, homePath)).content).body
  const tasks = projectTasks(p.id)
  const sessions = projectSessions(p.id, 3)
  const out: string[] = []
  const add = (title: string, lines: string[]): void => {
    out.push(`## ${title}`, '', ...(lines.length ? lines : ['_Aucune information enregistrée._']), '')
  }
  const fromHome = (...h: string[]): string[] => {
    const s = section(homeBody, ...h)
    return isPlaceholder(s) ? [] : [s]
  }

  out.push(`# Résumé du projet « ${p.name} »`, '',
    `_Généré le ${new Date().toLocaleString('fr-FR')} à partir de ${notes.length} note(s) du Second Brain et des données de l'application. ` +
    'Les éléments marqués (proposé, brouillon…) ne sont pas encore validés._', '')

  add('Présentation', [
    ...(p.description.trim() ? [p.description.trim()] : []),
    ...fromHome('Présentation'),
    `Statut : ${p.status === 'COMPLETED' ? 'terminé' : p.status === 'ON_HOLD' ? 'en pause' : 'en cours'}${p.category ? ` · Catégorie : ${p.category}` : ''}`
  ])
  add('Objectifs', [...(p.currentGoal.trim() ? [p.currentGoal.trim()] : []), ...fromHome('Objectifs', 'Objectif')])
  const archi = active.filter((n) => n.tags.some((t) => t === 'architecture' || t.startsWith('architecture/')) || /architecture/i.test(n.title))
  add('Architecture', [...fromHome('Architecture'), ...archi.map((n) => `- ${link(n)}${mark(n)}`)])

  const done = tasks.filter((t) => t.status === 'DONE')
  add('Fonctionnalités réalisées', [
    ...byType('fonction-terminée').map((n) => `- ${link(n)}${mark(n)}`),
    ...(done.length ? [`- Tâches terminées (${done.length}) : ${done.slice(0, 12).map((t) => t.title).join(' ; ')}${done.length > 12 ? '…' : ''}`] : [])
  ])
  const open = tasks.filter((t) => t.status !== 'DONE').sort((a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9))
  add('Fonctionnalités restantes', [
    ...byType('fonction-à-faire').map((n) => `- ${link(n)}${mark(n)}`),
    ...open.slice(0, 15).map((t) => `- Tâche : ${t.title} (${STATUS_FR[t.status] ?? t.status})`)
  ])
  add('Décisions', byType('décision').map((n) => `- ${link(n)}${mark(n)}`))
  add('Problèmes connus', [
    ...byType('bug').map((n) => `- ${link(n)}${mark(n)}${n.importance === 'critique' ? ' — **critique**' : ''}`),
    ...(p.knownIssues.trim() ? [p.knownIssues.trim()] : [])
  ])
  const ideas = [...byType('idée'), ...byType('hypothèse')]
  if (ideas.length) add('Idées et hypothèses (non validées)', ideas.map((n) => `- ${SB_TYPE_LABELS[n.type ?? ''] ?? n.type} : ${link(n)}${mark(n)}`))

  const paths = new Set(notes.map((n) => n.path))
  const { changes } = await v.tracked.changes({ limit: 500 })
  const recent = changes.filter((c) => paths.has(c.path) && !c.undone).slice(0, 10)
  add('Dernières modifications', [
    ...recent.map((c) => `- ${c.ts.slice(0, 10)} · ${c.actor} · ${{ create: 'création', update: 'modification', delete: 'suppression', move: 'déplacement' }[c.action]} · ${c.path.replace(/\.md$/i, '')}`),
    ...sessions.map((s) => `- Session ${s.tool === 'CLAUDE' ? 'Claude' : 'ChatGPT'} du ${s.occurredAt?.slice(0, 10) ?? '?'} : ${s.title}${s.changes.trim() ? ` — ${s.changes.trim().split('\n')[0]}` : ''}`)
  ])
  add('Prochaines étapes', [
    ...fromHome('Prochaine étape', 'Prochaines étapes'),
    ...sessions.filter((s) => s.nextSteps.trim()).slice(0, 1).map((s) => `- D'après la dernière session : ${s.nextSteps.trim()}`),
    ...open.slice(0, 5).map((t) => `- ${t.title}${t.priority === 'URGENT' || t.priority === 'HIGH' ? ' (prioritaire)' : ''}`)
  ])
  return { markdown: out.join('\n').trim() + '\n', notes: notes.length }
}

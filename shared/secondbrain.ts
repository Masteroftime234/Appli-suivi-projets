// Second Brain : contrat partagé entre le processus principal, le preload et l'interface.
// Les notes sont des fichiers Markdown (source de vérité) ; l'index SQLite du coffre est reconstructible.

import type { IpcResult } from './ipc'

export const SB_IPC = {
  status: 'sb:status',
  chooseRoot: 'sb:chooseRoot',
  openRoot: 'sb:openRoot',
  revealRoot: 'sb:revealRoot',
  sync: 'sb:sync',
  tree: 'sb:tree',
  read: 'sb:read',
  create: 'sb:create',
  update: 'sb:update',
  setProps: 'sb:setProps',
  move: 'sb:move',
  remove: 'sb:remove',
  createFolder: 'sb:createFolder',
  removeFolder: 'sb:removeFolder',
  search: 'sb:search',
  tags: 'sb:tags',
  linkTargets: 'sb:linkTargets',
  resolve: 'sb:resolve',
  daily: 'sb:daily',
  templates: 'sb:templates',
  setFavorite: 'sb:setFavorite',
  history: 'sb:history',
  version: 'sb:version',
  restoreVersion: 'sb:restoreVersion',
  undo: 'sb:undo',
  graph: 'sb:graph',
  projectNotes: 'sb:projectNotes',
  projectFolder: 'sb:projectFolder',
  summary: 'sb:summary',
  attach: 'sb:attach',
  openAttachment: 'sb:openAttachment',
  approvals: 'sb:approvals',
  decide: 'sb:decide',
  claudeLog: 'sb:claudeLog',
  mcpInfo: 'sb:mcpInfo',
  backups: 'sb:backups',
  backupCreate: 'sb:backupCreate',
  backupVerify: 'sb:backupVerify',
  backupRestoreTo: 'sb:backupRestoreTo',
  projects: 'sb:projects'
} as const

/** Dossiers créés à l'initialisation (les mêmes que le moteur). */
export const SB_FOLDERS = [
  '00_Inbox', '01_Projets', '02_Connaissances', '03_Sessions IA', '04_Décisions',
  '05_Notes quotidiennes', '06_Templates', '07_Ressources', '99_Archives'
] as const

export const SB_TYPES = ['information', 'idée', 'hypothèse', 'décision', 'fonction-terminée', 'fonction-à-faire', 'bug'] as const
export const SB_TYPE_LABELS: Record<string, string> = {
  information: 'Information validée',
  idée: 'Idée',
  hypothèse: 'Hypothèse',
  décision: 'Décision',
  'fonction-terminée': 'Fonctionnalité terminée',
  'fonction-à-faire': 'Fonctionnalité à développer',
  bug: 'Problème connu'
}
export const SB_STATUTS = ['brouillon', 'proposé', 'validé', 'obsolète', 'remplacé'] as const
export const SB_IMPORTANCES = ['critique', 'normale', 'faible'] as const

export type SbValue = string | number | boolean | null | string[]

export interface SbStatus {
  /** Dossier racine choisi, ou null si le Second Brain n'est pas encore configuré. */
  root: string | null
  ready: boolean
  error: string | null
  notes: number
  links: number
  tags: number
  lastSync: string | null
  isObsidianVault: boolean
  pendingApprovals: number
}

export interface SbTreeNode {
  name: string
  /** Chemin relatif au coffre, séparateur `/`. */
  path: string
  kind: 'folder' | 'note' | 'file'
  children?: SbTreeNode[]
  /** Notes : titre lu dans l'index. */
  title?: string
  favorite?: boolean
}

export interface SbLink { raw: string; target: string | null; alias: string | null; line: number }
export interface SbBacklink { path: string; title: string; line: number }

export interface SbNote {
  path: string
  title: string
  content: string
  hash: string
  props: Record<string, SbValue>
  tags: string[]
  outlinks: SbLink[]
  backlinks: SbBacklink[]
  favorite: boolean
  mtimeMs: number
}

export interface SbNoteSummary {
  path: string
  title: string
  type: string | null
  statut: string | null
  projet: string | null
  importance: string | null
  tags: string[]
  mtimeMs: number
}

export interface SbCreateInput {
  /** Dossier de destination (ex. `00_Inbox`). */
  folder: string
  title: string
  /** Contenu initial (sans en-tête YAML) ; ignoré si `template` est donné. */
  body?: string
  /** Chemin d'un modèle dans 06_Templates. */
  template?: string | null
  props?: Record<string, SbValue>
}

export interface SbSearchHit {
  path: string
  title: string
  snippet: string
  tags: string[]
  type: string | null
  statut: string | null
}

export interface SbSearchOptions {
  folder?: string
  tag?: string
  type?: string
  projet?: string
  includeObsolete?: boolean
}

export interface SbChange {
  id: string
  ts: string
  actor: string
  action: 'create' | 'update' | 'delete' | 'move'
  path: string
  fromPath?: string
  beforeHash: string | null
  afterHash: string | null
  undone: boolean
  note?: string
}

export interface SbGraphNode {
  id: string
  title: string
  folder: string
  projet: string | null
  type: string | null
  importance: string | null
  tags: string[]
  degree: number
}
export interface SbGraph { nodes: SbGraphNode[]; edges: { source: string; target: string }[] }

export interface SbApproval {
  id: string
  ts: string
  actor: string
  action: 'delete' | 'replace' | 'move' | 'status'
  path: string
  /** Destination (déplacement) ou statut demandé. */
  target?: string
  reason: string
  /** Aperçu du nouveau contenu (remplacement). */
  preview?: string
}

export interface SbClaudeAction {
  ts: string
  tool: string
  ok: boolean
  summary: string
}

export interface SbMcpInfo {
  /** Configuration à coller dans claude_desktop_config.json. */
  config: string
  command: string
  args: string[]
  packaged: boolean
}

export interface SbBackup {
  id: string
  createdAt: string
  reason: string
  label: string | null
  files: number
  pinned: boolean
}

export interface SbSummary { markdown: string; notes: number }

export interface SecondBrainApi {
  status(): Promise<IpcResult<SbStatus>>
  /** Ouvre le sélecteur de dossier ; crée l'arborescence si besoin. null = annulé. */
  chooseRoot(): Promise<IpcResult<SbStatus | null>>
  revealRoot(): Promise<IpcResult<null>>
  sync(): Promise<IpcResult<SbStatus>>
  tree(): Promise<IpcResult<SbTreeNode[]>>
  read(path: string): Promise<IpcResult<SbNote>>
  create(input: SbCreateInput): Promise<IpcResult<SbNote>>
  update(path: string, content: string, expectedHash: string): Promise<IpcResult<SbNote>>
  setProps(path: string, props: Record<string, SbValue | null>, expectedHash: string): Promise<IpcResult<SbNote>>
  move(from: string, to: string): Promise<IpcResult<SbNote>>
  remove(path: string, expectedHash: string): Promise<IpcResult<null>>
  createFolder(path: string): Promise<IpcResult<null>>
  removeFolder(path: string): Promise<IpcResult<null>>
  search(query: string, options?: SbSearchOptions): Promise<IpcResult<SbSearchHit[]>>
  tags(): Promise<IpcResult<{ tag: string; count: number }[]>>
  /** Notes proposées pendant la saisie d'un lien [[…]]. */
  linkTargets(): Promise<IpcResult<{ path: string; title: string }[]>>
  resolve(target: string): Promise<IpcResult<string | null>>
  daily(date?: string): Promise<IpcResult<SbNote>>
  templates(): Promise<IpcResult<{ path: string; title: string }[]>>
  setFavorite(path: string, favorite: boolean): Promise<IpcResult<null>>
  history(path?: string | null, limit?: number): Promise<IpcResult<SbChange[]>>
  version(hash: string): Promise<IpcResult<string>>
  restoreVersion(path: string, hash: string): Promise<IpcResult<SbNote>>
  undo(changeId: string): Promise<IpcResult<null>>
  graph(): Promise<IpcResult<SbGraph>>
  projectNotes(projectId: string): Promise<IpcResult<SbNoteSummary[]>>
  /** Crée (si besoin) le dossier 01_Projets/<Projet> et sa note d'accueil ; renvoie le chemin de la note. */
  projectFolder(projectId: string): Promise<IpcResult<string>>
  summary(projectId: string): Promise<IpcResult<SbSummary>>
  /** Choisit des fichiers et les copie dans 07_Ressources ; renvoie les liens à insérer. */
  attach(): Promise<IpcResult<string[]>>
  openAttachment(path: string): Promise<IpcResult<null>>
  approvals(): Promise<IpcResult<SbApproval[]>>
  decide(id: string, approve: boolean): Promise<IpcResult<null>>
  claudeLog(limit?: number): Promise<IpcResult<SbClaudeAction[]>>
  mcpInfo(): Promise<IpcResult<SbMcpInfo>>
  backups(): Promise<IpcResult<SbBackup[]>>
  backupCreate(label?: string): Promise<IpcResult<SbBackup | null>>
  backupVerify(id: string): Promise<IpcResult<{ ok: boolean; problems: string[] }>>
  /** Copie complète d'une sauvegarde dans un NOUVEAU dossier choisi (le coffre actuel n'est pas touché). */
  backupRestoreTo(id: string): Promise<IpcResult<string | null>>
  /** Projets de l'application (lecture seule), pour les filtres. */
  projects(): Promise<IpcResult<{ id: string; name: string; category: string | null }[]>>
}

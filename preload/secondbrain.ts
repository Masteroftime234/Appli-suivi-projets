// Pont du Second Brain : seuls les canaux listés dans SB_IPC sont accessibles à l'interface.
import { SB_IPC, type SecondBrainApi } from '../shared/secondbrain'
import type { IpcResult } from '../shared/ipc'

type Invoke = <T>(channel: string, ...args: unknown[]) => Promise<IpcResult<T>>

export function secondBrainApi(invoke: Invoke): SecondBrainApi {
  return {
    status: () => invoke(SB_IPC.status),
    chooseRoot: () => invoke(SB_IPC.chooseRoot),
    revealRoot: () => invoke(SB_IPC.revealRoot),
    sync: () => invoke(SB_IPC.sync),
    tree: () => invoke(SB_IPC.tree),
    read: (path) => invoke(SB_IPC.read, path),
    create: (input) => invoke(SB_IPC.create, input),
    update: (path, content, expectedHash) => invoke(SB_IPC.update, path, content, expectedHash),
    setProps: (path, props, expectedHash) => invoke(SB_IPC.setProps, path, props, expectedHash),
    move: (from, to) => invoke(SB_IPC.move, from, to),
    remove: (path, expectedHash) => invoke(SB_IPC.remove, path, expectedHash),
    createFolder: (path) => invoke(SB_IPC.createFolder, path),
    removeFolder: (path) => invoke(SB_IPC.removeFolder, path),
    search: (query, options) => invoke(SB_IPC.search, query, options ?? {}),
    tags: () => invoke(SB_IPC.tags),
    linkTargets: () => invoke(SB_IPC.linkTargets),
    resolve: (target) => invoke(SB_IPC.resolve, target),
    daily: (date) => invoke(SB_IPC.daily, date ?? null),
    templates: () => invoke(SB_IPC.templates),
    setFavorite: (path, favorite) => invoke(SB_IPC.setFavorite, path, favorite),
    history: (path, limit) => invoke(SB_IPC.history, path ?? null, limit ?? 100),
    version: (hash) => invoke(SB_IPC.version, hash),
    restoreVersion: (path, hash) => invoke(SB_IPC.restoreVersion, path, hash),
    undo: (changeId) => invoke(SB_IPC.undo, changeId),
    graph: () => invoke(SB_IPC.graph),
    projectNotes: (projectId) => invoke(SB_IPC.projectNotes, projectId),
    projectFolder: (projectId) => invoke(SB_IPC.projectFolder, projectId),
    summary: (projectId) => invoke(SB_IPC.summary, projectId),
    attach: () => invoke(SB_IPC.attach),
    openAttachment: (path) => invoke(SB_IPC.openAttachment, path),
    approvals: () => invoke(SB_IPC.approvals),
    decide: (id, approve) => invoke(SB_IPC.decide, id, approve),
    claudeLog: (limit) => invoke(SB_IPC.claudeLog, limit ?? 100),
    mcpInfo: () => invoke(SB_IPC.mcpInfo),
    backups: () => invoke(SB_IPC.backups),
    backupCreate: (label) => invoke(SB_IPC.backupCreate, label ?? null),
    backupVerify: (id) => invoke(SB_IPC.backupVerify, id),
    backupRestoreTo: (id) => invoke(SB_IPC.backupRestoreTo, id),
    projects: () => invoke(SB_IPC.projects)
  }
}

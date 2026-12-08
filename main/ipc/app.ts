import { app } from 'electron'
import { IPC, type AppInfo, type PingResult } from '../../shared/ipc'
import { handle } from './handle'

export function registerAppHandlers(): void {
  handle<PingResult>(IPC.app.ping, () => ({ pong: true, at: new Date().toISOString() }))
  handle<AppInfo>(IPC.app.info, () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform
  }))
}

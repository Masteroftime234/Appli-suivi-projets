import { IPC } from '../../shared/ipc'
import { getStatus, rerunSelfTest } from '../db/client'
import { handle } from './handle'

export function registerDbHandlers(): void {
  handle(IPC.db.status, () => getStatus())
  handle(IPC.db.selfTest, () => rerunSelfTest())
}

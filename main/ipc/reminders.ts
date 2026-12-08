import { IPC } from '../../shared/ipc'
import { sendTestNotification } from '../reminders/scheduler'
import { handle } from './handle'

export function registerReminderHandlers(): void {
  handle<{ supported: boolean }>(IPC.reminders.test, () => ({ supported: sendTestNotification() }))
}

import { registerAiHandlers } from './ai'
import { registerAppHandlers } from './app'
import { registerCategoryHandlers } from './categories'
import { registerDbHandlers } from './db'
import { registerDocumentHandlers } from './documents'
import { registerEventHandlers } from './events'
import { registerFolderHandlers } from './folders'
import { registerProjectHandlers } from './projects'
import { registerReminderHandlers } from './reminders'
import { registerResumeHandlers } from './resume'
import { registerSessionHandlers } from './sessions'
import { registerSettingsHandlers } from './settings'
import { registerTaskHandlers } from './tasks'
import { registerStatsHandlers } from './stats'
import { registerBackupHandlers } from './backup'
import { registerSecondBrainHandlers } from './secondbrain'

export function registerIpc(): void {
  registerAppHandlers()
  registerDbHandlers()
  registerSettingsHandlers()
  registerProjectHandlers()
  registerCategoryHandlers()
  registerTaskHandlers()
  registerSessionHandlers()
  registerResumeHandlers()
  registerAiHandlers()
  registerDocumentHandlers()
  registerFolderHandlers()
  registerEventHandlers()
  registerReminderHandlers()
  registerStatsHandlers()
  registerBackupHandlers()
  registerSecondBrainHandlers()
}

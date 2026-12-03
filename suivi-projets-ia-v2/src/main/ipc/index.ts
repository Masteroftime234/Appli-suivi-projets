import { registerAppHandlers } from './app'
import { registerCategoryHandlers } from './categories'
import { registerDbHandlers } from './db'
import { registerProjectHandlers } from './projects'
import { registerSettingsHandlers } from './settings'

export function registerIpc(): void {
  registerAppHandlers()
  registerDbHandlers()
  registerSettingsHandlers()
  registerProjectHandlers()
  registerCategoryHandlers()
}

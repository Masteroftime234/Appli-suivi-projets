import { IPC } from '../../shared/ipc'
import { checkConversationUrl, type AiViewState } from '../../shared/sessions'
import {
  clearViewData, hideAllViews, navigateView, openServiceExternal, runCommand, showView, viewState
} from '../ai/views'
import { AppError } from '../errors'
import { handle } from './handle'
import { aiCommand, aiTool, text, viewBounds } from './validate'

export function registerAiHandlers(): void {
  handle<null>(IPC.ai.show, (tool, bounds) => { showView(aiTool(tool), viewBounds(bounds)); return null })
  handle<null>(IPC.ai.hide, () => { hideAllViews(); return null })
  handle<null>(IPC.ai.command, (tool, command) => { runCommand(aiTool(tool), aiCommand(command)); return null })
  handle<AiViewState>(IPC.ai.state, (tool) => viewState(aiTool(tool)))

  handle<null>(IPC.ai.navigate, (tool, url) => {
    const t = aiTool(tool)
    const check = checkConversationUrl(t, text(url, 'L’adresse', 2000))
    if (!check.ok) throw new AppError('VALIDATION', check.error)
    navigateView(t, check.url)
    return null
  })

  handle<null>(IPC.ai.clearData, async (tool) => { await clearViewData(aiTool(tool)); return null })

  handle<null>(IPC.ai.openExternal, (tool, url) => {
    const t = aiTool(tool)
    openServiceExternal(t, url === undefined || url === null ? null : text(url, 'L’adresse', 2000, true))
    return null
  })
}

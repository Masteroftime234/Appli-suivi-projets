import { AI_LABELS, type AiTool } from '../../../shared/sessions'

const COLOR: Record<AiTool, string> = { CLAUDE: '#c4623a', CHATGPT: '#10a37f' }

export default function ToolBadge({ tool }: { tool: AiTool }) {
  const c = COLOR[tool]
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-xs"
      style={{ color: c, backgroundColor: `${c}1a`, boxShadow: `inset 0 0 0 1px ${c}40` }}
    >
      {AI_LABELS[tool]}
    </span>
  )
}

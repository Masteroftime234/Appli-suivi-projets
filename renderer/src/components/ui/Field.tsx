import type { ReactNode } from 'react'

export default function Field({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-zinc-400">
        <span>{label}</span>
        {action}
      </div>
      {children}
    </div>
  )
}

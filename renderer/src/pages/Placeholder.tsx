import type { NavItem } from '../lib/nav'

export default function Placeholder({ item }: { item: NavItem }) {
  const Icon = item.icon
  return (
    <div>
      <h1 className="text-xl font-semibold">{item.label}</h1>
      <div className="mt-8 flex flex-col items-center rounded-lg border border-dashed border-zinc-800 py-20 text-center">
        <Icon size={28} className="text-zinc-600" />
        <p className="mt-4 text-sm text-zinc-300">Cette section n’est pas encore développée.</p>
        <p className="mt-1 text-xs text-zinc-500">Prévue à l’étape {item.step}.</p>
      </div>
    </div>
  )
}

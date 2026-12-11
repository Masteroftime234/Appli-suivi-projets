import { PALETTE } from '../lib/projectUi'

export default function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {PALETTE.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`Couleur ${c}`}
          onClick={() => onChange(c)}
          style={{ backgroundColor: c }}
          className={`h-6 w-6 rounded-full transition-transform hover:scale-110 ${
            value === c ? 'ring-2 ring-white ring-offset-2 ring-offset-zinc-900' : ''
          }`}
        />
      ))}
    </div>
  )
}

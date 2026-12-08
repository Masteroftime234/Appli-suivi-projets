import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { overlay } from '../../lib/overlay'

// Pile des fenêtres ouvertes : Échap ne ferme que celle du dessus.
const stack: object[] = []

interface Props { title: string; onClose: () => void; children: ReactNode; width?: string }

export default function Modal({ title, onClose, children, width = 'max-w-lg' }: Props) {
  const id = useRef({})
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const me = id.current
    stack.push(me)
    overlay.open()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && stack[stack.length - 1] === me) closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      stack.splice(stack.indexOf(me), 1)
      overlay.close()
    }
  }, [])

  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`flex max-h-[90vh] w-full ${width} flex-col rounded-xl border border-zinc-800 bg-zinc-900 shadow-2xl`}>
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Fermer" className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200">
            <X size={16} />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  )
}

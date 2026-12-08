import { useEffect, useRef } from 'react'
import type { AiTool } from '../../../shared/sessions'
import { useOverlayCount } from '../lib/overlay'

interface Props { tool: AiTool; active: boolean }

// Réserve une zone dans la page ; le processus principal y place la vue native du service (session isolée).
export default function AiEmbeddedView({ tool, active }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const overlays = useOverlayCount()
  const visible = active && overlays === 0

  useEffect(() => {
    const el = ref.current
    if (!visible || !el || !window.api) {
      void window.api?.ai.hide()
      return
    }
    const sync = (): void => {
      const r = el.getBoundingClientRect()
      void window.api?.ai.show(tool, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) })
    }
    sync()
    const settle = window.setTimeout(sync, 350) // après l'animation d'apparition de la page
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    window.addEventListener('resize', sync)
    return () => {
      window.clearTimeout(settle)
      observer.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [visible, tool])

  // En quittant la page, la vue native est masquée.
  useEffect(() => () => { void window.api?.ai.hide() }, [])

  return (
    <div ref={ref} className="absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-zinc-500">
      Chargement de l’espace… Si cette zone reste vide ou si le site refuse de s’afficher ici, utilise « Navigateur externe ».
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2 } from 'lucide-react'
import type { SbGraph, SbGraphNode } from '../../../../shared/secondbrain'
import { noteName } from '../../lib/sbApi'

// Graphe des notes dessiné sur un canvas, avec une simulation de forces maison (aucune dépendance).
// Glisser un nœud le déplace ; glisser le fond déplace la vue ; molette = zoom ; clic = ouvrir la note.

interface Props {
  graph: SbGraph
  /** Note mise en avant (graphe local). */
  focus: string | null
  onOpen: (path: string) => void
  /** Couleur d'un nœud. */
  colorOf: (n: SbGraphNode) => string
  highlightImportant: boolean
}

interface P { n: SbGraphNode; x: number; y: number; vx: number; vy: number; r: number; fixed: boolean }

const css = (name: string, fallback: string): string => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v ? `rgb(${v.split(' ').join(',')})` : fallback
}

export default function SbGraphView({ graph, focus, onOpen, colorOf, highlightImportant }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const view = useRef({ x: 0, y: 0, k: 1 })
  const pts = useRef<P[]>([])
  const alpha = useRef(1)
  const hover = useRef<P | null>(null)
  const [hoverTitle, setHoverTitle] = useState<{ title: string; x: number; y: number } | null>(null)

  const edges = useMemo(() => graph.edges, [graph])

  // (Re)création des positions quand le graphe change ; les nœuds déjà placés gardent leur place.
  useEffect(() => {
    const old = new Map(pts.current.map((p) => [p.n.id, p]))
    const count = graph.nodes.length
    pts.current = graph.nodes.map((n, i) => {
      const o = old.get(n.id)
      const angle = (i / Math.max(count, 1)) * Math.PI * 2
      const radius = 40 + Math.sqrt(count) * 25 * Math.random()
      const important = highlightImportant && (n.importance === 'critique' || n.type === 'décision')
      return {
        n, x: o?.x ?? Math.cos(angle) * radius, y: o?.y ?? Math.sin(angle) * radius, vx: 0, vy: 0,
        r: 4 + Math.min(Math.sqrt(n.degree) * 2.2, 14) + (important ? 2 : 0) + (n.id === focus ? 3 : 0), fixed: false
      }
    })
    alpha.current = 1
  }, [graph, focus, highlightImportant])

  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    let raf = 0
    const index = (): Map<string, P> => new Map(pts.current.map((p) => [p.n.id, p]))

    const tick = (): void => {
      const ps = pts.current
      const a = alpha.current
      if (a > 0.005) {
        const byId = index()
        // Répulsion (approximation par grille pour rester fluide avec beaucoup de notes).
        const cell = 120
        const grid = new Map<string, P[]>()
        for (const p of ps) {
          const k = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`
          const arr = grid.get(k)
          if (arr) arr.push(p)
          else grid.set(k, [p])
        }
        for (const p of ps) {
          const gx = Math.floor(p.x / cell)
          const gy = Math.floor(p.y / cell)
          for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            for (const q of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
              if (q === p) continue
              let ex = p.x - q.x
              let ey = p.y - q.y
              let d2 = ex * ex + ey * ey
              if (d2 < 0.01) { ex = Math.random() - 0.5; ey = Math.random() - 0.5; d2 = 0.25 }
              const f = (900 / d2) * a
              p.vx += ex * f * 0.05
              p.vy += ey * f * 0.05
            }
          }
        }
        // Ressorts sur les liens.
        for (const e of edges) {
          const s = byId.get(e.source)
          const t = byId.get(e.target)
          if (!s || !t) continue
          const dx = t.x - s.x
          const dy = t.y - s.y
          const d = Math.sqrt(dx * dx + dy * dy) || 1
          const f = ((d - 70) / d) * 0.04 * a
          s.vx += dx * f; s.vy += dy * f
          t.vx -= dx * f; t.vy -= dy * f
        }
        for (const p of ps) {
          // Gravité vers le centre : les îlots ne s'éloignent pas indéfiniment.
          p.vx -= p.x * 0.004 * a
          p.vy -= p.y * 0.004 * a
          if (!p.fixed) { p.x += p.vx; p.y += p.vy }
          p.vx *= 0.6
          p.vy *= 0.6
        }
        alpha.current *= 0.985
      }
      draw()
      raf = requestAnimationFrame(tick)
    }

    const draw = (): void => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr }
      const v = view.current
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.translate(w / 2 + v.x, h / 2 + v.y)
      ctx.scale(v.k, v.k)
      const byId = index()
      const hov = hover.current
      const near = new Set<string>()
      if (hov) for (const e of edges) { if (e.source === hov.n.id) near.add(e.target); if (e.target === hov.n.id) near.add(e.source) }
      const line = css('--zinc-700', '#3f3f46')
      const accent = css('--accent-500', '#6366f1')
      ctx.lineWidth = 1 / v.k
      for (const e of edges) {
        const s = byId.get(e.source)
        const t = byId.get(e.target)
        if (!s || !t) continue
        const lit = hov && (s === hov || t === hov)
        ctx.strokeStyle = lit ? accent : line
        ctx.globalAlpha = hov && !lit ? 0.25 : 0.9
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(t.x, t.y); ctx.stroke()
      }
      const label = css('--zinc-300', '#d4d4d8')
      for (const p of pts.current) {
        const dim = hov && p !== hov && !near.has(p.n.id)
        ctx.globalAlpha = dim ? 0.3 : 1
        ctx.fillStyle = colorOf(p.n)
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill()
        if (highlightImportant && p.n.importance === 'critique') { ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2 / v.k; ctx.stroke(); ctx.lineWidth = 1 / v.k }
        if (p.n.id === focus) { ctx.strokeStyle = accent; ctx.lineWidth = 3 / v.k; ctx.stroke(); ctx.lineWidth = 1 / v.k }
        if (v.k > 0.8 || p === hov || p.n.id === focus || p.r > 10) {
          ctx.fillStyle = label
          ctx.font = `${11 / Math.max(v.k, 0.6)}px Inter, system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.fillText(p.n.title.length > 32 ? p.n.title.slice(0, 30) + '…' : p.n.title, p.x, p.y + p.r + 12 / v.k)
        }
      }
      ctx.globalAlpha = 1
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [edges, colorOf, focus, highlightImportant])

  // Souris : glisser un nœud, déplacer la vue, zoomer, cliquer.
  useEffect(() => {
    const canvas = canvasRef.current!
    const toWorld = (e: MouseEvent): { x: number; y: number } => {
      const r = canvas.getBoundingClientRect()
      const v = view.current
      return { x: (e.clientX - r.left - r.width / 2 - v.x) / v.k, y: (e.clientY - r.top - r.height / 2 - v.y) / v.k }
    }
    const hit = (e: MouseEvent): P | null => {
      const w = toWorld(e)
      let best: P | null = null
      let bestD = Infinity
      for (const p of pts.current) {
        const d = Math.hypot(p.x - w.x, p.y - w.y)
        if (d < p.r + 4 / view.current.k && d < bestD) { best = p; bestD = d }
      }
      return best
    }
    let drag: { p: P | null; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null
    const down = (e: MouseEvent): void => {
      const p = hit(e)
      drag = { p, sx: e.clientX, sy: e.clientY, vx: view.current.x, vy: view.current.y, moved: false }
      if (p) p.fixed = true
    }
    const move = (e: MouseEvent): void => {
      if (drag) {
        if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3) drag.moved = true
        if (drag.p) { const w = toWorld(e); drag.p.x = w.x; drag.p.y = w.y; alpha.current = Math.max(alpha.current, 0.3) }
        else { view.current.x = drag.vx + e.clientX - drag.sx; view.current.y = drag.vy + e.clientY - drag.sy }
        return
      }
      const p = hit(e)
      hover.current = p
      canvas.style.cursor = p ? 'pointer' : 'grab'
      const r = canvas.getBoundingClientRect()
      setHoverTitle(p ? { title: `${p.n.title}\n${p.n.id}`, x: e.clientX - r.left, y: e.clientY - r.top } : null)
    }
    const up = (): void => {
      if (drag?.p) { drag.p.fixed = false; if (!drag.moved) onOpen(drag.p.n.id) }
      drag = null
    }
    const wheel = (e: WheelEvent): void => {
      e.preventDefault()
      const v = view.current
      const r = canvas.getBoundingClientRect()
      const mx = e.clientX - r.left - r.width / 2
      const my = e.clientY - r.top - r.height / 2
      const k = Math.min(Math.max(v.k * Math.exp(-e.deltaY * 0.0015), 0.15), 5)
      v.x = mx - ((mx - v.x) * k) / v.k
      v.y = my - ((my - v.y) * k) / v.k
      v.k = k
    }
    canvas.addEventListener('mousedown', down)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => {
      canvas.removeEventListener('mousedown', down)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      canvas.removeEventListener('wheel', wheel)
    }
  }, [onOpen])

  const fit = (): void => {
    const ps = pts.current
    const el = wrapRef.current
    if (!ps.length || !el) return
    const xs = ps.map((p) => p.x)
    const ys = ps.map((p) => p.y)
    const w = Math.max(...xs) - Math.min(...xs) + 80
    const h = Math.max(...ys) - Math.min(...ys) + 80
    const k = Math.min(el.clientWidth / w, el.clientHeight / h, 2)
    view.current = { k, x: -((Math.max(...xs) + Math.min(...xs)) / 2) * k, y: -((Math.max(...ys) + Math.min(...ys)) / 2) * k }
  }

  return (
    <div ref={wrapRef} className="relative h-full min-h-[400px] w-full overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/60">
      <canvas ref={canvasRef} className="h-full w-full" aria-label="Graphe des notes : cliquer sur un nœud ouvre la note" role="img" />
      <button onClick={fit} className="absolute right-2 top-2 rounded-md border border-zinc-800 bg-zinc-900/80 p-1.5 text-zinc-400 hover:text-zinc-100" title="Tout afficher" aria-label="Tout afficher"><Maximize2 size={14} /></button>
      {hoverTitle && (
        <div className="pointer-events-none absolute z-10 whitespace-pre rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 shadow" style={{ left: hoverTitle.x + 12, top: hoverTitle.y + 12 }}>
          {hoverTitle.title}
        </div>
      )}
      {graph.nodes.length === 0 && <p className="absolute inset-0 flex items-center justify-center text-sm text-zinc-500">Aucune note à afficher avec ces filtres.</p>}
      <span className="sr-only">{graph.nodes.map((n) => noteName(n.id)).join(', ')}</span>
    </div>
  )
}

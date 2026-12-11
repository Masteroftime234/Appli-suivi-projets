import { useLayoutEffect, useRef, useState } from 'react'
import { Table2, BarChart3 } from 'lucide-react'

export interface Series { name: string; color: string; values: number[] }

interface Props {
  labels: string[]
  series: Series[]
  kind: 'bars' | 'line'
  height?: number
  /** Texte décrivant le graphique pour les lecteurs d'écran. */
  ariaLabel: string
  /** Unité affichée dans l'infobulle (ex. « tâche(s) »). */
  unit?: string
}

/** Échelle « ronde » : 1, 2, 5, 10, 20, 50… pour que les graduations soient lisibles. */
function niceMax(v: number): number {
  if (v <= 4) return Math.max(1, Math.ceil(v))
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p
  return 10 * p
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(600)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/**
 * Graphique temporel simple en SVG : barres (une ou deux séries côte à côte) ou courbe.
 * Survol : bande + infobulle avec les valeurs exactes. Bouton « tableau » : mêmes données sous forme de tableau.
 */
export default function TimeChart({ labels, series, kind, height = 180, ariaLabel, unit = '' }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const n = labels.length
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)))
  const pad = { l: 30, r: 8, t: 10, b: 22 }
  const w = Math.max(200, width)
  const plotW = w - pad.l - pad.r
  const plotH = height - pad.t - pad.b
  const step = n > 0 ? plotW / n : plotW
  const y = (v: number): number => pad.t + plotH - (v / max) * plotH
  const ticks = max <= 4 ? Array.from({ length: max + 1 }, (_, i) => i) : [0, max / 2, max]
  // On n'affiche qu'une partie des étiquettes de l'axe horizontal pour éviter qu'elles se chevauchent.
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 56))))
  const empty = series.every((s) => s.values.every((v) => v === 0))

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        {series.length > 1 ? (
          <div className="flex flex-wrap gap-3 text-xs text-zinc-400">
            {series.map((s) => (
              <span key={s.name} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />{s.name}</span>
            ))}
          </div>
        ) : <span />}
        <button onClick={() => setTable((v) => !v)} className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          title={table ? 'Voir le graphique' : 'Voir les données en tableau'} aria-label={table ? 'Voir le graphique' : 'Voir les données en tableau'}>
          {table ? <BarChart3 size={14} /> : <Table2 size={14} />}
        </button>
      </div>
      {table ? (
        <div className="max-h-[220px] overflow-y-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-zinc-500"><th className="py-1 font-medium">Période</th>{series.map((s) => <th key={s.name} className="py-1 text-right font-medium">{s.name}</th>)}</tr></thead>
            <tbody>
              {labels.map((l, i) => (
                <tr key={i} className="border-t border-zinc-800/70"><td className="py-1 text-zinc-400">{l}</td>{series.map((s) => <td key={s.name} className="py-1 text-right tabular-nums text-zinc-200">{s.values[i]}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
          <svg width={w} height={height} role="img" aria-label={ariaLabel} className="block">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} style={{ stroke: 'rgb(var(--zinc-800))' }} strokeWidth={1} />
                <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize={10} style={{ fill: 'rgb(var(--zinc-500))' }}>{Number.isInteger(t) ? t : t.toFixed(1)}</text>
              </g>
            ))}
            {hover !== null && <rect x={pad.l + hover * step} y={pad.t} width={step} height={plotH} style={{ fill: 'rgb(var(--zinc-800))' }} opacity={0.5} />}
            {kind === 'bars' && series.map((s, si) => {
              const gap = Math.min(4, step * 0.2)
              const bw = Math.max(1, (step - gap * 2 - (series.length - 1) * 2) / series.length)
              return s.values.map((v, i) => {
                if (v === 0) return null
                const x = pad.l + i * step + gap + si * (bw + 2)
                const h = Math.max(1, (v / max) * plotH)
                const r = Math.min(4, bw / 2, h)
                // Coins arrondis uniquement en haut ; la base reste posée sur l'axe.
                const top = pad.t + plotH - h
                const d = `M${x},${pad.t + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${pad.t + plotH} Z`
                return <path key={`${si}-${i}`} d={d} style={{ fill: s.color }} />
              })
            })}
            {kind === 'line' && series.map((s) => {
              const pts = s.values.map((v, i) => `${pad.l + i * step + step / 2},${y(v)}`)
              if (pts.length === 0) return null
              const area = `M${pad.l + step / 2},${y(0)} L${pts.join(' L')} L${pad.l + (n - 1) * step + step / 2},${y(0)} Z`
              return (
                <g key={s.name}>
                  <path d={area} style={{ fill: s.color }} opacity={0.12} />
                  <polyline points={pts.join(' ')} style={{ fill: 'none', stroke: s.color }} strokeWidth={2} strokeLinejoin="round" />
                  {hover !== null && <circle cx={pad.l + hover * step + step / 2} cy={y(s.values[hover])} r={4} style={{ fill: s.color, stroke: 'rgb(var(--zinc-900))' }} strokeWidth={2} />}
                </g>
              )
            })}
            {labels.map((l, i) => (i % every === 0 || i === n - 1) && (i === n - 1 || n - 1 - i >= every) ? (
              <text key={i} x={pad.l + i * step + step / 2} y={height - 6} textAnchor="middle" fontSize={10} style={{ fill: 'rgb(var(--zinc-500))' }}>{l}</text>
            ) : null)}
            {/* Zones de survol plus larges que les barres */}
            {labels.map((_, i) => (
              <rect key={`h${i}`} x={pad.l + i * step} y={pad.t} width={step} height={plotH + pad.b} fill="transparent" onMouseEnter={() => setHover(i)} />
            ))}
          </svg>
          {empty && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-zinc-500">Aucune donnée sur cette période.</p>}
          {hover !== null && (
            <div className="pointer-events-none absolute top-0 z-10 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs shadow-lg"
              style={{ left: Math.min(w - 150, Math.max(0, pad.l + hover * step + step / 2 - 60)) }}>
              <div className="mb-0.5 text-zinc-400">{labels[hover]}</div>
              {series.map((s) => (
                <div key={s.name} className="flex items-center gap-1.5 text-zinc-100">
                  <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                  {series.length > 1 && <span className="text-zinc-400">{s.name} :</span>}
                  <span className="tabular-nums">{s.values[hover]}</span>{unit && <span className="text-zinc-400">{unit}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

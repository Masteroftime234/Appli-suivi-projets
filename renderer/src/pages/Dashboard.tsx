import type { Navigate } from '../App'
import StatsView from '../components/stats/StatsView'

export default function Dashboard({ onNavigate }: { onNavigate: Navigate }) {
  return (
    <div>
      <h1 className="text-xl font-semibold">Tableau de bord</h1>
      <p className="mb-5 mt-1 text-sm text-zinc-500">Vue d’ensemble de tes projets, calculée à partir de tes données réelles.</p>
      <StatsView onNavigate={onNavigate} />
    </div>
  )
}

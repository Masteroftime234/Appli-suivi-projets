import type { Navigate } from '../App'
import StatsView from '../components/stats/StatsView'

export default function StatsPage({ onNavigate }: { onNavigate: Navigate }) {
  return (
    <div>
      <h1 className="text-xl font-semibold">Statistiques</h1>
      <p className="mb-5 mt-1 text-sm text-zinc-500">Tous les chiffres sont recalculés dans ta base locale à chaque affichage. Survole un graphique pour voir les valeurs exactes, ou passe en vue tableau.</p>
      <StatsView onNavigate={onNavigate} full />
    </div>
  )
}

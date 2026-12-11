import { IPC } from '../../shared/ipc'
import type { StatsResult } from '../../shared/stats'
import type { SearchResults } from '../../shared/search'
import { computeStats } from '../core/stats'
import { searchAll } from '../core/search'
import { getPrisma } from '../db/client'
import { handle } from './handle'
import { globalSearchQuery, searchFilter, statsPeriod } from './validate'

export function registerStatsHandlers(): void {
  handle<StatsResult>(IPC.stats.get, (period) => computeStats(getPrisma(), statsPeriod(period)))
  // Recherche 100 % locale : l'index est construit depuis la base SQLite de l'ordinateur.
  handle<SearchResults>(IPC.search.query, (query, filter) => searchAll(getPrisma(), globalSearchQuery(query), searchFilter(filter)))
}

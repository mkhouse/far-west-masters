import { getSeason } from '@/lib/public-results'
import { SeasonView } from './season-view'

export default async function ResultsHome() {
  const season = await getSeason(null)
  if (!season) return <p className="text-neutral-600">No season is under way yet.</p>
  return <SeasonView season={season} />
}

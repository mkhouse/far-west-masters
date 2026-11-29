import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getSeason } from '@/lib/public-results'
import { SeasonView } from '../season-view'

type Props = { params: Promise<{ season: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `${(await params).season} results` }
}

export default async function SeasonPage({ params }: Props) {
  const season = await getSeason((await params).season)
  if (!season) notFound()
  return <SeasonView season={season} />
}

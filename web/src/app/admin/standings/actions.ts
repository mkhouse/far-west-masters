'use server'

import { revalidatePath } from 'next/cache'
import { requireAppUser } from '@/lib/auth'
import { recalculateStandings, type RecalcResult } from '@/lib/standings'

/** The button on /admin/standings — after a cancellation or a correction. */
export async function recalculate(
  _prev: RecalcResult | null,
  formData: FormData
): Promise<RecalcResult> {
  await requireAppUser()
  const seasonId = String(formData.get('season_id') ?? '')
  if (!seasonId) return { ok: false, error: 'No season.' }
  try {
    const result = await recalculateStandings(seasonId)
    revalidatePath('/admin/standings')
    return result
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

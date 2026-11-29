// The public's Supabase client.
//
// Publishable key and NO session: the database sees the `anon` role, which may
// read only the columns granted in migration 0037. Everything the public results
// pages show comes through here. Never import the admin client into those pages:
// this is what makes a mistake in one of them unable to expose a member's details.
import 'server-only'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let cached: SupabaseClient | null = null

export function supabasePublic(): SupabaseClient {
  if (cached) return cached
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error('Supabase is not configured.')
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return cached
}

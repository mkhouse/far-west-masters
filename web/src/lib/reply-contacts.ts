import 'server-only'

/**
 * Who a message's replies may be forwarded to: officers with a phone number.
 *
 * One rule, for the list Compose offers and for the send that checks it. A forwarded reply
 * carries a member's name and number, so the send must not take anybody else.
 */

import { supabaseAdmin } from './supabase/admin'

export interface ReplyContact {
  id: string
  name: string
  phone: string
}

const contacts = () =>
  supabaseAdmin()
    .from('people')
    .select('id, first_name, last_name, phone')
    .eq('status', 'officer')
    .not('phone', 'is', null)

export async function replyContacts(): Promise<ReplyContact[]> {
  const { data } = await contacts().order('last_name')
  return (data ?? []).map((o) => ({
    id: o.id as string,
    name: `${o.first_name} ${o.last_name}`,
    phone: o.phone as string,
  }))
}

/** Their number, or null when replies may not go to them. */
export async function replyContactPhone(id: string): Promise<string | null> {
  const { data } = await contacts().eq('id', id).maybeSingle()
  return (data?.phone as string | null) ?? null
}

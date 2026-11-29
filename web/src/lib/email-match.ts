/**
 * Looking a person up by email, when the address was typed by a stranger.
 *
 * The column's case is not consistent, so the lookup has to be `ilike` — and `ilike`
 * is a PATTERN match. Given `%@%` it matches whoever comes first, which on the
 * opt-in form meant a submission could offer itself as any member at all.
 *
 * Escaping is not enough by itself: PostgREST also reads `*` as a wildcard and has
 * no escape for it. So the escape narrows the query and `sameEmail` decides.
 */

/** Make `%`, `_` and `\` literal in a LIKE pattern. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** The same address, ignoring case and surrounding space. Blank matches nothing. */
export function sameEmail(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const left = (a ?? '').trim().toLowerCase()
  return left !== '' && left === (b ?? '').trim().toLowerCase()
}

/** The first row whose email is exactly this one. */
export function exactEmail<T extends { email: string | null }>(
  rows: T[] | null | undefined,
  email: string
): T | null {
  return rows?.find((r) => sameEmail(r.email, email)) ?? null
}

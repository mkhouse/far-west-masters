/**
 * Every row of a query, not the first thousand.
 *
 * Supabase caps a response (1,000 rows by default) and does NOT say so: the rest
 * are simply missing, with no error. A season of official and preliminary results
 * passes that, so anything reading a season must come through here.
 *
 * Advances by what came back rather than by what was asked for, and stops only at
 * an empty page, so it is right whatever the project's cap is. The query MUST be
 * ordered by something unique, or a row can fall between two pages.
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{
    data: unknown
    error: { message: string } | null
  }>,
  size = 1000
): Promise<T[]> {
  const out: T[] = []
  for (;;) {
    const { data, error } = await page(out.length, out.length + size - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    if (rows.length === 0) return out
    out.push(...rows)
  }
}

import { describe, expect, it } from 'vitest'
import { fetchAll } from './fetch-all'

/** A server holding `total` rows that never returns more than `cap` at once. */
const server = (total: number, cap: number) => (from: number, to: number) =>
  Promise.resolve({
    data: Array.from({ length: Math.max(0, Math.min(to + 1, from + cap, total) - from) }, (_, i) => from + i),
    error: null,
  })

describe('fetchAll', () => {
  it.each([0, 1, 999, 1000, 1001, 2500])('returns all %i rows past a 1,000-row cap', async (n) => {
    const rows = await fetchAll<number>(server(n, 1000))
    expect(rows).toEqual(Array.from({ length: n }, (_, i) => i))
  })

  it('is right when the server’s cap is smaller than the page asked for', async () => {
    expect(await fetchAll<number>(server(1234, 500))).toHaveLength(1234)
  })

  it('throws rather than returning part of the rows', async () => {
    await expect(
      fetchAll(() => Promise.resolve({ data: null, error: { message: 'nope' } }))
    ).rejects.toThrow('nope')
  })
})

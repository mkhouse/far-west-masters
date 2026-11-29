/**
 * A path on this site, or the fallback.
 *
 * "Starts with /" is not enough. Browsers read `//host` and `/\host` as another
 * site, and drop tabs and newlines before deciding — so `/<tab>/host` is one too.
 */
export function safePath(value: string | null | undefined, fallback: string): string {
  const v = String(value ?? '')
  // A printable path only: no control characters, spaces or backslashes anywhere.
  return /^\/(?!\/)[^\\\s\x00-\x1f\x7f]*$/.test(v) ? v : fallback
}

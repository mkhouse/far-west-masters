/**
 * How long an invitation lasts. Pure.
 *
 * The database enforces the same 7 days (migration 0038). Change one, change both.
 */
export const INVITE_DAYS = 7

const DAY = 86_400_000

/** Too old to claim. A date that cannot be read counts as too old. */
export function inviteExpired(createdAt: string, now: Date = new Date()): boolean {
  return !(now.getTime() - new Date(createdAt).getTime() < INVITE_DAYS * DAY)
}

/** 'today', 'yesterday', '3 days ago' — whole days elapsed. */
export function inviteAge(createdAt: string, now: Date = new Date()): string {
  const days = Math.floor((now.getTime() - new Date(createdAt).getTime()) / DAY)
  if (days <= 0) return 'today'
  return days === 1 ? 'yesterday' : `${days} days ago`
}

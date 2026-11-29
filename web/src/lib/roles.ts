/** The roles, least access first. Pure. Grants are in app_users (migrations 0038, 0039). */

export const ROLES = ['race_day', 'processor', 'admin'] as const
export type AppRole = (typeof ROLES)[number]

export const ROLE_LABEL: Record<AppRole, string> = {
  admin: 'Admin',
  processor: 'Processor',
  race_day: 'Race day messaging',
}

/** Is this role at least that one? */
export function atLeast(role: AppRole, needed: AppRole): boolean {
  // A role this code does not know is at -1, so it is at least nothing.
  return ROLES.indexOf(role) >= ROLES.indexOf(needed)
}

/** Exactly one of the roles, or null. Never a default: a typo must not grant anything. */
export function readRole(value: unknown): AppRole | null {
  return ROLES.find((r) => r === value) ?? null
}

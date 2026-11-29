/**
 * An admin looking at the app as a processor. Pure.
 *
 * It can only take access away: the cookie is read for admins alone, and the one thing
 * it can say is "processor". Setting it by hand gains nobody anything.
 */
import type { AppRole } from './auth'

export const VIEW_AS_COOKIE = 'fwm-view-as'
/** An hour, so a forgotten preview ends by itself. */
export const VIEW_AS_SECONDS = 3600

export function viewedRole(real: AppRole, cookie: string | undefined): AppRole {
  return real === 'admin' && cookie === 'processor' ? 'processor' : real
}

/** Said wherever a text would otherwise go out. */
export const NO_TEXTS_WHILE_VIEWING =
  'Nothing was sent: you are viewing as a processor. Exit that first.'

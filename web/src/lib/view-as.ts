/**
 * An admin looking at the app as another role. Pure.
 *
 * It can only take access away: the cookie is read for admins alone, and it can only name
 * a lesser role. Setting it by hand gains nobody anything.
 */
import { readRole, type AppRole } from './roles'

export const VIEW_AS_COOKIE = 'fwm-view-as'
/** An hour, so a forgotten preview ends by itself. */
export const VIEW_AS_SECONDS = 3600

export function viewedRole(real: AppRole, cookie: string | undefined): AppRole {
  return (real === 'admin' && readRole(cookie)) || real
}

/** Said wherever a text would otherwise go out. */
export const NO_TEXTS_WHILE_VIEWING =
  'Nothing was sent: you are viewing as another role. Exit that first.'

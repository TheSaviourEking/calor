import { cookies } from 'next/headers'

import { AGE_COOKIE } from './constants'

export { AGE_COOKIE, AGE_COOKIE_MAX_AGE } from './constants'

/** "Confirmed" means the cookie exists with a non-empty value (the old gate wrote `true`). */
export function isAdultCookieValue(value: string | undefined): boolean {
  return typeof value === 'string' && value.length > 0
}

/**
 * The only server-side reader of the age cookie. Call from route handlers only:
 * reading cookies in a Server Component would make every page dynamic.
 */
export async function hasAdultConfirmation(): Promise<boolean> {
  return isAdultCookieValue((await cookies()).get(AGE_COOKIE)?.value)
}

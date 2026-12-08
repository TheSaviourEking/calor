import { cookies } from 'next/headers'

export const AGE_COOKIE = 'calor_age_verified'
export const AGE_COOKIE_MAX_AGE = 31536000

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

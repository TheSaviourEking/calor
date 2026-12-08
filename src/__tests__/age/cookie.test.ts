import { describe, it, expect } from 'vitest'
import { AGE_COOKIE, AGE_COOKIE_MAX_AGE, isAdultCookieValue } from '@/lib/age/cookie'

describe('age cookie', () => {
  it('keeps the legacy name and one year lifetime', () => {
    expect(AGE_COOKIE).toBe('calor_age_verified')
    expect(AGE_COOKIE_MAX_AGE).toBe(31536000)
  })
  it('accepts any non-empty value, including the old "true"', () => {
    expect(isAdultCookieValue('1')).toBe(true)
    expect(isAdultCookieValue('true')).toBe(true)
  })
  it('rejects empty and missing', () => {
    expect(isAdultCookieValue('')).toBe(false)
    expect(isAdultCookieValue(undefined)).toBe(false)
  })
})

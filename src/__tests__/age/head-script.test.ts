import { describe, it, expect, beforeEach } from 'vitest'
import { AGE_HEAD_SCRIPT } from '@/lib/age/head-script'

function run(cookie: string): boolean {
  document.documentElement.removeAttribute('data-adult')
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0].trim()
    if (name) document.cookie = `${name}=; max-age=0; path=/`
  })
  if (cookie) document.cookie = cookie
  new Function(AGE_HEAD_SCRIPT)()
  return document.documentElement.hasAttribute('data-adult')
}

describe('AGE_HEAD_SCRIPT', () => {
  beforeEach(() => document.documentElement.removeAttribute('data-adult'))

  it('sets data-adult for value 1', () => expect(run('calor_age_verified=1; path=/')).toBe(true))
  it('sets data-adult for the old value true', () => expect(run('calor_age_verified=true; path=/')).toBe(true))
  it('does not set it for an empty value', () => expect(run('calor_age_verified=; path=/')).toBe(false))
  it('does not set it with no cookie', () => expect(run('')).toBe(false))
  it('does not set it for a cookie whose name merely ends with the name', () =>
    expect(run('xcalor_age_verified=1; path=/')).toBe(false))
  it('has no script tags in the constant', () => expect(AGE_HEAD_SCRIPT).not.toContain('<script'))
})

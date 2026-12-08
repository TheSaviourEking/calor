import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/components/layout/SearchModal', () => ({ default: () => null }))

import Navigation from '@/components/layout/Navigation'

afterEach(cleanup)

function toggle(): HTMLElement {
  return screen.getByRole('button', { name: 'Menu' })
}

async function openMenu() {
  const user = userEvent.setup()
  render(<Navigation />)
  await user.click(toggle())
  const dialog = screen.getByRole('dialog', { name: 'Menu' })
  return { user, dialog }
}

function focusablesIn(el: HTMLElement): HTMLElement[] {
  return Array.from(el.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'))
}

describe('mobile menu is an accessible dialog', () => {
  it('the toggle says it is collapsed and names the panel it controls', () => {
    render(<Navigation />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(toggle().getAttribute('aria-controls')).toMatch(/.+/)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens as a named modal dialog the toggle points at', async () => {
    const { dialog } = await openMenu()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(dialog.id).toBe(toggle().getAttribute('aria-controls'))
  })

  it('moves focus into the panel on open', async () => {
    const { dialog } = await openMenu()
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
  })

  it('keeps focus inside while open, in both directions', async () => {
    const { user, dialog } = await openMenu()
    const items = focusablesIn(dialog)
    expect(items.length).toBeGreaterThan(1)
    const first = items[0]
    const last = items[items.length - 1]

    last.focus()
    await user.tab()
    expect(document.activeElement).toBe(first)

    first.focus()
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(last)

    // Walking forward through every item never leaves the panel
    for (let i = 0; i < items.length + 2; i++) {
      await user.tab()
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    }
  })

  it('Escape closes it and returns focus to the toggle', async () => {
    const { user } = await openMenu()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(toggle())
  })

  it('the close button closes it and returns focus to the toggle', async () => {
    const { user } = await openMenu()
    await user.click(screen.getByRole('button', { name: 'Close menu' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(toggle())
  })

  it('does not take focus on first render', () => {
    render(<Navigation />)
    expect(document.activeElement).toBe(document.body)
  })
})

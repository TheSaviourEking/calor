// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// The bottom-fixed elements sit above the age line by adding --age-line-offset (0 once
// answered). Guard the class strings so a restyle cannot drop the lift and hide them under it.

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const count = (text: string, needle: string) => text.split(needle).length - 1

describe('bottom-fixed elements lift above the age line', () => {
  it('the comparison bar sits on the line', () => {
    const src = read('src/components/comparison/ComparisonContext.tsx')
    expect(count(src, 'fixed bottom-[var(--age-line-offset)]')).toBe(1)
  })

  it('the chatbot button and panel sit 1.5rem above the line', () => {
    const src = read('src/components/chatbot/ChatbotWidget.tsx')
    expect(count(src, 'fixed bottom-[calc(1.5rem+var(--age-line-offset))]')).toBe(2)
  })

  it('the minimised support chat sits 1.5rem above the line', () => {
    const src = read('src/app/support/SupportChatClient.tsx')
    expect(count(src, 'fixed bottom-[calc(1.5rem+var(--age-line-offset))]')).toBe(1)
  })

  it('none of them keeps an unlifted bottom offset', () => {
    for (const file of [
      'src/components/comparison/ComparisonContext.tsx',
      'src/components/chatbot/ChatbotWidget.tsx',
      'src/app/support/SupportChatClient.tsx',
    ]) {
      expect(read(file), file).not.toMatch(/\bfixed\b[^"]*\bbottom-(0|6)\b/)
    }
  })

  it('the offset is defined, and drops to 0 once answered', () => {
    const css = read('src/app/globals.css')
    expect(css).toMatch(/--age-line-offset:\s*var\(--age-line-height\)/)
    expect(css).toMatch(/html\[data-adult\]\s*\{\s*--age-line-offset:\s*0px;/)
  })
})

describe('focus handed to <main> after the answer', () => {
  it('shows no focus ring on main when it was focused from script', () => {
    const css = read('src/app/globals.css')
    expect(css).toMatch(/main\[tabindex="-1"\]:focus(?:-visible)?[^{]*\{\s*outline:\s*none;?\s*\}/)
  })
})

import AgeLineClient from './AgeLineClient'
import { YES_BUTTON_CLASS } from './styles'

const TEXT_ID = 'age-line-text'

/**
 * The calm age line, last on every page. Plain server markup: it reads no cookies, headers or
 * URL, so pages stay prerendered. The head script hides it for visitors who already answered.
 */
export default function AgeLine() {
  return (
    <section
      aria-label="Age confirmation"
      data-age-line
      data-nosnippet
      className="fixed inset-x-0 bottom-0 z-[45] border-t border-sand bg-cream font-body text-charcoal"
    >
      <AgeLineClient className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-6 gap-y-1 px-4 py-2 sm:px-6">
        <p id={TEXT_ID} className="text-sm leading-5">
          calo. is for adults, continue?
        </p>
        <div className="flex items-center gap-2">
          <button type="submit" aria-describedby={TEXT_ID} className={YES_BUTTON_CLASS}>
            Yes, continue
          </button>
          <a
            href="https://www.google.com/"
            rel="noreferrer"
            className="inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-sm text-charcoal underline decoration-sand underline-offset-4 hover:decoration-charcoal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-charcoal"
          >
            No, leave
          </a>
        </div>
      </AgeLineClient>
    </section>
  )
}

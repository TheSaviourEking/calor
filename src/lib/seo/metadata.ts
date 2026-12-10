import type { Metadata } from 'next'
import { absoluteUrl } from '@/lib/seo/site'

/** What a link preview shows for pages whose subject should stay private (spec 8.3). */
export const NEUTRAL_SHARE = { title: 'calo.', description: 'Shared with you from calo.' } as const

/** The wordmark card: no photograph, safe wherever a link is pasted (spec 8.3). */
export const DEFAULT_OG_IMAGE = { url: '/images/og/default.png', width: 1200, height: 630, alt: 'calo.' } as const

export const SITE_NAME = 'calo.'

/** The home page's description, also the root default (spec 8.1, 8.4). */
export const HOME_DESCRIPTION =
  'A calm, private place to shop for intimacy and wellness. Plain packaging, and a neutral name on your card statement.'

interface PageMetadataOptions {
  /** The page's own path; any query or fragment is dropped from the canonical. */
  path: string
  title: string | { absolute: string }
  description: string
  /** `full` shows the page's title and description on the card; `neutral` shows NEUTRAL_SHARE. */
  card: 'full' | 'neutral'
}

/**
 * Metadata for an INDEX page (spec 8.2). A page that sets `openGraph` replaces the parent's
 * whole object, so this always returns a complete `openGraph` and `twitter`.
 */
export function pageMetadata({ path, title, description, card }: PageMetadataOptions): Metadata {
  const canonical = absoluteUrl(path.split(/[?#]/)[0])
  const share =
    card === 'full'
      ? { title: typeof title === 'string' ? title : title.absolute, description }
      : { ...NEUTRAL_SHARE }
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      url: canonical,
      ...share,
      siteName: SITE_NAME,
      type: 'website',
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      ...share,
      images: [DEFAULT_OG_IMAGE],
    },
  }
}

import { serializeJsonLd } from '@/lib/seo/structured-data'

/** The one way a page renders a JSON-LD block (spec 10.1). */
export function JsonLd({ data }: { data: object }) {
  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />
  )
}

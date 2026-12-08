# Search visibility, piece 1: foundations — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make calo. readable by people, search engines, AI assistants and link previews (no age wall), while production stays "do not index" behind one runtime switch until launch day.

**Architecture:** Two small libraries decide everything: `src/lib/seo/*` (site URL, indexability switch, route policy, metadata helper, structured-data builders) and `src/lib/age/*` (cookie, head script, client hook). The proxy (`src/proxy.ts`) stops redirecting to `/age-gate` and instead sets `X-Robots-Tag` per request from the route policy. A calm age line is plain server HTML at the end of every page; the only hard age checks move to the two payment-starting APIs.

**Tech Stack:** Next.js 16.1.3 app router (`src/proxy.ts` is the middleware), React 19, Prisma 6, vitest 4 (`bunx vitest run`), Bun 1.3.

**Spec:** `docs/superpowers/specs/2026-12-08-search-visibility-foundations-design.md` (approved 2026-12-08). **Read the spec sections a task names before starting it: they hold the exact copy, values and file:line references.** Where this plan and the spec differ, the plan's "Changes since the draft" adjustments win only where they cite PR #16/#17; otherwise the spec wins.

## Global Constraints

- Every "Owner to confirm" proposal in the spec is accepted as written (spec header). Use the proposed copy verbatim.
- Same HTML for every visitor: no Server Component, layout or shared component calls `cookies()` or `headers()`. Only `src/app/robots.ts`, `src/app/sitemap.ts`, route handlers and `hasAdultConfirmation()` (called from route handlers only) read the request. (spec 4.3, 5.8)
- The proxy never branches on user agent.
- `SITE_URL` is the constant `https://calo.one` (spec 5.7). Never read `NEXT_PUBLIC_BASE_URL` for SEO.
- Indexable only when host (lowercased, port stripped) is exactly `calo.one` **and** `process.env['SEARCH_INDEXING'] === 'on'`, read with a variable key at request time (spec 5.1).
- Cookie name stays `calor_age_verified`; "confirmed" = present with a non-empty value (old value `true` counts) (spec 4.4).
- Identifiers containing `calor` (cookie names, storage keys, container names, `X-Origin: calor`) are never renamed (spec 11).
- Switched-off features stay switched off: do not edit anything under the paths in `src/lib/switched-off.ts` except title suffixes (spec 8.5); `src/__tests__/proxy/switched-off.test.ts` must keep passing.
- The simulated viewer counter (`SocialProof.tsx`) stays, and never enters structured data.
- Commits: plain messages, **no `Co-Authored-By` trailer** in this repo. Commit after each task; never push (the controller pushes with the founder's OK).
- Before each commit: `bunx tsc --noEmit -p .` clean and the task's tests green. Before the final review: full `bunx vitest run` and `bun run build:vps`.

## Review Focus

1. **Form fallback on staging.** A no-JavaScript "Yes, continue" on `staging.calo.one/shop?category=x` must 303 back to `/shop?category=x` on staging: "same-origin" compares the `Referer` with the *request's* own origin, not `SITE_URL`. Test in Task 2.
2. **Switched-off and rewritten responses still carry `X-Robots-Tag`.** The 404 JSON for switched-off APIs and the `/_switched-off` rewrite must send `noindex, nofollow`, on every host. Test in Task 4.
3. **Host spoofing and odd hosts fail closed.** `calo.one.` (trailing dot), `CALO.ONE:443`, `calo.one.evil.example`, empty host: only the second is indexable. Test in Task 1.
4. **A category with no published products is 200 + `noindex`, not 404; an unknown or unpublished product, including an upper-case slug, is 404.** Test in Task 9.
5. **A database failure in the sitemap is a 500, never an empty sitemap.** Test in Task 7.

---

### Task 1: SEO core — site URL, switch, route policy

Spec: 5.1, 5.7, 6, 5.6 (static list), 14 rows `site.test.ts` and `route-policy.test.ts`.

**Files:**
- Create: `src/lib/seo/site.ts`, `src/lib/seo/route-policy.ts`
- Test: `src/__tests__/seo/site.test.ts`, `src/__tests__/seo/route-policy.test.ts`

**Interfaces:**
- Produces (`site.ts`): `SITE_URL = 'https://calo.one'`; `isIndexable(host: string | null | undefined): boolean`; `absoluteUrl(pathOrUrl: string): string` (= `new URL(v, SITE_URL).href`); `BLOG_INDEX_PATH = '/blog'`; `blogPostPath(slug: string): string` (piece 2 changes both to `/journal`).
- Produces (`route-policy.ts`): `type RouteClass = 'index' | 'noindex' | 'private' | 'switched-off'`; `ruleFor(pathname: string): { pattern: string; cls: RouteClass } | null` (null = no explicit rule; default class is `noindex`); `routeClass(pathname: string): RouteClass`; `robotsHeaderFor(pathname: string, indexable: boolean): string | null`; `STATIC_SITEMAP_PATHS: readonly string[]`; `NOINDEX_CATEGORY_SLUGS = ['bundles', 'kink-fetish'] as const`; `SEARCH_EXCLUDED_CATEGORIES = ['kink-fetish'] as const`; `isSearchExcludedCategory(slug: string): boolean`.
- `routeClass` returns `'switched-off'` whenever `isSwitchedOff(pathname)` (from `src/lib/switched-off.ts`) is true, before the table.

- [ ] **Step 1: Write the failing tests.** `site.test.ts`: `isIndexable('calo.one')` true only with `vi.stubEnv('SEARCH_INDEXING','on')`; false for `staging.calo.one`, `www.calo.one`, `calo.one.`, `calo.one.evil.example`, `''`, `null`, and for switch values unset, `'On'`, `'true'`, `'on '`; true for `'CALO.ONE:443'`. `absoluteUrl('/x')` → `'https://calo.one/x'`. `route-policy.test.ts`: glob every `src/app/**/page.tsx`, turn the file path into a route (`[slug]` stays as written, route groups dropped), and assert `ruleFor(route)` is non-null for each (switched-off routes count as covered); the set of routes with class `index` equals the spec 6 INDEX list exactly; every `STATIC_SITEMAP_PATHS` entry is `index`; `ruleFor('/pitch')` is null; `robotsHeaderFor` matches the spec 5.3 table for one route of each class with `indexable` true and false, and `'/registry/x'`, `'/api/couples'` give `'noindex, nofollow'` in both.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/` — expected FAIL (modules missing).
- [ ] **Step 3: Implement** both modules. Route rules are an ordered array of `{ pattern, cls }` matched against the pathname segment by segment (`[x]` matches one segment, trailing `*` matches the rest); first match wins. Values from spec 6 (the `Redirect` and `Gone` rows have no rule).
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `feat(seo): site URL, indexing switch and route policy`.

### Task 2: Age confirmation — cookie, head script, endpoint, client hook

Spec: 4.3, 4.4, 14 rows `head-script`, `age-confirmation-route`.

**Files:**
- Create: `src/lib/age/cookie.ts`, `src/lib/age/head-script.ts`, `src/lib/age/client.ts`, `src/app/api/age-confirmation/route.ts`
- Modify: `src/__tests__/api/route-auth.test.ts` (add `'POST /api/age-confirmation'` to `PUBLIC_HANDLERS`, reason "sets the visitor's own age-confirmation cookie")
- Test: `src/__tests__/age/head-script.test.ts`, `src/__tests__/age/age-confirmation-route.test.ts`, `src/__tests__/age/cookie.test.ts`

**Interfaces:**
- Produces (`cookie.ts`): `AGE_COOKIE = 'calor_age_verified'`; `AGE_COOKIE_MAX_AGE = 31536000`; `isAdultCookieValue(value: string | undefined): boolean`; `hasAdultConfirmation(): Promise<boolean>` (reads `cookies()` from `next/headers`; for route handlers only).
- Produces (`head-script.ts`): `AGE_HEAD_SCRIPT: string` — the script body from spec 4.3 verbatim (without the `<script>` tags).
- Produces (`client.ts`, `'use client'`): `ADULT_CONFIRMED_EVENT = 'calo:adult-confirmed'`; `useAdultConfirmed(): boolean` (`useSyncExternalStore`, server snapshot `false`, client snapshot = `document.documentElement.hasAttribute('data-adult')`, subscribes to the event); `confirmAdult(): Promise<void>` (POST with `Accept: application/json`; on any failure writes `calor_age_verified=1; path=/; max-age=31536000; samesite=lax` via `document.cookie`; then sets `data-adult` on `<html>` and dispatches the event).

- [ ] **Step 1: Write the failing tests.** `head-script.test.ts` (jsdom): evaluating `AGE_HEAD_SCRIPT` sets `data-adult` for cookies `calor_age_verified=1` and `=true`; not for `calor_age_verified=`, no cookie, or `xcalor_age_verified=1`. `cookie.test.ts`: `isAdultCookieValue('1')`, `('true')` true; `('')`, `(undefined)` false. Route test: `Set-Cookie` contains `calor_age_verified=1`, `Path=/`, `Max-Age=31536000`, `SameSite=Lax`, `Secure` only when `NODE_ENV=production`, never `HttpOnly`; `Accept: application/json` → 204; form post (no Accept JSON) with `Referer: https://calo.one/shop?category=x` and request URL on `https://calo.one` → 303 `/shop?category=x`; **request on `https://staging.calo.one` with `Referer: https://staging.calo.one/shop` → 303 `/shop` (Review Focus 1)**; foreign Referer, missing Referer, or a Referer path of `//evil.example` → 303 `/`; `GET` → 405.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/age/ src/__tests__/api/route-auth.test.ts` — expected FAIL.
- [ ] **Step 3: Implement.** The route compares `new URL(referer).origin` with `new URL(request.url).origin` and passes `pathname + search` through `safeInternalPath` (`src/lib/safe-redirect.ts`).
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(age): age-confirmation cookie, endpoint, head script and client hook`.

### Task 3: The age line and the inline confirm

Spec: 4.1, 4.2, 4.3 (CSS), 4.5, 4.6, 14 row `age-line.test.tsx`.

**Files:**
- Create: `src/components/age/AgeLine.tsx` (server markup), `src/components/age/AgeLineClient.tsx` (client island: intercepts submit → `confirmAdult()`, moves focus to `<main>` or `<body>`, measures height into `--age-line-height`), `src/components/age/AdultConfirmInline.tsx`
- Modify: `src/app/layout.tsx` (inline `<script data-cfasync="false" dangerouslySetInnerHTML={{__html: AGE_HEAD_SCRIPT}} />` in `<head>`; `<AgeLine />` directly after `{children}`), `src/app/globals.css` (spec 4.3 CSS plus per-breakpoint `--age-line-height` defaults), and the bottom offsets of: comparison bar (`src/components/comparison/ComparisonContext.tsx`), chatbot launcher and panel (`src/components/chatbot/ChatbotWidget.tsx`), support chat launcher (`src/app/support/SupportChatClient.tsx`) → `bottom: calc(<gap> + var(--age-line-offset))`
- Test: `src/__tests__/age/age-line.test.tsx`

**Interfaces:**
- Consumes: `AGE_HEAD_SCRIPT`, `confirmAdult`, `useAdultConfirmed` (Task 2).
- Produces: `<AgeLine />` (no props); `<AdultConfirmInline message?: string onConfirmed?: () => void />` — default message "calo. is for adults. Confirm to place your order." (spec 4.8), renders the same "Yes, continue" button calling `confirmAdult()` then `onConfirmed`.

- [ ] **Step 1: Write the failing test.** Render `AgeLine`: a `<form method="post" action="/api/age-confirmation">`; container has `data-age-line` and `data-nosnippet` and `aria-label="Age confirmation"`; no `h1`–`h6`; text "calo. is for adults, continue?"; a `button[type=submit]` "Yes, continue" with `aria-describedby` pointing at the text; a link "No, leave" to `https://www.google.com/` whose `rel` contains `noreferrer`. Render the root layout's `<head>` output (or assert on `src/app/layout.tsx` source) contains `data-cfasync="false"` and the exact `AGE_HEAD_SCRIPT`.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/age/age-line.test.tsx` — expected FAIL.
- [ ] **Step 3: Implement.** House style and z-index 45 from spec 4.1–4.2; both controls ≥ 44 × 44 px; fade disabled under `prefers-reduced-motion`.
- [ ] **Step 4: Run** — expected PASS; `bunx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `feat(age): calm age line on every page instead of the wall`.

### Task 4: Proxy — no wall, `/age-gate` 308, `X-Robots-Tag` everywhere

Spec: 4.7, 5.3, 14 rows `proxy.test.ts`, `matcher.test.ts`.

**Files:**
- Modify: `src/proxy.ts`, `src/stores/index.ts` (drop the age-gate re-export), `src/__tests__/proxy/matcher.test.ts`
- Delete: `src/app/age-gate/` (both files), `src/stores/age-gate.ts`
- Test: `src/__tests__/proxy/proxy.test.ts` (new); `cors.test.ts` and `switched-off.test.ts` must still pass

**Interfaces:**
- Consumes: `isIndexable`, `robotsHeaderFor` (Task 1); `safeInternalPath`.
- Every response the proxy returns (pass-through, `/api` early return, OPTIONS, `/age-gate` 308, login redirect, switched-off 404 JSON, switched-off rewrite, `/_switched-off` pass-through) gets `X-Robots-Tag` from `robotsHeaderFor(pathname, isIndexable(host))` when non-null, where `host` is `request.headers.get('host')`.

- [ ] **Step 1: Write the failing tests** (pattern: `src/__tests__/proxy/cors.test.ts`, `new NextRequest('https://calo.one/...')` with a `host` header). Cookieless `/`, `/shop`, `/product/x` → no `location`. `/age-gate?callbackUrl=%2Fshop` → 308 `/shop` with and without the cookie; `?returnTo=%2Fcheckout` → 308 `/checkout`; targets `//evil.example`, `/\evil.example`, `/%0d%0aSet-Cookie:x`, `https://evil.example`, `/age-gate?callbackUrl=%2Fshop` → 308 `/`. `/account/orders` without `calor_session` → redirect to `/account?redirect=…` (as today). `X-Robots-Tag` for hosts `calo.one` (switch on / off) and `staging.calo.one` matches spec 5.3 on each exit path above; any `/api/*` → `noindex, nofollow`; **switched-off `/api/couples` 404 and page `/registry` rewrite carry `noindex, nofollow` even with the switch on (Review Focus 2)**. Matcher: `/sitemap.xml` runs through the proxy; `/robots.txt` and `/images/og/default.png` do not.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/proxy/` — expected FAIL.
- [ ] **Step 3: Implement.** Remove the age-cookie redirect and the "verified visitor on the gate goes home" redirect. `/age-gate` → `NextResponse.redirect(target, 308)` where target = `safeInternalPath(callbackUrl ?? returnTo)`, and `/` if that target's path is `/age-gate`. Keep CORS, security headers, the switched-off block and the login redirect behaviour.
- [ ] **Step 4: Run** — expected PASS. `grep -rn "age-gate" src --include='*.ts*'` lists only `src/proxy.ts`, its tests and `src/app/checkout/page.tsx` (fixed in Task 5).
- [ ] **Step 5: Commit** `feat(proxy): readable pages, safe /age-gate redirect, X-Robots-Tag per route`.

### Task 5: Hard age check moves to the payment APIs

Spec: 4.8, 14 row `checkout/age-confirmation.test.ts`.

**Files:**
- Modify: `src/app/checkout/page.tsx` (delete the cookie check and the `cookies` import), `src/app/api/orders/route.ts` (`POST`), `src/app/api/subscriptions/route.ts` (`POST`), `src/app/checkout/CheckoutClient.tsx` (show `AdultConfirmInline` before the payment step when `useAdultConfirmed()` is false), `src/app/checkout/payment/page.tsx` and the `/subscriptions` client (show `AdultConfirmInline` when a request returns `code: 'AGE_CONFIRMATION_REQUIRED'`, then retry)
- Modify tests that post without the cookie: `src/__tests__/checkout/order-route.test.ts`, `src/__tests__/api/consultations-subscriptions.test.ts` (and any other the full run shows)
- Test: `src/__tests__/checkout/age-confirmation.test.ts`

**Interfaces:**
- Consumes: `hasAdultConfirmation()` (Task 2), `AdultConfirmInline` (Task 3).
- Produces: both routes answer `403 { error: 'Please confirm you are an adult to continue.', code: 'AGE_CONFIRMATION_REQUIRED' }` as their first check when `hasAdultConfirmation()` is false.

- [ ] **Step 1: Write the failing tests.** Without the cookie, `POST /api/orders` and `POST /api/subscriptions` → 403 with that code, and no `db` write mock is called; with `calor_age_verified=1` and with `=true` → the existing happy-path assertions hold. A source scan: no file under `src/` other than `src/proxy.ts` and files under `src/__tests__/` contains the string `/age-gate`.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/checkout/ src/__tests__/api/consultations-subscriptions.test.ts` — expected FAIL.
- [ ] **Step 3: Implement**, mocking `next/headers` `cookies()` in the updated tests the same way existing tests mock sessions.
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(checkout): age confirmation enforced where payment starts`.

### Task 6: Nothing personal starts before an answer

Spec: 4.9.

**Files:**
- Modify: `src/app/live/[streamId]/StreamViewerClient.tsx` (no socket, `join_stream` or LiveKit before `useAdultConfirmed()`; show `AdultConfirmInline` in the player's place), `src/components/chatbot/ChatbotWidget.tsx` (create `chatbot_session` only on first open; opening before an answer shows `AdultConfirmInline` in the panel), `src/app/support/SupportChatClient.tsx` (same inline confirm before "Start Anonymous Chat" starts a session), `src/components/layout/CookieConsent.tsx` (appears only after `useAdultConfirmed()` is true, then after its 1 s delay)
- Test: `src/__tests__/age/gated-starts.test.tsx`

**Interfaces:** Consumes `useAdultConfirmed`, `AdultConfirmInline`, `ADULT_CONFIRMED_EVENT`.

- [ ] **Step 1: Write the failing tests** (jsdom, fake timers). `CookieConsent`: not shown after 2 s without `data-adult`; shown 1 s after `data-adult` is set and the event fires. `ChatbotWidget`: mounting does not write `chatbot_session` to `localStorage`; opening it without `data-adult` shows the confirm text, with it creates the id. (Stream viewer and support chat: assert the confirm renders and the socket factory mock is not called without `data-adult`.)
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/age/gated-starts.test.tsx` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(age): live stream, chat and cookie banner wait for the age answer`.

### Task 7: robots.txt, sitemap.xml and the switch's runbook

Spec: 5.2, 5.4, 5.5, 5.6, 14 rows `robots.test.ts`, `sitemap.test.ts`.

**Files:**
- Create: `src/app/robots.ts`, `src/app/sitemap.ts` (both `export const dynamic = 'force-dynamic'`)
- Delete: `public/robots.txt`
- Modify: `deploy/env.example` (commented `# SEARCH_INDEXING=on` entry with one line of explanation), `deploy/staging/preflight.sh` (refuse a staging env file containing `SEARCH_INDEXING=on`), `deploy/README.md` (new short section "Search indexing switch" with the three commands from spec 5.2, using `SERVER`)
- Test: `src/__tests__/seo/robots.test.ts`, `src/__tests__/seo/sitemap.test.ts`

**Interfaces:**
- Consumes: `isIndexable`, `SITE_URL`, `STATIC_SITEMAP_PATHS`, `NOINDEX_CATEGORY_SLUGS`, `SEARCH_EXCLUDED_CATEGORIES`, `BLOG_INDEX_PATH`, `blogPostPath` (Task 1).
- Robots groups named in code `SEARCH_AGENTS`, `LIVE_ANSWER_AGENTS`, `TRAINING_AGENTS`, values verbatim from spec 5.5; shared `DISALLOW = ['/api/', '/admin', '/account/', '/checkout', '/host', '/returns']`.

- [ ] **Step 1: Write the failing tests** (mock `next/headers` `headers()` for host; mock `@/lib/db`). Robots off: rules are exactly one group `{ userAgent: '*', allow: '/' }` and no `sitemap`. On: three groups, each `allow: '/'` and the six `DISALLOW` lines, `sitemap: 'https://calo.one/sitemap.xml'`. Both modules export `dynamic === 'force-dynamic'`. Sitemap off → throws Next's not-found error. On → only `published: true` products, excluding products whose category slug is in `SEARCH_EXCLUDED_CATEGORIES`; categories with ≥1 published product minus `NOINDEX_CATEGORY_SLUGS`; every `url` starts with `https://calo.one/`; no `lastModified` on products or categories; `/blog` and posts only when a published post with `publishedAt <= now` exists, posts with `lastModified = publishedAt`; no `priority` or `changeFrequency` keys. **`db.product.findMany` rejecting → the sitemap function rejects (Review Focus 5).** `bash deploy/staging/preflight.sh` on a temp env file containing `SEARCH_INDEXING=on` exits non-zero (add to `deploy/test/` if preflight has tests there; otherwise a vitest that spawns it).
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/robots.test.ts src/__tests__/seo/sitemap.test.ts` — expected FAIL.
- [ ] **Step 3: Implement.** No `try/catch` around queries.
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(seo): robots.txt and sitemap behind the indexing switch`.

### Task 8: Metadata, share cards, titles

Spec: 8 (all), 6 (Kink & Fetish products), 14 rows `metadata.test.ts`, `html-limited-bots.test.ts`.

**Files:**
- Create: `src/lib/seo/metadata.ts`
- Modify: `src/app/layout.tsx` (root metadata per spec 8.1, `export const viewport = { themeColor: '#FAF8F5' }`, remove the JSON-LD `<script>`), `public/site.webmanifest`, `next.config.ts` (`htmlLimitedBots`, spec 8.7; `redirects()` adds `/education` → `/shop/education-media`, permanent), every INDEX page's `metadata`/`generateMetadata` via `pageMetadata` (spec 8.4 copy), the 28 files with hard-coded suffixes (spec 8.5), `src/app/admin/layout.tsx` (template `%s | calo. Admin`), `src/app/not-found.tsx` (`title: 'Page not found'`), `src/lib/public-metadata.ts`, `src/__tests__/api/data-exposure.test.ts:223`
- `src/app/product/[slug]/page.tsx` `generateMetadata`: adds `robots: { index: false }` when the product's category slug `isSearchExcludedCategory`; `src/app/shop/[category]/page.tsx` adds the same when the category has no published product
- Test: `src/__tests__/seo/metadata.test.ts`, `src/__tests__/seo/html-limited-bots.test.ts`

**Interfaces:**
- Consumes: `SITE_URL`, `absoluteUrl`, `isSearchExcludedCategory` (Task 1).
- Produces: `NEUTRAL_SHARE = { title: 'calo.', description: 'Shared with you from calo.' }`; `DEFAULT_OG_IMAGE = { url: '/images/og/default.png', width: 1200, height: 630, alt: 'calo.' }`; `pageMetadata(opts: { path: string; title: string | { absolute: string }; description: string; card: 'full' | 'neutral' }): Metadata` returning `title`, `description`, `alternates.canonical` (= `https://calo.one{path}`, no query), complete `openGraph` (`url` = canonical, `images: [DEFAULT_OG_IMAGE]`, `siteName: 'calo.'`, `type: 'website'`) and complete `twitter` (`card: 'summary_large_image'`).

- [ ] **Step 1: Write the failing tests.** Root `metadata.metadataBase.href === 'https://calo.one/'`; root `openGraph` has no `url`; root title is `{ default: 'calo.', template: '%s | calo.' }`. `pageMetadata({ path: '/shop', …, card: 'full' })`: canonical `https://calo.one/shop` equals `openGraph.url`; full uses the page's title/description; neutral uses `NEUTRAL_SHARE` for og/twitter but keeps the descriptive `title`/`description`. Source scan: no exported title string under `src/app` contains `| calo.` or `Calōr` except `src/app/admin/layout.tsx`. Product `generateMetadata` for a `kink-fetish` product returns `robots.index === false`; for another category, no `robots`. `htmlLimitedBots` (imported from `next.config.ts`) matches sample UAs for GPTBot, ClaudeBot, OAI-SearchBot, PerplexityBot, TelegramBot, Pinterest, facebookexternalhit, Twitterbot, Slackbot, WhatsApp, LinkedInBot, Bingbot, Google-InspectionTool; not a desktop Chrome UA.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/metadata.test.ts src/__tests__/seo/html-limited-bots.test.ts src/__tests__/api/data-exposure.test.ts` — expected FAIL.
- [ ] **Step 3: Implement.** Copy Next's default HTML-limited pattern verbatim from `node_modules/next/dist/shared/lib/router/utils/html-bots.js`, then append the spec 8.7 list.
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(seo): canonical metadata, neutral share cards, one title template`.

### Task 9: Real 404s, and Kink & Fetish open to customers

Spec: 9, 4.10, 14 row `not-found.test.ts`.

**Files:**
- Modify: `src/app/product/[slug]/page.tsx` (`notFound()` in the page and `generateMetadata` when missing/unpublished; `getProduct` orders `variants` by `id`), `src/app/shop/[category]/page.tsx` (`notFound()` when the category does not exist), `src/app/order/[reference]/page.tsx`, `src/app/live/[streamId]/page.tsx` (becomes a Server Component: `db.liveStream.findUnique({ where: { id }, select: { id: true } })` → `notFound()`; then renders the existing client viewer), `src/app/shop/[category]/CategoryClient.tsx` (remove the Kink & Fetish consent box)
- Test: `src/__tests__/seo/not-found.test.ts`

**Interfaces:** none new. (`/registry/[slug]` is switched off; leave it.)

- [ ] **Step 1: Write the failing tests** (mock `@/lib/db` and `next/navigation` `notFound` to throw a sentinel). Product page and `generateMetadata` with `findUnique`/`findFirst` → null: `notFound` called; with `published: false`: called; slug `'Some-Product'` that matches nothing: called. Category missing → called; **category present with zero published products → not called, and its metadata has `robots.index === false` (Review Focus 4)**. Order missing → called. Stream missing → called. `CategoryClient` for slug `kink-fetish` renders its product grid (no consent box text).
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/not-found.test.ts` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `fix: unknown products, categories, orders and streams answer 404`.

### Task 10: Structured data

Spec: 10 (all), 14 row `structured-data.test.ts`.

**Files:**
- Create: `src/lib/seo/json-ld.tsx`, `src/lib/seo/structured-data.ts`, `src/lib/catalog/availability.ts`
- Modify: `src/app/page.tsx` (home `@graph`), `src/app/product/[slug]/page.tsx` (Product + BreadcrumbList via `<JsonLd>`; remove the bare `JSON.stringify` block and `brand`), `src/app/product/[slug]/ProductDetailClient.tsx` ("Out of Stock" uses `isPurchasable`), `src/app/shop/[category]/page.tsx` + `CategoryClient.tsx` (BreadcrumbList and a visible Home → Shop → {category} trail replacing "Back to Shop")
- Test: `src/__tests__/seo/structured-data.test.ts`

**Interfaces:**
- Consumes: `SITE_URL`, `absoluteUrl`.
- Produces: `serializeJsonLd(data: object): string` (JSON with `<` → `<`); `<JsonLd data={object} />`; `buildHomeGraph(): object` (spec 10.2 verbatim); `buildProductJsonLd(input: ProductLdInput): object | null`; `buildBreadcrumbs(items: { name: string; path?: string }[]): object`; `isAdultOriented(product: { categoryId: string }): boolean` (always `true`); `isPurchasable(product: { isDigital: boolean }, variant: { stock: number } | null | undefined): boolean`; `PRODUCT_LD_KEYS: readonly string[]` (the allow-list). `ProductLdInput` = `{ slug, name, shortDescription, fullDescription, materialInfo, isDigital, category: { name, slug }, images: { url, sortOrder }[], variant: { sku, price, stock } | null, approvedReviews: { count, average } }`.

- [ ] **Step 1: Write the failing tests.** A product named `</script><script>alert(1)</script>` serialises with no `</script`. No URL value in any block starts with `/` or contains `localhost`. No `brand` key anywhere. `aggregateRating` absent at count 0; at count 2, average 4.5 → `ratingValue` 4.5, `reviewCount` 2. `buildProductJsonLd` returns null with no image, with variant null, or with price 0. Availability: digital → `https://schema.org/InStock` even at stock 0; physical, stock 0 → `OutOfStock`. `hasAdultConsideration === 'https://schema.org/SexualContentConsideration'`. `sku` with a space is omitted. Every key of the Product object is in `PRODUCT_LD_KEYS` (so no viewer count can slip in). `buildHomeGraph()` deep-equals spec 10.2; only `src/app/page.tsx` imports it (source scan).
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/structured-data.test.ts` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(seo): escaped, truthful structured data for home, products and breadcrumbs`.

### Task 11: Brand strings and interim artwork

Spec: 11, 11.1, 14 row `brand-strings.test.ts`.

**Files:**
- Modify: every file in the spec 11 table that still exists (`src/app/members/page.tsx`, `src/app/api/chatbot/route.ts`, `prisma/seed.ts`, `prisma/seed-knowledge.ts`, `seed-phase5.ts`, the four comments). The pitch rows are already done.
- Create: `scripts/make-brand-artwork.mjs` (generator, committed), outputs at `public/favicon.ico`, `public/favicon-16x16.png`, `public/favicon-32x32.png`, `public/apple-touch-icon.png` (180), `public/android-chrome-192x192.png`, `public/android-chrome-512x512.png`, `public/images/brand/calo-logo-512.png`, `public/images/og/default.png` (1200 × 630, < 600 KB)
- Test: `src/__tests__/seo/brand-strings.test.ts`, `src/__tests__/seo/artwork.test.ts`

**Interfaces:** none.

- [ ] **Step 1: Write the failing tests.** No file under `src/`, `prisma/seed*.ts` or `seed-phase5.ts` matches `/CALOR|CALŌR|Calōr/` (case-sensitive). Artwork: each file exists, and `sharp(file).metadata()` gives the stated dimensions; `default.png` is under 600 KB.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/brand-strings.test.ts src/__tests__/seo/artwork.test.ts` — expected FAIL.
- [ ] **Step 3: Implement.** The generator renders from the repo's own Cormorant Garamond (convert the `.woff2` to TTF in the script, e.g. with the `wawoff2` package as a dev dependency, then `sharp` with a `text`/SVG input); designs per spec 11.1 and 8.3. The statement name in chatbot answers reads `STATEMENT_DESCRIPTOR` from `src/lib/discretion.ts`. Look at the generated images before committing.
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(brand): calo. everywhere customers look, interim icons and share card`.

### Task 12: Navigation trimmed to what is finished

Spec: 7 (table; the "Settled" paragraph means the four switched-off features are already done).

**Files:**
- Modify: `src/components/layout/Navigation.tsx` (keep only Shop and its category menu), `src/components/layout/Footer.tsx` (remove the Features column, the Company links listed, the four social icons), `src/components/home/Marquee.tsx` (link targets), `src/components/home/Hero.tsx` (one button), `src/components/home/FeaturesShowcase.tsx` (keep Personalized Curation and Absolute Privacy; remove Live Experiences, Virtual Try-On and the "Explore All Features" button)
- Test: `src/__tests__/seo/navigation.test.tsx`

- [ ] **Step 1: Write the failing test.** Render `Navigation`, `Footer`, `Hero`, `FeaturesShowcase`, `Marquee` (mock `next/navigation`, stores) and collect every `href`: none is in `['/live', '/features', '/quiz', '/subscriptions', '/consultations', '/gifts', '/members', '/gift-cards', '/shop/bundles', '/size-guide', '/changelog', '/experience', '/returns']`; no `href` starts with `https://www.instagram.com`, `https://www.tiktok.com`, `https://www.pinterest.com`, `https://x.com` or `https://twitter.com`; the footer still links all eight categories, Track Order, Returns policy, Discreet Billing, Support, Our Story and Blog.
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/navigation.test.tsx` — expected FAIL.
- [ ] **Step 3: Implement.** Remove now-unused imports (`bunx eslint --fix` on the touched files).
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(nav): link only finished pages`.

### Task 13: Untrue claims removed

Spec: 12 (rows 1–9, 12–31; rows 10–11 done in PR #17; row 32 done in Task 12), 14 row `claims.test.ts`.

**Files:** exactly the files in the spec 12 table (`Philosophy.tsx`, `Marquee.tsx`, `GiftSets.tsx`, `FeaturesShowcase.tsx` row 12 is Task 12, `ReturnsClient.tsx`, `src/app/api/chatbot/route.ts`, `prisma/seed-knowledge.ts`, `SupportChatClient.tsx`, `src/app/consultations/page.tsx`, `src/app/features/FeaturesClient.tsx` stats block, `src/app/our-story/page.tsx`, `src/app/api/products/[id]/views/route.ts`, `ProductDetailClient.tsx`, `src/components/product/ProductCard.tsx`, `src/app/legal/cookies/page.tsx`, `CookieConsent.tsx`). `/education` is redirected in Task 8, so `src/app/education/` is deleted here.
- Test: `src/__tests__/seo/claims.test.ts`

- [ ] **Step 1: Write the failing test.** Source scan of `src/` and `prisma/seed*.ts`: none of "12k+", "48h", "Curated by intimacy experts", "Age-verified", "Free Return Shipping", "Conversation not stored", "Date Night Duo", "under 2 minutes", "certified wellness experts", "Written by experts", "500+", "10K+", "CALOR LLC", "Google Analytics" (in `src/app/legal/cookies`), "hassle-free". `ProductCard` with `badge: 'bestseller'` renders no "bestseller" text. `GiftSets` with no gift products renders nothing. `/api/products/[id]/views` returns `wishlistCount` only from wishlist rows (mocked).
- [ ] **Step 2: Run** `bunx vitest run src/__tests__/seo/claims.test.ts` — expected FAIL.
- [ ] **Step 3: Implement** with the spec's replacement copy verbatim.
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `fix(copy): every visible claim is true`.

### Task 14: Build guard and crawl check

Spec: 5.8, 14 ("Outside vitest").

**Files:**
- Create: `scripts/check-prerender.mjs`, `deploy/test/crawl.sh`
- Modify: `.github/workflows/ci.yml` (step "Check prerendered pages" after "Build": `node scripts/check-prerender.mjs`)

- [ ] **Step 1:** `bun run build:vps`, then list the page routes in `.next/prerender-manifest.json` `routes` (exclude `/_global-error`, `/_not-found`, `/api/*`). Expect 26 (spec 5.8: 28 minus `/age-gate` and `/pitch`). If it differs, find which page this branch made dynamic and fix that page (a shared component reading `cookies()`/`headers()` is the usual cause) — do not lower the list.
- [ ] **Step 2: Write** `check-prerender.mjs` with those 26 routes as a constant; it exits 1 naming any missing route, or if `/robots.txt` or `/sitemap.xml` is listed.
- [ ] **Step 3: Run** `node scripts/check-prerender.mjs` — expected exit 0; temporarily add a fake route to the list — expected exit 1 naming it; remove it.
- [ ] **Step 4: Write** `deploy/test/crawl.sh <host> <noindex|index>` per spec 14 (cookieless curl with Googlebot and GPTBot UAs; prints PASS/FAIL per check; exits non-zero on any FAIL; finds "one product" from `/sitemap.xml` when indexable, else from the `/shop` HTML). Run `sh -n deploy/test/crawl.sh` — expected no output.
- [ ] **Step 5: Commit** `ci: guard the prerendered pages; add the crawl check`.

---

## After the last task (controller)

1. `bunx vitest run`, `bunx tsc --noEmit -p .`, `bun run build:vps`, `node scripts/check-prerender.mjs` — all green.
2. Run the standalone build locally (`PORT=3999 bun .next/standalone/server.js`) and check, cookieless with a Googlebot UA: `/`, `/shop`, `/our-story` answer 200 with the age line as the last element in `<body>` and `x-robots-tag: noindex, nofollow` (host `127.0.0.1` is not indexable); `/age-gate?callbackUrl=%2Fshop` → 308 `/shop`; `/robots.txt` is the two-line version; `/sitemap.xml` is 404; `/registry` still 404.
3. Whole-branch review, then ask the founder before pushing and opening the PR into `staging`. Rollout and launch-day steps are spec 17; owner actions are spec 15.

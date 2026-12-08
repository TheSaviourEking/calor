# Search visibility, piece 1: foundations — design

Date: 2026-12-08 · Branch: `feat/seo-aeo-foundations` (from `staging` at `7356598`) · Next.js 16.1.3 · Status: **approved by the founder, 2026-12-08.**

### Changes since the draft (2026-12-08)

- **Every "Owner to confirm" proposal is accepted as written.** The founder approved the plan as a whole. Each item now reads as a decision: the button labels, the "No" destination, the navigation list, neutral cards for categories, the neutral pair, `alternateName`, `isAdultOriented` = every product, the interim icons, and every replacement line in section 12, including "We reply as soon as we can.", the delivery line, hiding "bestseller" and the cookie-policy text. The founder can still edit copy on staging before launch.
- **`/pitch` is already down** (PR #16, live with the next release). Section 13 is done; its tests stay as guards.
- **Wellness, VIP, Gift Registry, Couples and Smart Toys are switched off** (PR #17, `src/lib/switched-off.ts`): the proxy answers 404 for their pages and APIs, including `/registry/*`, `/account/{wellness,vip,couple,toys}`, `/admin/{vip,wellness-test}`. So the open question in section 7 is settled (none is live at launch), `VIPTeaser` is deleted (section 12 rows 10–11 fall away), and the registry rows in sections 8.3 and 9 no longer apply while it is off. The route policy gets a **Switched off** class (section 6).
- Kink & Fetish: open to customers, kept out of search with its products (section 6).

Marks used in this document:

- **Owner decision** means the founder already decided it. It is not reopened here.
- **Engineer's call** means a technical choice made while writing this. The engineer may change it with a reason.
- **Owner to confirm** means a business or wording choice that needs one word from the founder before it ships. A proposal is always given.

Next.js 16.1.3 ships no docs folder (`node_modules/next/dist/docs` does not exist), so framework behaviour is cited from the installed source under `node_modules/next/dist/`.

---

## 1. In plain words

Today nobody outside can see calo. Every page sends visitors without a cookie, and every search engine and AI assistant, to a blank `/age-gate` page. Google sees one empty page. A link pasted into a chat shows the same blank page.

This piece makes the store visible without making it loud:

1. The blank gate goes. In its place, one calm line at the bottom of every page: "calo. is for adults, continue?" The page itself is readable behind it.
2. Search engines are told "do not index" everywhere until the founder flips one switch on launch day. Staging stays out of search for good.
3. Every page that should be found gets its own title, description and address. Shared product links show a neutral card, never the product.
4. Unknown pages answer "not found" properly. Structured data is corrected and made safe.
5. The old brand spellings go, the untrue claims go, and the investor pitch page comes down.

What the founder will notice: first-time visitors land on the real page with one line at the bottom. Production keeps saying "do not index" until the switch is on. Several navigation and home-page links disappear because their pages are not finished.

This is piece 1 of 3. Piece 2 is the journal. Piece 3 is speed. Both are summarised in section 18.

## 2. Owner decisions this design follows

| Topic | Decision |
|---|---|
| Age check | `docs/product/2026-11-17-calor-vision.md:84`: "No wall in front of the store. One calm line — 'calo. is for adults, continue?' — and you're in." Same HTML for everyone. The server never branches on user agent or cookie. It is a self-declaration, not verification, now and later. |
| `/pitch` | Taken down, with its PDF `CALOR-Investor-Pitch-Deck-2025.pdf`. The deck goes to investors directly. |
| Link previews | Product pages and shared wishlists and registries get a neutral card (calo. wordmark image, neutral title and description). Journal guides and the home page get full cards. The search title and description stay descriptive everywhere. |
| AI crawlers | Search, live-answer (user-triggered) and training crawlers are all allowed at launch. Review in six months (June 2027). robots.txt says so explicitly. The founder sets Cloudflare to match. |
| Journal address | `/journal`, with `/blog` redirecting to it, decided before the first post. Built in piece 2. |
| Viewer counter | The simulated "N people viewing" counter in `src/components/social-proof/SocialProof.tsx` stays (decision 2026-12-08). It must never appear in structured data. |
| Process | Commit and push only with the founder's OK. Plain language. No `Co-Authored-By` trailer in this repo. |

## 3. Approaches considered

### 3.1 The age check

| Approach | What it is | Trade-off | Verdict |
|---|---|---|---|
| A. Keep the redirect, let verified Googlebot through | Check each request's IP by reverse DNS; serve Google the page, everyone else the gate | Only Google gets in. Bing, AI assistants and link previews still see a blank page. Per-request DNS work. Treating one crawler differently is close to cloaking. | Rejected |
| B. Full-screen overlay on top of the real page | Same HTML for everyone; a blocking dialog covers the page until answered | Indexable. But Google's interstitial guidance says "Don't obscure the entire page" for prompts that are not legally required. Needs a focus trap, an unreachable background, scroll locking, sequencing with the cookie banner. A visitor without JavaScript can never pass. An assistant driving a browser may refuse to state an age. | Rejected |
| C. Client-only line | The line is drawn by JavaScript after load | Flashes in late, missing for anyone without JavaScript, and the page shows uncovered until about 700 KB of script has loaded | Rejected |
| **D. One calm, non-blocking line in the server HTML** | Rendered last in the document, fixed to the bottom of the screen, hidden before first paint for people who already answered | Content stays readable for people, crawlers, assistants and people without JavaScript. No dialog machinery. The prompt is a courtesy, which it already is today (the proxy only checks that a cookie name exists). | **Chosen.** It is the founder's vision (`docs/product/2026-11-17-calor-vision.md:84`). |

### 3.2 The "may search engines index this?" switch

| Approach | What it is | Trade-off | Verdict |
|---|---|---|---|
| A. Indexable when `NEXT_PUBLIC_BASE_URL` is `https://calo.one` | Reuse the existing variable | Next inlines `NEXT_PUBLIC_*` values at build time (`node_modules/next/dist/lib/static-env.js:42-56`), and nobody can confirm the value exists at build. It also makes production indexable the day this ships, with an empty catalogue. | Rejected |
| B. A header in `deploy/sites/calor.caddy` | Edge config, outside the app | robots.txt and the header can disagree. No per-route rules. Needs an edge redeploy. | Rejected |
| C. A toggle in the admin, stored in the database | Founder flips it in a screen | A database read in the proxy on every request, a cache to keep it cheap, and a new failure mode. More parts than the job needs. | Rejected for now |
| D. Robots metadata in the root layout | `robots: { index: false }` when not production | Pages are prerendered at build time (section 5.8), so the answer would be frozen into them | Rejected |
| **E. A runtime server-only switch plus an exact host check** | `SEARCH_INDEXING=on` in production's settings file, and the request host must be exactly `calo.one`. Read by the proxy, `robots.ts` and `sitemap.ts`, per request. | Fails closed: a missing switch, a typo or any other host means "do not index". Flipping it needs one appended line on the server and a restart of the live release (section 5.2). | **Chosen.** Engineer's call. |

## 4. The age line

### 4.1 What it is

One line, fixed to the bottom of the screen, on every page:

> calo. is for adults, continue? **[Yes, continue]** No, leave

- Copy is the vision's own line (Owner decision). Button labels are **Owner to confirm**: proposal "Yes, continue" and "No, leave".
- It says "adults", not "18". The Terms already state 18 or the local age of majority (`src/app/legal/terms/page.tsx:24`).
- It does not block, dim or blur anything. The page underneath works normally. Links, cart and legal pages all work without answering.
- House style: cream `#F7F2EC` bar, 1 px sand `#E8DDD0` top border, charcoal `#2C2420` text in DM Sans, square corners. "Yes, continue" is the primary charcoal button with cream uppercase text. "No, leave" is a plain text link. No animation beyond a short fade, and none under reduced motion.

### 4.2 Where it sits in the page

- A new component `src/components/age/AgeLine.tsx`, rendered in `src/app/layout.tsx` directly after `{children}` (today line 107), before the toaster and cookie banner. It is the last content in the document, so text readers and assistants read the page first.
- Container: `<section aria-label="Age confirmation" data-age-line data-nosnippet>`. No heading element. The text is a `<p>`. `data-nosnippet` keeps Google from quoting it as a page snippet.
- The markup is plain server HTML. It does not read cookies, headers or the URL, so every prerendered page stays prerendered.
- Stacking: `z-index: 45`. Above the product comparison bar (`src/components/comparison/ComparisonContext.tsx:75`, 40). Below everything at 50 and up: the navigation, both chat launchers, every shared overlay (`src/components/ui/dialog.tsx`, `sheet.tsx`, `drawer.tsx`, `alert-dialog.tsx`, `popover.tsx`, `select.tsx`, `dropdown-menu.tsx` are all 50), the product lightbox (`ProductDetailClient.tsx:1322`), search and mobile menu (60), cart drawer (70/80), toasts and cookie banner (100), `ConfirmDialog` (200). So an open dialog or menu always covers the line, never the reverse. Engineer's call.
- While the line shows, the four fixed bottom elements are lifted by its height: the comparison bar, the chatbot launcher and panel (`src/components/chatbot/ChatbotWidget.tsx:262,276`) and the support chat launcher (`src/app/support/SupportChatClient.tsx:296`). `body` gets the same bottom padding, so the line never covers content. Toasts (bottom-centre, `src/app/layout.tsx:108`) may briefly sit over it; accepted.

### 4.3 Hidden before paint for people who already answered

1. A plain inline script inside `<head>` in `src/app/layout.tsx`, text constant, exported from `src/lib/age/head-script.ts` so it can be tested:

   ```html
   <script data-cfasync="false">try{if(/(?:^|;\s*)calor_age_verified=[^;]/.test(document.cookie))document.documentElement.setAttribute('data-adult','')}catch(e){}</script>
   ```

2. CSS in `src/app/globals.css`:

   ```css
   :root { --age-line-offset: var(--age-line-height); }
   html[data-adult] { --age-line-offset: 0px; }
   html[data-adult] [data-age-line] { display: none; }
   body { padding-bottom: var(--age-line-offset); }
   ```

   The lifted elements use `bottom: calc(<their gap> + var(--age-line-offset))`. `--age-line-height` has a CSS default per breakpoint, and the client handler sets it from the line's measured height. Engineer's call.

Why this shape:

- `next/script` with `beforeInteractive` is not early enough. In 16.1.3 it only queues the code (`node_modules/next/dist/client/script.js:271-292`), and it runs when the main bundle starts (`client/app-bootstrap.js:23-54`). A classic inline script in `<head>` runs before the body is painted. The layout already renders an inline script in `<head>` for JSON-LD.
- Only `<html>` is changed. It already has `suppressHydrationWarning` (`src/app/layout.tsx:82`), so no hydration warning.
- `data-cfasync="false"` keeps Cloudflare Rocket Loader from deferring it, should it ever be switched on.
- There is no Content-Security-Policy today. If one is added later, it must allow this inline script (keep its text constant, so a hash works).
- Reading the cookie on the server would make every static page dynamic (`node_modules/next/dist/server/request/cookies.js:78-81`). Rule: **no Server Component reads the age cookie.**

### 4.4 Answering "Yes": the cookie and the endpoint

The flag is a cookie that scripts can read, set by the server so Safari keeps it. Safari deletes cookies written by JavaScript after 7 days without a visit; cookies set by an HTTP response are not in that rule.

New route `src/app/api/age-confirmation/route.ts`, `POST` only:

| Request | Response |
|---|---|
| From script (`fetch`, `Accept: application/json`) | `204`, with the cookie |
| From the plain form (no JavaScript) | `303` to the path of the `Referer` header if it is same-origin and passes `safeInternalPath` (`src/lib/safe-redirect.ts:4-14`), else to `/`, with the cookie |

Cookie: `calor_age_verified=1; Path=/; Max-Age=31536000; SameSite=Lax; Secure`. Not `HttpOnly`, because the head script reads it. `Secure` is set when `NODE_ENV === 'production'` so local development over `http://localhost` still works. The name stays `calor_age_verified` (an identifier, see section 11).

- **"Confirmed" means: the cookie exists with a non-empty value.** Existing visitors have the value `true` from the old gate and stay confirmed. One helper, `hasAdultConfirmation()` in `src/lib/age/cookie.ts`, is the only server-side reader.
- The line is a real `<form method="post" action="/api/age-confirmation">`, so it works without JavaScript. With JavaScript, a small client handler sends the same request with `fetch`, sets `data-adult` on `<html>`, moves focus to the page's `<main>` (or `<body>`), and fires a `calo:adult-confirmed` event. If the request fails, it writes the same cookie with `document.cookie` so the visitor is not stuck. Engineer's call.
- Anyone could make a browser post this form. That only sets a self-declaration flag on that browser. Accepted.
- Add `'POST /api/age-confirmation'` to `PUBLIC_HANDLERS` in `src/__tests__/api/route-auth.test.ts` with the reason "sets the visitor's own age-confirmation cookie".

### 4.5 Answering "No"

"No, leave" is a link to `https://www.google.com/` with `rel="noreferrer"`, as today minus the leak. Today's button sets `window.location.href` (`src/app/age-gate/AgeGateClient.tsx:19-21`), which tells Google the visitor came from calo.one. Nothing is stored; the next visit asks again. **Owner to confirm** the destination.

### 4.6 Accessibility requirements

- A labelled region, not a dialog. No `role="alert"`, no focus stealing on load, no focus trap.
- Real `<button type="submit">` and a real link. Both at least 44 × 44 px. Visible focus ring with at least 3:1 contrast.
- All text at least 4.5:1. Charcoal on cream is about 13:1. Any small terracotta text uses `#A35A3F` (`docs/product/2026-11-17-design-language-draft.md:16`).
- The button is described by the line's text (`aria-describedby`), so "Yes, continue" makes sense out of context.
- Wraps cleanly at 320 px wide and at 200% zoom.
- Without JavaScript: the form works; the line stays visible after answering, because only a script can hide it. Accepted: it never blocks anything.
- It sits last in keyboard order. When an action needs an answer (checkout, live stream, chat), that action shows its own inline confirm (section 4.8), so nobody has to tab through the whole page.

### 4.7 What happens to `/age-gate`

- Every request to `/age-gate`, with or without the cookie, gets a **308** in `src/proxy.ts` to `safeInternalPath(callbackUrl ?? returnTo)`. If the target's path is `/age-gate` itself, the target is `/`. Old bookmarks and any indexed gate URLs land on the real page, and engines drop the gate URLs.
- Delete `src/app/age-gate/` (`page.tsx`, `AgeGateClient.tsx`) and the unused store `src/stores/age-gate.ts` with its re-export in `src/stores/index.ts:4`.
- Remove the proxy's cookie redirect (`src/proxy.ts:57-67`) and the "verified visitor on the gate goes home" redirect (`:69-71`). Nothing else in the proxy redirects for age.

### 4.8 Checkout, and the loop that must not happen

Today `src/app/checkout/page.tsx:27-31` redirects to `/age-gate?returnTo=/checkout` when the cookie is empty. With `/age-gate` now redirecting back to its target, that would loop forever: `/checkout` → `/age-gate?returnTo=/checkout` → `/checkout` → …

New design (Engineer's call):

1. Delete the check and the `cookies` import from `src/app/checkout/page.tsx`.
2. **The hard check moves to the two routes that start a payment.** `POST /api/orders` (`src/app/api/orders/route.ts`) and `POST /api/subscriptions` (`src/app/api/subscriptions/route.ts:36`, which opens a Stripe subscription checkout) answer `403 { code: 'AGE_CONFIRMATION_REQUIRED' }` when `hasAdultConfirmation()` is false. These are the first server checks that cannot be skipped by calling the API directly. A future mobile app satisfies the same helper with its own signal. Not covered, because they take no money: `POST /api/consultations` (creates a `pending` booking only) and `POST /api/gift-cards` (admin only). Engineer's call.
3. A small shared component `src/components/age/AdultConfirmInline.tsx` ("calo. is for adults. Confirm to place your order." plus the same Yes button). `CheckoutClient.tsx` shows it before the payment step when the flag is missing, and `src/app/checkout/payment/page.tsx` shows it if the order request comes back with that code. `/subscriptions` is unlinked; on that code it shows the same component.
4. Nothing in the app links or redirects to `/age-gate` any more. A test enforces that (section 14).

Existing order- and subscription-route tests that post without the cookie need it added.

### 4.9 What must not start before an answer

| Thing | Today | In this piece? |
|---|---|---|
| Live stream joining | `/live/[streamId]` connects the socket, emits `join_stream` and mounts LiveKit with audio on load (`src/app/live/[streamId]/StreamViewerClient.tsx:169-184`, `:386-389`) | **Yes.** The viewer waits for confirmation and shows `AdultConfirmInline` instead of the player. |
| Product chat (widget) | Creates a `chatbot_session` id in localStorage on every page load (`src/components/chatbot/ChatbotWidget.tsx:72-81`) | **Yes.** The id is created when the widget is first opened, and opening it before an answer shows `AdultConfirmInline` inside the panel. |
| Anonymous support chat | `/support` starts a session on "Start Anonymous Chat" | **Yes.** Same inline confirm before the session starts. |
| Cookie banner | Appears after 1 second on every page (`src/components/layout/CookieConsent.tsx:13-22`) | **Yes.** It waits until the age line is answered, so the two never stack. |
| Blog post view counter | A database write on every render (`src/app/blog/[slug]/page.tsx:48-52`) | No. Piece 2. There are no posts today. **Rule: publish no post before piece 2 lands.** |
| Product view counter | Client call on product pages (`SocialProof.tsx:30`) | No. Piece 3. |
| Browsing, cart, product APIs | Run normally | Not gated. The content is public anyway. |

All three gated items use one client hook, `useAdultConfirmed()` in `src/lib/age/client.ts`, built on `useSyncExternalStore` with a server snapshot of `false`, so hydration never mismatches.

### 4.10 The second wall on "Kink & Fetish"

`src/app/shop/[category]/CategoryClient.tsx:50,87-100` replaces that category's products with a consent box whose button has no click handler, so its products can never be seen. The site-wide line now covers the same ground. Remove the box. **Owner decision (2026-12-08):** the category is open to customers and kept out of search (section 6).

## 5. Indexability: one switch, off by default

### 5.1 The rule

A response may be indexed only when **both** are true:

1. the request's `Host` header, lowercased and without a port, is exactly `calo.one`; and
2. the runtime setting `SEARCH_INDEXING` is exactly `on`.

Everything else is "not indexable": staging, `www.calo.one`, a missing or misspelt setting, any other host. One function decides it, `isIndexable(host)` in `src/lib/seo/site.ts`, and three places call it: `src/proxy.ts`, `src/app/robots.ts`, `src/app/sitemap.ts`. The setting is read with a variable key (`process.env[name]`) so no build step can freeze it.

Caddy passes the original `Host` header to the app (Caddy's default). This was not observed at run time. It fails closed: if the app saw another host, production would simply stay "do not index", and the launch-day check in section 17 step 6 would catch it.

### 5.2 Where the switch lives and how the founder flips it

- It is one line in production's settings file on the server, `/srv/calor/env`: `SEARCH_INDEXING=on`. Absent means off. Add a commented entry to `deploy/env.example` explaining it.
- To flip it, append the line, then restart the release that is already live. Two commands from the Mac:

  ```sh
  ssh root@SERVER "printf '\nSEARCH_INDEXING=on\n' >> /srv/calor/env"
  ssh root@SERVER "su -s /bin/sh deploy -c 'cd /srv/calor/current && sh deploy/rollout.sh production \$(basename \$(pwd -P))'"
  ```

  The first adds one line and keeps the file's owner and mode 600. The second re-runs the live release's own rollout (`deploy/rollout.sh`; `current` links to `releases/<sha12>`): the usual backup, an empty migration, then each copy recreated one at a time, because its settings changed. Nothing is rebuilt and no new code ships.
- Two ways **not** to do it. Do not reuse the setup command at `deploy/README.md:476`: it replaces the whole secrets file with whatever is piped in. Do not use **Actions → Deploy Calor production**: it builds and ships whatever is on `main` now, so it is never a settings-only change.
- To turn it off: `ssh root@SERVER "sed -i '/^SEARCH_INDEXING=/d' /srv/calor/env"`, then the same restart command.
- This piece adds the three commands to `deploy/README.md` as a short "Search indexing switch" section. Engineer's call.
- `deploy/staging/preflight.sh` refuses a staging settings file that contains `SEARCH_INDEXING=on`. Belt and braces: the host check already makes staging non-indexable.

### 5.3 The header, set per request in the proxy

`src/proxy.ts` sets `X-Robots-Tag` on **every** response it produces, including the `/api/` early return (`:33-55`), the `/age-gate` 308 and the login redirect (`:74-82`):

| Deployment | Route class (section 6) | `X-Robots-Tag` |
|---|---|---|
| Not indexable | any | `noindex, nofollow` |
| Indexable | INDEX | none |
| Indexable | NOINDEX utility | `noindex` |
| Indexable | PRIVATE | `noindex, nofollow` |

Proxy headers do reach prerendered pages (seen live: `x-frame-options` together with `x-nextjs-prerender` on `/our-story`).

Gaps, accepted (Engineer's call): paths the matcher skips (`/images/*`, `/_next/*`, files in `public/`) get no proxy header. Product photos on production could be indexed before launch. They are photos, and image search is wanted after launch anyway. Staging still gets the Caddy header on everything.

### 5.4 Staging

- `deploy/sites/calor-staging.caddy:10,23,36` keeps `header X-Robots-Tag "noindex, nofollow"`. On staging the proxy sends the same value; two identical header lines are harmless.
- **No blanket `Disallow` on staging.** A crawler that obeys `Disallow` never sees the `noindex`, and Google says such a page "can still appear in search results".
- Staging becomes readable by anyone once the gate goes, including AI fetchers that ignore `noindex`. Section 15 recommends Cloudflare Access for the three staging hosts.

### 5.5 robots.txt

- Delete `public/robots.txt`. A file in `public/` silently wins over the app route (`node_modules/next/dist/server/lib/router-utils/filesystem.js:398-417`).
- New `src/app/robots.ts` with `export const dynamic = 'force-dynamic'`. It reads the host with `headers()`.
- The proxy matcher keeps skipping `robots.txt` (`src/proxy.ts:12`). That is fine: `robots.ts` makes the decision itself.

Not indexable (staging, and production while the switch is off):

```
User-Agent: *
Allow: /
```

Indexable. Three groups with identical rules, so the AI decision is visible and the six-month review is a one-group edit. Next writes one `User-Agent:` line per name in a group (`node_modules/next/dist/build/webpack/loaders/metadata/resolve-route-data.js:35-41`). A crawler obeys only the most specific group naming it, so every group repeats the same rules.

```
User-Agent: *
User-Agent: Googlebot
User-Agent: Bingbot
User-Agent: Applebot
User-Agent: OAI-SearchBot
User-Agent: Claude-SearchBot
User-Agent: PerplexityBot
User-Agent: Amzn-SearchBot
User-Agent: Meta-WebIndexer
User-Agent: facebookexternalhit
User-Agent: Twitterbot
Allow: /
Disallow: /api/
Disallow: /admin
Disallow: /account/
Disallow: /checkout
Disallow: /host
Disallow: /returns

User-Agent: ChatGPT-User
User-Agent: Claude-User
User-Agent: Perplexity-User
User-Agent: Meta-ExternalFetcher
User-Agent: Amzn-User
Allow: /
Disallow: /api/
(same Disallow lines)

User-Agent: GPTBot
User-Agent: ClaudeBot
User-Agent: Google-Extended
User-Agent: Applebot-Extended
User-Agent: Meta-ExternalAgent
User-Agent: Amazonbot
User-Agent: CCBot
Allow: /
Disallow: /api/
(same Disallow lines)

Sitemap: https://calo.one/sitemap.xml
```

In `robots.ts` the three groups are named in code: search, live answers, training. Next's robots serializer has no comment field, so the names live in the code and in this document.

`Disallow: /account/` keeps the trailing slash so the login page `/account` stays crawlable and its `noindex` is seen. Share-link pages (`/registry/*`, `/wishlist/*`, `/order/*`) are deliberately **not** disallowed, for the same reason.

### 5.6 sitemap.xml

New `src/app/sitemap.ts` with `export const dynamic = 'force-dynamic'`. Without it, Next runs metadata routes during `next build` (`node_modules/next/dist/export/routes/app-route.js:75-79`), and the Docker build has only a placeholder database (`Dockerfile:14-15`): the build would fail, or bake an empty sitemap into the image forever.

- Not indexable: `notFound()` (a 404; `node_modules/next/dist/server/route-modules/app-route/module.js:458-462`).
- Indexable: absolute URLs on `https://calo.one`. No `priority`, no `changefreq`. No `try/catch` around the queries: a database failure must be a 500 that crawlers retry, not an empty sitemap.

| Source | Filter | URL | `lastmod` |
|---|---|---|---|
| Static | fixed list | `/`, `/shop`, `/our-story`, `/legal/privacy`, `/legal/terms`, `/legal/cookies`, `/legal/returns`, `/legal/discreet-billing` | none |
| Products | `published: true` (same as the page, `src/app/product/[slug]/page.tsx:21`) | `/product/{slug}` | none. `updatedAt` moves on every view and order. |
| Categories | at least one published product, and not in the NOINDEX category list (section 6) | `/shop/{slug}` | none (no timestamps on the model) |
| Blog | `published: true, publishedAt <= now`, only when at least one exists; then also `/blog` | `/blog/{slug}` | `publishedAt` |

Blog paths come from one function so piece 2 changes them to `/journal` in one place. Wishlists, registries, orders, streams and bundles are never listed.

### 5.7 The site URL

`https://calo.one` is a constant, `SITE_URL` in `src/lib/seo/site.ts`, used for `metadataBase`, canonicals, `og:url`, the sitemap, robots and JSON-LD. Not an environment variable: the build-time value cannot be verified, and a staging page naming production as its canonical is the safe direction. It replaces the literals at `src/app/layout.tsx:64,91,92,98`. (The CORS list in `src/proxy.ts:38` stays as it is.)

### 5.8 Prerendered pages stay static

Today the build prerenders 28 pages: `.next/prerender-manifest.json` has 31 entries, three of which are not pages (`/_global-error`, `/_not-found`, `/api/exchange-rates`). This piece deletes `/age-gate` and `/pitch`, so **26 pages must still be prerendered afterwards**: the same list minus those two. Several are private or unfinished (`/account/security`, `/checkout/payment` and others); the count is about speed, not indexing.

Rules for this piece:

- No `cookies()` or `headers()` in the root layout or any shared component. Only `robots.ts`, `sitemap.ts` and route handlers read the request.
- The age line and head script are constant markup.
- A CI step after `bun run build` (`scripts/check-prerender.mjs`, called from `.github/workflows/ci.yml` after the Build step) fails if `.next/prerender-manifest.json` is missing any of the 26 pages (a list kept in the script), or lists `/robots.txt` or `/sitemap.xml`. Engineer's call.

## 6. Route policy

One ordered table in `src/lib/seo/route-policy.ts` drives the proxy header. **Anything not in the table is NOINDEX.** Page-level data conditions (an empty category, an empty journal) are handled by the page's own `robots` metadata; those pages are all request-time (`force-dynamic`), so that is safe.

| Class | Header when indexable | In sitemap | Routes |
|---|---|---|---|
| **INDEX** | none | yes | `/`, `/shop`, `/shop/[category]` (page sets `noindex` when it has no published product), `/product/[slug]`, `/our-story`, `/legal/privacy`, `/legal/terms`, `/legal/cookies`, `/legal/returns`, `/legal/discreet-billing`, `/blog` and `/blog/[slug]` (page sets `noindex` while there are no posts; piece 2 moves them to `/journal`) |
| **NOINDEX utility** | `noindex` | no | `/search`, `/account` (the login page only), `/forgot-password`, `/track-order`, `/support`, `/sitemap.xml` |
| **NOINDEX unfinished** | `noindex` | no | `/features`, `/changelog`, `/experience`, `/members`, `/consultations`, `/quiz`, `/subscriptions`, `/live`, `/live/[streamId]`, `/size-guide`, `/digital`, `/gifts`, `/gift-cards`, `/shop/bundles`, `/shop/kink-fetish` (Owner decision 2026-12-08: kept out of search, see below) |
| **PRIVATE** | `noindex, nofollow` | no | `/account/*`, `/admin*`, `/host*`, `/checkout*`, `/returns`, `/wishlist/[code]`, `/order/[reference]`, `/reset-password`, `/verify-email`, `/age-gate` (redirect), `/api/*` |
| **Redirect** | — | no | `/education` → 308 → `/shop/education-media` (same products; `next.config.ts` `redirects()`). Engineer's call. |
| **Switched off** | `noindex, nofollow` on the 404 | no | every path in `SWITCHED_OFF_PATHS` (`src/lib/switched-off.ts`): `/registry*`, `/account/{wellness,vip,couple,toys}*`, `/admin/{vip,wellness-test}*`, `/api/{wellness,vip,couples,registry}*`. The route table reads that list; it is not repeated. |
| **Gone** | — | no | `/pitch`, `/api/pitch-deck` (section 13, done in PR #16) |

A page moves from NOINDEX to INDEX when it is finished and every claim on it is true. That is a one-line change in the table plus a sitemap entry.

**Products in a category kept out of search.** Owner decision (2026-12-08): Kink & Fetish stays out of search, because Google's SafeSearch advises keeping explicit pages apart from the rest of a site and those are the pages most likely to be judged explicit. Its products get the same treatment as the category: one list, `SEARCH_EXCLUDED_CATEGORIES = ['kink-fetish']` in `src/lib/seo/route-policy.ts`, and a product whose category is on it sends `noindex` (a page-level `robots` rule, since the path alone cannot tell) and is left out of the sitemap. Its share card is the neutral one, as for every product. Products in `/shop/bundles` are not covered: that page is noindex because it is unfinished, not because it is sensitive (Engineer's call). The product rule, the sitemap filter and their tests (section 14) cover this list. Opening the category later is one line; review it once the site is live and Google's classification can be seen.

## 7. Navigation: what goes, what stays

Unfinished pages stay reachable by URL but are no longer linked. Engineer's call; **Owner to confirm** the list (it decides which features are public at launch).

| Place | Stays | Removed |
|---|---|---|
| Main navigation (`src/components/layout/Navigation.tsx:10-18`) | Shop, with its category menu | Live, Features, Quiz, Subscriptions, Consultations, Gifts |
| Footer "Shop" column (`Footer.tsx:3-12`) | all eight categories | — |
| Footer "Features" column (`Footer.tsx:14-22`) | — | the whole column (All Features, VIP Program, Wellness Platform, Gift Registry, Live Shopping, AI Recommendations, AR Experience) |
| Footer "Help" column (`Footer.tsx:24-29`) | Track Order, Returns, Discreet Billing, Support | — |
| Footer "Company" column (`Footer.tsx:31-39`) | Our Story, Blog (renamed in piece 2) | Become a Member, Gift Cards, Bundles, Size Guide, Changelog |
| Footer social icons (`Footer.tsx:41-73`) | — | all four. They point at the networks' home pages, not calo. profiles. They come back when real profiles exist. |
| Home marquee links (`src/components/home/Marquee.tsx:6-7`) | — | `/returns` (login only) and `/gift-cards` targets change to `/legal/discreet-billing` |
| Home hero buttons (`src/components/home/Hero.tsx:84-95`) | "Explore Collection" → `/shop` | "Shop Gift Sets" → `/gifts`. The hero keeps one button. |
| Home features grid (`src/components/home/FeaturesShowcase.tsx`) | Personalized Curation (`/shop`), Absolute Privacy (`/account/packaging`) | Live Experiences, Virtual Try-On (section 12 row 12), and the "Explore All Features" button → `/features` (`:120`) |

**Settled.** Wellness, VIP, Gift Registry and Couples are switched off (PR #17): their home cards, the `VIPTeaser` section and their footer and account-menu links are already gone. The guard test `src/__tests__/proxy/switched-off.test.ts` keeps them unlinked.

The production catalogue is empty today, so after the 404 work every category link answers 404 on production until products are loaded. That is a launch condition (section 16), not a defect of this piece.

## 8. Metadata and share cards

### 8.1 Root layout (`src/app/layout.tsx:36-74`)

| Key | New value |
|---|---|
| `metadataBase` | `new URL('https://calo.one')`. Fixes the `http://localhost:3000` share images (Next's fallback, `node_modules/next/dist/lib/metadata/resolvers/resolve-url.js:44-49`). |
| `title` | `{ default: 'calo.', template: '%s \| calo.' }`. Pages without a title (mostly utility and private pages) show just "calo.", which is neutral. |
| `description` | the home description (8.4) |
| `openGraph` | `siteName: 'calo.'`, `type: 'website'`, the **neutral** title and description (8.3), the default image. **No `url`.** Today `url: 'https://calo.one'` (`:64`) makes every page claim to be the home page. |
| `twitter` | `card: 'summary_large_image'`, neutral title and description, default image |
| `manifest` | `'/site.webmanifest'` |
| `keywords`, `authors` | removed. Search engines ignore `keywords`. Engineer's call. |
| JSON-LD `<script>` (`:84-102`) | removed from the layout; Organization moves to the home page (section 10) |

`export const viewport = { themeColor: '#FAF8F5' }`. `public/site.webmanifest`: `name` and `short_name` "calo.", `theme_color` and `background_color` `#FAF8F5` (today both names are empty).

### 8.2 One helper for page metadata

A page that sets `openGraph` replaces the parent's whole `openGraph` object (`node_modules/next/dist/lib/metadata/resolve-metadata.js:167-189`). So every INDEX page builds its metadata through one helper, `pageMetadata({ path, title, description, card })` in `src/lib/seo/metadata.ts`. It returns `title`, `description`, `alternates.canonical`, a complete `openGraph` and a complete `twitter`.

- **Canonical:** absolute, self-referencing, path only, no query string: `https://calo.one{path}`. Only INDEX pages get one. That one rule also removes duplicates from tracking parameters, `?category=` and `?_rsc=`.
- **`og:url`:** equal to the canonical.
- **`card: 'full'`:** `og:title` and `og:description` are the page's own.
- **`card: 'neutral'`:** `og:title` and `og:description` are the neutral pair. The `<title>` and meta description stay descriptive (Owner decision).

### 8.3 Share cards

| Page | Card | og:title / og:description | og:image |
|---|---|---|---|
| Home | full | home title and description | default card |
| `/shop`, `/our-story`, `/legal/*` | full | page title and description | default card |
| Journal guides (piece 2) | full | guide title and description | guide image, else default |
| `/product/[slug]` | **neutral** | neutral pair | default card |
| `/wishlist/[code]`, `/registry/[slug]` | **neutral** | neutral pair | default card |
| `/shop/[category]` | **neutral** (Engineer's call, **Owner to confirm**: a category name in a chat preview says what someone was browsing) | neutral pair | default card |
| Everything else | inherits the root, which is neutral | neutral pair | default card |

**Owner to confirm**, neutral pair proposal: title "calo.", description "Shared with you from calo."

Default card: `public/images/og/default.png`, 1200 × 630, under 600 KB. Warm-white `#FAF8F5` ground, the wordmark "calo" in Cormorant Garamond light with a terracotta `#C4785A` dot, nothing else. No photograph, so it is safe wherever a link is pasted. Declared with `og:image:width`, `og:image:height` and `og:image:alt` ("calo."). It sits under `public/images/`, which the proxy skips, so preview fetchers always get it. A static file, because generating it with `next/og` needs TTF or OTF fonts and the repo has only `.woff2`.

Trade-off, accepted: Google also reads `og:image` as a thumbnail source. Product pages will offer the wordmark there; their JSON-LD still carries the product photos.

### 8.4 Titles and descriptions for INDEX pages

**All copy below is a proposal for the founder to edit.** House voice: calm, warm, short, nothing explicit. The template adds " | calo." to every title except the home page.

| Route | Title | Description |
|---|---|---|
| `/` (absolute title) | calo. — the private home for intimacy | A calm, private place to shop for intimacy and wellness. Plain packaging, and a neutral name on your card statement. |
| `/shop` | Shop | Everything calo. carries, in one place. Sent in plain packaging. |
| `/shop/[category]` | `{category.name}` | `{category.description}`; if empty: "{name} at calo. Sent in plain packaging." |
| `/product/[slug]` | `{product.metaTitle \|\| product.name}` | `{product.metaDescription \|\| product.shortDescription}`, else the first 155 characters of `fullDescription` cut at a word |
| `/our-story` | Our story | Why calo. exists, and how we keep your private life private. |
| `/legal/privacy` | Privacy policy | What we collect, why we need it, and how we keep it private. |
| `/legal/terms` | Terms of service | The terms that apply when you use calo. and buy from us. |
| `/legal/cookies` | Cookie policy | The cookies calo. uses, and what each one is for. |
| `/legal/returns` | Returns policy | Unopened products can come back within 30 days. What qualifies, and how a return works. |
| `/legal/discreet-billing` | Discreet billing | What your card statement and your parcel show, and what they never show. |
| `/blog` | Journal | Plain-spoken guides to intimacy, care and choosing well. |
| `src/app/not-found.tsx` | Page not found | — |

`metaTitle` and `metaDescription` already exist on `Product` and the admin form fills them; no page reads them today.

### 8.5 The 28 hard-coded suffixes

With a template, today's titles would read "Support Chat | calo. | calo.". In the same change, remove the suffix from all 28 files:

`src/app/account/{couple,referrals,rewards,support,toys,wellness,wishlist}/page.tsx`, `src/app/{changelog,consultations,experience,features,quiz,returns,subscriptions,support}/page.tsx`, `src/app/product/[slug]/page.tsx` (`:46,54,57`, "| Calōr"), `src/app/registry/page.tsx`, `src/app/registry/new/page.tsx`, `src/app/registry/[slug]/page.tsx` (`:19`), `src/app/registry/[slug]/manage/page.tsx`, `src/app/wishlist/[code]/page.tsx` (`:24`), `src/lib/public-metadata.ts` (`:8,15`), and six admin pages: `src/app/admin/{analytics,campaigns,campaigns/[id],campaigns/new,changelog,email-test}/page.tsx`.

The admin layout (`src/app/admin/layout.tsx`, a Server Component) gets its own template, `%s | calo. Admin`. Update the expectation at `src/__tests__/api/data-exposure.test.ts:223`.

### 8.6 Client-component pages

Ten pages and two section layouts are client components and cannot export metadata (`node_modules/next/dist/lib/metadata/types/metadata-interface.d.ts:8`). **None of them is an INDEX page**, and their `noindex` now comes from the proxy header, so **no new server layouts are needed** in this piece. They show the root default title "calo.". Engineer's call.

### 8.7 Metadata for crawlers that read only the `<head>`

Next may stream metadata into `<body>` for any user agent not on its "HTML-limited" list (`node_modules/next/dist/server/lib/streaming-metadata.js:24-31`). The list (`node_modules/next/dist/shared/lib/router/utils/html-bots.js`) has Bingbot, Applebot, the Facebook, X, LinkedIn, Slack, Discord and WhatsApp preview bots, but not GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, TelegramBot or Pinterest.

Set `htmlLimitedBots` in `next.config.ts`. **It replaces the default list**, so the value is the default pattern copied verbatim from `html-bots.js`, plus:
`GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-SearchBot|Claude-User|PerplexityBot|Perplexity-User|TelegramBot|Pinterest|Amzn-SearchBot|Meta-WebIndexer|Meta-ExternalFetcher|CCBot`. Googlebot is added too: it runs JavaScript, but on a cold request the metadata would otherwise stream into `<body>`, and the Kink & Fetish product and empty-category `noindex` rely on that metadata (final review, 2026-12-08).

## 9. Real 404s

Unknown records answer a real 404 with `notFound()`. There is no `loading.tsx` under `src/app`, so the status is a true 404, as it already is for blog posts. Next adds `noindex` to 404s.

| Route | Today | Change |
|---|---|---|
| `/product/[slug]` | 200 "Product not found" (`page.tsx:138-156`); `generateMetadata` returns "Product Not Found \| Calōr" (`:44-48`) | `notFound()` in both. Covers unpublished and upper-case slugs. |
| `/shop/[category]` | 200 "Category not found" (`page.tsx:52-70`) | `notFound()` |
| `/registry/[slug]` | 200 "Registry Not Found" when missing or not active (`page.tsx:64-70`) | `notFound()`. A password-protected registry still answers 200 with its password form. |
| `/order/[reference]` | 200 "Order not found" (`page.tsx:27-40`) | `notFound()` |
| `/live/[streamId]` | 200 for any id: a five-line wrapper with no data (`page.tsx`) | The page becomes a Server Component that looks up the stream id (`select: { id: true }`) and calls `notFound()` when missing, then renders the client viewer as before |

`src/app/not-found.tsx` gets `metadata = { title: 'Page not found' }`.

## 10. Structured data

### 10.1 Rules for every block

- One component renders every block: `src/lib/seo/json-ld.tsx`, `<JsonLd data={…} />`. It escapes `<` as `<`, as the Next.js 16.1.3 JSON-LD guide shows (`docs/01-app/02-guides/json-ld.mdx:9-13,34` at tag `v16.1.3`). Today `src/app/layout.tsx:86-100` and `src/app/product/[slug]/page.tsx:194` use bare `JSON.stringify`.
- Builders are pure functions in `src/lib/seo/structured-data.ts` (rows in, object out), so vitest tests them without the app.
- Every URL is absolute on `https://calo.one`: `new URL(value, SITE_URL).href`.
- A property is emitted only when its source has a real value and the same fact is visible on the page. Never `""`, `[]`, `0` or a made-up default.
- **Never** emit the viewer counter, view counts, "sold" counts, badges or any number that is not stored and real.
- **No `FAQPage`.** Google withdrew the FAQ rich result on 7 May 2026. Visible question-and-answer text stays.

### 10.2 Home page only: OnlineStore and WebSite

Google recommends the Organization block on the home page, not every page, and the `OnlineStore` subtype for shops. One `@graph` on `src/app/page.tsx`:

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "OnlineStore",
      "@id": "https://calo.one/#organization",
      "name": "calo.",
      "url": "https://calo.one",
      "logo": "https://calo.one/images/brand/calo-logo-512.png",
      "description": "A calm, private place to shop for intimacy and wellness.",
      "contactPoint": { "@type": "ContactPoint", "contactType": "customer service", "url": "https://calo.one/support" }
    },
    {
      "@type": "WebSite",
      "@id": "https://calo.one/#website",
      "name": "calo.",
      "alternateName": "calo",
      "url": "https://calo.one",
      "publisher": { "@id": "https://calo.one/#organization" }
    }
  ]
}
```

- Left out until real data exists: `sameAs` (today an empty array), `email`, `legalName`, `address`, `telephone`, return and shipping policy. No `SearchAction` (Google retired the sitelinks search box).
- `alternateName: "calo"` helps Google show the site name without the dot. **Owner to confirm.**
- The logo is a new file (section 11). The current one shows "CALŌR".

### 10.3 Product, on `/product/[slug]`

| Property | Source | Note |
|---|---|---|
| `@id` | `https://calo.one/product/{slug}#product` | |
| `name` | `Product.name` | |
| `description` | `shortDescription`, else `fullDescription` cut at a word, at most 300 characters | both are visible |
| `image` | every `ProductImage.url` in `sortOrder`, absolute | today relative (`/images/products/…`) |
| `sku` | the offered variant's `sku`, only if it has no whitespace | Google rejects whitespace |
| `category` | `Category.name` | |
| `material` | `Product.materialInfo`, only when filled | shown on the page |
| `hasAdultConsideration` | `https://schema.org/SexualContentConsideration` | Google: merchants of adult-oriented products "must use this property". It does not affect organic web search. One function, `isAdultOriented(product)`, returns `true` for every product for now. **Owner to confirm** the rule (all products, or per category, or the existing unused `Product.isRestricted` flag). |
| `offers` | `Offer` with `url` (the product URL), `price` (offered variant's `price / 100`, two decimals), `priceCurrency: "USD"` (orders are charged in USD, `src/app/api/orders/route.ts:210`), `availability`, `itemCondition: NewCondition`, `seller: { "@type": "OnlineStore", "@id": "https://calo.one/#organization", "name": "calo." }` | |
| `aggregateRating` | average and count of `Review` rows where `isApproved` | only when the count is above 0; same numbers as the visible summary (keeps today's guard, `page.tsx:181-187`) |

- **Removed:** `brand: { name: 'CALOR' }` (`page.tsx:172`). calo. resells other makers' products and `Product` has no maker field (`prisma/schema.prisma:13-76`). Writing "calo." as the brand would misstate who made it. `brand` comes back when a maker field exists and is filled.
- **The whole block is omitted** when the product has no image or no variant with a price above 0. Today a product with no variant would claim `"price": "0.00"`.
- **Availability matches checkout.** One function, `isPurchasable(product, variant)` in `src/lib/catalog/availability.ts`: digital products are always available; otherwise the variant's `stock > 0`. That is the rule checkout applies to every line the site sends: checkout reads `variant.stock` when a line carries a variant id, and `product.inventoryCount` only when it does not (`src/lib/orders/pricing.ts:110-112,123`). Both add-to-bag buttons send the variant id (`ProductDetailClient.tsx:320`; `ProductCard.tsx:74` sends `variants[0].id`, or `''` when there is no variant, which checkout rejects as `NO_PRICE`). So the `inventoryCount` branch is reached only by direct API calls; it stays as it is. Engineer's call. The product page's "Out of Stock" (`ProductDetailClient.tsx:256-258`) uses the same function. Today the JSON-LD reads `inventoryCount`, the page reads both counters, and digital products show as out of stock.
- **The offered variant is stable.** `getProduct` orders `variants` by `id` (today no `orderBy`, `page.tsx:24`), so "first variant" is the same on every request. Engineer's call.
- Not emitted yet: `brand`, `gtin`/`mpn`, individual `review`, `priceValidUntil`, strikethrough prices, `shippingDetails`, `hasMerchantReturnPolicy`, `ProductGroup`.

### 10.4 BreadcrumbList

| Page | Items |
|---|---|
| `/product/[slug]` | Home → Shop → {category} → {product, no `item`}. Mirrors the visible trail (`ProductDetailClient.tsx:423-447`). |
| `/shop/[category]` | Home → Shop → {category, no `item`}. The page gets a matching visible trail in place of "Back to Shop" (`CategoryClient.tsx:57-63`), because markup must describe what is visible. Engineer's call. |

Journal posts get theirs in piece 2.

## 11. Brand strings and artwork

**Rule:** every customer-visible "CALOR", "Calōr" or "CALŌR" becomes "calo.". Identifiers stay, because renaming them signs people out, empties carts or breaks deploys: cookie names (`calor_session`, `calor_age_verified`, `calor_consent`), storage keys (`calor-cart` and the rest), token issuers, Redis prefixes, container and image names, the `X-Origin: calor` header.

| Where | Today | Change |
|---|---|---|
| `src/app/product/[slug]/page.tsx:46,54,57` | "… \| Calōr" | template (8.5) |
| `src/app/product/[slug]/page.tsx:172` | brand "CALOR" in JSON-LD | removed (10.3) |
| `src/app/members/page.tsx:47` | H1 "CALOR Members" | "calo. members" (page stays unlinked and noindex) |
| `src/app/pitch/page.tsx`, `src/app/api/pitch-deck/route.ts` | "CALOR" ×10 | deleted (section 13) |
| `src/app/api/chatbot/route.ts:618` | matches "what is calor" | also match "what is calo" |
| `prisma/seed.ts:77` | "the CALŌR Connect app" | "the calo. Connect app" |
| `prisma/seed-knowledge.ts:25,68,75,118,167,168,189,246` | "CALŌR", "CALOR LLC" | "calo."; the statement name reads `STATEMENT_DESCRIPTOR` from `src/lib/discretion.ts:3` ("CALO CO") |
| `seed-phase5.ts:237` | "CALŌR gift cards" | "calo. gift cards" |
| Comments: `src/app/globals.css:7,111`, `src/components/ui/sonner.tsx:5`, `src/lib/features.ts:2` | "CALŌR" | "calo.", so a source scan can enforce the rule |

Seed files only change new databases. If the chatbot knowledge was ever seeded into staging or production, those rows need the same edit through the admin or a reseed. The founder should know which databases hold it (section 19).

### 11.1 Artwork

Every icon file shows the old wordmark "CALŌR": `public/favicon.ico`, `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png`, `android-chrome-192x192.png`, `android-chrome-512x512.png`. The Organization JSON-LD names one of them as the logo (`src/app/layout.tsx:92`).

| In this piece (Engineer's call, **Owner to confirm**) | Needs a designer (later) |
|---|---|
| Interim files at the same six paths: a lowercase "c" with a terracotta dot, cream on charcoal, square. Made once from the repo's own Cormorant Garamond font and committed as PNG and ICO. No customer sees "CALŌR" again. | The real icon set and app icon (the vision asks for a neutral, swappable app icon) |
| `public/images/brand/calo-logo-512.png`: the wordmark "calo." on warm-white, 512 × 512, for the Organization logo | A final logo file |
| `public/images/og/default.png` (8.3) | A designed share card, if wanted |

The designer replaces the files at the same paths. No code changes then.

## 12. Untrue visible claims

**Rule** (vision rule 5: "Every promise the UI or legal pages make is true in the code"): each claim is removed, or replaced by a true line. Replacement lines are **proposals, Owner to confirm**. Assistants quote visible text, so this matters as much as markup.

**One returns rule.** `/legal/returns` is the truth (`src/app/legal/returns/page.tsx:17,51,60`): 30 days, unopened products only; a prepaid label for faulty or wrong items, otherwise the customer pays return postage; refunds within 5–7 business days of receiving the return. Every other statement is made to agree.

| # | File:line | Today | Fact | Change |
|---|---|---|---|---|
| 1 | `src/components/home/Philosophy.tsx:5-6` | "12k+ Products curated and reviewed" | staging has 17 products, production none | remove |
| 2 | `Philosophy.tsx:15-16` | "48h Average delivery time" | no carrier data; product pages say {n} business days, normally 5 | remove |
| 3 | `Philosophy.tsx:20-21` | "30-day No-questions returns" | unopened only | "30 days — to return unopened items" |
| 4 | `Philosophy.tsx:10-11` | "100% Discreet packaging on every order" | plain packaging is the default, and a customer can change it | "Plain — packaging, by default" |
| 5 | `Philosophy.tsx` (new tile) | — | card payments show `CALO CO` (`src/lib/discretion.ts:3`) | add "CALO CO — on your card statement", so the section keeps three true tiles |
| 6 | `src/components/home/Marquee.tsx:8` | "Age-verified. Privacy-first." | it is a self-declaration, not verification | "Privacy first." |
| 7 | `Marquee.tsx:9` | "New arrivals every week" | nothing backs it | remove |
| 8 | `Marquee.tsx:10` | "Curated by intimacy experts" | no expert exists anywhere in the data | remove |
| 9 | `src/components/home/GiftSets.tsx:21-44` | placeholder "Date Night Duo — $75" card linking to a product that does not exist | the product is invented in code | remove the placeholder; hide the section when there are no gift products |
| 10 | `VIPTeaser.tsx` | — | — | done: the component was deleted with VIP (PR #17) |
| 11 | `VIPTeaser.tsx` | — | — | done (PR #17) |
| 12 | `src/components/home/FeaturesShowcase.tsx:18-19,42-43` | "Live Experiences"; "Virtual Try-On … augmented reality" | live shopping is not launched; the try-on is a demo | remove both cards until they launch |
| 13 | `src/app/returns/ReturnsClient.tsx:232` | "30-day hassle-free returns" | unopened only | "30 days to return unopened items" |
| 14 | `ReturnsClient.tsx:245-246` | "Free Return Shipping — On all domestic returns" | free only for faulty or wrong items | "Free return label — for faulty or wrong items" |
| 15 | `src/app/api/chatbot/route.ts:719` | "unused items in original packaging. Free returns on orders over $50." | as above | the `/legal/returns` rule, in one sentence, with a link to it |
| 16 | `prisma/seed-knowledge.ts:43` | free returns over $50; refunds in 3–5 days | as above | the `/legal/returns` rule |
| 17 | `prisma/seed-knowledge.ts:11` | free shipping over $50; express $9.99; overnight $19.99 | one flat $12 rate, free from $75 (`pricing.ts:4-5`) | match `pricing.ts` |
| 18 | `prisma/seed-knowledge.ts:25,75` | statement shows "CALOR LLC" | `CALO CO` | read `STATEMENT_DESCRIPTOR` |
| 19 | `prisma/seed-knowledge.ts:189` | "We verify age during account creation and checkout" | self-declaration | "We ask you to confirm you are an adult." |
| 20 | `src/app/support/SupportChatClient.tsx:176` | "Conversation not stored after session ends" | the chat service stores sessions and messages (`mini-services/support-chat/index.ts:172,222,240`) | remove |
| 21 | `SupportChatClient.tsx:177` | "Bank-grade encryption" | marketing term | "Sent over an encrypted connection" |
| 22 | `SupportChatClient.tsx:189` | "Available 24/7. Average response time under 2 minutes." | no rota or measurement exists | "We reply as soon as we can." (**Owner to confirm** real hours) |
| 23 | `src/app/consultations/page.tsx:7` | description: "certified wellness experts" | no certification on record | "A private conversation about the products, at your own pace." |
| 24 | `src/app/education/page.tsx:41,58` | "Written by experts"; "led by relationship therapists" | nothing backs it | page redirected to `/shop/education-media` (section 6), so the copy goes |
| 25 | `src/app/features/FeaturesClient.tsx:215-218` | "500+ Curated Products", "90+ Intuitive Features", "10K+ Trusted Community", "50+ Global Reach" | invented | remove the stats block (the page is also unlinked and noindex) |
| 26 | `src/app/our-story/page.tsx:60` | "We read the reviews, test the materials, …" | no in-house testing exists yet (the vision plans it) | "Every product in our catalogue is chosen with intention, and we consider how long it will last." |
| 27 | `src/app/api/products/[id]/views/route.ts:94` | "N wishlists" falls back to the count of stock alerts | a different number | return the real `wishlistCount` only |
| 28 | `src/app/product/[slug]/ProductDetailClient.tsx:409-417` vs `:1063-1064` | "Arrives by {today + n calendar days}" and "Delivered in {n} business days", both from `estimatedDeliveryDays` (default 5, `prisma/schema.prisma:37`; "2-5" only when it is empty) | neither comes from a carrier; one counts calendar days, the other business days, so the date is too early | one line from `estimatedDeliveryDays`: "Usually delivered in {n} business days"; drop the computed date (**Owner to confirm**) |
| 29 | `Product.badge` shown by `src/components/product/ProductCard.tsx:113` | "bestseller" chosen by hand in the admin | the store has no sales | do not display "bestseller" until sales data backs it (**Owner to confirm**) |
| 30 | `src/app/legal/cookies/page.tsx:67-92,116` | lists `calor_cart`, `calor_wishlist`, `calor_locale`, `theme_preference`, `age_verified` as cookies, and Google Analytics as a third party | the cart, wishlist and locale are browser storage; the age cookie is `calor_age_verified`; no Google Analytics exists | list the real cookies (`calor_session`, `calor_age_verified`, `calor_consent`, `oauth_state`), mention browser storage separately, remove Google Analytics, update "Last updated" (**Owner to confirm**: legal text) |
| 31 | `src/components/layout/CookieConsent.tsx:46` | "essential cookies for site functionality and age verification" | self-declaration | "…and to remember that you confirmed you're an adult." |
| 32 | Footer social links (`Footer.tsx:41-73`) | icons for Instagram, TikTok, Pinterest, X | they open the networks' home pages | removed (section 7) |

**Known conflict, kept by Owner decision:** the "N people viewing" counter (`src/components/social-proof/SocialProof.tsx:44-49,104-113`) is random (`Math.random() * 8 + 1`). It conflicts with vision rule 5 and the anti-goal "a feature that looks finished but does nothing". It stays for now, and it never enters structured data (section 10.1 and a test).

## 13. Take down `/pitch`

- Delete `src/app/pitch/` and `src/app/api/pitch-deck/`. Both answer 404 afterwards. Today `https://calo.one/api/pitch-deck` serves the PDF to anyone (live: `HTTP/2 200`, `content-disposition: attachment; filename="CALOR-Investor-Pitch-Deck-2025.pdf"`).
- Remove `'GET /api/pitch-deck'` from `PUBLIC_HANDLERS` in `src/__tests__/api/route-auth.test.ts:266`.
- Nothing public links to either. The admin-only changelog mentions them (`src/app/admin/changelog/AdminChangelogClient.tsx:66-85`); it stays as a historical record. Engineer's call.
- The repository is public (`deploy/README.md:457-459`). Deleting the files does not remove them from git history. Section 19.

## 14. Tests

All in vitest under `src/__tests__/` (`vitest.config.ts` includes `src/__tests__/**/*.test.{ts,tsx}`). There is no `e2e/` folder; nothing here uses Playwright.

| File | What it proves |
|---|---|
| `seo/site.test.ts` | `isIndexable`: true only for host `calo.one` with `SEARCH_INDEXING=on`. False for `staging.calo.one`, `www.calo.one`, switch missing, `On`, `true`, `on ` with a space. Host is lowercased and a port is stripped (`calo.one:443`). |
| `seo/route-policy.test.ts` | Every `page.tsx` under `src/app` (found with a glob) matches an explicit rule, not the default, so a new page must be classified. The INDEX set equals the list in section 6. Every static sitemap path is INDEX. `/pitch` has no rule. |
| `proxy/proxy.test.ts` (new) | A cookieless request to `/`, `/shop`, `/product/x` passes through: no redirect. `/age-gate?callbackUrl=%2Fshop` → 308 `/shop`, with and without the cookie. `returnTo` works. `//evil.example`, `/\evil.example`, `%0d%0a`, `https://evil.example` and a nested `/age-gate?...` target → 308 `/`. Protected routes without a session still redirect to `/account?redirect=…`. `X-Robots-Tag` on every exit path matches the table in 5.3, for host `calo.one` with the switch on, off, and for `staging.calo.one`. `/api/*` is always `noindex, nofollow`. |
| `proxy/matcher.test.ts` (extend) | `/sitemap.xml` runs through the proxy; `/robots.txt` and `/images/og/default.png` do not. |
| `seo/robots.test.ts` | Off: exactly `User-Agent: *` / `Allow: /`, no `Sitemap`. On: the three groups, each with the six `Disallow` lines, and the `Sitemap` line. Both `robots.ts` and `sitemap.ts` export `dynamic === 'force-dynamic'`. |
| `seo/sitemap.test.ts` | With a mocked `db`: off → throws Next's not-found error; on → only published products, only non-empty categories minus the NOINDEX ones, all URLs start with `https://calo.one/`, no `lastModified` on products, `/blog` only when a post exists. |
| `age/head-script.test.ts` | Running the exported script in jsdom sets `data-adult` for `calor_age_verified=1` and `=true`; not for an empty value, a missing cookie, or `xcalor_age_verified=1`. |
| `age/age-confirmation-route.test.ts` | `Set-Cookie` has the name, value `1`, `Path=/`, `Max-Age=31536000`, `SameSite=Lax`, and `Secure` in production; no `HttpOnly`. `fetch` → 204. Form post with a same-origin `Referer` → 303 to that path; with a foreign or missing `Referer` → 303 `/`. |
| `age/age-line.test.tsx` | Renders a `<form>` posting to `/api/age-confirmation`, has `data-nosnippet` and `data-age-line`, contains no heading element, the "No" link has `rel` containing `noreferrer`. |
| `checkout/age-confirmation.test.ts` | `POST /api/orders` and `POST /api/subscriptions` without the cookie → 403 `AGE_CONFIRMATION_REQUIRED`; with it, proceed. No file under `src/` except `src/proxy.ts` contains the string `/age-gate`. |
| `seo/not-found.test.ts` | With a mocked `db` returning nothing, the product, category, registry, order and stream pages call `notFound()`. |
| `seo/metadata.test.ts` | Root `metadataBase` is `https://calo.one`; root `openGraph` has no `url`. `pageMetadata` gives an absolute canonical equal to `og:url`; `neutral` gives the neutral pair and the default image; `full` gives the page's own. No exported `title` in `src/app` contains "\| calo." (the template adds it) except the admin template. |
| `seo/structured-data.test.ts` | Serialised output never contains `</script` (a product named `</script><script>` round-trips). No URL value starts with `/` or contains `localhost`. No `brand` key. `aggregateRating` absent at 0 approved reviews, correct at 1+. No block when there is no image or no priced variant. Availability: digital → InStock; variant stock 0 → OutOfStock. `hasAdultConsideration` present. The Product object's keys are a subset of an explicit allow-list (so no viewer count can slip in). Organization and WebSite only come from the home builder. |
| `seo/brand-strings.test.ts` | No file under `src/`, `prisma/seed*.ts` or `seed-phase5.ts` matches `/CALOR\|CALŌR\|Calōr/` (case-sensitive, so `calor_session` is fine). |
| `seo/claims.test.ts` | The removed strings do not come back: "12k+", "48h", "Curated by intimacy experts", "Age-verified", "Free Return Shipping", "Conversation not stored", "Date Night Duo". |
| `seo/html-limited-bots.test.ts` | The `htmlLimitedBots` pattern in `next.config.ts` matches sample user agents for GPTBot, ClaudeBot, OAI-SearchBot, PerplexityBot, TelegramBot, Pinterest, and every bot in Next's default list (facebookexternalhit, Twitterbot, Slackbot, WhatsApp, LinkedInBot, Bingbot, Google-InspectionTool); it does not match a desktop Chrome user agent. |

Also update `src/__tests__/api/route-auth.test.ts` (sections 4.4 and 13) and `src/__tests__/api/data-exposure.test.ts:223` (section 8.5).

Outside vitest:

- The CI prerender check (section 5.8).
- `deploy/test/crawl.sh <host> <noindex|index>`, run by hand after a rollout. Cookieless, with Googlebot and GPTBot user agents: `/`, `/shop` and one product answer 200 with the product name in the body; `x-robots-tag` present (noindex) or absent (index); `/robots.txt` content; `/sitemap.xml` 404 or 200; `/age-gate?callbackUrl=%2Fshop` 308; `/api/pitch-deck` 404. Engineer's call.
- `deploy/test/forwarded-for.sh:193-197` tests Caddy against a stub upstream, not the app, so its "live calo.one: 200 without X-Robots-Tag" check stays valid.

## 15. Owner actions outside the code

In this order. Each is a few minutes in a dashboard.

1. **Now: Google Search Console and Bing Webmaster Tools.** In Search Console add a **Domain** property for `calo.one`; it gives you a TXT record to add in Cloudflare → DNS. It covers every subdomain and needs no page. Then in Bing Webmaster Tools, choose "Import from Google Search Console". This gives a baseline today: whether any `calo.one` address (most likely `/age-gate?callbackUrl=…`) is already in Google.
2. **Recommended, before this piece reaches `main`: the old Vercel project.** The `calo.one` records pointed at Vercel until the move to your own server, and `https://calor-rose.vercel.app` is still allowed by both socket services (`mini-services/live-stream/index.ts:49`, `mini-services/support-chat/index.ts:24`). If that Vercel project still builds from this repository, it would carry a second copy of the shop with no gate in front. It would not be indexed (any host other than `calo.one` sends `noindex, nofollow`, and canonicals point to `calo.one`), but anyone with the address could read it. In Vercel: open the project → Settings → Git → Disconnect, or delete the project. Then tell the engineer, who removes the `vercel.app` origin from the two socket allow-lists.
3. **Confirm `calorco.com` in one sentence.** An earlier note records that it was never yours. If so, nothing needs redirecting.
4. **Cloudflare settings, before staging.** The first three matter for this piece; the rest are checks.

   | Setting (Cloudflare dashboard) | Set to | Why |
   |---|---|---|
   | Speed → Optimization → **Rocket Loader** | Off | It would delay the script that hides the age line, so returning visitors would see it flash |
   | Scrape Shield → **Email Address Obfuscation** | Off | It turns `returns@calo.one` into "[email protected]" for every reader without JavaScript, and hides nothing |
   | Security → Settings → Bot traffic → **AI Crawler and Agent access policies** | Search: Allow, Agent: Allow, Training: Allow | Must say the same as robots.txt (your AI decision) |
   | **Managed robots.txt / Bot Preference Sync** | Off | Otherwise Cloudflare adds its own rules to ours |
   | **AI Labyrinth** | Off | It adds hidden decoy links to pages |
   | **Bot Fight Mode** | Note whether it is on | It can challenge link-preview fetchers and smaller crawlers, and cannot be bypassed by rules on the free plan. After staging deploys, check a link preview and a test payment webhook still work. |
   | **Hotlink protection** | Off, or exclude `/images/og/` and `/images/brand/` | Chat apps fetch the share card from elsewhere |
   | **Speed Brain** (speculation rules) | Off until piece 3 | It prefetches whole pages that are not cached yet |
   | **WAF custom rules**, country or network blocks | Know what exists | They can silently remove markets or crawlers |
   | SSL/TLS → Edge Certificates → **HSTS** | On, with a short max-age first (for example one day), then longer | Production sends no HSTS header today |

5. **Protect staging with Cloudflare Access** (Zero Trust → Access → Applications) for `staging.calo.one` only; `chat-staging` and `stream-staging` serve no readable pages and only accept signed connections from the site, so locking them would break chat and video. Bypass the payment webhook paths (`/api/stripe/webhook`, `/api/crypto/webhook`), the sign-in callbacks under `/api/auth/oauth/`, and `/api/health`. Once the gate is gone, staging's sample prices and test content are readable by anyone, including AI assistants that ignore "noindex". The Caddy header stays either way. **Owner decision (2026-12-08): lock it.**
6. **Any time: image cache rule.** The image resizer never caches today (three identical requests, three misses; cause `next.config.ts:22`), so every image view re-encodes on the server. Cloudflare → Caching → Cache Rules: create a rule "URI path starts with `/_next/image`" → Eligible for cache, respect origin headers (the response already says `public, max-age=14400`). The code-side fix is piece 3.
7. **Before flipping the switch: pick the photo address.** Real product photos live on Cloudflare R2, possibly at an `r2.dev` address (`src/lib/photos/image-hosts.ts`). Choose a calo.one subdomain for them before images are indexed; changing it later throws away what image search has learned.
8. **Launch day: flip the switch** (section 5.2), when every condition in section 16 is met. Then run the checks in section 17 step 6, submit `https://calo.one/sitemap.xml` in Search Console and Bing, and run Search Console's live URL test on the home page and one product.
9. **June 2027: review the AI crawler decision.** It is one group in `src/app/robots.ts` and one setting in Cloudflare.

## 16. Launch conditions (before the founder flips the switch)

All must be true:

1. This piece is live on production, with the switch off, and the checks in section 17 passed.
2. The catalogue is loaded on production: real, published products with photos and prices; every linked category has products.
3. The founder has signed off the copy in sections 4, 7, 8 and 12.
4. Search Console and Bing are verified (section 15, step 1).
5. Cloudflare matches section 15, step 4.
6. The photo address is chosen (section 15, step 7).
7. No customer-visible "CALŌR" remains, including the icons (section 11).
8. No journal post is published until piece 2 has landed (section 4.9).

Recommended, not blocking: product descriptions are calo.'s own words, not the maker's (copied text is on every other retailer's site). The old Vercel copy is disconnected (section 15, step 2).

## 17. Rollout

1. The founder does section 15 steps 1, 3 and 4 (and 5 if chosen). Step 2 (Vercel) is best done before step 4 below.
2. With the founder's OK: merge this piece into `staging`. The staging deploy runs as usual.
3. **Check on staging** (`deploy/test/crawl.sh staging.calo.one noindex`, plus by hand):
   - Without a cookie, `/`, `/shop` and a product answer 200 with real content, for Googlebot and GPTBot user agents too.
   - Every page sends `x-robots-tag: noindex, nofollow`. `/robots.txt` is the two-line "not indexable" version. `/sitemap.xml` is 404.
   - `/age-gate?callbackUrl=%2Fshop` → 308 `/shop`. `/age-gate?callbackUrl=//example.com` → 308 `/`.
   - An unknown product, category, registry, order and stream answer 404. `/pitch` and `/api/pitch-deck` answer 404.
   - In a fresh browser window: the line shows at the bottom, the page works behind it; "Yes, continue" hides it without reloading; reload → no flash. In Safari too. With JavaScript off, the form still works. With the keyboard only, the line is reachable and the focus ring visible.
   - Checkout without answering shows the inline confirm; placing an order works after answering. An open dialog, select or menu draws over the line; the comparison bar and chat launchers sit above it. A live stream page does not connect before answering. The chat widget asks first. The cookie banner appears only after the answer.
   - View source on a product: one Product block, absolute image URLs, no `brand`, `<` escaped; `og:title` is the neutral one; `<title>` is "{product} | calo.". Paste a staging product link into a private chat with yourself: it shows the neutral text. (The card image is served from production, so it appears only after step 5.)
   - A test card payment completes and its webhook arrives (Bot Fight Mode).
4. With the founder's OK: merge `staging` into `main`. Production deploys with **no** `SEARCH_INDEXING` line: the switch is off.
5. **Check production** (`deploy/test/crawl.sh calo.one noindex`): pages answer 200 to cookieless requests and send `x-robots-tag: noindex, nofollow`; robots.txt has no Sitemap line; `/api/pitch-deck` is 404; `https://calo.one/images/og/default.png` loads.
6. **Launch day**, when section 16 is met: the founder flips the switch with the two commands in section 5.2. Then `deploy/test/crawl.sh calo.one index`: INDEX pages have no `x-robots-tag`, `/account/orders` still has `noindex, nofollow`, robots.txt has the three groups and the Sitemap line, `/sitemap.xml` lists products. robots.txt is cached for up to four hours at Cloudflare (`max-age=14400`) and crawlers keep their own copy for up to a day, so allow a day before judging.

If anything is wrong after step 6, the turn-off command in section 5.2 stops indexing again.

## 18. Later pieces

Piece 1 leaves these hooks: the route table (one line per page), one sitemap source per content type, `pageMetadata` with `full` cards for guides, `<JsonLd>` and pure builders, and HTML that is identical for every visitor (so it can be cached).

**Piece 2 — the journal.** Authoring that works (edit, publish, unpublish and delete are broken today; no author can be created). Real authors with only the credentials they hold, and a reviewer for health and safety topics. The move to `/journal` with `/blog` redirects, and the navigation label. A guide template inside the site frame, Markdown rendered properly. `BlogPosting` and author markup, post breadcrumbs, full share cards, `publishedAt` as `lastmod`. The post view counter off the render path. One shared "published" filter for page, list and sitemap. Index pagination.

**Piece 3 — speed.** The image cache in code (`next.config.ts:22`). Cacheable HTML for catalogue pages (drop `force-dynamic` where no request data is read, or cache at the edge). Pagination for `/shop` and categories (about 48 per page). Product view counters off the render path and safe against prefetch. Eager images in the first row. The home page's out-of-order streamed sections. Speed Brain back on.

## 19. Not in this piece

Known, deliberately left out, so nobody assumes they are done:

- A maker brand, GTIN and MPN on products; `brand` in markup comes back with them.
- Return and shipping policy markup (needs "30 days from delivery" stated in the policy, and the real country list; checkout offers `UK`, which is not a valid country code, `CheckoutClient.tsx:409-412`).
- A product feed or Google Merchant Center.
- Legal entity, postal address and phone for the Organization block.
- Analytics. The two Vercel components in `src/app/layout.tsx:110-111` 404 on this host; they stay until the founder picks a tool. The cookie banner's choice is still read by nothing.
- Product care and usage text in the HTML (the collapsed panels are not rendered until clicked, `ProductDetailClient.tsx:1406`).
- The admin "approve review" button calls a route that does not exist (`src/app/admin/reviews/AdminReviewsClient.tsx:48-49`), so no rating can appear yet.
- `Customer.ageVerifiedAt` is stamped on every registration without any age input (`src/app/api/auth/register/route.ts:74`).
- Security headers on redirects and `/api`, `x-powered-by`, a Content-Security-Policy.
- The remaining chatbot answers (PayPal, a one-year warranty) need the founder's review; only the lines in section 12 are corrected here.
- Git history still holds the pitch page and PDF text.

## 20. Done when

- A cookieless request for any INDEX page, from any user agent, answers 200 with the page's content and the age line last in the HTML.
- Staging and production (switch off) send `noindex, nofollow` on every page; robots.txt and sitemap match section 5.
- Nothing redirects to `/age-gate`; `/age-gate` 308s safely; the order and subscription APIs are the only hard checks.
- INDEX pages have their own title, description and self-canonical; product, wishlist and registry share cards are neutral.
- Unknown products, categories, registries, orders and streams answer 404.
- JSON-LD matches section 10 and is escaped.
- No customer-visible old spelling, no claim from section 12, no `/pitch`.
- Every test in section 14 passes, and the build still prerenders the 26 pages of section 5.8.

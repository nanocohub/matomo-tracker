# @nanoco/matomo-tracker

The shared [Matomo](https://matomo.org) tracker for Nanoco's web apps, reporting to
`https://analytics.nanoco.com.vn` (Matomo 6).

It replaces the hand-written `_paq` glue each app grew on its own, and fixes the ways those copies diverged:
a logout that did not start a new visit, dimensions that were never cleared, raw URLs with an OAuth `?code=`
in them, unbounded event names, and uncapped error events.

- Zero runtime dependencies, about 4 KB gzipped once minified, ES2018, TypeScript types included.
- SSR safe: every call is a no-op without `window`.
- Never throws and never changes what the app does. When matomo.js cannot load (ad blocker, proxy), tracking turns itself off.
- Installed from a git tag, never published to npm. `dist/` is committed, so installing needs no build step.

## Install

```json
"@nanoco/matomo-tracker": "github:nanocohub/matomo-tracker#v1.1.0"
```

```bash
yarn add "@nanoco/matomo-tracker@github:nanocohub/matomo-tracker#v1.1.0"   # yarn 1
npm i "github:nanocohub/matomo-tracker#v1.1.0"                              # npm
```

Always pin a tag, never a branch. React is an optional peer (`>=17`), needed only for `@nanoco/matomo-tracker/react`.

| Import                           | What                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------- |
| `@nanoco/matomo-tracker`         | `createMatomoTracker` (ESM, CJS and types)                                       |
| `@nanoco/matomo-tracker/react`   | `useMatomoPageView` (ESM, CJS and types)                                         |
| `@nanoco/matomo-tracker/browser` | One self-contained ESM file, for Rails importmap or any `<script type="module">` |
| `dist/browser.global.js`         | IIFE exposing `window.NanocoMatomo`, for a plain `<script>` (use the CDN URL)    |

TypeScript projects on `moduleResolution: "node"` (Next 12, for example) resolve the subpaths through
`typesVersions`, so they need no config change.

## Quick start

```ts
import { createMatomoTracker } from '@nanoco/matomo-tracker';

export const matomo = createMatomoTracker({
  url: 'https://analytics.nanoco.com.vn',
  siteId: 7,
});

matomo.trackPageView();
matomo.trackEvent({ category: 'Orders', action: 'Export', name: 'csv' });
```

Nothing happens until the tracker is first used: no script, no queue writes. The first call loads
`matomo.js` (once, async) and queues the configuration before any hit.

A tracker is **disabled** (`tracker.enabled === false`, every call a no-op) when `url` is not https (and
`scriptUrl` and `trackerUrl` do not replace it), `scriptUrl` or `trackerUrl` is invalid, `siteId` is not a positive
integer, or `enabled: false`. Leave the env vars unset locally and the
app simply does not track. `enabled` also turns `false` if matomo.js fails to load, or if the commands of `reset()`
cannot be queued (see "What the tracker does for you").

## Options

| Option                  | Default        | Notes                                                                                                          |
| ----------------------- | -------------- | -------------------------------------------------------------------------------------------------------------- |
| `url`                   | -              | Matomo base URL, https only. A trailing slash is fine. Not needed when `scriptUrl` and `trackerUrl` are set.   |
| `scriptUrl`             | from `url`     | Where matomo.js is loaded from: an https URL or a path on the page origin, for a proxy. See below.            |
| `trackerUrl`            | from `url`     | Where hits are sent: an https URL or a path on the page origin (`/api/pulse`). See below.                     |
| `siteId`                | -              | Positive integer, as a number or numeric string. `undefined` disables the tracker.                             |
| `enabled`               | `true`         | `false` turns every call into a no-op.                                                                         |
| `linkTracking`          | `true`         | Matomo `enableLinkTracking`: outlinks and downloads. They report the **raw** link URL, see convention 10.     |
| `heartbeatSeconds`      | `15`           | Time on page. `false` turns it off. Matomo enforces a minimum of 5.                                            |
| `jsErrorTracking`       | `false`        | Matomo `enableJSErrorTracking`. **Off by default for privacy**, see the note below.                            |
| `keepQueryParams`       | `[]`           | Page URLs keep **only** these query parameters. The `#fragment` is always dropped. Campaigns: convention 5.    |
| `normalizePath`         | identity       | Maps the pathname before it is reported, e.g. `/orders/123` to `/orders/:id`.                                  |
| `domains`               | -              | Matomo `setDomains`: hosts that count as internal links.                                                       |
| `cookieDomain`          | -              | Matomo `setCookieDomain`, e.g. `*.nanoco.com.vn`.                                                              |
| `requireCookieConsent`  | `false`        | Matomo `requireCookieConsent`. After consent: `matomo.push(['rememberCookieConsentGiven'])`.                   |
| `requestMethod`         | Matomo's (GET) | `'POST'` avoids URL length limits (large carts), but the page origin must be allowed by Matomo's CORS settings. |
| `sendBeacon`            | matomo.js's    | `true`: Matomo `alwaysUseSendBeacon`, `false`: `disableAlwaysUseSendBeacon`. On in matomo.js. See below.       |
| `maxErrorEventsPerPage` | `10`           | Cap for `trackError` per page view.                                                                            |
| `debug`                 | `false`        | Logs every command and warns about suspicious event names.                                                     |

**Why `jsErrorTracking` is off by default.** With it on, matomo.js reports every uncaught error as an event with
category `JavaScript Errors`, and builds the rest itself: the **action** is `<script URL>:<line>:<column>`, which for
an inline script is the URL of the page **including its query string** (so `keepQueryParams` does not apply), and the
**name** is the raw error message, which can contain whatever the user typed. This package cannot sanitize either.
Use `trackError(kind)` instead: it sends an event with a kind from a closed set you choose (`ApiTimeout`,
`ChunkLoadFailed`), no message, at most `maxErrorEventsPerPage` per page view. Turn the option on only for an app
whose URLs and error messages are known to carry nothing sensitive, and pass the boolean `true` (an env var is the
string `'true'`, which does not count). matomo.js dedupes identical errors itself but does not cap them.

**`scriptUrl` and `trackerUrl`, for a first-party proxy.** They replace `${url}/matomo.js` and `${url}/matomo.php`,
each on its own. A value is either an absolute https URL or a path on the page's own origin (`/api/pulse`); a
query string is kept, a `#fragment` dropped. Anything else (`http:`, `//other-host`, `/\other-host`, a path that
resolves to one such as `/.//other-host`, a path without a leading `/`) disables the tracker instead of quietly
sending hits past the proxy. A blank value counts as unset and
falls back to `url`. With both set, `url` may be left out. See the recipe below.

**`sendBeacon`.** With sendBeacon on, matomo.js sends every request through `navigator.sendBeacon`, which the browser
finishes even when the page unloads right after it: an event just before `location.href = ...` or a form post.
The matomo.js that analytics.nanoco.com.vn serves has it **on by default** (checked in November 2026), so leaving
the option out already gives that; `true` makes sure of it whatever the Matomo version, and `false` turns it off (matomo.js then sends GET
image requests, or XHR for POST and long requests). It is a tracker option rather than one per hit because matomo.js
reads it when the request actually goes out, which can be up to a second later for the first requests of a page
load. No setting saves what matomo.js never sent: a hit queued before matomo.js has loaded, or held back in that
first second after the first request, is lost if the page goes first. A beacon request is a POST without a CORS
preflight, limited to about 64 KB; matomo.js falls back to a normal request when the browser refuses it.

## API

```ts
interface MatomoTracker {
  readonly enabled: boolean;
  identify(user: { userId: string; dimensions?: Record<number, string | null | undefined> }): void;
  reset(): void;
  setDimensions(dimensions: Record<number, string | null | undefined>): void;
  trackPageView(view?: { url?: string; title?: string; force?: boolean; dimensions?: Dimensions }): void;
  trackEvent(event: { category: string; action: string; name?: string; value?: number; dimensions?: Dimensions }): void;
  trackSiteSearch(search: {
    keyword: string;
    category?: string;
    resultsCount?: number;
    dimensions?: Dimensions;
    page?: boolean | { url?: string };
  }): void;
  trackError(kind: string): void;
  ecommerce: {
    productView(product: { sku: string; name?: string; category?: string | string[]; price?: number }): void;
    cartUpdate(items: EcommerceItem[], grandTotal: number): void;
    order(order: {
      orderId: string;
      grandTotal: number;
      subTotal?: number;
      tax?: number;
      shipping?: number;
      discount?: number;
      items: EcommerceItem[];
    }): void;
  };
  push(command: unknown[]): void;
}

type EcommerceItem = { sku: string; name?: string; category?: string | string[]; price?: number; quantity?: number };
type Dimensions = Record<number, string | null | undefined>;
```

**`identify({ userId, dimensions })`** sets the user id and its visit-scope dimensions. A `null`, `undefined` or
blank dimension value removes that dimension. It is idempotent: the same user and dimensions queue nothing,
so calling it from an effect on every render is safe. Changed dimensions replace the previous ones (a
dimension the user no longer has is removed). A **different** `userId` than the current one makes the next page
view start a new visit, and so does a different one after a hard reload of the tab.

**`reset()`** is for logout. It clears the user id and every dimension set through `identify`, clears the
referrer, and makes the **next** page view a new visit (`new_visit=1` on that one request only). It never sends
a hit itself, and it survives the hard reload that many logouts end in (`location.href = '/login'`). Its commands
are queued even above the cap of the pre-load queue (in a reserve), so they always reach matomo.js before the
next hit. The one exception is a full reserve, which turns tracking off (see "What the tracker does for you").

**`setDimensions(dimensions)`** is for dimensions that are not about the user (language, tenant). `reset()`
leaves them alone. They stick: every later hit of the page load carries them.

**`dimensions` of one hit** (on `trackPageView`, `trackEvent` and `trackSiteSearch`) go with that hit only, as the
custom data argument matomo.js reads them from (`{ dimension5: 'value' }`), so nothing is set that a later hit, a
heartbeat or an outlink could carry. Use them for action-scope dimensions: the route template of a page view, the
target of an event. A value there wins over a `setDimensions` or `identify` value of the same id for that hit. Values
are cleaned like the others (trimmed, at most 255 characters); a blank one, or an id that is not a positive integer,
is left out, so a hit-level value cannot remove a sticky one. Without any, the command is exactly as in 1.0. A page
view skipped as a repeat of the last URL sends nothing, so its dimensions are dropped with it; pass `force: true` to
send it anyway.

**`trackPageView({ url?, title?, force?, dimensions? })`**. The URL defaults to `window.location.href` and may be a path.
It is reduced to `origin + normalizePath(pathname) + kept query params`. The commands go out in this order:
`setReferrerUrl` (the previous tracked URL; none for the first view of a page load, see below), `setCustomUrl`,
`setDocumentTitle`, then, when a new visit or a product view is pending, `appendToTrackingUrl` with their
parameters (`new_visit=1`, `_pks`, `_pkn`, `_pkc`, `_pkp`), `trackPageView` and `appendToTrackingUrl('')` to clear
them again; otherwise just `trackPageView`. With `dimensions`, the hit is `['trackPageView', undefined, { dimensionN }]`
(the title is already set, so the first argument only holds the place). A view whose final URL equals the last one is skipped unless `force`, and
drops a pending product view (see `productView`). Each tracked view resets the `trackError` counter.

The referrer of the **first view of a page load** is `document.referrer`. When it is a page of the **same origin**
(the OAuth callback that redirected to this page, say) it is set at init in its sanitized form, with the same
`keepQueryParams` and `normalizePath` rules as page URLs, so a `?code=` in it never reaches Matomo. An **external**
referrer is left untouched, because Matomo needs it for referrer and keyword attribution (browsers send only the
origin of a cross-origin referrer by default).

**`trackEvent({ category, action, name?, value?, dimensions? })`**: `name` is trimmed to 100 characters. A blank
category or action drops the event.

**`trackSiteSearch({ keyword, category?, resultsCount?, dimensions?, page? })`**: the keyword is trimmed to 100
characters. Pass `resultsCount: 0` for a search without results; leave it out when unknown (never pass `false`:
matomo.js would record it as a zero).

Without `page` (as in 1.0) the search goes out alone, so it reports the URL and referrer of the last tracked view.
That fits a search box on a page that was already tracked. With `page: true` (the current location) or
`page: { url }`, the search **is** the view of its results page, the way Matomo counts one: call it there instead
of `trackPageView`. The hit then reports that page's URL (sanitized like a page view), the previous tracked page as
its referrer, and the new visit a `reset()` left pending; it starts the `trackError` count again and becomes the
referrer of the next view. It is never skipped as a repeat, but a `trackPageView` of the same URL right after it is,
so a router hook that fires on the results page does not count the page twice. Make sure the search goes first, or
hold the hook back there with `ready`. It sets no title, because Matomo sends none with a search, and carries no
product view (one stays pending for the next page view). Matomo records the keyword, not the URL, as the search, so
reports and feature rules that match `search` are unchanged either way.

**`trackError(kind)`** sends an event with category `Error` and `kind` as the action, at most
`maxErrorEventsPerPage` times per page view.

**`ecommerce.productView(product)`** is applied to the **next** page view that is actually sent, and to that one
only, so call it before the view. For a product page whose data loads late, hold the page view back with `ready`
(see the hook). A page view skipped as a repeat of the last URL **drops** the pending product instead: it belongs
to the page that was already tracked (a product component that remounts on the same page, say), and kept pending
it would ride on the next page, the cart for example. Pass `force: true` to send the page again with the product.

The product goes out as parameters of that one request (`_pks` sku, then `_pkn` name, `_pkc` category and `_pkp`
price only when the product has them, each URL-encoded), through the same `appendToTrackingUrl` set-and-clear as the
new visit flag, and **not** through matomo.js's `setEcommerceView`. An absent name or category is left out rather
than sent empty, because Matomo stores an empty one as "Value not defined". matomo.js keeps a `setEcommerceView` for
the whole page load and adds it to **every** later request, page views and events alike, and Matomo records each of
those as a view of that product: in a single-page app the cart, the checkout and every event after a product page
would count as views of it. matomo.js has no way to unset it: `setEcommerceView` without arguments still leaves an
empty `_pkc` on every later request, and Matomo stores that as a product view of category "Value not defined". So do
not `push(['setEcommerceView', ...])` yourself.

**`ecommerce.cartUpdate(items, grandTotal)`** replaces the cart and sends the update.
**`ecommerce.order(order)`** sends the order; the same `orderId` twice in one page session is ignored (Matomo
also dedupes by order id on the server). Items default to price 0 and quantity 1.

**`push(command)`** is the escape hatch for any other `_paq` command, and is still SSR and disabled safe. Only push
methods matomo.js knows (`trackGoal`, `rememberCookieConsentGiven`, ...): an unknown method name (a typo) makes
matomo.js throw a `TypeError` while it replays the queue, and every command queued **after** it is lost, the
tracker's own page views included. After matomo.js has loaded the error is swallowed, as everything the tracker
does, and shows up only with `debug: true`. Use `ecommerce.productView` rather than pushing `setEcommerceView`,
which sticks to every later request (see above), and leave `appendToTrackingUrl` to the tracker: it sets and clears
it around page views.

### `useMatomoPageView(tracker, { path, title?, ready? })`

```ts
import { useMatomoPageView } from '@nanoco/matomo-tracker/react';
```

Tracks a page view whenever `path` changes while `ready` is not `false`. The view is sent in a timer after React
commits, so `document.title` already shows the new page, and an `identify()` made in an effect during the same
commit goes out first. There is no double view in React 18/19 StrictMode dev double-effects. Works with React 17+.

## Recipes

Set two env vars per app and environment: `NEXT_PUBLIC_MATOMO_URL=https://analytics.nanoco.com.vn` and
`NEXT_PUBLIC_MATOMO_SITE_ID=<id>`. Next only inlines them when the code reads `process.env.NEXT_PUBLIC_X`
literally, so do not destructure `process.env` or read it through a variable.

### Next.js, pages router

```ts
// lib/matomo.ts
import { createMatomoTracker } from '@nanoco/matomo-tracker';

export const matomo = createMatomoTracker({
  url: process.env.NEXT_PUBLIC_MATOMO_URL ?? '',
  siteId: process.env.NEXT_PUBLIC_MATOMO_SITE_ID,
  keepQueryParams: ['page'],
  normalizePath: (path) => path.replace(/\/(\d+|[0-9a-f-]{36})(?=\/|$)/gi, '/:id'),
});
```

```tsx
// pages/_app.tsx
import { useEffect } from 'react';
import type { AppProps } from 'next/app';
import { useRouter } from 'next/router';
import { useMatomoPageView } from '@nanoco/matomo-tracker/react';
import { matomo } from '../lib/matomo';

export default function App({ Component, pageProps }: AppProps) {
  const router = useRouter();
  const user = useCurrentUser(); // your auth hook

  useEffect(() => {
    if (user) matomo.identify({ userId: String(user.id), dimensions: { 1: user.role } });
  }, [user]);

  // router.isReady: before it, asPath is still the route pattern (/orders/[id]) on statically optimized pages.
  useMatomoPageView(matomo, { path: router.asPath, ready: router.isReady });

  return <Component {...pageProps} />;
}
```

On logout, call `matomo.reset()` before redirecting or clearing the session. For an event that must still arrive when
the page navigates away right after it (a login that ends in `location.href = ...`), keep sendBeacon on: it is the
matomo.js default, and `sendBeacon: true` pins it. It does not cover a page that navigates before matomo.js loaded. If the app sets a `basePath`,
`router.asPath` does not include it: pass `router.basePath + router.asPath` as `path`.

### Next.js, App Router

```tsx
// app/matomo-page-view.tsx
'use client';

import { usePathname } from 'next/navigation';
import { useMatomoPageView } from '@nanoco/matomo-tracker/react';
import { matomo } from '@/lib/matomo';

export function MatomoPageView() {
  const pathname = usePathname();
  useMatomoPageView(matomo, { path: pathname });
  return null;
}
```

Render `<MatomoPageView />` once in the root `app/layout.tsx`, inside `<body>`. If you use `keepQueryParams`,
read the query too and wrap the component in `<Suspense fallback={null}>`, which Next requires for it:

```tsx
const search = useSearchParams().toString();
useMatomoPageView(matomo, { path: search ? `${pathname}?${search}` : pathname });
```

### First-party proxy

A site that serves matomo.js and matomo.php through its own routes, so that ad blockers that block the Matomo host
let them through, points the tracker at those routes. The proxy pins the site id and forwards to Matomo:

```ts
export const matomo = createMatomoTracker({
  siteId: process.env.NEXT_PUBLIC_MATOMO_SITE_ID,
  scriptUrl: '/api/pulse/script',
  trackerUrl: '/api/pulse',
});
```

The tracker route must accept **POST** as well as GET: matomo.js sends with `navigator.sendBeacon` by default (see
`sendBeacon`), which is a POST to `trackerUrl` with the tracking parameters in the query string and an empty body.
Bulk requests (`{"requests": [...]}`) are POSTed too. A Content-Security-Policy then needs no Matomo host at all:
everything is on the page's own origin. If the app sets a `basePath`, include it in both paths.

### Rails with importmap (no bundler)

`config/importmap.rb`, from the CDN (jsDelivr serves the tag straight from GitHub):

```ruby
pin "@nanoco/matomo-tracker", to: "https://cdn.jsdelivr.net/gh/nanocohub/matomo-tracker@v1.1.0/dist/browser.js"
pin "matomo", to: "matomo.js"
```

Or vendor the file, which keeps the app independent of the CDN (and of a CSP rule for it):

```bash
curl -fsSL -o vendor/javascript/nanoco-matomo-tracker.js \
  https://cdn.jsdelivr.net/gh/nanocohub/matomo-tracker@v1.1.0/dist/browser.js
```

```ruby
pin "@nanoco/matomo-tracker", to: "nanoco-matomo-tracker.js"
```

Expose the settings from the layout's `<head>`, then track from `app/javascript/matomo.js` and add
`import "matomo"` to `application.js`:

```erb
<%= tag.meta name: "matomo-url", content: ENV["MATOMO_URL"] %>
<%= tag.meta name: "matomo-site-id", content: ENV["MATOMO_SITE_ID"] %>
<%= tag.meta name: "matomo-user-id", content: current_user&.id %>
```

```js
// app/javascript/matomo.js
import { createMatomoTracker } from "@nanoco/matomo-tracker"

const meta = (name) => document.querySelector(`meta[name="matomo-${name}"]`)?.content

export const tracker = createMatomoTracker({
  url: meta("url") ?? "",
  siteId: meta("site-id"),
  keepQueryParams: ["page"],
})

let identified = false

// turbo:load fires on the first load and after every Turbo visit, once the new <title> is in place.
document.addEventListener("turbo:load", () => {
  const userId = meta("user-id")

  if (userId) {
    tracker.identify({ userId })
    identified = true
  } else if (identified) {
    tracker.reset() // signed out during this tab's life
    identified = false
  }

  tracker.trackPageView()
})
```

For a plain `<script>` page with no modules, load `dist/browser.global.js` from the CDN URL and use
`NanocoMatomo.createMatomoTracker({ ... })`.

## Conventions

1. **User id** is a stable internal id (database id or uuid) when possible. An email or phone number works but
   puts personal data into Matomo reports. Never use a value that changes when the user edits their profile.
2. **Logout calls `reset()`**, every time, before the session is cleared or the page navigates away. That is what
   stops the next person on the machine inheriting the previous person's visit.
3. **Event category and action come from a closed set**: constants or a union type, not strings built at runtime.
4. **Event names are bounded**: a screen, a route template, a feature or a file type. Never an id, an email, a
   URL or free text. Names over 100 characters are cut. Run with `debug: true` while integrating: the tracker
   warns about emails, UUIDs, long numbers, URLs and free text.
5. **Keep only whitelisted query params** (`keepQueryParams`). Everything else, OAuth `?code=` and `?token=`
   included, never reaches Matomo. Use `normalizePath` to fold ids (`/orders/:id`) so reports group.
   **Campaign parameters are query params too.** matomo.js reads the campaign of a visit from the page URL the
   tracker sets (not from `location.href`), so an inbound `?utm_source=...` link counts as a campaign only when its
   parameters are kept. A site that gets campaign traffic (the website, links in emails or chat) whitelists them:

   ```ts
   const CAMPAIGN_PARAMS = [
     'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
     'mtm_campaign', 'mtm_kwd', 'mtm_keyword', 'mtm_source', 'mtm_medium', 'mtm_content', 'mtm_cid', 'mtm_group',
     'mtm_placement', 'pk_campaign', 'pk_kwd', 'pk_keyword', 'pk_source', 'pk_medium', 'pk_content', 'pk_cid',
     'matomo_campaign', 'matomo_kwd', 'piwik_campaign', 'piwik_kwd',
   ];
   createMatomoTracker({ ..., keepQueryParams: ['page', ...CAMPAIGN_PARAMS] });
   ```
6. **Page titles are reported as they are.** If `document.title` contains a name or an id, pass `title`
   explicitly to `trackPageView` (or `useMatomoPageView`).
7. **Errors**: report them with `trackError(kind)`, which takes a kind from a closed set (`ApiTimeout`,
   `ChunkLoadFailed`), never a message. Leave `jsErrorTracking` off: it reports the raw page URL and error message.
8. **Dimensions**: the ids are per Matomo site, so create them in Matomo before using them. Keep the values low
   cardinality (a role, a plan, a language); Matomo stores at most 255 characters. Visit-scope dimensions go through
   `identify` (about the user) or `setDimensions`; action-scope ones through the `dimensions` of the hit they
   describe, so they do not stick to the hits after it.
9. **A Content-Security-Policy** must allow `https://analytics.nanoco.com.vn` in `script-src` and `connect-src`
   (and `img-src`, which Matomo falls back to), plus `https://cdn.jsdelivr.net` in `script-src` if the Rails
   build is pinned from the CDN. Behind a first-party proxy (`scriptUrl`, `trackerUrl`) `'self'` covers it.
10. **Link tracking reports raw link URLs.** With `linkTracking` on (the default), the `href` of every clicked
    outlink and download is sent exactly as it is in the page: it is **not** sanitized like page URLs. Do not render
    links with secrets in them (a presigned S3 URL with `X-Amz-Signature`, a `?token=`), or give such an `<a>` the
    `matomo_ignore` class (`piwik_ignore` works too), or set `linkTracking: false`.

## What the tracker does for you

- Queues Matomo's configuration once, before any hit, and loads `matomo.js` once however many trackers exist.
- Sets the sanitized current URL up front, so an event raised before the first page view reports it as the page
  of the request, not `location.href` with a `?code=` attached.
- Sanitizes a same-origin `document.referrer` for the first view of a page load (an external one is left alone),
  and chains referrers across single-page navigations.
- Starts a new visit through `appendToTrackingUrl('new_visit=1')` around **one** page view only, so a heartbeat
  or an event sent in between cannot open a phantom visit.
- Sends an ecommerce product view with **one** page view only, as parameters appended around that hit the same
  way, instead of matomo.js's `setEcommerceView`, which would stick to every later request of the page load and
  cannot be fully unset (see `productView`).
- Bounds the pre-load queue at 500 commands, and turns tracking off when matomo.js fails to load. An operation
  that needs several commands (a page view with a new visit or a product view, `identify`, `setDimensions`, a cart
  or an order) is queued whole or not at all, and the tracker changes its own state only after those commands were
  queued. A full queue therefore never leaves the new visit or product view parameters set without the command
  that clears them, and a dropped page view (with its product view), `identify` or order is tried again instead of
  being remembered as done. Once matomo.js runs, it applies each command as it is pushed and can throw; the clear
  of a page view's parameters is pushed even then, and the view stays pending for the next try.
- `reset()` is the one exception: its commands (the user id, the dimensions and the referrer being cleared) use a
  reserve of 100 commands above the cap, so they always reach matomo.js before the next hit. Without them that hit
  would go out as a new visit still carrying the previous user's id and dimensions. If even the reserve is full
  (about 300 `reset()` calls while matomo.js has still not loaded), tracking is turned off (`enabled` becomes
  `false`) rather than misattribute what follows.
- Hands matomo.js only well-formed text. A lone UTF-16 surrogate (half of an emoji, left by a string cut in the
  middle) makes `encodeURIComponent` throw, in matomo.js as in the tracker, which would lose the hit. Each one in a
  page title, an event, a site search, a dimension, a user id, an order or a product is replaced with U+FFFD, and the
  tracker's own truncation (event names, keywords, dimension values) never cuts an emoji in two. `push()` passes its
  command through untouched.
- Keeps working from memory when `sessionStorage` is blocked.

## Debugging

`createMatomoTracker({ ..., debug: true })` prints each `_paq` command, warns about suspicious event names, and
warns when a page view skipped as a repeat drops a pending product view. In the browser, `_paq` is on `window`; the
network tab shows the `matomo.php` requests (`new_visit=1` appears on the first request after a logout, and
`_pks`/`_pkn`/`_pkc` on the product page view only).

## Development

```bash
npm ci
npm run check   # typecheck, tests, build, smoke test of every built file
```

`dist/` is committed and CI fails when it is stale: run `npm run build` and commit the result with every source
change. The tests use vitest with jsdom (`tests/`). `scripts/smoke-dist.mjs` loads each built artefact (ESM, CJS,
the browser ESM and the IIFE) and runs a short scenario through it.

Releasing: bump `version` in `package.json`, run `npm run build`, merge the pull request, then push an annotated
tag on the merge commit:

```bash
git tag -a v1.0.1 -m "v1.0.1" && git push origin v1.0.1
```

Apps pin that tag. This repository is public only so that apps can install it from git; the package is
`UNLICENSED` and is not published to npm.

## Changelog

**1.1.0.** Everything new is opt-in: an app that moves from 1.0.0 without using it sends the same commands.

- `dimensions` on `trackPageView`, `trackEvent` and `trackSiteSearch`: custom dimensions for that one hit.
- `trackSiteSearch({ page })`: the search counts as the view of its results page (URL, referrer, pending new visit).
- `sendBeacon` option: `true` or `false` pins matomo.js's `alwaysUseSendBeacon` (on by default) either way.
- `scriptUrl` and `trackerUrl` options, absolute https or a same-origin path, for a first-party proxy; `url` is
  optional when both are set.
- `debug: true` logs each command before it is pushed, so a hit's dimensions show although matomo.js empties them.

**1.0.0.** First release.

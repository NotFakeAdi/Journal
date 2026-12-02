# Journal — delivery report (2026-12-02)

## Repository
- **Location:** `E:\Journal`. It is a fresh git repository on `main` with 5 local commits. It has no remote, and nothing has been pushed or deployed.
- **Independence:** BreezeSK's history, remotes, secrets, database and storage were not copied. BreezeSK was only read, never modified.
- **Stack:** Next.js 16 (App Router, `cacheComponents`), React 19, TypeScript, Tailwind CSS v4, PostgreSQL with Drizzle, zod, Vitest. It has its own schema, migrations (`0000_init`, `0001_seed_eurusd`), environment files, private storage, docs and tests.

## Extraction
- **Reused from BreezeSK:**
  - Calculation engines: forex, crypto, fills, metrics, rules, economics, time, fx, reports.
  - Server reads and mutations.
  - The trade form, the account, prop-firm, phase, rule, transaction, import, instrument and strategy screens.
  - The UI kit, the scrypt password hashing, the session and rate-limit code, the media pipeline (sharp re-encoding) and the tests.
- **Rebuilt or new:**
  - Owner access-code entrance (no users table), code-protected guest sharing, private media streaming.
  - Graphite design tokens, app shell, motion primitives, command palette, search, shortcuts, focus mode.
  - Weekly and monthly reviews (saving, editing, provisional vs complete, timeline, print view).
  - Unified analytics, dashboard, calendar, trade comparison, backup restore.
- **Excluded:** blog, articles, CMS, homepage and editorial layouts, SEO and share cards, the public `/journal` site, Vercel Blob, TipTap, Spotify/Discord. Five heavy dependencies were dropped.
- **Product change requested by the owner:** Forex covers any configured pair, not EURUSD only. The engine computes P&L in the quote currency. If the account is in the quote currency, nothing is converted. If it is in the base currency, P&L is divided by the trade's own price. Any other account currency needs a rate entered on the trade.

## Features
| Area | Status |
| --- | --- |
| Trades (Forex any pair, Crypto spot/CFD/perp/futures, linear and inverse, partial fills, server recomputation) | Done |
| Screenshots (multiple per trade, kinds, upload, reorder, full-screen viewer with keyboard and swipe) | Done (automated tests only) |
| Accounts, prop firms, phases (history never overwritten), rule snapshots, balance snapshots, transactions, economics, rule checks marked as estimates | Done |
| Daily journal (Forex and Crypto separate, before/after sections, autosave, the day's trades) | Done |
| Weekly and monthly reviews (9 and 5 reflection sections, computed report, provisional vs complete, timeline, print-to-PDF) | Done |
| Analytics (all filters, 30/90/180/365/all/custom, last 100 trades, equity curve, R distribution, streaks, sessions, setups) | Done |
| Calendar, dashboard, trade comparison, global search, Ctrl+K palette, shortcuts | Done |
| CSV import (presets, mapping, preview, duplicates, history, rollback), exports, JSON backup and restore | Done |
| Owner access code (server-side scrypt, HTTP-only sliding sessions, rate limit, change or rotate, sign out everywhere) | Done, used in the browser |
| Guest shares (trade, weekly review, monthly review, report; separate code; expiry; revoke; read-only and scoped to one item) | Done (automated tests only) |
| Graphite palette, motion primitives, reduced motion | Done |

## Quality checks
- **Results:** `tsc` 0 errors; `eslint` 0 problems; Vitest 21 files and **246 tests passed**, including integration tests against real Postgres; `next build` succeeds (55 pages).
- **Calculation review:** found 11 defects, all fixed with regression tests:
  - partial exits booked as full exits;
  - fill fees left out of net P&L;
  - two trades closing at the same moment hiding a drawdown breach;
  - the server ignoring calculation errors;
  - daily loss using only the day's final net;
  - the calendar ignoring the breakeven settings;
  - a partial converted total shown as complete;
  - the trading-day reset shifting at daylight-saving changes;
  - rounding drift in totals;
  - fees silently becoming zero when they can't be converted;
  - weekly and monthly R summing daily averages.
- **Security review:**
  - Fixed: one medium issue (open redirect through `?next=`) and three low ones (an unguarded settings read on `/daily`, spoofable IP headers, a logout log entry written without a session).
  - Checked clean: page, action and route authorisation, sessions, share scoping and projections, media, caching, secrets.
- **Data-integrity review:** no defects found.
- **Browser checks:** all 33 owner pages render without errors. Entering the code and signing in works. The desktop layout and a phone-width page were checked.

## Not done, partial or not verified
- **Not used in a browser yet:** guest share entry and view, screenshot upload and viewing, CSV import, and backup restore. All have automated tests.
- **Focus mode:** the daily journal and reviews use their own local focus toggles, not the shared one.
- **Animations:** the motion primitives are built, but only some pages use them so far.
- **Undo:** trades have no undo after delete, because there is no soft-delete column. Deletes ask for confirmation.
- **PDF export:** reviews use the browser's print-to-PDF on a print-styled page. No PDF file is generated on the server.
- **Remaining low-risk security items:** the trusted-device cookie has the same value on every device, and "sign out everywhere" doesn't retire it (a code change does). The CSP allows inline scripts, which Next.js needs.
- **Accessibility:** contrast and screen-reader behaviour have not been formally audited.
- **Time zone:** the journal's time zone defaults to UTC. Change it under Settings.
- **Deployment:** steps are in the README. Nothing is deployed, and production database and storage credentials are not configured.

## Deployment needs
`DATABASE_URL` (pooled Postgres), `AUTH_SECRET`, `NEXT_PUBLIC_SITE_URL`, `STORAGE_DRIVER=s3` plus the `S3_*` variables (a private bucket with CORS allowing PUT), and optionally `OWNER_ACCESS_CODE_HASH`. `vercel-build` runs migrations, then the build. See the README.

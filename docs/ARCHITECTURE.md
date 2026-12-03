# Journal — architecture

A private, single-owner trading journal extracted from BreezeSK's trading-journal module. Independent repo, database, secrets and storage. No AI features of any kind.

## Stack

Next.js 16 App Router (`cacheComponents: true`), React 19, TypeScript, Tailwind v4, PostgreSQL + Drizzle, zod, Vitest. `motion` is available but CSS transitions are preferred. Local Postgres: `npm run db:start` (embedded, port 54339, databases `journal` and `journal_test`).

> Next.js 16 differs from older versions: read `node_modules/next/dist/docs/` before using an unfamiliar API. Route types come from `npx next typegen` (`PageProps<"/route">`).

## Layout

| Area | Path |
| --- | --- |
| Schema (one file) | `db/schema.ts` — infra tables first (owner_sessions, access_attempts, shares, share_sessions, media, app_secrets, activity_log), then `tj_*` |
| Migrations | `drizzle/` — regenerate with `npx drizzle-kit generate` after schema changes (lead only) |
| Calculation engines (pure) | `lib/journal/calc/*`, `lib/journal/reports.ts` |
| Server reads | `lib/journal/server/*` (`facts.ts` feeds every statistic) |
| Mutations (Server Actions) | `lib/journal/actions/*` — every one calls `requireOwner()` first |
| Owner auth | `lib/auth/*` — `requireOwnerPage()` (pages), `requireOwner()` (actions/routes) |
| Guest sharing | `lib/share/*`, routes `app/s/[publicId]/**` |
| Media | `lib/media/*`, `lib/storage/*`, served only via `app/media/[id]/route.ts` with an owner or share check |
| Owner app routes | `app/(app)/**` (dashboard at `/`) |
| Entrance | `app/enter/**` |
| UI kit | `components/ui/**` (from BreezeSK admin kit), `components/motion/**` |
| App shell / nav / palette | `components/shell/**` |
| Feature components | `components/app/**` (accounts, trades, daily, analytics, import, config, settings, dashboard, calendar), `components/reviews/**`, `components/share/**` |
| Read-only display pieces | `components/journal/**` (StatGrid, EquityCurve, CalendarMonth…), `components/public/**` (BreezeSK public views, source for guest views) |

## Decisions

- **Forex is general, not EURUSD-only.** Any spot-FX pair is a `tj_instruments` row (asset_class `forex`) with its own base/quote, contract size and pip size (JPY pairs 0.01). P&L is computed in the quote currency; conversion to the account currency: account = quote → none; account = base → ÷ the trade's own price; otherwise only with a rate entered on the trade. Nothing is fetched or guessed. EURUSD is seeded.
- **No public site.** BreezeSK's public `/journal` pages are not migrated. `publication`/`visibility` columns remain in the DB for compatibility but are not a product concept; everything is private. Sharing is explicit, per resource, code-protected (`shares`).
- **One owner, no users table.** Possession of the access code is the identity. Code hash: env `OWNER_ACCESS_CODE_HASH`, else `app_secrets.owner_access_code_hash`. scrypt (`lib/auth/password.ts`).
- **Media is private.** No public object URLs. Storage drivers: `local` (dev) and `s3` (private S3-compatible bucket). Vercel Blob removed.
- **Reviews store only the reflection.** Every figure is recomputed from trades when shown (`lib/journal/reports.ts`). Unique per (kind, scope, period_start). A review whose period has not ended is *provisional*; `completed_at` can be set only after the period ends.
- **Graphite palette only.** Tokens in `app/globals.css`; components use semantic names (`paper`, `paper-2`, `ink`, `ink-2`, `muted`, `rule`, `rule-soft`, `accent`, `success`, `danger`) which map to graphite values. Profit/loss is distinguished by sign, label and weight, never hue.
- **Caching.** Reads use `"use cache"` + `cacheTag(TAGS.journal)`; every mutation calls `invalidate([TAGS.journal])` via `logJournal`/`lib/revalidate.ts`, so figures are never stale after edits/imports/deletes.

## Source → target map

| BreezeSK | Journal |
| --- | --- |
| `lib/journal/**` | `lib/journal/**` (unchanged API) |
| `components/admin/journal/**` | `components/app/**` |
| `components/admin/{ui,skeletons,toast,format,section,link-button,media-picker,stat}` | `components/ui/*` |
| `app/admin/(cms)/trading-journal/**` | `app/(app)/**` (URL prefix `/admin/trading-journal` dropped) |
| `app/(site)/journal/_lib/*` | `components/public/*` (reference for guest views) |
| `lib/auth/*` (users, email/password) | `lib/auth/*` (owner access code, owner_sessions) |
| `requireAdmin` / `requireAdminPage` | `requireOwner` / `requireOwnerPage` |
| `drizzle/0002_trading_journal.sql` | `drizzle/0000_init.sql` (fresh) + `0001_seed_eurusd.sql` |

## Added in refinement cycle 2 (2026-12-03)

| Area | Where |
| --- | --- |
| Guest permissions (categories, presets, legacy mapping) | `lib/share/permissions.ts`; projections in `lib/share/projections.ts`; picker and preview in `components/share/permissions-picker.tsx`, `share-preview.tsx` |
| Trusted devices: a random token per device, stored as a SHA-256 hash; list, revoke, revoke all | `lib/auth/device.ts`, `lib/auth/access-code.ts` (`enterOwner`), table `trusted_devices` |
| Trade soft delete, Undo, Recently deleted | `tj_trades.deleted_at`; every reader filters on `deleted_at IS NULL` (facts, trades, search, export, positions, tags, trade-options, reviews, share projections); `components/app/trades/undo-delete.tsx`, `/trades/deleted` |
| Backup format 4, media manifest, media archive, restore into a non-empty journal | `lib/journal/server/export.ts`, `restore.ts`, `/export/media-archive`, `components/app/export/restore-panel.tsx`, docs/BACKUP.md |
| One focus mode | `components/ui/focus-mode.tsx` (provider + `<FocusModeStatus>` portal) and `focus-mode-state.ts` (pure reducer) |
| Motion in workflows | `Segmented` (calendar, daily, reviews, analytics filters), `Collapsible` (analytics), `CountUp` (analytics stats), `ProgressRing` (rule progress), `WaveBars` (uploads), Lightbox (screenshots), `useDialogFocus` (modal and drawer) |
| Size from risk | `lib/journal/calc/sizing.ts` (`riskToQuantity`); `sizeInput.unit = "risk"` |
| CI and regression suites | `.github/workflows/ci.yml`; `tests/regression-*.test.ts`; docs/TESTING.md |
| Maintenance | `scripts/fix-coin-contract-size.ts` (dry run by default) |

Migrations now run up to `0004_devices_softdelete_permissions`.


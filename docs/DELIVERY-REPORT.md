# Journal — delivery report, refinement cycle 2 (2026-12-03)

**Baseline:** `6816197`. **This cycle:** `17b1ec4` (the refinement) and `ddf9277` (fixes from browser testing), plus a docs commit. Everything is committed locally on `main`, 3 commits ahead of `origin/main`. **Nothing has been pushed or deployed:** a push to `main` auto-deploys to Vercel, so it waits for the owner's approval. The production site and database are untouched in this cycle. Migration `0004` will apply on the next deploy.

## A. Issues addressed

| Previous finding | Resolution |
| --- | --- |
| Sharing only had "notes" and "screenshots" switches | Per-category permissions for trades (including each screenshot kind), reviews and reports. Presets only tick boxes. The owner preview uses the same server projection. The server builds the guest response field by field. Older shares behave as before. |
| Trusted-device token was the same on every device and couldn't be revoked | A random 256-bit token per device, stored only as SHA-256 in `trusted_devices`. Devices have labels, a last-used time and a 90-day sliding expiry. You can revoke one or all. Sign out everywhere and a code change revoke every device. The device cookie alone grants nothing (tested). |
| Animation library not wired into real workflows | Segmented controls (calendar, daily, reviews, analytics), collapsible analytics sections, count-ups on analytics stats, progress rings on rule progress, upload progress (WaveBars/ProgressRing), lightbox screenshots, calendar month and day transitions, and dialog focus traps. |
| Three separate focus-mode implementations | One provider, `<FocusModeStatus>` portal, pure reducer; used by daily, weekly and monthly. |
| No CI | `.github/workflows/ci.yml`: Node 24, `npm ci`, lint, typecheck, tests against Postgres 17, migration of a throwaway database, build. No deploy, no secrets. |
| Trade delete was permanent | Soft delete, a 15 s Undo bar, a Recently deleted page (Restore / Delete permanently). Every reader excludes deleted trades, and the import preview flags rows that match a deleted trade. |
| Restore refused a non-empty journal; media not in backups | Backup format 4 with a media manifest (sha256) and a separate media archive. Restore shows a preview (new, duplicate, conflict) and offers Add, Resolve or Replace (REPLACE plus a fresh backup), with full rollback. Formats 1–3 still restore. |
| Accessibility not audited | Focus rings restored on all inputs, two contrast failures fixed using existing tokens, skip link, dialog labelling, header scope on every table (17 files), chart table alternatives, TabBar arrow keys. |
| Stale docs | README, ARCHITECTURE, ACCESS-AND-SHARING, BACKUP (new), TESTING (new), A11Y-FINDINGS, this report. |

Bugs found and fixed this cycle:
- `reviewReport`/`outcome` counted breakevens as wins when breakeven options were passed as `undefined`. A regression test caught it, and `metricOptions()` is the fix.
- A shared equity curve leaked money when P&L wasn't granted. It is now cumulative R.
- **Found in browser testing:**
  - Focus mode looped endlessly ("Maximum update depth exceeded").
  - The trade-form delete bypassed Undo.
  - The Opened "Now" button was clipped.
  - Share-preview figures were cut off.
  - Pre-typing guidance showed in red.

## B. Features preserved

All existing behaviour is retained, as the full suite confirms (no test was deleted or loosened):
- general Forex (any configured pair, JPY pip sizes);
- Crypto spot, CFD, perpetual and futures, linear and inverse;
- partial fills;
- position sizing by value, units and risk;
- live validation with suggested fixes;
- multi-value trade context;
- media in Postgres;
- daily journals, weekly and monthly reviews, analytics;
- CSV import and export;
- legacy backup restore.

## C. Security

- **Guest permissions:** 35 new sharing tests.
  - Every category is checked to be absent from the projection JSON and from the rendered guest HTML when not granted.
  - Screenshot kinds that aren't granted return 404 from the real guest media route.
  - Guessed IDs, revoked shares and expired shares are refused, including while a guest session is open.
  - Private notes never appear across 256 permission combinations.
  - A report without P&L has no money figures.
- **Devices:** 10 new tests:
  - entry issues a device and stores only its hash;
  - unknown, invalid, expired and revoked devices are untrusted;
  - revoke one; revoke all;
  - sign-out-everywhere revokes devices and sessions;
  - a code change revokes devices;
  - two devices get different tokens;
  - the device cookie alone fails `requireOwner` and `proxy()`.
- **Browser-checked on localhost:**
  - With only a guest's share cookie, owner pages (trade, trade list, backup download, shares) redirect to `/enter`.
  - A guessed share URL shows "not available".
  - A revoked share stops working on an already-open guest page.
- **Not done:** no external penetration test; claims rest on tests plus source review.

## D. Design

The Graphite palette is unchanged. The only hues are the validation state colours (error, warning, ok), which the owner asked for earlier and which are used for form feedback only, never P&L. Motion uses transform and opacity, respects `prefers-reduced-motion`, and adds no new dependency. Integration points are listed in docs/ARCHITECTURE.md.

## E. Quality assurance (actual results, Node v24.19.0)

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` (after `next typegen`) | 0 errors |
| `npx eslint .` | 0 problems |
| `npx vitest run` with the local test DB | 41 files; **689 tests discovered, 689 executed, 689 passed, 0 skipped, 0 failed** |
| `npx vitest run` without a DB | 27 files ran, 14 skipped; 549 passed, 140 skipped, 0 failed |
| Hand-calculated regression suites (Forex majors, minors, exotics, JPY; crypto spot, linear, inverse; sizing; metrics) | 62 tests, all pass, inside the counts above |
| Migration drift (`drizzle-kit generate`) | "No schema changes" |
| `next build` | Succeeds, 57 pages |
| CI workflow | YAML parses; **not yet run on GitHub** (needs a push); actionlint unavailable |

**Browser QA on localhost:**

Verified:
- a Forex EURUSD trade sized from a $50 risk (0.16 lots, $48 at stop, +$96, +1.92R, all checked by hand);
- the trade page and "Sized from 50.00 USD risk";
- creating a share with the *Performance only* preset and its preview;
- the guest entrance and code, the guest view showing only the granted categories, and revoking it;
- delete, the Undo bar, and Undo restoring the trade;
- daily journal autosave, focus mode (save status in the bar, survives refresh, Esc exits);
- a weekly review: provisional status, figures, the completion lock, prev/next navigation;
- the Settings → Access device list;
- the skip link and Esc closing dialogs.

Covered by automated tests only, not by browser testing this cycle:
- crypto trade entry and partial fills;
- editing a trade;
- the monthly review;
- screenshot upload, replace and delete, and guest media;
- backup export and restore, including rollback;
- share expiry;
- mobile layout;
- reduced motion;
- full keyboard-only use.

Contrast was computed from the token values, not measured on screen. No screen-reader testing.

## F. Documentation

- **Updated:** README.md, docs/ARCHITECTURE.md, docs/ACCESS-AND-SHARING.md, docs/A11Y-FINDINGS.md, docs/DELIVERY-REPORT.md, docs/REFINEMENT-PLAN.md.
- **New:** docs/BACKUP.md, docs/TESTING.md.

## G. Remaining work

- **Completed:** sections A–F above.
- **Partially completed:**
  - Accessibility: most tables have no `<caption>`, and no screen-reader pass was done.
  - Motion: integrated in the main workflows, but not every list or card.
  - Undo: covers trades only; other deletes still confirm and are permanent.
- **Not implemented:**
  - automatic purge of old soft-deleted trades (it's a manual action);
  - server-generated PDF (print-to-PDF only).
- **Blocked:** none.

## H. Deployment readiness

Ready to push, pending the owner's approval. On push, Vercel runs `vercel-build`, which applies migration `0004`, then builds. CI runs on GitHub for the first time. After the first sign-in, every browser must enter the code once, because old device cookies are no longer valid. No new environment variables are needed. `TRUST_PROXY_HEADERS` stays unnecessary on Vercel.

# Refinement cycle 2: plan and ownership (2026-12-03)

Baseline: `6816197` on `main`. Working tree was clean, Node 24.19.0. Migration `0004_devices_softdelete_permissions` (lead) adds:
- `trusted_devices` table;
- `shares.permissions` (jsonb);
- `tj_trades.deleted_at`.

**Rules:** same as docs/AGENT-RULES.md (own files only, no git writes, no npm install, no next build/dev; use typecheck, eslint and vitest on your areas). **Nothing is pushed or deployed in this cycle without the owner's approval.** Pushing `main` auto-deploys to Vercel.

**Palette:** Graphite only. The one exception is the owner's explicit request for the validation state colours (`error`/`warning`/`ok`), which are used only for form feedback. No other hues.

## Audit of the brief against the current tree

| Item | Status before this cycle |
| --- | --- |
| Granular guest permissions + preview | Open: only `includeNotes`/`includeMedia` |
| Trusted device tokens | Open: deterministic HMAC, the same on every device, and not revocable |
| Motion integrated into real workflows | Partial: library built (components/motion), lightly used |
| Unified focus mode | Open: three implementations (components/ui/focus-mode.tsx, daily-editor, review-workspace) |
| CI | Open: no `.github/workflows` |
| Undo / soft delete | Open: trade delete is permanent after a confirm |
| Restore into a non-empty journal; media manifest | Open: restore refuses a non-empty journal; backups carry media rows but not bytes |
| Accessibility pass | Not done |
| Docs and delivery report | Stale |

## Ownership

| Agent | Owns |
| --- | --- |
| A. Sharing | lib/share/**, components/share/**, app/s/**, app/(app)/settings/shares/**, tests/share*, lib/share/permissions.ts (new) |
| B. Auth / devices | lib/auth/**, app/enter/**, app/(app)/settings/access/**, proxy.ts, tests/auth* |
| C. Motion + focus mode | components/motion/**, components/ui/focus-mode.tsx, components/app/** *presentation only* (no server or data changes), components/reviews/**, components/app/daily/** |
| D. Backup + undo | lib/journal/server/{export,restore,trades,facts,search}.ts, lib/journal/actions/{trades,export}.ts, app/(app)/export/**, components/app/trades/trade-list.tsx (delete/undo only), tests/journal-restore*, tests/journal-undo* |
| E. CI + regression tests | .github/**, vitest config, tests/regression-*.test.ts, docs/TESTING.md |
| F. Accessibility | components/ui/** (except focus-mode.tsx and field-issues.tsx), components/shell/**, components/command/**, app/globals.css (no colour changes); reports issues elsewhere to the lead |
| Lead | db/schema.ts, drizzle/**, package.json, docs/**, integration, browser QA, delivery report |

Overlap rule: C touches only the presentation of components/app/** (motion, focus). D touches only trade-list delete/undo. If both need the same file, D goes first and C rebases onto D's version; whoever arrives second re-reads the file before editing.

# Rules for every implementation agent (wave 1)

You are one of six agents working **at the same time in the same folder**, `E:\Journal` (bash: `/e/Journal`). Read `docs/ARCHITECTURE.md` first. BreezeSK (`C:\Users\Aditya\OneDrive\Desktop\breezesk`) is read-only reference; never modify it.

## Ownership
- Edit **only** the files/directories your brief says you own, plus new files inside them. Another agent owns everything else and is editing it right now.
- You may **import** from any file. Keep the exports and props of files you own backward-compatible unless your brief says otherwise; other agents use them.
- **Do not edit** `db/schema.ts`, `drizzle/**`, `package.json`, `package-lock.json`, `next.config.ts`, `docs/ARCHITECTURE.md`. If you need a schema column or a dependency, write it in your final report; the lead applies it.
- No `git` commands that write (no commit, checkout, stash, reset). No `npm install`. Never run `next build` or `next dev`.

## Verification (yours only)
- `npx next typegen` (route types) then `npx tsc --noEmit`. Errors in files you don't own may be another agent's work in progress; ignore those, fix yours.
- `npx eslint <your paths>`.
- `npx vitest run <your test files>`. Postgres is running at 127.0.0.1:54339 (`journal`, `journal_test`); `.env.local` is configured. Integration tests use `journal_test` and the pattern in `tests/journal-trades.integration.test.ts` (unique suffixes, clean up what you create).

## Product rules
- **No AI features** of any kind (no LLMs, no generated text, no recommendations). Everything deterministic.
- **Financial accuracy first.** Use the existing engines (`lib/journal/calc/*`, `lib/journal/reports.ts`, `lib/journal/server/facts.ts`). Never mix currencies in one money figure. Closed-trade drawdown is always labelled as such. Profit factor with no losses shows "—". Never invent FX rates.
- **Graphite design only**: use the semantic Tailwind tokens (`bg-paper`, `bg-paper-2`, `text-ink`, `text-ink-2`, `text-muted`, `border-rule`, `border-rule-soft`, `text-accent`, `text-success`, `text-danger`) or `graphite-50…900`. No other colours, gradients, glows or heavy shadows. Profit/loss is told apart by sign (+/−), label and weight, not hue. Respect `prefers-reduced-motion`. Count-up animations must land on the exact value and never show a misleading intermediate as final.
- **Everything is private.** There is no public site; drop "publish"/"public visibility" controls from UI you own (the DB columns stay). Guests see only what a share explicitly grants.
- **No placeholders**: every button you render works. Empty states and loading states are real.
- Every server action calls `requireOwner()` first; every owner page calls `requireOwnerPage()`.

## Route map (keep links consistent)
`/` dashboard · `/trades` all trades · `/trades/new` quick entry · `/forex/trades/[id]`, `/crypto/trades/[id]` trade detail · `/forex`, `/crypto` division overviews · `/daily` and `/daily/[assetClass]/[date]` · `/calendar` · `/reviews`, `/reviews/[id]`, `/reviews/new` · `/analytics` · `/compare` · `/accounts/**` · `/prop-firms` · `/phases` · `/rules` · `/transactions` · `/strategies` · `/mistakes` · `/instruments` · `/import` · `/export/**` · `/search` · `/settings`, `/settings/access`, `/settings/shares` · `/enter` (owner entrance) · `/s/[publicId]` (guest) · `/media/[id]` (authorised image stream).

## Final report (≤ 300 words)
Files created/changed, what works end to end, tests run and their results, and anything you need from the lead (schema columns, dependencies, cross-agent wiring). Do not claim anything you did not verify.

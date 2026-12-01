# Reviews

Weekly and monthly reviews for Forex, Crypto or Combined. The database (`tj_reviews`) stores **only the written reflection**. Every figure is recomputed from trades each time a review is shown, so editing, importing or deleting trades always shows up in the reviews. One review per `(kind, scope, period_start)`. There is no second table.

## Periods

- **Weekly**: Monday to Sunday (`weekStart` in `lib/journal/calc/time.ts`). **Monthly**: calendar months. In a monthly review the week rows are the Monday–Sunday weeks that overlap the month, clipped to the month and labelled ("Week 1 · 1–5 Apr").
- **Dates and "today".** Trades are bucketed by their stored `trade_date`. It is set when the trade is saved: the open time's date in the journal time zone (`settings.timeZone`), unless a date is typed in by hand. "Today" uses the same rule, `todayKey(now, settings.timeZone)`. So a trade opened Sunday 23:59 local time belongs to that week, and one opened Monday 00:00 belongs to the next. Daylight-saving changes don't move trades between days or weeks. Sessions use each centre's own local hours, so they follow that centre's DST changes.
- **A stored period never shifts.** `period_start` must be a Monday (weekly) or the 1st (monthly), and `period_end` is fixed when the review is created.
- A period that hasn't started yet can't be opened.

## Provisional vs complete

| State | When | Figures |
| --- | --- | --- |
| Provisional | the period's last day is today or later | from the period start up to today ("week to date" / "month to date") |
| Ended | the last day is before today | the whole period |
| Complete | ended **and** the owner marked it complete | the whole period |

- **Saturday review.** On Saturday and Sunday the current week can be reviewed, but it stays provisional until Monday. "New review" defaults to the current week on Saturday and Sunday and to the last ended week on other days. For monthly reviews it defaults to the current month once its last seven days have begun, and otherwise to last month.
- **The server enforces completion.** `markComplete` refuses until the period's end date is before today. A completed review is read-only until it is reopened.
- Reports never include trades dated after today, or closed after "now", or after the period end.

## What is computed (`reviewReport` in `lib/journal/reports.ts`)

Only closed trades with a net P&L count. Open and cancelled trades never do. Breakevens use the configured thresholds (`breakevenR`, `breakevenAmount`).

- **Overall**: trades, wins, losses, breakevens, win rate = wins ÷ (wins + losses), total and average R, expectancy (net ÷ trades, per currency), profit factor per currency ("—" when there are no losses), trading days, net P&L per currency (never mixed), max **closed-trade** drawdown per currency.
- **Combined scope, converted total**: shown only when every currency has a manual rate (`tj_fx_rates`, the latest rate on or before the period's last covered day), with the method stated. If a rate is missing, the totals are listed per currency.
- **Trade performance**: best and worst trade, setup/strategy and instrument. They are ranked by R when every trade has one. Otherwise they are ranked by net P&L in the currency with the most trades, and the basis is shown. Setups need a minimum sample (weekly 1 trade, monthly 2 trades), and the minimum is shown. Also long vs short, and average winning and losing R.
- **Execution**: rule compliance, plan followed (yes ÷ recorded, partial shown separately), average execution and discipline ratings (1–5), mistake tag counts, and recurring mistakes. A mistake is recurring when it is in 2 or more trades, or when it appears in 2 or more consecutive weeks (a weekly review also checks the previous week).
- **Sessions**: Forex only (Asia, London, London/NY overlap, New York, off-session). Crypto has none. Combined uses Forex trades only and says so.
- **Monthly also**: week-by-week rows (P&L, R, trades), best and worst week, R-per-week trend with a running total, and mistakes by week. All of it is deterministic and there is no generated text.

## Code

- Engine (pure): `lib/journal/reports.ts`. Tests: `tests/journal-reviews.test.ts`.
- Server: `lib/journal/server/reviews.ts`. Actions (owner-only, zod, activity log, cache invalidation): `lib/journal/actions/reviews.ts`. Integration test: `tests/journal-reviews.integration.test.ts`.
- UI: `/reviews`, `/reviews/new`, `/reviews/[id]`, `/reviews/[id]/print` (Export PDF uses the browser's print dialog). Components are in `components/reviews/`.

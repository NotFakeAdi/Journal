# BreezeSK Trading Journal

A public trading journal and a private trading-management system inside the existing BreezeSK app. It has two divisions:

- **Forex**: EURUSD only.
- **Crypto**: instruments you configure.

Both divisions share one database, one admin with its sign-in, one prop-firm registry and one publishing model. There's no second app, database or login.

## Where things live

| Area | Path |
| --- | --- |
| Tables (all `tj_*`) | `db/schema.ts` (bottom), migration `drizzle/0002_trading_journal.sql` |
| Vocabulary and labels | `lib/journal/constants.ts` |
| Calculation engines (pure, tested) | `lib/journal/calc/*` and `lib/journal/reports.ts` |
| Settings schema | `lib/journal/settings-schema.ts` (stored in `tj_settings`, key `journal`) |
| Server reads | `lib/journal/server/*` (`facts.ts` feeds every statistic) |
| Server Actions (all mutations) | `lib/journal/actions/*` |
| Admin | `/admin/trading-journal/...`, `components/admin/journal/**` |
| Public site | `/journal`, `/journal/forex`, `/journal/crypto`, `components/journal/**` |
| Tests | `tests/journal-*.test.ts` |

## Data model

- **Prop firms** (`tj_prop_firms`): referenced by id, so renaming a firm never changes past records. Firms are deactivated, not deleted, once anything uses them.
- **Trading accounts** (`tj_accounts`):
  - Each account has one asset class and may belong to a firm.
  - It records the challenge type, status, starting balance and visibility (private, public or partly public; a partly public account shows only the figures you allow).
  - It also has its own time zone and daily reset time, and a private `external_ref` (account number or login id, never a password).
- **Phases** (`tj_account_phases`):
  - Each phase (Phase 1, Phase 2, Funded …) is its own row with its own dates and balances.
  - `rules` holds a **snapshot** copied from a rule template, or typed in, when the phase is created. Editing a template (`tj_rule_templates`) later never changes an existing phase.
  - Passing or failing a phase closes it and opens the next one. Nothing is overwritten.
- **Balance/equity snapshots** (`tj_account_snapshots`): readings you enter by hand. They are the only source of equity-based figures.
- **Trades** (`tj_trades`):
  - One shared table with an `asset_class` discriminator.
  - Each trade belongs to exactly one account, keeps its own phase, and references an instrument.
  - Asset-specific execution details live in 1:1 tables:
    - `tj_forex_details`: contract size, pip size, pips, pip value, conversion rate.
    - `tj_crypto_details`: market type, linear or inverse, contract size, settlement currency, leverage, margin, liquidation price, maker/taker/funding fees.
  - Related tables hold the rest:
    - partial fills: `tj_trade_executions`
    - screenshots: `tj_trade_media`, using the existing media library
    - strategy and setup links: `tj_trade_strategies`
    - mistake and tag links: `tj_trade_tags`
- **Instruments** (`tj_instruments`):
  - Each instrument has its own contract specification.
  - EURUSD is seeded (100,000 per lot, pip 0.0001) and can be edited.
  - The admin offers only EURUSD for Forex; crypto instruments can be added, edited and deactivated.
- **Reviews**:
  - `tj_daily_journals`: one per asset class per day.
  - `tj_reviews`: weekly and monthly reviews for Forex, Crypto or combined. Only the written reflection is stored; every figure is computed from trades whenever it is shown.
- **Money in and out** (`tj_transactions`): purchases, resets, activations, fees, refunds and payouts. Amounts are positive; the `kind` gives the direction.
- **Manual FX rates** (`tj_fx_rates`): conversion rates you enter for the reporting currency. Nothing is fetched.
- **Imports** (`tj_import_batches`): each CSV import is a batch. Trades remember their batch and external id, so a duplicate is never created and an import can be removed.

## Calculations

All formulas are in `lib/journal/calc/*`, each file documents its own, and `tests/journal-calc.test.ts` checks each against hand-worked numbers.

### Shared conventions

- Commission and other costs are entered as positive costs. Swap and funding are signed: + received, − paid.
- **Net P&L** = gross − commission + swap/funding − other costs.
- **Actual R** = net P&L ÷ initial monetary risk, only when the risk is positive.
- **Planned R:R** = |target − entry| ÷ |entry − stop|.
- **Risk %** = initial risk ÷ balance at entry.
- A stop on the wrong side of the entry is rejected rather than turned into a risk figure.

### EURUSD (`forex.ts`)

- **Pips** = direction × (exit − entry) ÷ 0.0001.
- **Gross (USD)** = direction × (exit − entry) × lots × contract size.
- **Pip value** = lots × contract size × pip size, which is $10 per standard lot, $1 per mini lot and $0.10 per micro lot.
- **Conversion to the account currency:**
  - USD account: no conversion.
  - EUR account: divided by the trade's own closing price.
  - Any other currency: only with a rate entered on the trade. Without one, the money figures stay empty; you can enter the broker's P&L instead.

### Crypto (`crypto.ts`)

- **Linear contracts** (CFDs, USDT/USDC perpetuals and futures, spot):
  - P&L = direction × (exit − entry) × quantity × contract size, in the quote currency.
- **Inverse contracts** (coin-margined):
  - P&L = direction × quantity × contract size × (1/entry − 1/exit), in the base asset.
  - Converted at the exit price when the account is in the quote currency, and that conversion is shown with the trade.
- **Fees:** the amounts you enter, or maker/taker rate × notional for each fill when the instrument has rates. The trade shows which was used.
- **Funding:** a signed total you enter.
- **Margin** = notional ÷ leverage, shown for reference only. Leverage never changes the position size, the risk or the P&L.
- **Liquidation prices** are entered by hand, never estimated.
- **Spot** positions can only be long.

### Partial fills (`fills.ts`)

- Linear fills are averaged by quantity.
- Inverse fills use the harmonic mean, so P&L on the average equals the sum of P&L per fill.

### Statistics (`metrics.ts`, `reports.ts`)

- **Eligible trades:** only closed trades with a net P&L. Open and cancelled trades never count.
- **Breakeven:** |R| ≤ 0.05R, or |net| ≤ a set amount when a trade has no R. Both thresholds are configurable.
- **Win rate** = wins ÷ (wins + losses). Breakevens are excluded and reported as their own rate.
- **Profit factor** = gross profit ÷ |gross loss|. With no losses it is shown as "—", not infinity.
- **Expectancy** = net P&L ÷ eligible trades. Average R is shown alongside it.
- **Max drawdown** is the largest peak-to-trough fall of cumulative closed-trade P&L. It is always called a *closed-trade* drawdown, never an intraday equity drawdown.
- **Streaks** are counted in closing order; a breakeven ends neither a winning nor a losing streak.
- **One currency per figure:**
  - Money figures never mix currencies.
  - The combined Forex + Crypto overview converts net P&L to the reporting currency with manual rates and says how it did so.
  - A currency without a rate is listed separately instead of being guessed.
  - R is compared across divisions.
  - Pips are never combined with crypto price moves.

### Sessions (`time.ts`)

- EURUSD sessions use each centre's local hours, so they follow its own daylight-saving changes:
  - London 08:00–17:00
  - New York 08:00–17:00
  - Tokyo 09:00–18:00 (Asia)
- When London and New York are both open, the trade counts as the **overlap**. Any other time counts as **off-session**.
- All windows are configurable. Crypto trades get no session.

### Prop-firm rules (`rules.ts`)

- **Checks:**
  - profit target
  - daily loss (of the starting balance or of each day's starting balance)
  - maximum drawdown (static, trailing, or end-of-day trailing)
  - minimum and maximum trading days
  - consistency (the best day's share of profit)
  - maximum leverage and position size
  - allowed instruments
  - weekend holding
- **Not measured:** news trading and any custom rules are listed for you to check yourself.
- **Limits:** every check works from closed trades and the readings you enter. Intraday floating losses are invisible, so each check is labelled as an estimate and is never presented as verified compliance.

### Prop-firm economics (`economics.ts`)

These figures are kept separate from trading P&L and from account balances.

- **Costs** = purchases + resets + activations + fees + other expenses.
- **Cash in** = payouts received + refunds + other income.
- **Net cash flow** = cash in − costs.
- **ROI** = net cash flow ÷ costs.
- Payouts requested or approved are tracked but don't count as cash until received.

## Privacy

- **The admin** is the only place where records change. Every Server Action calls `requireAdmin()` first.
- **Trades** start as drafts. Only `published` trades, reviews and daily journals reach the public site.
- **Public queries:** every public statistic, calendar and review uses `getPublicTradeFacts()`, which returns published trades only, so private trades can't leak through a combined figure. It also hides the account behind a trade unless that account is public, or partly public with the field allowed.
- **Never shown publicly:** private notes, account notes, `external_ref`, transactions and receipts.
- **Receipts** live in the media library. Its files can be opened by anyone who has the exact file address, so don't upload anything you wouldn't want reachable that way.
- **When it's off:** with "Public journal" turned off in Journal settings, every `/journal` page returns 404.
- **Disclaimer:** every public page says the records are self-reported, unverified and not financial advice.

## Limits of the first version

- There's no broker or platform connection; trades are entered by hand or imported from CSV.
- MAE/MFE values are entered by hand. They aren't calculated from entry and exit prices.
- Equity-based rule figures come only from the balance/equity readings you enter.

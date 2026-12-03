# Accessibility findings outside Agent F's files

> **Status (2026-12-03, lead):**
> - **Fixed:**
>   - §2 focus rings: daily-editor and review-workspace fixed; `code-form.tsx` already shows focus with a brightening underline, so it was left as designed.
>   - §3 motion modal and drawer: a shared `useDialogFocus` gives a Tab trap, initial focus, focus return and Esc.
>   - §5 tables: `scope` added to every `<th>` (17 files).
>   - §6: `EquityCurve` got a table alternative.
>   - TabBar arrow keys.
> - **Open:** most tables still have no `<caption>`; their section headings label them visually, but not programmatically.
> - **Not verified:** no screen-reader run was done.


Agent F owns `components/ui/**` (except `focus-mode.tsx` and `field-issues.tsx`),
`components/shell/**`, `components/command/**` and `app/globals.css`, and fixed
what it found there directly (see its final report). Everything below is in
files other agents are editing — `components/app/**`, `components/reviews/**`,
`components/share/**`, `components/motion/**`, `components/journal/**`,
`app/**` — so it's reported here instead of changed.

## 1. Contrast

Checked every token pairing in `app/globals.css` against the kit's own usage;
nothing outside the kit introduces a new pairing (everything else uses the
same semantic tokens). No contrast failures were found in non-owned files
beyond what's listed under "Focus" and "Forms" below — the two real
contrast bugs (`Button` danger text, `Badge` archived tone) were in
`components/ui/ui.tsx`, which Agent F owns, and are already fixed there.

## 2. Focus ring killed on three form fields outside the kit

The same bug Agent F fixed in `components/ui/ui.tsx`'s `fieldBase` exists
independently in three other files. In each, a Tailwind `focus:outline-none`
utility (specificity `:focus` + class, e.g. 0-2-0) silently overrides the
global `:focus-visible { outline: 2px solid var(--accent); ... }` rule in
`app/globals.css` (specificity 0-1-0) — `:focus` is a superset of
`:focus-visible`, so the higher-specificity rule always wins, and these
fields are left with *only* a border-colour change on focus, no ring:

- `components/app/daily/daily-editor.tsx:324` — `className="h-9 border border-rule-soft bg-paper px-2 text-sm text-ink focus:border-ink focus:outline-none aria-invalid:border-danger"`
- `components/reviews/review-workspace.tsx:375` — `...hover:border-muted focus:border-ink focus:outline-none read-only:bg-paper-2/40 motion-reduce:transition-none aria-invalid:border-danger"`
- `components/share/code-form.tsx:114` — `...placeholder:text-graphite-500 focus:outline-none"` (the guest access-code field)

**Fix (same in all three):** delete `focus:outline-none` from the
`className`. Nothing else needs to change — `focus:border-ink` (or the
graphite-50 caret in `code-form.tsx`) still works, and the global
`:focus-visible` rule applies again once it isn't overridden.

## 3. Dialogs/modals: no focus trap or focus return in the motion modal/drawer

`components/ui/ui.tsx`'s own `<Dialog>`/`<ConfirmDialog>` are fine (native
`<dialog>.showModal()` traps focus, returns it on close, and closes on Esc
for free; Agent F added `aria-labelledby`/`aria-describedby` wiring on top).

`components/motion/modal-transition.tsx`'s `AnimatedModal` and `Drawer` are
plain `motion.div`s with `role="dialog" aria-modal="true"` — Esc is wired
(`onKey` listener), but there is **no focus trap**: Tab/Shift+Tab can move
focus out of the dialog into the rest of the page, which is not `inert` and
not visually hidden. Neither component moves focus in on open or restores
it to the opener on close either; `components/command/command-palette.tsx`
and `components/shell/mobile-nav.tsx` (both owned by Agent F) now do their
own initial-focus and focus-return handling around `AnimatedModal`/`Drawer`
as a workaround, but any other consumer of these two components gets none
of that.

**Fix, in `components/motion/modal-transition.tsx`:** add a `ref` on each
modal's outer `motion.div` and, in the `open` effect (next to the existing
`onKey` Escape listener), add a `keydown` handler for `Tab` that:
1. queries `ref.current.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')`,
2. on `Tab` from the last element (or `Shift+Tab` from the first),
   `e.preventDefault()` and focus the other end.

Also move focus into the modal on open (e.g. focus the container or its
first focusable element) and capture/restore `document.activeElement` on
close, the same way `command-palette.tsx`/`mobile-nav.tsx` now do it locally
— doing it once here removes the need for every caller to repeat it.

## 4. Forms

Spot-checked `components/app/trades/trade-form.tsx` and
`components/app/accounts/account-form.tsx`: labels/`htmlFor`, `aria-invalid`
and `aria-describedby` are wired consistently through the shared `Field`/
`useLiveIssues` pattern — no gaps found there.

Minor, low-priority: `components/ui/field-issues.tsx`'s `ErrorSummary` is
`role="alert" aria-live="assertive"` and is typically shown next to a
submit button at the same time individual `Field`s show their own
`role="alert"` message. On submit, both fire, so a screen reader can
announce the same error text twice. Not fixed here (that file is excluded
from Agent F's edits); if it's revisited, consider making `ErrorSummary`
`aria-live="polite"` (it's still reachable and readable, just not forced to
interrupt right after each per-field alert already spoke) or giving fields
`aria-live="off"` when the summary is what's focused.

Also in `field-issues.tsx`, `IssueText`'s one-click-fix `<button>` border
(`border-warning/60` / `border-error/60`) is a 60%-opacity state colour on
`bg-paper` — contrast comes out under 3:1 for that border alone (the text
inside is full-opacity and passes). Low priority since the border isn't the
only cue (there's a label and an icon glyph), but if touched, `/80` or full
opacity would clear 3:1.

## 5. Tables: no `scope`, no `<caption>`

`components/app/accounts/firm-manager.tsx` does this correctly
(`<th scope="col">` in the header row, `<th scope="row">` on each row's
first cell at line 75) — every other data table in the app is missing
`scope` on its `<th>`s and has no `<caption>`:

- `components/app/accounts/account-dashboard.tsx:284`, `:318`
- `components/app/accounts/transaction-manager.tsx:108`, `:206`
- `components/app/analytics/blocks.tsx:52`
- `components/app/calendar/calendar-page.tsx:86`
- `components/app/calendar/combined-calendar.tsx:94`
- `components/app/config/instrument-manager.tsx:159`, `:543`
- `components/app/config/mistake-tag-manager.tsx:45`
- `components/app/config/strategy-manager.tsx:92`
- `components/app/import/import-history.tsx:34`
- `components/app/import/import-wizard.tsx:332`
- `components/app/import/restore-panel.tsx:137`
- `components/app/settings/fx-rates-manager.tsx:86`
- `components/app/trades/deleted-trades.tsx:101`
- `components/app/trades/trade-detail-view.tsx:193`
- `components/app/trades/trade-form.tsx:1760`
- `components/app/trades/trade-list.tsx:92`
- `components/journal/TradeTable.tsx:24`
- `components/reviews/review-report.tsx:171`, `:219`, `:342`
- `components/share/report-figures.tsx:127`
- `app/(app)/accounts/page.tsx:85`
- `app/(app)/daily/page.tsx:82`
- `app/(app)/page.tsx:357`
- `app/(app)/phases/page.tsx:72`

**Fix, each file:** add `scope="col"` to every `<th>` in the `<thead>` row
(copy `firm-manager.tsx`'s pattern); where a row has an identifying first
cell rendered as `<th>` (most of these use a plain `<td>` for the row label
— that's fine, `scope="row"` is only needed where the first cell actually
is a `<th>`), add `scope="row"` there too. Add a `<caption>` describing the
table, visually hidden with the kit's `sr-only` utility if a visible one
would duplicate an adjacent heading, e.g.
`<caption className="sr-only">Trades for {date}</caption>`.

(`components/app/analytics/charts.tsx:39` and
`components/app/analytics/interactive-charts.tsx:116,176` already use
`<table className="sr-only">` correctly as a hidden data table for an SVG
chart, not a layout table — not part of this list.)

## 6. Charts (read-only audit — components/app/analytics, components/journal)

- `components/app/analytics/charts.tsx` and
  `components/app/analytics/interactive-charts.tsx`: good — every chart
  (`EquityCurveChart`, `InteractiveEquityCurve`, etc.) pairs the SVG with a
  visually-hidden `<table>` carrying every point, plus a visible one-line
  summary. No gap.
- `components/reviews/r-bars.tsx`: good — the SVG is `role="img"` with an
  `aria-label`, and the `<figcaption>` below it visibly prints every bar's
  label and R value (not hidden), so the data is available to everyone, not
  just screen readers.
- **Gap:** `components/journal/EquityCurve.tsx` (the equity curve on
  `/forex`, `/crypto` and the dashboard division cards) only gives an SVG
  `role="img"` with a `<title>`/`<desc>` (count of trades + start/end
  values) and a 3-item `<figcaption>` (start date, last value, end date).
  Unlike the two analytics chart files, there is no per-point table, so a
  screen-reader user gets the first/last values but not the shape of the
  curve in between. **Fix:** add a visually-hidden `<table>` after the
  `<figcaption>`, same pattern as `charts.tsx`'s `EquityCurveChart`:
  `<table className="sr-only"><caption>{title}</caption><tbody>{points.map(...)}</tbody></table>`.

## 7. Command palette / shortcuts — already fixed in owned files, noted for context

`components/command/command-palette.tsx` and `components/shell/*` are
Agent F's own files and were fixed directly (accessible name on the
combobox input, focus returned to the opener on close, a focusable
"Keyboard shortcuts" control added to the sidebar and the mobile drawer so
the help dialog isn't reachable only via the bare `?` keypress, a
skip-to-content link, `id="main-content"` landmark target). Listed here
only because the underlying focus-trap gap they work around lives in
`components/motion/modal-transition.tsx` (see §3).

`components/motion/tab-bar.tsx`'s `role="tablist"` doesn't implement the
expected roving arrow-key navigation between tabs (left/right should move
focus and `Home`/`End` should jump to the ends, mirroring what
`components/motion/segmented.tsx` already does correctly for
`role="radiogroup"`), and its tabs have no `aria-controls` pointing at the
panel they reveal. Not fixed here (`components/motion/**` isn't an owned
path); if revisited, `Segmented`'s `move()`/`onKeyDown` is the pattern to
copy.

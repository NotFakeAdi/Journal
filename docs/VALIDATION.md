# Form validation: one pattern for every entry in Journal

The owner's requirement: **while typing**, a wrong entry is marked (red box and underline), the text under it says what's wrong, and wherever possible it says **what's right** with a one-click fix. Nothing is ever silently rejected: every server error lands on its field, or in the summary next to the submit button.

## Colours (state colours are the only hues outside Graphite)
- **Red, `error`:** the entry is invalid and blocks saving.
- **Amber, `warning`:** saving is allowed, but the entry is probably a mistake. Examples: a date in the future, day and month that look swapped, a value far outside the usual range.
- **Green, `ok`:** a field that was wrong and has just been corrected ("✓ Looks right"). Also used for success toasts.
- **Tokens and utilities:** `text-error`, `border-error`, `bg-error/5`, `text-warning`, `text-ok`, and so on.
- **Never** use these colours for P&L.

## Building blocks (don't modify them; ask the lead if one needs changing)
- `lib/journal/account-validation.ts`:
  - The `FieldIssue` type: `{ message, suggestion?: { label, value }, severity?: "error" | "warning" }`.
  - Reusable checks: `checkNumber(input, { required, min, max, label })` (also cleans "1,000" or "$500"), `checkCurrency` ("$" → USD), `checkTimeZone` and `suggestTimeZone` ("UTC+5.30" → Asia/Kolkata), `isValidTimeZone`, `allTimeZones`, `isRealDate`, `normalizeCurrency`.
- `components/ui/field-issues.tsx`:
  - `useLiveIssues(issues)`, which returns `{ inputProps(key), message(key, onApply), visible, submit(), hasErrors, reset }`.
  - `ErrorSummary` and `IssueText`.
- `components/ui/ui.tsx`: `Field`'s `error` prop takes a ReactNode, so pass it `live.message(key, setter)`.

## Recipe for each form
1. **Pure validator.** Write `validateXxx(values) → Partial<Record<FieldKey, FieldIssue>>` in a `lib/` module next to the form's input schema, so it can be unit-tested and the server can share its normalisers. Check every field the user types into: required, number, range, format, cross-field. Examples of cross-field checks: a stop on the wrong side of the entry, an exit before the open time, a duplicate name. Give a suggestion whenever the right value can be inferred.
2. **Live wiring in the component:**
   - `const live = useLiveIssues(validateXxx(values))`.
   - On each input: `id={…}` plus `{...live.inputProps("key")}`. Merge carefully if the input already has `onBlur`/`onInput`: call both.
   - `<Field error={live.message("key", (v) => setKey(v))}>`.
3. **Submit:**
   - Start with `if (!live.submit()) return;`. That reveals everything and blocks only on errors.
   - Put `<ErrorSummary issues={live.visible} labels={…} fieldId={(k) => id} />` right above the submit button.
4. **Server results:** if the server rejects with `{ field, error }`, show it under that field. If there is no field, or the field has no input on the page, show it in the summary or a Notice and a toast. Never leave the user with nothing.
5. **Server schemas** in your area use the same normalisers (for example `normalizeCurrency`), so shorthand the form suggests is also accepted. Messages are written in plain words and include the expected format.
6. **Tests:** unit-test the pure validator in `tests/validation-<area>.test.ts`. Cover each check and each suggestion.

The account form (`components/app/accounts/account-form.tsx`) is the reference implementation. The lead is finishing it now.

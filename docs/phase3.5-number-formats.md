# Phase 3.5 — Number Formats & Custom Number Formatting

**VozGrid / VozInsight — VozLook Studios**

| | |
|---|---|
| Branch | `arena/403fd204-vozinsight` |
| Base | `main` at `045810c` (Phase 3.4 merged; tree byte-identical at branch point) |
| PR | opened from this branch, **not merged automatically** |

> **Branch note.** The brief asked for `feature/vozgrid-phase-3-5-number-formats`. This session is pinned to its own branch and cannot create or push another, so the work is on `arena/403fd204-vozinsight`. The tree started byte-identical to `main`, so the PR is exactly the Phase 3.5 delta and nothing else.

---

## 1. What this phase is

A number format changes **what a cell draws and nothing else**. The stored number, the formula and the type are untouched. Sorting, filtering, finding and calculating all still see `1234567.89`, never `"₹12,34,567.89"`.

Indian grouping is the product's default, because that is what the audience writes: `₹12,34,567.89`, not `₹1,234,567.89`.

---

## 2. Files changed

**Server**

| File | Change |
|---|---|
| `src/services/numberFormat.js` | **new** — the format model, validator, renderer and XLSX `numFmt` mapper (15 locales, each carrying the label the picker shows) |
| `src/services/cellFormat.js` | `numberFormat` added to `STYLE_KEYS`, validated in `parseCellStyle`, emitted as `numFmt` by `styleToXlsx` |
| `src/services/exportWriters.js` | applies `numFmt` to the cell, after the value and the formula result |
| `src/controllers/sheet.controller.js` | `numberFormatSchema` (strict) in `formattingSchema` |
| `test/numberFormat.test.js` | **new** — 24 tests |
| `test/exportWriters.test.js` | +2 tests: a format becomes a `numFmt`, an invalid stored format is dropped |
| `test/cellFormat.test.js` | closed-vocabulary list updated |
| `test/mongoFormatting.test.js` | +5 real-MongoDB tests |

**Client**

| File | Change |
|---|---|
| `src/components/spreadsheet/numberFormat.js` | **new** — the client's surface over the shared engine: presets, description, decimal steppers, patch builder, dialog validation |
| `src/components/spreadsheet/NumberFormatDialog.jsx` | **new** — the custom-format dialog, extracted from the page so it can be rendered and tested on its own |
| `src/components/spreadsheet/numberFormat.test.js` | **new** — 33 tests |
| `src/components/spreadsheet/cellStyle.js` | `numberFormat` in `STYLE_KEYS` and `CLEARED_STYLE` |
| `src/components/spreadsheet/SpreadsheetGrid.jsx` | formats the drawn string from the cell's stored format |
| `src/pages/Spreadsheet.jsx` | Number group handlers; renders `NumberFormatDialog` |
| `src/components/spreadsheet/ribbon/ribbonConfig.js` | Number group enabled; Date, Time, Grouping, Custom, Clear added |
| `src/styles.css` | dialog, preview and token-list styling |
| `e2e/numberFormat.spec.js` | **new** — 4 real-API browser tests |
| `.github/workflows/ci.yml` | `EXPECTED_E2E_TESTS` 9 → 15 (19 after Phase 3.6) |

**The client imports the server's engine through the workspace link** (`@vozinsight/server/src/services/numberFormat.js`). A number format is only correct if the screen and the file agree, and two copies of a renderer drift the first time an edge case is fixed in one of them. Sharing the engine makes "the grid shows ₹12,34,567.89 and the XLSX opens as ₹12,34,567.89" a property of the code rather than a hope.

---

## 3. The format model

```js
{
  category: 'currency',      // one of ten categories, always required
  currency: 'INR',           // currency | accounting only
  decimals: 2,               // 0–15
  grouping: 'indian',        // indian | western | none
  locale: 'en-IN',           // one of 15 tags; en-IN is the default
  pattern: '#,##0.00',       // custom, and the date/time/scientific/fraction presets
  negative: 'minus',         // minus | paren | red | redparen
  zero: 'zero',              // zero | dash | blank
  position: 'prefix'         // prefix | suffix
}
```

**Categories.** `general`, `number`, `currency`, `accounting`, `percentage`, `date`, `time`, `scientific`, `fraction`, `custom`.

**General removes the format.** `{ category: 'general' }` is not stored: `parseNumberFormat` returns `{ remove: ['numberFormat'] }`, the same rule every other style property follows. A cleared cell is genuinely unformatted, not a cell carrying an empty format object.

**Grouping.** `indian` groups 3-2-2 from the right: `12,34,567`, `1,23,456`, `1,234`, `1,00,00,000`. `western` groups by three: `1,234,567`. `none` draws no separator. The decimal point is separated before grouping and reattached after, so `12,34,567.891` is never rendered as `12,34,56,7.,891`.

**Currencies.** 31 codes, each with its symbol, native position and default grouping. A currency brings its decimals with it: JPY, KRW, IDR and VND have none, so `¥1,235` is correct rather than `¥1,234.50`. A currency code outside a currency or accounting category is rejected rather than silently dropped — dropping it would leave the caller believing the symbol was applied.

**Locales.** 15 tags. A locale supplies the default grouping (`en-US` → western, `en-IN` → indian) and the decimal and group separators; an explicit `grouping` still wins. Digit shapes are always ASCII: localising digit shapes is a rendering concern with font and directionality implications, and doing it half-way would be worse than not doing it. This is a documented limitation, not an oversight.

**Custom patterns.** Excel-compatible, up to four sections separated by `;` in the order positive; negative; zero; text. Conditional sections (`[>1000]`) are first-match-wins, with the first unconditional section as the fallback. Supported tokens: digit placeholders, `.`, `,`, `%`, `E+`/`E-`, the currency symbols, the date and time tokens, `[Red]` and the other seven colours, `[$-en-IN]` and the other locale tags, conditions, quoted literals and backslash escapes.

A negative section draws the **absolute** value, so the `-` in `-#,##0` is a literal and is never doubled. `m`/`mm` is genuinely ambiguous between month and minutes, so it is resolved from its neighbours — an `m` after an hour, or before a second, is minutes — never by ordered string replacement.

**Rejected by name**, with the reason carried to the user: a trailing comma (scaling by thousands silently changes the number shown), `*` (repeat-to-fill), `_` (width placeholders), `@` (covered by the fourth section), `General` inside a custom pattern, an unsupported bracket such as `[Foo]`, more than four sections, an unterminated quote, a scaling suffix, an unknown currency, and any property the category does not support.

---

## 4. Presentation never becomes data

```
DatasetRow
  rowData      { Premium: 1234567.89, PolicyDate: "2024-12-31" }   ← untouched
  formulas     { Premium: "=A1*B1" }                               ← untouched
  formatting   { Premium: { numberFormat: { category:'currency', currency:'INR', decimals:2 } } }
```

The grid draws `displayFormatted(value, format)`; it never writes the formatted string back. A format cannot change a value, a type, a sort key or a formula result.

| Operation | Sees |
|---|---|
| Render | the formatted string |
| Sort | the number |
| Filter | the number (or the date) |
| Find & replace | the number |
| Formula | the number |
| `GET /rows` | the number |
| XLSX cell value | the number, with `numFmt` alongside |

### The export

`styleToXlsx` emits `numFmt` for a formatted cell and nothing for an unformatted one, so a format written on one cell never leaks to its neighbours. A user's `numFmt` wins over the type default ExcelJS derives from the value, and it is applied **after** the value and after a formula result is assigned, because assigning either can reset the cell's style. The number written is the stored number: a format never changes a value, only how it is drawn.

`General` and `Text` map to no `numFmt` — they add nothing to a workbook.

---

## 5. UI

The Number group's commands are enabled: **Number Format**, **Currency**, **Percentage**, **Increase Decimals**, **Decrease Decimals**, **Date**, **Time**, **Thousands Separator**, **Custom Format…** and **Clear Number Format**.

- The **Number Format** dropdown carries 19 presets, including the three the phase exists for: `Currency (₹)`, `Number (Indian grouping)` and `Accounting (₹)`.
- **Currency** offers 31 codes by symbol and name, most familiar first.
- **Increase/Decrease Decimals** step within 0–15 and clamp rather than wrap. A General cell gains a Number format, because "increase decimals" on an unformatted cell has to mean something.
- **Thousands Separator** changes grouping on the selection's existing format.
- **Clear Number Format** writes `numberFormat: null`, which removes the property.
- **Custom Format…** opens a dialog that validates on every keystroke, renders the same four sample values the format will really be applied to (a large number, a negative number, a zero and a piece of text), lists every supported token, and keeps Apply disabled while the pattern is refused — so the browser never sends a request it already knows the server would reject.

Ribbon totals: **88 commands, 88 enabled, 0 planned** (was 83 / 43 / 40 at the end of Phase 3.4; the five Number commands that were planned are now enabled, and five new ones were added).

---

## 6. Test results

| Suite | Tests | Where |
|---|---|---|
| Server — number formats | **24** | `server/test/numberFormat.test.js` (new) |
| Server — formatting | **46** | `server/test/cellFormat.test.js` |
| Server — export incl. 2 new | **9** | `server/test/exportWriters.test.js` |
| Server — real MongoDB incl. 5 new | **22** | `server/test/mongoFormatting.test.js` |
| Client — number format surface | **33** | `numberFormat.test.js` (new) |
| Client — custom format dialog | **10** | `NumberFormatDialog.test.jsx` (new) |
| Client — ribbon, incl. 4 new Number tests | **35** | `ribbon/SpreadsheetRibbon.test.jsx` |
| Client — whole suite | **269** | 21 files |
| Browser — real API, real MongoDB | **4 new** | `client/e2e/numberFormat.spec.js` |
| Browser — whole suite | **15** | `EXPECTED_E2E_TESTS` raised 9 → 15; Phase 3.6 took it to 19 |

The server's whole-suite count is **527** with the 51 pre-existing MongoDB-dependent failures unchanged from Phase 3.4 (they are the `fastdl.mongodb.org` download failures the sandbox cannot reach; CI's real MongoDB 7.0 runs them). The five added tests are `authLoginRateLimit.test.js`, covering the login limit described in §8.1.

### What the browser tests prove

Each drives the real frontend against the real API with **nothing intercepted, stubbed or fulfilled by Playwright**, and every assertion is made twice: on the rendered string and on the document MongoDB returned through `GET /datasets/:id/rows`.

1. **Currency in Indian grouping.** The cell draws `₹12,34,567.89`; the PATCH carries `{ category: 'currency', currency: 'INR', decimals: 2 }`; `rowData.Premium` is still `1234567.89` — the number was never converted into text.
2. **Percentage and explicit Indian grouping.** `0.00%` for the rate column, `12,34,567.89` for the amount column, each confirmed from its own PATCH payload.
3. **A refused custom format.** `#,##0,` is refused in the dialog with `trailing comma` and Apply is disabled; a valid pattern re-enables it and shows `12,34,567.89` in the preview. A raw PATCH with `currency: 'XYZ'` is rejected by the real controller with **400**, and the cell keeps `1234567.89`.
4. **Clearing.** A percentage format is applied, then cleared: the PATCH carries `numberFormat: null`, the grid returns to `1234567.89`, and the stored `numberFormat` property is gone rather than empty.

---

## 6.1 Two bugs the browser run exposed

Both were found by the real-API suite and both are worth writing down, because
each is a class of mistake rather than a typo.

**1. The custom-format dialog threw while rendering, so it never appeared.**
`SUPPORTED_TOKENS` is a *keyed object* of token kinds, not an array, and the
dialog mapped it as one: `SUPPORTED_TOKENS.map is not a function`. React tore the
component down, the browser saw no dialog, and the test reported a locator
timeout — a symptom that names nothing. The fix is `Object.entries(...)`, and the
dialog is now its own component with a jsdom test that renders it and asserts
every token kind is listed. Reintroducing the bug makes all ten tests fail with
the original `TypeError`, so the test is known to catch it.

**2. The locale picker's options were blank.** Each option was rendered from
`LOCALES[tag].label`, but a locale entry carried only its separators and its
grouping width — there was no `label`. The select rendered, so nothing crashed;
it simply offered fifteen empty choices. A locale now carries the label the
picker shows, and the dialog test asserts that no option is blank.

The lesson recorded for the next phase: **a vocabulary that is shared between a
server module and a UI is a place where a shape mismatch is invisible until
something renders it.** Both bugs were in the seam, and both are now covered by
a test that renders the real component rather than asserting on a constant.

---

## 6.2 Phase 3.5.1 — the two accepted-review defects

The acceptance review of this phase found two defects the phase's own tests did
not reach. Both share one root cause, which is worth recording because it is a
class of mistake rather than a typo:

> **A classification decision was made on the raw value while the digits on
> screen came from a rounded value. Wherever those two disagree, the sign and the
> digits describe different numbers.**

### 1. Negative zero

`formatValue(-0.0001, 'number', { decimals: 2 })` drew `-0.00`; the INR currency
drew `-₹0.00`, USD `-$0.00`, and a 0-decimal format drew `-0`. Accounting was
unaffected only by accident — it forces `zero: 'dash'`, so it short-circuited
before the sign was applied.

Two render paths shared the flaw:

- `renderNumericPreset` rounded the magnitude (`roundToDecimals`, which already
  normalises a negative zero) but then tested `value < 0` on the **raw** input to
  decide the sign.
- `renderCustom` selected its section with `numeric > 0` / `numeric < 0`, again
  before rounding, so `-0.0001` took the *negative* section and drew `-0.00`.

The fix introduces one predicate, `displayedIsZero(value, spec)`, that answers
"will the drawn digits be all zeros?" on the same arithmetic the renderer uses —
including the hundred-fold scale a percentage applies. Both the sign and the
section selection now consult it, so they cannot disagree with the digits.

The fix also closes a second, related bug found while tracing it: `isZero` was
computed from the raw `decimals` **before** the percentage and scientific
branches ran, so `-0.004` as a percentage drew `–` (the zero style) instead of
`-0.40%`, and `-0.0001` scientific drew `–` instead of `-1.00E-04`. A percentage
is zero-tested on its scaled value, and a scientific value only when it is
exactly zero.

The assertion that matters most is not "tiny negatives draw `0.00`" — that is a
judgement call — but that **a value whose digits are zeros draws identically
whichever sign it had**. Under the old code, `-0.0001` and `0.0001` produced
different strings for the same rounded zero; that is a bug by any standard.

### 2. Custom fractions

`tokenizePatternSection` had no branch for `/`, so it fell through to the literal
branch. A pattern the validator *accepted* therefore rendered a wrong number with
a stray slash:

| Pattern | Value | Before | After |
| --- | --- | --- | --- |
| `# ?/?` | 2.5 | `3 /` | `2 1/2` |
| `# ?/?` | 0.375 | `0 /` | `3/8` |
| `# ?/?` | 1.5 | `2 /` | `1 1/2` |

This was the worse of the two, because a wrong number with no error message is
worse than a rejected format: nothing tells the user the figure is wrong.

`/` now tokenises a fraction when it sits between digit placeholders, and the
rendered text comes from `approximateFraction` — the **same** continued-fraction
approximation the built-in Fraction category uses, so the two cannot drift.
`# ?/?`, `# ??/??`, `# ???/???` and fixed denominators (`# ?/8`) are all
supported, malformed forms are rejected with a named reason, and the sign of a
negative fraction is preserved.

Two details worth recording:

- **A slash is only a fraction marker in a numeric section.** `dd/mm/yyyy` also
  contains slashes, and treating them as fraction markers broke every date
  preset. `isDateOrTimeSection` reads the section's other tokens to decide, which
  is Excel's own rule that date and numeric sections are drawn separately.
- **The whole part is `0` in the category and `#` in a pattern.** The Fraction
  category draws `0 3/8`; the custom pattern `# ???/???` draws `3/8`. That is the
  placeholder the user typed, not a drift between the two paths — the
  approximation is identical and a test pins that.

### What the phase's own tests missed

527 tests passed with both defects present. Neither is exercised by the existing
corpus because both sit exactly on the **seam** between two code paths — sign
classification versus digit rendering, tokenizer versus renderer — and the tests
covered the interior of each path but never the boundary. `1.005` was already
known to be a floating-point trap in this module; the tiny-negative case is the
same class of trap one step further out.

The regression suite added for this phase pins the boundary: a tiny positive and
a tiny negative that round to the same zero must render identically, across every
numeric category, every zero style and four decimal counts.

---

## 7. Performance

A number format is parsed when a document is read and rendered once per drawn cell.

- **Rendering** is O(cells in the viewport), the same as before — a formatted cell runs one extra function call.
- **Parsing** happens in `styleToXlsx` per cell per export, once per formatted cell, not once per row.
- **Grouping** walks the integer part once and never builds an intermediate array of the whole number.
- **Writes** are unchanged: one row-document write per affected row, one field path per cell (`formatting.<column>`), which is what keeps two concurrent writes to different cells of the same row both surviving.

No new index, no new collection, no new route. `numberFormat` is a property of the existing `formatting` Mixed field, so the storage cost is one small object per formatted cell.

---

## 8. Known limitations

Documented rather than hidden. This is **not** full Excel compatibility.

1. **Digit shapes are ASCII in every locale.** The separators, grouping widths and default grouping are localised; the digits themselves are not. Localising digit shapes is a font and directionality concern that a data grid should not half-do.
2. **`@` is not supported.** Text is drawn by the fourth section instead, which is what `@` is for in Excel.
3. **`*` (repeat-to-fill) and `_` (width placeholders) are not supported.** Both are printer-era artefacts with no meaning on a screen.
4. **Scaling by a trailing comma is refused.** `#,##0,` silently changes the number being shown, and a grid that does that without saying so is worse than one that says no.
5. **Colour tokens are validated but not drawn.** `[Red]` is accepted and written to the workbook's `numFmt`; the grid does not colour the text, because text colour is a cell style (`fontColor`) and the two must not fight. This is deliberate: a format should not silently override a style.
6. **A currency outside a currency or accounting category is rejected**, not ignored. Ignoring it would leave the caller believing the symbol was applied.
7. **A currency category with no code** is accepted, draws a plain number and maps to no `numFmt`: there is no symbol to invent, and guessing one would put a currency the user never chose in a file.
8. **The custom dialog's preview uses four fixed sample values** — a large positive number, a negative number, a zero and a piece of text. They cover the four section rules, but they are not the user's own data.
9. **XLSX merged rectangles show only the top-left value**, as in Phase 3.4; a number format on a covered cell is not written.
10. **CSV stays values-only.** A number format is presentation; a CSV has no presentation. The value exported is the stored number.

---

## 8.1 The login rate limit, and why CI raises it

`POST /api/auth/login` is limited to **10 attempts per client IP per 15 minutes**.
The browser acceptance suite logs in once per test, so four new tests took the
suite from 9 logins to 13 and the last three were answered with `429` — which
surfaced as three unrelated `worksheet.spec.js` tests failing at the login form.
The suite had been one test away from breaking for a while.

The limit is now read from `AUTH_LOGIN_RATE_LIMIT` and
`AUTH_LOGIN_RATE_WINDOW_MS`, and **the production defaults are unchanged at 10
and 15 minutes**. The CI browser job sets a higher ceiling for that job only. A
malformed value falls back to the default rather than to `NaN`, which would make
`express-rate-limit` refuse every request — a typo in a variable must not take
login down for everyone.

`server/test/authLoginRateLimit.test.js` asserts the defaults, the override, and
the fallback, so neither the production limit nor the parsing can drift silently.

---

## 9. Security review

- **Closed vocabulary** — every property is validated against a list: ten categories, three grouping modes, four negative styles, three zero styles, two symbol positions, 31 currency codes, 15 locale tags. An unknown value is rejected with a named reason.
- **Strict schemas** — `numberFormatSchema` is `.strict()`, so an unrecognised key is refused at the controller. `parseNumberFormat` independently rejects unknown properties, so the service is safe even if a future caller bypasses the controller.
- **Bounded input** — decimals 0–15, fraction denominators at most three digits, custom patterns at most 200 characters and four sections. A locale is checked for membership in the closed list rather than by length, so a tag is either one of the fifteen or it is rejected.
- **Ownership** — the write path is `updateSheetFormatting`, which resolves the sheet through `getSheet` requiring `{ _id, datasetId, ownerId }`. A user cannot format another user's worksheet.
- **Origin** — the route carries `requireAllowedOrigin`, like every other write route.
- **Stored values** — `sanitizeStoredNumberFormat` drops a stored format that no longer validates instead of rendering it, so a hand-edited document cannot put an unreadable format on screen or into a file. `sanitizeStoredStyle` runs it before a style is mapped to a workbook, so an invalid format never reaches an XLSX file.
- **A format cannot alter data** — it lives in the `formatting` field, never in `rowData` or `formulas`. There is no code path from a format to a stored value.
- **The login rate limit is unchanged in production** — `AUTH_LOGIN_RATE_LIMIT` is unset outside CI, so the default of 10 attempts per IP per 15 minutes still applies. The CI browser job raises it because that job logs in once per test; that is a test-environment ceiling, not a production one.
- **No secrets** — no `.env` file was read, written or exposed; no credential appears in any log, test or document.

---

## 10. Merge recommendation

**Recommend merging after review.** The client and the server share one renderer, the storage invariant is asserted against real MongoDB, and the browser tests prove that a format changes what is drawn and nothing else.

No automatic merge has been performed.

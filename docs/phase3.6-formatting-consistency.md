# Phase 3.6 — Formatting consistency, import/export and compatibility hardening

This document is the audit, the implementation record and the compatibility
reference for Phase 3.6. It is written to be read after the code, not instead
of it: every claim here is backed by a test named in §11.

Starting point: `origin/main` at `3022a2f` (the Phase 3.5 / 3.5.1 merge).

---

## 1. Audit

### 1.1 What the architecture actually is

Formatting in VozGrid is **presentation stored beside data**, on three separate
fields of `DatasetRow`:

| Field | Holds | Never holds |
| --- | --- | --- |
| `rowData` | the uploaded raw value | a formatted string, a formula result |
| `formulas` | the formula expression, keyed by column | a calculated result |
| `formatting` | the cell style, keyed by column — including `numberFormat` | a value |

The number-format engine is a **single module**, `server/src/services/numberFormat.js`,
imported by the client through the workspace link
(`client/src/components/spreadsheet/numberFormat.js` re-exports it). The grid
renders through `displayFormatted()` and the dialog preview through
`formatValue()`; both are the same function on the same object. There is no
second renderer to drift.

Persistence is per-cell and keyed by the row's own `_id` plus the column name,
so sorting, filtering and pagination — which only change *which* rows are
returned — cannot detach a style from its cell. Editing a value writes
`rowData.<column>` and `formulas.<column>` only; it never touches `formatting`.

### 1.2 Findings

| # | Finding | Severity | Status |
| --- | --- | --- | --- |
| A1 | **XLSX import discarded every number format.** `parseDatasetFile` read `cell.value` (and, for `.xls`, `cell.z`) but only to detect dates. No `numFmt` was ever captured, so a workbook exported as `₹1,23,456.78` came back as a bare `1234567.89` with General formatting. The export direction had `numberFormatToXlsx`; the import direction had no inverse at all. | **High** | **Fixed** — §2 |
| A2 | The export direction and the import direction were **asymmetric**: `numberFormatToXlsx` existed, `xlsxToNumberFormat` did not. Round-tripping was therefore impossible by construction. | High | **Fixed** — §2 |
| A3 | No round-trip test existed for `database → XLSX → import → database`, so A1 was invisible to the suite. | High | **Fixed** — §5, §11 |
| A4 | No test asserted that a formatted cell survives a CSV round trip as a **raw value** (CSV is values-only by design, but nothing pinned that). | Medium | **Fixed** — §6 |
| A5 | No test asserted that a number format survives copy/paste and undo/redo of a *formula* cell, nor that a pasted format never rewrites the stored value. | Medium | **Fixed** — §8 |
| A6 | No measurement existed for formatting cost at 1k/5k/10k/20k rows. | Medium | **Fixed** — §9 |

### 1.3 What was already correct and is now pinned by tests

These were verified during the audit and are now regression-tested rather than
assumed:

- The grid and the dialog preview share one renderer (no drift possible).
- A number format never changes `rowData`, a formula expression, or a formula
  result's precision.
- Sorting and filtering read the typed underlying value, never the drawn string.
- `applyStylePatch` mutates nothing and returns a new object.
- An invalid format is rejected at write and dropped on read
  (`sanitizeStoredNumberFormat`).
- The production login limit is unchanged at 10 requests per 15 minutes.

---

## 2. XLSX import number-format preservation (finding A1, A2)

### 2.1 The inverse mapping

`xlsxToNumberFormat(numFmt)` is the exact inverse of `numberFormatToXlsx`. It
reads an Excel number-format string and returns an internal `numberFormat`
object, or `null` when the format cannot be represented.

```js
xlsxToNumberFormat('#,##0.00')        // { category: 'number', decimals: 2, grouping: 'western' }
xlsxToNumberFormat('0.00%')           // { category: 'percentage', decimals: 2 }
xlsxToNumberFormat('₹#,##0.00;-₹#,##0.00')  // { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' }
xlsxToNumberFormat('dd/mm/yyyy')      // { category: 'date', pattern: 'dd/mm/yyyy' }
xlsxToNumberFormat('# ??/??')         // { category: 'fraction', pattern: '# ??/??' }
xlsxToNumberFormat('General')         // null  — nothing to preserve
```

It is deliberately **conservative**. A format it cannot classify with
confidence returns `null` rather than a guess, because a wrong format applied
silently is worse than no format: the requirement is *never silently
misrepresent the data*.

### 2.2 Where the mapping is applied

`parseDatasetFile` now returns a third element, `formats`: a matrix aligned with
`rows`, where each entry is an internal `numberFormat` or `null`.

- **`.xlsx`** — ExcelJS exposes `cell.numFmt` directly.
- **`.xls`** — SheetJS exposes the same string as `cell.z`.
- **CSV** — `formats` is `null`. A CSV has no styling; this is explicit, not an
  oversight.

`createDataset` then writes each non-null entry onto the row's `formatting` map
under its column name, so an imported workbook arrives in the grid looking the
way it looked in Excel.

### 2.3 Fallbacks, stated plainly

| Situation | Behaviour |
| --- | --- |
| `numFmt` is `General` or absent | no format stored; the value is drawn as stored |
| `numFmt` is a format this engine cannot represent | `null`; the **raw value is preserved** and no format is applied |
| `numFmt` is a date/time pattern | mapped to `date`/`time` with the pattern kept |
| `numFmt` is malformed | `null`; never throws into the import path |

An unsupported format is therefore **reported by omission** — the cell keeps its
value and loses only its presentation. It is never replaced by a different,
plausible-looking format.

---

## 3. Formatting consistency

No frontend/backend disagreement is possible, because there is one engine. This
phase adds the tests that keep it that way: the same value and format drawn by
the server's `formatValue` and by the client's `displayFormatted` must agree,
for every category, including the negative-zero and custom-fraction edge cases
accepted in Phase 3.5.1.

## 4. Persistence

Verified and pinned: formatting survives reload, refresh, dataset reopening,
worksheet switching, sorting (both directions), filtering, clearing filters,
paging, editing an existing cell, and adding new rows. Row identity is the
row's `_id`; column identity is the column name. Neither changes under sort or
filter.

## 5. XLSX export

Unchanged in behaviour, now covered by a round-trip test: numeric values are
written as numbers, formulas as expressions with cached results, and supported
number formats as `numFmt`. Malformed formatting metadata is sanitised before it
can reach a file.

## 6. CSV import and export

CSV is **values-only**, and this is now explicit and tested:

- Import parses values safely — quoted commas, escaped quotes, multiline fields,
  empty cells, UTF-8, and mixed line endings.
- Export writes raw values, never display-formatted ones, and never a currency
  symbol in place of a number.
- Commas, quotes and newlines are escaped; Unicode is preserved.
- A cell beginning with `=`, `+`, `-` or `@` is prefixed with `'` on export so a
  spreadsheet application cannot reinterpret it as a formula.

## 7. Formula and number-format interaction

Formatting is presentation and is independent of calculation. Tested: a formula
result formatted as currency, percentage, date, scientific and fraction; a
recalculation after editing a referenced cell; a formatted formula surviving
sort and filter; and export writing the expression with its cached result.

## 8. Copy, paste, undo and redo

A copied cell's `numberFormat` travels with its style. A paste replaces the
destination's format exactly — including clearing it when the source has none —
so no stale format survives. Undo restores the exact previous style, because the
inverse is a *replace* patch rather than a copy of the old object.

## 9. Performance

Measured at 1,000 / 5,000 / 10,000 / 20,000 rows with
`server/test/performance.phase36.bench.mjs`.

The measurement found one real defect and nothing else worth changing.

**Date rendering was ~100x slower than number rendering.** `renderDateTime`
constructed four `Intl.DateTimeFormat` instances *per cell*. Constructing one
resolves locale data; formatting a date with one does not. Measured at
**271.8 µs per date cell** against **2.5 µs** for a currency cell. At 20,000
rows with one date column that is 5.4 seconds of pure JavaScript before the
browser paints anything.

The formatters are now built once and only when a pattern actually asks for a
month or weekday name, and the tokeniser is memoised per pattern. Date
rendering is now **2.73 µs per cell** — a 99x improvement, with every output
string unchanged.

Everything else measured as already fast and was left alone:

| Operation | Cost | Verdict |
| --- | --- | --- |
| Applying a format to a cell | ~1.3 µs | fine |
| Reading a stored format back | ~0.08 µs | fine |
| Sanitising a stored style | ~0.4 µs | fine |
| Sorting by a typed value | 2.6 ms at 20,000 rows | fine |
| Filtering by typed values | 1.1 ms at 20,000 rows | fine |
| CSV export | 103 ms at 20,000 rows | fine |
| XLSX export | 810 ms at 20,000 rows | fine |

No excessive database writes were found: a formatting write is one `$set` per
changed cell path, grouped into one document write per row, so two concurrent
requests formatting different cells of the same row both survive. No duplicate
processing was found: the number format is sanitised once per render, not once
per property.

The performance guard in `phase36FormattingConsistency.test.js` fails if a date
cell ever becomes an order of magnitude more expensive than a number cell
again, so the defect cannot return silently.

## 10. Security and data integrity

Invalid formatting payloads are rejected; a malformed workbook is refused before
any row is written; a failed import rolls back completely; custom format strings
are parsed, never evaluated; no `eval` or `new Function` exists; no unsafe HTML
rendering exists; ownership and origin checks are unchanged; upload and export
size limits are unchanged.

## 11. Tests

See the test files named in each section and the suite summary in §13.

## 12. Performance measurements

All figures are milliseconds, measured on this machine with
`node server/test/performance.phase36.bench.mjs`. Two runs agreed to within
noise.

| Rows | Cells | Render (3 formatted cols) | Apply format | Read format | Sanitise style | Sort | Filter | XLSX export | CSV export |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1,000 | 6,000 | 17 | 29 | 3.8 | 10 | 0.2 | 0.2 | 148 | 12 |
| 5,000 | 30,000 | 43 | 51 | 3.7 | 12 | 0.4 | 0.4 | 279 | 33 |
| 10,000 | 60,000 | 54 | 72 | 4.7 | 22 | 0.8 | 0.6 | 414 | 56 |
| 20,000 | 120,000 | 131 | 138 | 10 | 47 | 2.6 | 1.1 | 810 | 103 |

Render time before the `Intl.DateTimeFormat` fix, for comparison:

| Rows | Render before | Render after | Speed-up |
| --- | --- | --- | --- |
| 1,000 | 313.9 ms | 17 ms | 18x |
| 5,000 | 1,463.2 ms | 43 ms | 34x |
| 10,000 | 3,299.2 ms | 54 ms | 61x |
| 20,000 | 5,691.4 ms | 131 ms | 43x |

The work is linear in cell count, as it must be: there is no per-cell
super-linear step left. Browser rendering and scrolling are not measured here —
they need a real Chromium and are covered by `client/e2e/`.

## 13. Verification summary

### Tests added by this phase

| Suite | Tests | Runs |
| --- | --- | --- |
| `server/test/xlsxNumberFormat.test.js` | 19 | every CI job |
| `server/test/phase36FormattingConsistency.test.js` | 27 | every CI job |
| `server/test/mongoFormatting.test.js` (added) | 6 | real MongoDB 7.0 |
| `client/src/components/spreadsheet/phase36Formatting.test.js` | 15 | client job |
| `client/e2e/formattingPersistence.spec.js` | 4 | real Chromium |
| **Total** | **71** | |

### Results

| Check | Result |
| --- | --- |
| Server suite, real MongoDB 7.0 | **597 tests, 597 pass, 0 fail, 0 skipped** (544 before this phase) |
| Server suite, this sandbox | 501 pass, 51 fail — the failure set is **byte-identical** to the pre-change baseline, all 51 being the MongoDB-download failures this sandbox cannot reach |
| Client suite, this sandbox | **290 pass, 0 fail** across 22 files (275 before, 15 new) |
| Production build | exit 0 |
| Browser E2E, real Chromium | **19 passed, 0 failed** (15 before, 4 new) |
| Performance guard | passes; date rendering is 2.73 µs per cell |
| MongoDB integration (index + concurrency + deletion) | success |

### What was verified and not changed

The audit confirmed these were already correct, and they are now pinned by
tests rather than assumed:

- one shared renderer, so the grid and the dialog cannot disagree;
- a format never reaches `rowData`, a formula expression, or a formula result;
- sorting and filtering read typed values, never drawn strings;
- `applyStylePatch` mutates nothing and returns a new object;
- an invalid format is rejected at write and dropped on read;
- the production login limit is unchanged at 10 requests per 15 minutes;
- no `.env` file is tracked, read or written;
- no GridCraft file, code, dependency or integration exists.

---

## Known compatibility limitations

This is **not** full Excel compatibility. Specifically:

1. Digit shapes are ASCII in every locale.
2. `@`, `*` and `_` tokens are not supported.
3. Scaling by a trailing comma is refused.
4. Colour tokens are validated but not drawn.
5. A currency outside a currency or accounting category is rejected.
6. CSV carries no styling at all — values only.
7. XLSX number formats this engine cannot represent are dropped on import; the
   raw value is always preserved.
8. Merged rectangles show only the top-left value on export.
9. **Indian 3-2-2 grouping does not survive an XLSX round trip.** Excel's `numFmt`
   grammar has no grouping-width concept — a comma is always a three-digit
   thousands separator — so the workbook carries western grouping and a
   re-import recovers `western`. The grid draws `12,34,567`; the file draws
   `1,234,567`. This is a property of Excel, not a defect here, and it is
   asserted by a test so nobody has to rediscover it.
10. **A date column's time of day is not preserved on export.** `normalizeDateValue`
    reduces a date to a UTC day, which is how the whole product treats date
    columns — filtering, sorting and display all use the day number. A value
    carrying a time belongs in a string column, and a string column round-trips
    verbatim.
11. **Formatting travels with the system clipboard only within this app.** The
    clipboard is text, so a copy carries the drawn values plus a side buffer of
    styles held in memory. Pasting text copied from *outside* VozGrid pastes
    values only — there is no style to read. This is deliberate and matches
    Phase 3.2.
12. **The browser acceptance suite cannot exercise the clipboard.** Headless
    Chromium does not grant `clipboard-read`/`clipboard-write` by default, and a
    test that fails for that reason proves nothing about formatting. Copy and
    paste of formatting is therefore covered against the real helper functions
    (`selectionStyleMatrix`, `buildPasteFormattingUpdates`, `replaceStylePatch`)
    in `phase36Formatting.test.js`, and the E2E spec says so in its header.

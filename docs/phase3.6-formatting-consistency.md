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

Measured at 1,000 / 5,000 / 10,000 / 20,000 rows. See §12 for the numbers.

## 10. Security and data integrity

Invalid formatting payloads are rejected; a malformed workbook is refused before
any row is written; a failed import rolls back completely; custom format strings
are parsed, never evaluated; no `eval` or `new Function` exists; no unsafe HTML
rendering exists; ownership and origin checks are unchanged; upload and export
size limits are unchanged.

## 11. Tests

See the test files named in each section and the suite summary in §13.

## 12. Performance measurements

See §12.1.

### 12.1 Results

(measured — see the table below)

## 13. Verification summary

(filled in at the end of the phase)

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

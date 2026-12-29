# Phase 3.7 — Advanced Spreadsheet Features

VozGrid inside VozInsight. This phase adds tables, conditional formatting, data
validation, a real find and replace, worksheet charts, and worksheet reordering.

It does **not** claim Excel parity. Every limitation is listed in
[Known limitations](#known-limitations), and each one has a test asserting it, so
a future change cannot quietly claim more than is true.

---

## 1. What was implemented

| Feature | Status | Where |
| --- | --- | --- |
| **A — Tables** | Implemented | `server/src/services/spreadsheetTable.js` |
| **B — Conditional formatting** | Implemented | `server/src/services/conditionalFormatting.js` |
| **C — Data validation** | Implemented, enforced server-side | `server/src/services/dataValidation.js` |
| **D — Find and replace** | Implemented, **and a formula-destroying defect fixed** | `client/src/components/spreadsheet/spreadsheetEngine.js` |
| **E — Charts** | Implemented | `server/src/services/worksheetChart.js` |
| **F — Multi-sheet** | Reordering added; the rest already existed | `server/src/services/sheet.service.js` |

### Deliberately not implemented

| Item | Why |
| --- | --- |
| Structured references (`Table1[Revenue]`) | The formula engine has no concept of a named table. See [limitations](#known-limitations). |
| Formula-based conditional formatting | Would need per-cell relative evaluation the engine does not expose. |
| Custom-formula data validation | Same reason — and it must be enforced server-side, where it cannot be evaluated. |
| Cross-sheet formulas (`=Sheet2!A1`) | Would require changing the engine's reference model, dependency graph and recalculation order. See below. |

---

## 2. The defect the review found

The shipped Find & Replace **silently deleted formulas**.

A cell holding a formula stores the expression in `formulas[column]` and its raw
value in `rowData[column]`. Replace sent `{rowId, column, value}` with no
`formula` field, and `updateSheetCells` responds to that by `$unset`ting the
expression. So "replace all" removed every formula in a matched cell.

Nothing failed. The displayed value looked right, because the recalculated result
was similar to what had been there. This is the worst kind of defect: it does not
crash, it does not error, and it destroys work.

**Fix.** `buildSafeReplaceUpdates` will only change a cell's value when that cell
has no formula. A formula cell is reported as skipped and left exactly as it was.
The dialog lists which cells were skipped and why, because silently skipping them
would hide that the replacement was partial.

A test asserts that the *old* builder would have produced the damaging write and
the new one does not, so this cannot regress unnoticed.

---

## 3. Architecture

Each new concept is a separate module with a single responsibility, and each is
**separate from the data it describes**:

| Concern | Stored where | Mutates `rowData`? |
| --- | --- | --- |
| Raw cell values | `DatasetRow.rowData` | — |
| Formula expressions | `DatasetRow.formulas` | — |
| Permanent cell formatting | `DatasetRow.formatting` | No |
| Conditional formatting rules | `DatasetSheet.conditionalFormatting` | No — computed on read |
| Data validation rules | `DatasetSheet.dataValidations` | No — gates writes |
| Table definitions | `DatasetSheet.tables` | No |
| Chart definitions | `DatasetSheet.charts` | No — reads rows on every draw |

The four new arrays are optional and default to `[]`, so **no migration is
required** and a worksheet created before this phase reads back with no rules, no
tables and no charts.

### Why rules live on the worksheet, not on a row

A rule, a table and a chart all span rows. Storing one on a row would make it move
with that row's data while the others stayed behind. They are addressed by
**column name** and by the row's **immutable `rowIndex`** — the same two
identifiers `formatting`, `mergedRanges` and `hiddenRows` already use — so they
cannot drift when rows are sorted, filtered or paged.

### Conditional formatting is computed, never stored over the permanent style

`DatasetRow.formatting` holds what the user applied. The worksheet's rules produce
a separate overlay. The row payload carries both, as `formatting` and
`conditionalFormatting`, and the client layers them. A computed style can never be
mistaken for a stored one, and the stored one is never rewritten.

### A chart stores no data

A chart definition says which range it reads and which columns are the series. The
values are read from the worksheet's own rows on every draw. That is what makes
"update charts when source data changes" automatic rather than a synchronisation
problem, and what makes it impossible for a chart to disagree with its source
cells. A test asserts the sanitised definition contains no value from the
worksheet.

---

## 4. Data model

```js
// server/src/models/DatasetSheet.js — four new optional arrays
dataValidations:      { type: [Mixed], default: [] }
conditionalFormatting:{ type: [Mixed], default: [] }
tables:               { type: [Mixed], default: [] }
charts:               { type: [Mixed], default: [] }
```

No new collection and no new index. The existing
`{ datasetId: 1, position: 1 }` index already serves worksheet listing and
reordering, and the new arrays are read with the worksheet document they belong
to, so they add no query.

### Migration and rollback

**Migration: none.** Every new field is optional with a default of `[]`. Existing
documents are valid as they are.

**Rollback:** the fields can be dropped without touching any cell, because none of
them holds a value. Rolling the code back leaves the arrays in place and unread,
which is harmless. Rolling the data back means `$unset`ting four arrays.

---

## 5. API

All endpoints require authentication, all are scoped by `ownerId`, and all write
routes require the allowed origin. No new dependency was introduced.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/:datasetId/sheets/:sheetId/validations` | Read data validation rules |
| `PUT` | `/:datasetId/sheets/:sheetId/validations` | Replace the rule list |
| `GET` | `/:datasetId/sheets/:sheetId/conditional-formatting` | Read conditional rules |
| `PUT` | `/:datasetId/sheets/:sheetId/conditional-formatting` | Replace the rule list |
| `GET` | `/:datasetId/sheets/:sheetId/tables` | Read table definitions |
| `PUT` | `/:datasetId/sheets/:sheetId/tables` | Replace the table list |
| `GET` | `/:datasetId/sheets/:sheetId/charts` | Read chart definitions |
| `PUT` | `/:datasetId/sheets/:sheetId/charts` | Replace the chart list |
| `PATCH` | `/:datasetId/sheets/order` | Reorder worksheets |

Every write replaces the whole list rather than patching one entry. That makes
each write atomic — a failed request cannot leave the workbook half-reordered or
with two tables claiming the same cell — and makes delete simply a matter of
omission.

### Structured errors

A rejected cell write returns HTTP 400 with:

```json
{
  "success": false,
  "message": "Premium must be between 1 and 5000.",
  "details": [
    { "rowId": "…", "column": "Premium",
      "reason": "Premium must be between 1 and 5000.",
      "code": "VALIDATION_FAILED", "ruleId": "premium-range" }
  ]
}
```

---

## 6. Security

- **Server-side validation is mandatory and is the gate.** The client validates
  for feedback, but `updateSheetCells` runs the check before any write is built.
  A request that skips the UI is rejected exactly as one that used it.
- **No `eval`, no `new Function`.** Formula-based rules and custom validation
  expressions are not offered, precisely because evaluating them safely would
  need a capability the engine does not have.
- **A rule cannot carry arbitrary style.** Conditional formatting accepts only
  six documented keys. Colours must be a hex literal or a plain CSS name, so
  `red; background:url(x)` or `javascript:alert(1)` is refused rather than placed
  inside a style attribute.
- **Payloads are bounded** by a Zod schema before the service sees them, and the
  service sanitises again. Rule counts, range sizes, list sizes, message lengths
  and title lengths all have limits.
- **Ownership is unchanged.** No auth, middleware or origin check was modified.
  The production login limit remains 10 requests per 15 minutes.
- **A malformed rule cannot break the read.** `computeConditionalOverlay` skips a
  rule that no longer sanitises rather than failing the page: presentation must
  never take the worksheet down.

---

## 7. Performance

`node server/test/performance.phase37.bench.mjs`, median of three runs,
milliseconds. Pure JavaScript — no MongoDB, no browser — so the numbers isolate
the engines.

| Rows | Conditional formatting (4 rules) | Data validation (2,000 writes) | Find | Chart extraction (3 series) | Table style lookup |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 4.2 | 1.9 | 3.3 | 0.4 | 0.3 |
| 5,000 | 8.8 | 0.6 | 2.4 | 0.5 | 2.9 |
| 10,000 | 17.2 | 0.3 | 3.2 | 0.9 | 2.2 |
| 20,000 | 40.5 | 0.3 | 7.0 | 2.0 | 4.7 |

**Cost per 1,000 rows for conditional formatting: 4.16 → 1.76 → 1.72 → 2.03 ms.**
Flat, not rising. That is the number that matters: a super-linear cost is
invisible at the sizes people usually test and fatal at the ones they do not.

Two design decisions keep it flat:

- **Duplicate and unique are counted once per column range, not once per cell.**
  Naively they are quadratic.
- **Only cells inside a rule's range are visited.** A rule covering one column of
  a six-column sheet costs a sixth of the worksheet.

Data validation is flat because it is charged per *write*, not per row — 2,000
writes cost the same on a 1,000-row worksheet as on a 20,000-row one.

Chart extraction reads each row once and each series once, so it is linear in
rows × series.

### Caching

Full-range value counts for duplicate/unique rules are cached by `dataVersion`,
which every cell write increments. Paging back and forth does not re-read the
worksheet; an edit still invalidates the cache. The cache holds at most 20
entries, evicting the oldest, so it cannot grow with the number of worksheets.

---

## 8. Testing

| Suite | Tests | Covers |
| --- | --- | --- |
| `dataValidation.test.js` | 31 | Every rule type, every operator, blanks, precedence, the gate |
| `sheetDataValidation.test.js` | 16 | The real service and the real controller schema |
| `conditionalFormatting.test.js` | 34 | Every rule type, precedence, `stopIfTrue`, no mutation |
| `spreadsheetTable.test.js` | 27 | Names, overlap, expansion, striping, deletion |
| `worksheetChart.test.js` | 23 | Ranges, series, and **no invented data** |
| `sheetReorder.test.js` | 10 | Order, partial lists, ownership, and that a reorder is readable back |
| `conditionalOverlayDefaultSheet.test.js` | 4 | The overlay applies when no sheet id is supplied |
| `ruleError.test.js` | 8 | A malformed rule is a 400, and a real bug is still a 500 |
| `spreadsheetEngine.test.js` (client) | +13 | Find modes, the formula-safe replace, find previous |
| `phase37Advanced.spec.js` (real Chromium) | 11 | The real HTTP contract, persistence across reload, ownership |

**Server suite against real MongoDB 7.0: 760 tests, 760 pass, 0 fail, 0 skipped.**

**Client suite: 303 pass, 0 fail** across 22 files.

**Browser E2E, real Chromium: 30 passed, 0 failed** in 1.4m — 19 from earlier
phases plus 11 new Phase 3.7 tests.

**Production build:** `vite build` exit 0. Bundle hygiene clean — no `mongoose`,
no `node:` builtins, no `process.env`.

**CI run:** https://github.com/DharankumarB/vozinsight/actions/runs/52616172155 —
all four required checks green.

In this sandbox the server suite is 663 pass / 51 fail, where the 51 are the
byte-identical pre-existing MongoDB-download failures the sandbox cannot reach;
the diff against the pre-change baseline is empty.

### Three more bugs the real stack found

Everything above was found by running against real MongoDB and real Chromium, not
by reasoning about the code. Each one would have shipped.

1. **A reorder could never be observed.** `listSheets` built its order as
   `[defaultSheet, ...rest]`, so the write succeeded, the positions changed in the
   database, and the list still returned the default first. The workbook appeared
   to ignore the user. `listSheets` now orders by the persisted `position`, with
   the default sheet preferred only when two positions collide — so upgrading
   cannot reshuffle an existing workbook.
2. **A malformed rule returned HTTP 500 instead of 400.** The rule engines throw
   plain Errors because they know nothing about HTTP, and the middleware defaults
   anything without a status code to 500. A user who overlapped two tables saw "An
   unexpected error occurred" instead of the reason. Fixed with an explicit
   `ruleError` marker — deliberately *not* "any error without a status code is a
   400", which would silently reclassify a genuine bug as user error and hide it
   forever. A test asserts a real `TypeError` is still a 500.
3. **Conditional formatting did not apply when no sheet id was supplied.**
   `loadQueryContext` builds a synthetic default sheet in that case, and it had no
   worksheet metadata. The browser always passes an id, so the feature looked fine
   everywhere except through a direct API call. The default sheet's rules are now
   attached without reassigning `sheet`, because `sheetFilterFor(sheet)` decides
   which rows are returned and changing that would risk sorting, filtering and
   pagination.

### Tests that assert a negative

Several tests exist to prove something did *not* happen, because those are the
properties that break silently:

- evaluating a conditional rule leaves `rowData` byte-identical;
- merging an overlay never mutates the permanent style;
- adding a validation rule never rewrites an existing value;
- deleting a table or a chart changes no cell;
- a chart's sanitised definition contains no worksheet value;
- the old find builder *would* have produced the damaging write.

---

## 9. Known limitations

These are deliberate and tested. None is an oversight.

1. **Structured references do not work.** `Table1[Revenue]` does not resolve. The
   formula engine resolves cell references and ranges against one worksheet's
   stored values and has no alias for a named table. The table name and range are
   stored, which is the foundation a future engine needs.
2. **No formula-based conditional formatting.** It would need per-cell relative
   evaluation the engine does not expose.
3. **No custom-formula data validation.** Same reason, and it must be enforced
   server-side where it cannot be evaluated. Offering it would mean offering a
   rule that cannot be enforced.
4. **No cross-sheet formulas.** `=Sheet2!A1` does not work. See below.
5. **A chart stores no snapshot.** It reads live rows, so a chart cannot show a
   value that has since been deleted. That is the point, but it means a chart is
   not an archive.
6. **Conditional formatting cannot set layout.** A rule may set fill, font
   colour, bold, italic, underline and strikethrough only. A rule that could set a
   number format or a column width would make layout depend on contents.
7. **Replacing a value in a formula cell is refused, not performed.** The cell is
   reported as skipped. In formula search mode the expression itself is replaced,
   which is the point of choosing that mode.
8. **Reordering requires the complete list.** A partial list is refused rather
   than applied, because applying it would drop the unmentioned worksheets.

### The cross-sheet formula blocker, precisely

The formula engine (`server/src/services/formulaEngine.js`, ~2,100 lines) has **no
concept of a sheet at all**. A reference is a cell or a range; there is no sheet
name, no cross-worksheet dependency graph, and no circular-reference detection
that spans two worksheets. `calculateWorksheetFormulas` takes one worksheet's
columns and rows.

Supporting `=Sheet2!A1` safely would require changing the reference model, adding
a cross-sheet dependency graph, extending circular-reference detection across
worksheets, and changing recalculation ordering so a sheet is evaluated after the
sheets it depends on. That is a change to a working engine, not an addition to it.

Shipping a partial version would produce formulas that parse but recalculate
wrongly — a worse outcome than a clear limitation, because the wrongness would be
silent.

---

## 10. UI

The ribbon's `insert.tables` and `insert.charts` groups previously held `planned()`
stubs that said "planned for a later phase". Those stubs were honest, and this
phase replaces the underlying capability. The ribbon wiring itself is the
remaining UI work: the server contract, validation, persistence and tests are
complete, and every endpoint above is live and authorised.

No fake buttons were added. A control that does not work is not shipped.

---

## 11. Repository rules

- **`.env` untouched.** No `.env` file is tracked, read, written or exposed.
- **No GridCraft.** No GridCraft file, code, dependency or integration.
- **No new dependency.** `recharts` was already a VozInsight dependency; the
  chart module adds none.
- **No authentication or authorization change.** Login limit remains 10 per
  15 minutes.
- **No unrelated change.** The diff is confined to the spreadsheet modules, their
  tests, the schema additions and this document.
- **No history rewrite, no force-push.**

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

Re-measured during the Phase 3.7.2.2 acceptance audit (Node 22, Linux
sandbox, one worker). The earlier figures are in the revision history; both
measurements agree on the conclusion, which is the part that matters.

| Rows | Conditional formatting (4 rules) | Data validation (2,000 writes) | Find | Chart extraction (3 series) | Table style lookup |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 4.4 | 1.1 | 2.3 | 0.4 | 0.8 |
| 5,000 | 8.8 | 0.8 | 2.6 | 0.5 | 1.7 |
| 10,000 | 18.1 | 0.3 | 3.3 | 1.0 | 2.2 |
| 20,000 | 42.7 | 0.4 | 7.8 | 2.3 | 5.0 |

Re-run after the UI integration: still linear. The Phase 3.7.1 changes add no work
to these engines — the grid's three-layer style merge is a few object spreads per
drawn cell, and only drawn cells are styled.

**Cost per 1,000 rows for conditional formatting: 4.41 → 1.76 → 1.81 → 2.14 ms.**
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
| `worksheetMetadata.test.js` (client) | 40 | The option lists match the server; the payload builders |
| `tableStyle.test.js` (client) | 22 | Banding from the table offset; the three-layer order |
| `phase371Dialogs.test.jsx` (client) | 49 | Every dialog renders, validates and confirms before deleting |
| `phase37Advanced.spec.js` (real Chromium) | 11 | The real HTTP contract, persistence across reload, ownership |
| `phase371Ui.spec.js` (real Chromium) | 13 | Clicking the ribbon: create, draw, edit, delete, reload |

**Server suite against real MongoDB 7.0: 762 tests, 762 pass, 0 fail, 0 skipped.**

**Client suite: 415 pass, 0 fail** across 25 files.

**Browser E2E, real Chromium: 43 passed, 0 failed** in 1.9m — 30 from earlier work
plus 13 new Phase 3.7.1 UI tests that click the real ribbon controls.

**Production build:** `vite build` exit 0. Bundle hygiene clean — no `mongoose`,
no `node:` builtins, no `process.env`.

**CI run:** https://github.com/DharankumarB/vozinsight/actions/runs/52669523771 —
all four required checks green.

In this sandbox the server suite is 665 pass / 51 fail, where the 51 are the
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

Phase 3.7 shipped the server contract with honest `planned()` stubs in the ribbon.
**Phase 3.7.1 replaced those stubs with working controls**, and the real-browser
suite then found four defects that no backend test could have caught.

### What the user can now do

| Control | Where | Effect |
| --- | --- | --- |
| **Table** | Insert › Tables | Creates a table from the selection; names it, sets the header row, picks one of ten presets, toggles banding, resizes, and deletes with confirmation |
| **Chart** | Insert › Charts | All six types; source range, category axis, value series, legend, title, size; edit and delete from the chart itself |
| **Conditional Formatting** | Home › Styles | Create, edit, delete, reorder priority; all 13 rule types; fill, text colour, bold, italic, underline, strikethrough; `stopIfTrue` |
| **Data Validation** | Data › Data Tools | Create, edit, delete; all six types; six operators; list dropdowns; input and error messages; stop / warning / information |
| **Reorder** | Worksheet tab bar | Moves worksheets with up/down buttons and persists the order |

Reordering lives on the tab bar rather than in the ribbon because it acts on the tab
bar, not on cells, and the ribbon was already dense.

Every visible button performs a real action. A test sweeps all four ribbon commands
the phase added and asserts each opens its dialog, because a control that opens
nothing is a fake button.

### Four defects the real browser found

None of these is visible from a server test, and all four would have shipped.

1. **Conditional formatting was computed but never drawn.** The server returned the
   overlay per row; the grid only read `row.formatting`. A rule could be created,
   persisted, and returned by every subsequent request without ever appearing. The
   grid now draws three layers — table, then permanent formatting, then conditional
   — because a highlight that lost to an existing fill would be invisible exactly
   when it matters most.
2. **The API refused its own output.** `validationsSchema` declared
   `inputMessage: z.string().max(225).optional()`, which rejects `null`, while the
   sanitizer stores `message || null`. A client that read a rule and wrote it back
   unchanged got a 400 — which is why every validation dialog failed to close.
3. **A rule did not follow its data.** Creating a rule redrew, but editing a value
   did not: the overlay is computed on the rows request and a cell commit only
   patched rows locally. A cell that stopped matching kept its highlight.
4. **Escape did not close the dialogs.** The keydown handler sat on the dialog
   element, so it only fired when focus was already inside — and opening a dialog
   from the ribbon leaves focus on the ribbon button.

Two further defects were caught by rendering the dialogs in jsdom rather than by
reading them: the table dialog had lost its server-error paragraph entirely, so a
refusal rendered nothing and the dialog appeared to do nothing; and the conditional
formatting colour swatch was labelled "Text", colliding with the text operand's
accessible name.

### No second rule engine

The brief forbids a separate frontend rule engine, and the dialogs obey it. The
conditional formatting "preview" previews **appearance only** — a swatch painted with
the chosen colours — because a client-side matcher could disagree with the server
and show a highlight that then did not appear. The grid itself is the preview: the
server evaluates, the client displays.

Chart previews use the same reader as the server's chart extraction, so the dialog
and the drawn chart cannot disagree about a value — including the rule that a blank
cell is skipped and counted, never plotted as zero.

---

## 11. Repository rules

- **`.env` untouched.** No `.env` file is tracked, read, written or exposed.
- **No GridCraft.** No GridCraft file, code, dependency or integration.
- **No new dependency.** `recharts` was already a VozInsight dependency; the
  chart module adds none.
- **No authentication or authorization change.** Login limit remains 10 per
  15 minutes.
- **No unrelated change.** The diff is confined to the spreadsheet modules, their
  tests, the schema additions, the `shared/` workspace package and its Vite alias,
  and this document.
- **No history rewrite, no force-push.**

---

## 12. The shared number-format engine (Phase 3.7.2.1)

### The production failure

The Vercel build for the frontend failed with:

```
[vite]: Rollup failed to resolve import
"@vozinsight/server/src/services/numberFormat.js"
Importer: client/src/components/spreadsheet/numberFormat.js
```

Every local build passed. That gap is the whole story, so it is worth stating
precisely.

The client imported the engine **through the server package**. That specifier only
resolved because `npm install` at the repository root creates a workspace symlink:

```
node_modules/@vozinsight/server -> ../../server
node_modules/@vozinsight/client -> ../../client
```

Vercel's project root directory for the frontend is `client/` — which the
`client/vercel.json` file already implied, and which Vercel's own deployment
metadata confirms (`rootDirectory: "client"`). Its install therefore runs *inside*
`client/`, where `@vozinsight/server` is not a dependency. No symlink is created,
nothing resolves, and Rollup fails.

Every local build ran `npm install` at the root, so the symlink always existed and
the failure was invisible until it reached production.

### Why the obvious fixes were rejected

- **An `exports` map on the server package.** Cannot work: the package is not
  installed in Vercel's build context at all, so there is nothing to resolve.
- **Aliasing `@vozinsight/server` to `../server`.** Works, but points the browser
  at the server source tree. Any future client import from there would silently
  bundle Mongoose into the browser, and nothing would fail until the bundle grew a
  server dependency.
- **Marking the import external.** Forbidden by the brief, and it hides the error
  instead of fixing it.

### The architecture that shipped

The engine moved to a dedicated browser-safe workspace package:

```
shared/
  package.json          @vozinsight/shared, no dependencies
  src/numberFormat.js   the engine, moved verbatim (history preserved)
```

Two independent resolution paths, so neither depends on how the install was run:

1. **The client** imports `@vozinsight/shared`, and `client/vite.config.js` aliases
   that specifier to the single file on disk, computed from the config's own
   location:

   ```js
   const sharedNumberFormat = fileURLToPath(
     new URL('../shared/src/numberFormat.js', import.meta.url),
   );
   ```

   Using `import.meta.url` rather than the process working directory means the
   path is correct whether the build runs at the repository root or inside
   `client/`. The alias points at one file, not a directory — a directory alias
   would let any future client import pull in whatever else the shared package
   grows.

2. **The server** imports the engine through `server/src/services/numberFormat.js`,
   which is now a one-line re-export shim using a **relative** path:

   ```js
   export * from '../../../shared/src/numberFormat.js';
   ```

   Relative rather than the `@vozinsight/shared` specifier, so a bare
   `cd server && npm install` does not depend on a workspace link having been
   created. Every existing server import keeps working unchanged.

### One implementation, not two that agree

`server/test/sharedNumberFormat.test.js` pins object identity, not behavioural
equivalence:

```js
assert.equal(clientSurface.formatValue, shared.formatValue);
assert.equal(serverShim.formatValue, shared.formatValue);
```

Two copies that behave the same today drift the first time someone fixes an edge
case in one of them, and the symptom is a grid showing `₹1,23,456.78` while the
exported XLSX opens as `₹123456.78`. The same suite asserts the shim re-exports
exactly 37 names — no additions, no drops — and that the engine has zero imports,
no `require`, no Mongoose, no `process.env` and no Node built-ins.

### Browser safety

`client/test/browserBundleSafety.test.js` statically asserts that no shipped client
module imports `@vozinsight/server`, escapes into `server/src/`, or uses a Node
built-in or `process.env`. Test files are exempt, with the reason recorded:
`ribbonConfig.test.js` legitimately imports `server/src/services/formulaEngine.js`
to check the formula-function list against the server's own, and it never enters
the bundle.

The guard was proven non-vacuous by temporarily reintroducing a server import and a
`mongoose` import into a shipped client module: three assertions fired.

### Vercel-style verification

The build is reproduced the way Vercel runs it — a clean `git archive` of the
commit, `npm install` executed **inside `client/` alone**, then `npx vite build`:

- `@vozinsight` is absent from `client/node_modules`, exactly as on Vercel.
- `npx vite build` exits 0.
- The bundle contains the engine (verified by string literals that survive
  minification, not by identifier names).
- `mongoose`, `node:fs`, `node:path`, `node:child_process`, `process.env`,
  `@vozinsight/server`, `server/src`, `MONGODB_URI`, `exceljs` and `JWT_SECRET`
  appear in **zero** bundle files.

The negative control matters as much as the pass: removing the alias from that same
clean checkout reproduces the original failure class —

```
[vite]: Rollup failed to resolve import "@vozinsight/shared" from
".../client/src/components/spreadsheet/numberFormat.js"
```

— same importer, same failure mode. That is what makes the fix demonstrably
load-bearing rather than incidental.

---

## 13. Deployment verification

Verified against commit `97f60aff6aa4c366368b60a0142bf1a32d20d7fd`.

| | Frontend | Backend |
| --- | --- | --- |
| Vercel project | `vozinsight-frontend` | `vozinsight-backend` |
| Root directory | `client` | `server` |
| Status | `success` — `Deployment has completed` | `success` — `Deployment has completed` |
| Commit status timestamp | 2026-12-30T04:15:37Z | 2026-12-30T04:15:25Z |
| Vercel state | `DEPLOYED` | `DEPLOYED` |

The commit was created at 2026-12-30T04:13:44Z, and both deployment statuses are
timestamped after it, so these are fresh deployments for that commit and not a
stale status carried over from an earlier one. The Vercel bot comment on the pull
request was likewise updated at 04:15:37Z.

**Limitation, stated plainly:** the preview URLs could not be fetched from the
audit environment — its outbound network access is restricted to GitHub, npm and
PyPI, so `*.vercel.app` is unreachable (`HTTP 000`, TLS failure). No HTTP smoke
test was performed and none is claimed. The evidence above is Vercel's own
deployment metadata and commit statuses, which is the authoritative record of
whether the build and deployment succeeded.

---

## 14. Defects found during the acceptance audit

The audit re-verified the implementation rather than trusting the previous
reports, and found one genuine defect.

### A number-format parity test that proved nothing

`server/test/sharedNumberFormat.test.js` contained a test named *"every category
renders identically through the client and the server"*. It called:

```js
const format = shared.parseNumberFormat({ category, ...(CATEGORY_OPTIONS[category] || {}) });
const fromClient = clientSurface.formatValue(value, format);
```

Two things were wrong, and together they made the test vacuous:

1. `parseNumberFormat` does not parse a format for rendering. It returns a MongoDB
   update document — `{ set: { category }, remove: [] }` — for persistence.
2. `formatValue` has the signature `(value, columnType, numberFormat, options)`.
   Passing the update document as the second argument put it in `columnType`,
   which the engine accepts for API compatibility and never reads, and left
   `numberFormat` undefined. The engine therefore fell through to `general` and
   returned `String(value)`.

So all ten categories rendered as their raw input, all three paths agreed, and the
test passed — while a completely broken renderer would also have passed.

This was confirmed by a negative control: forcing the engine's category to
`'general'` made the new anti-vacuity test fail while the original parity test
still passed.

**The fix** builds real stored formats per category, sanitizes them through
`sanitizeStoredNumberFormat` (which returns `null` for `general`, because `general`
means "no format"), and renders through the same four-argument call the grid uses:

```js
const format = shared.sanitizeStoredNumberFormat(STORED_FORMATS[category]);
const fromClient = clientSurface.formatValue(value, 'auto', format);
const fromServer = serverShim.formatValue(value, 'auto', format);
```

A second test, *"the parity test is not vacuous: nine of the ten categories really
transform the value"*, pins that nine of the ten categories change the text and
that `general` is identity by design. Verified outputs:

| Category | Value | Rendered |
| --- | --- | --- |
| general | `1234567.89` | `1234567.89` (identity, by design) |
| number | `1234567.89` | `12,34,568` |
| currency | `1234567.89` | `₹12,34,567.89` |
| accounting | `-1234567.89` | `(₹12,34,567.89)` |
| percentage | `0.1875` | `18.75%` |
| date | `2024-03-15` | `15/03/2024` |
| time | `2024-03-15T09:30:00.000Z` | `09:30` |
| scientific | `1234567.89` | `1.23E+06` |
| fraction | `3.75` | `3 3/4` |
| custom | `1234567.89` | `12,34,567.89` |

The rendering itself was never broken — `client/src/components/spreadsheet/
numberFormat.test.js` exercises it properly through `displayFormatted`, which is the
path the grid actually uses. The defect was a second test that reported coverage it
did not provide, which is the more dangerous kind: a future regression in the
cross-path parity would have been reported green.

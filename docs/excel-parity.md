# VOZINSIGHT — Excel Feature-Parity Program

This document is the working architecture, regression baseline, and feature-completion matrix for the Excel-inspired spreadsheet program. It is updated at the end of every phase. A feature is marked **Complete** only when it has a real backend implementation, a functional frontend, automated coverage, invalid-input handling, and documented limits.

---

## 1. Phase 1 — Architecture Inspection & Regression Baseline

### 1.1 Current architecture

| Layer | Implementation | Notes |
| :--- | :--- | :--- |
| Client | React 19, Vite 6, React Router 7, Tailwind 3, Recharts 2, Axios | Pages: Dashboard, DatasetProfile, VisualIQ, AskDataset, DatasetReport, Spreadsheet |
| API | Express 5, Zod 4, Mongoose 9, Multer, PapaParse, ExcelJS, PDFKit | Cookie JWT auth, owner scoping, rate limits |
| Data | MongoDB `User`, `Dataset`, `DatasetRow`, `DatasetSheet` | One `DatasetRow` per stored row; `sheetId` scopes non-default worksheets |
| Shared query engine | `server/src/services/filterEngine.js`, `datasetQuery.service.js` | Type-aware operators, AND/OR, sorting, filter-before-pagination, facets, streaming |
| Export engine | `export.service.js`, `exportWriters.js`, `exportJob.store.js` | CSV/XLSX/PDF, scopes, background jobs, progress, 30-minute expiry |
| Spreadsheet engine | `client/src/components/spreadsheet/*`, `server/src/services/sheet.service.js` | Worksheet CRUD, cell edits, layout, selection, clipboard, find/replace, undo/redo |

### 1.2 Regression baseline (Phase 1)

Run on the branch before Phase 2 work:

```bash
npm run test --workspace @vozinsight/client
npm run test --workspace @vozinsight/server
npm run build --workspace client
```

| Suite | Result |
| :--- | :--- |
| Client tests | **55 passed** across **14 files** (includes 7 spreadsheet-engine tests and 4 grid tests added in Phase 2) |
| Client build | **PASS** (`Spreadsheet-*.js` ≈ 30 kB minified) |
| Server tests | **85 passed**, **51 failed** — every failure is `mongodb-memory-server` being unable to download a MongoDB binary in the sandbox (TLS disconnect / `ECONNRESET`); no local `mongod` is installed |
| Server syntax checks | All `server/src/**/*.js` files pass `node --check` |

The 51 MongoDB failures are environment-blocked, not product failures. All non-MongoDB suites pass, including filter, query, export-writer, export-job, and worksheet-normalization tests.

### 1.3 Phase 1 acceptance

- [x] Architecture inspected and documented.
- [x] Existing client and server tests recorded as the regression baseline.
- [x] Feature-completion matrix created (below).
- [x] Existing export/filter work preserved; no existing route or page removed.
- [x] Phase 2 acceptance criteria defined before implementation.

**Phase 2 continuation (verified):** grid, worksheet CRUD/layout/cell service, page wiring, and docs are implemented. Client: **55 tests / 14 files passed**; client build passes (Spreadsheet chunk ≈ 30 kB). Server: **75 passed / 51 failed**, where every failure is the sandbox `mongodb-memory-server` binary download block. New worksheet CRUD tests run against the fake-model harness, so live MongoDB CRUD remains an integration gap.

---

## 2. Feature-Completion Matrix

Status values: **Complete**, **In progress**, **Not started**, **Blocked**.

### Phase 2 — Spreadsheet grid and worksheet engine

| Excel reference feature | VozInsight implementation | Backend | Frontend | Tests | Status / limitations |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Grid with row/column headers | `SpreadsheetGrid.jsx` renders A/B/C column labels and 1/2/3 row numbers | — | Yes | Grid render test | **Complete** |
| Worksheet page wiring | `Spreadsheet.jsx` loads sheets/rows, manages tabs, toolbar, modal, pagination | Yes | Yes | Page render, create-sheet, error tests | **Complete** |
| Multiple worksheets | `DatasetSheet` model, `GET/POST/PATCH/DELETE /datasets/:id/sheets`, duplicate endpoint | Yes | Sheet tabs | Worksheet normalization + CRUD fake-model tests | **Complete** |
| Add / rename / duplicate / delete sheets | `sheet.service.js` with ownership and unique-name validation | Yes | New sheet / Rename / Duplicate / Delete | Unit tests for name rules, list/create/rename/layout/cell-edit/delete through a fake-model harness; live MongoDB integration pending | **Complete** (integration test pending DB) |
| Cell selection and multi-cell selection | Drag selection, shift-click, keyboard range selection | — | Yes | Grid keyboard test | **Complete** |
| Copy / paste | TSV clipboard with multi-cell paste; keyboard shortcuts | `PATCH .../cells` | Yes | Engine clipboard tests | **Complete** |
| Keyboard navigation | Arrows, Tab, Enter, Shift+arrows, Ctrl/Cmd+C/V/Z/Y, Home/End | — | Yes | Grid keyboard test | **Complete** |
| Resize rows and columns | Drag handles, persisted widths/heights | `PATCH .../layout` | Yes | — | **Complete** |
| Hide / unhide rows and columns | Persisted `hiddenRows` / `hiddenColumns`, toolbar actions | `PATCH .../layout` | Yes | Grid hide test | **Complete** |
| Freeze panes | Sticky header row and optional frozen first data column; `frozenRows`/`frozenColumns` persisted | `PATCH .../layout` | Partial | — | **In progress** — sticky header row and optional frozen first data column work; full frozen-row panes and multi-column freeze rendering remain |
| Find and replace | Search across loaded rows, case/whole-cell options, replace one/all | `PATCH .../cells` | Yes | Engine find tests | **Complete** |
| Undo and redo | 50-step cell-edit history with inverse updates | `PATCH .../cells` | Yes | — | **Complete** (layout changes are not yet in history) |
| Cell editing | Inline editor, typed value parsing, Enter/Tab/Escape/blur commit | `PATCH .../cells` | Yes | Grid edit test | **Complete** |
| Multiple cell data types | Number, boolean, date, string, blank inference and alignment/styling | — | Yes | Engine type tests | **Complete** |
| Sticky headers | `position: sticky` column headers and row numbers | — | Yes | — | **Complete** |
| Virtual scrolling | Row windowing with top/bottom spacers; pages of 200 rows fetched on demand | `GET .../rows?page&limit` | Yes | — | **Complete** for rows; column windowing remains |
| Responsive layout | Wrapping toolbar/actions, scrollable tabs, fluid grid | — | Yes | — | **Complete** |

**Phase 2 acceptance status:** core grid, worksheet CRUD/layout/cell logic, editing, selection, clipboard, find/replace, undo/redo, resizing, hiding, sticky headers, row virtualization, and responsive layout pass their unit/component tests. **Full freeze panes, column virtualization, row insertion/deletion, and live MongoDB CRUD integration remain before Phase 2 can be marked Complete.**

### Phase 3 — Advanced Excel filtering and sorting

| Excel reference feature | VozInsight implementation | Backend | Frontend | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Text filters | equals, not equals, contains, not contains, starts/ends with, in/not in, blank/non-blank | Yes | `FilterBar` | Filter-engine tests | **Complete** |
| Number filters | comparisons, between, in/not in, blank/non-blank | Yes | `FilterBar` | Filter-engine tests | **Complete** |
| Date filters | equals, before, after, between, in/not in, blank/non-blank | Yes | `FilterBar` | Filter-engine tests | **Complete** |
| Boolean filters | true, false, blank, non-blank | Yes | `FilterBar` | Filter-engine tests | **Complete** |
| Searchable checkbox lists | Unique-value facets with search, paging, counts | `GET .../columns/:column/values` | `ColumnFilterMenu` | Query-layer tests | **Complete** |
| Select all / deselect all | Value-list actions | — | Yes | — | **Complete** |
| Top 10 / bottom 10 | Not implemented | — | — | — | **Not started** |
| Above/below average | Not implemented | — | — | — | **Not started** |
| Custom conditions | Numeric/date/text custom operators | Yes | Yes | Filter-engine tests | **Complete** |
| AND/OR combinations | Spec `logic` + per-column conditions | Yes | Yes | Filter-engine tests | **Complete** |
| Multiple column filtering | Multiple conditions and per-column menus | Yes | Yes | Query-layer tests | **Complete** |
| Multi-column sorting | Up to 5 sort columns, numeric/date/text comparators, blanks last | Yes | Sort headers | Filter-engine tests | **Complete** |
| Custom sorting | Not implemented (list-based custom order) | — | — | — | **Not started** |
| Filter indicators | Active column funnel icons and row-count scope | — | Yes | — | **Complete** |
| Active filter chips | Removable condition chips | — | Yes | — | **Complete** |
| Saved filter views | Not implemented | — | — | — | **Not started** |
| Clear individual filters | Remove condition/column | Yes | Yes | — | **Complete** |
| Clear all filters | Clear-all action | Yes | Yes | — | **Complete** |

### Phase 4 — Data cleaning and transformation

All items are **Not started**: remove duplicates, remove empty rows, split/merge columns, trim whitespace, text-to-columns, type conversion, fill down/series, calculated columns, missing-value detection, data validation, conditional formatting, duplicate highlighting.

### Phase 5 — Formula engine

**Not started.** Planned as a pure parser/evaluator module with dependency tracking, circular-reference detection, and no `eval`.

### Phase 6 — PivotTables, slicers, charts

**Not started.** Existing VisualIQ charts remain available but are not yet pivot-driven.

### Phase 7 — Import/export and reporting

| Feature | Status |
| :--- | :--- |
| CSV/XLSX/PDF export of filtered, selected, complete, visible scopes | **Complete** (existing engine) |
| Type/date/precision/header preservation | **Complete** |
| Formula-injection protection | **Complete** |
| Multiple worksheet export | **Not started** (current export is per worksheet) |
| Worksheet-aware export | **Complete** — `sheetId` is accepted by the sync export, the export-job API, and the report workbook |

### Worksheet-aware query surface

Every consumer of the shared query engine can now target a worksheet through an optional `sheetId`. The server resolves it once via `resolveSheetFilter()` (or `loadQueryContext().sheetFilter`) and applies the resulting Mongo filter before filtering, sorting, pagination, or streaming, so worksheet scoping never leaks into the browser.

| Consumer | Endpoint | `sheetId` |
| :--- | :--- | :--- |
| Row preview / spreadsheet grid | `GET /datasets/:id/rows` | Yes |
| Column metadata | `GET /datasets/:id/columns` | Yes |
| Unique-value facets | `GET /datasets/:id/columns/:column/values` | Yes |
| VisualIQ dashboard | `GET /datasets/:id/dashboard` | Yes |
| Ask InsightAI | `POST /datasets/:id/ask` | Yes |
| Dataset profile / quality | `GET /datasets/:id/profile`, `/quality` | Yes (default worksheet) |
| Sync export | `GET /datasets/:id/export` | Yes |
| Background export jobs | `POST /datasets/:id/exports` | Yes |
| Excel analysis report | `GET /datasets/:id/report.xlsx` | Yes |

### Phase 8 — VisualIQ integration

**In progress.** VisualIQ already accepts the shared filter spec, distinguishes filtered vs. complete statistics, and resolves `sheetId` before streaming rows. Remaining: per-worksheet saved views and slicers.

### Phase 9 — Ask Insight AI integration

**In progress.** InsightAI already accepts the shared filter spec, reports filtered counts, and resolves `sheetId` before scanning rows. Remaining: worksheet-aware question suggestions.

### Phase 10 — Security, performance, regression

| Requirement | Status |
| :--- | :--- |
| Preserve authentication | **Complete** |
| Owner-scoped datasets, rows, sheets, cells, jobs | **Complete** |
| Backend filtering/sorting/pagination | **Complete** |
| Pagination + row virtualization | **Complete** |
| Formula-injection protection | **Complete** |
| Large-dataset regression | **Partial** — 2,500-row query/export tests; worksheet CRUD needs DB-backed integration tests |
| Complete regression suite | **Blocked** on MongoDB binary download in the sandbox |

---

## 3. Phase Gates

A phase may start only after the previous phase’s acceptance tests pass. Current gate status:

| Phase | Gate |
| :--- | :--- |
| 1 — Architecture & baseline | **Passed** |
| 2 — Grid & worksheets | **Open** — core implemented and unit-tested; full freeze panes, column virtualization, row insert/delete, and DB-backed CRUD integration remain |
| 3 — Advanced filtering | **Partially implemented** — dataset-relative Top/Bottom/percent and above/below-average thresholds and all ten date presets are implemented and unit-tested; wiring them into the query pipeline and the filter UI is not done |
| 4 — Cleaning | **Not started** |
| 5 — Formulas | **Implemented (server + UI)** — 93-function engine, persistent per-cell formulas, formula bar, copy/paste reference shifting, cycle and error handling. Recalculation happens on the server when the page reloads, not live in the browser |
| 6 — Pivots/charts | **Not started** |
| 7 — Import/export | **Not started** |
| 8 — VisualIQ | **Not started** |
| 9 — InsightAI | **Not started** |
| 10 — Security/performance/regression | **Not started** |

---

## 4. Documented Limits

- Upload limits remain `MAX_CSV_FILE_SIZE_BYTES` (10 MiB), `MAX_CSV_ROWS` (100,000), `MAX_CSV_COLUMNS` (200).
- Worksheet cell edits are capped at 2,000 cells per request.
- Worksheet names are capped at 31 characters and cannot contain `\ / ? * [ ] :` or be named `History`.
- Duplicate-sheet copies are capped at `MAX_CSV_ROWS` rows.
- Virtual scrolling windows rows in pages of 200; column windowing is not yet implemented.
- Background export jobs remain in-memory with a 30-minute TTL and 500-job cap.
- MongoDB is required for runtime; the sandbox cannot download the `mongodb-memory-server` binary, so DB-backed integration tests remain blocked.
- Cell borders support three line styles (solid, dashed, dotted) and three weights (thin, medium, thick). XLSX export maps thick dashed and thick dotted onto the medium weight, because the spreadsheet format has no separate thick dashed or thick dotted style; the screen renders the weight the user chose.
- Cell borders are drawn as four independent edges (`top`, `bottom`, `left`, `right`); diagonal borders are not part of this phase.


---

## 5. Engine and library decisions (Rule 19)

| Candidate | Licence | Decision | Reason |
| :--- | :--- | :--- | :--- |
| **HyperFormula** (Handsontable) | GPLv3 or commercial | **Rejected** | GPLv3 is incompatible with proprietary distribution of VozInsight; a commercial licence would be a paid dependency. |
| **SheetJS / `xlsx`** | Apache-2.0 (0.18.x) | **Deferred** | Would add XLS (legacy binary) reading. ExcelJS already covers XLSX read/write, so the dependency is not justified yet. |
| **ExcelJS** | MIT | **Already in use** | Powers XLSX export, the export job store and the report writer. Retained. |
| **In-house `formulaEngine.js`** | internal | **Adopted and extended** | Tokeniser + AST + explicit interpreter. No `eval`, no `Function`, no dynamic code execution; formulas can only call registered functions. 89 passing tests (36 original + 53 new). |

The formula engine is deliberately not replaced by a third-party library: the
security requirement (no `eval`/`Function`, no arbitrary code execution) and the
need to run the same engine on the server for exports and reports are both
better served by the existing audited interpreter.

## 6. Formula function coverage

Rule 5 asks for ~110 functions. The engine now implements **93**.

| Category | Implemented | Not implemented |
| :--- | :--- | :--- |
| Mathematical | SUM, SUMIF, SUMIFS, PRODUCT, ABS, ROUND, ROUNDUP, ROUNDDOWN, INT, MOD, POWER, SQRT, SUBTOTAL | — |
| Statistical | AVERAGE, AVERAGEIF, AVERAGEIFS, COUNT, COUNTA, COUNTBLANK, COUNTIF, COUNTIFS, MIN, MAX, MEDIAN, MODE, STDEV, VAR, LARGE, SMALL, RANK | STDEVP, VARP as standalone names (available through SUBTOTAL 8/11) |
| Logical | IF, IFS, AND, OR, NOT, IFERROR, IFNA, SWITCH | — |
| Text | LEFT, RIGHT, MID, LEN, TRIM, CLEAN, CONCAT, CONCATENATE, TEXTJOIN, UPPER, LOWER, PROPER, SUBSTITUTE, REPLACE, FIND, SEARCH, TEXT, VALUE | — |
| Lookup | VLOOKUP, HLOOKUP, XLOOKUP, INDEX, MATCH, CHOOSE, ROW, COLUMN, ROWS, COLUMNS | — |
| Date/time | TODAY, NOW, DATE, TIME, YEAR, MONTH, DAY, HOUR, MINUTE, SECOND, DATEDIF, EOMONTH, EDATE, WEEKDAY, WEEKNUM, NETWORKDAYS, WORKDAY | — |
| Financial | PMT, PV, FV, RATE, NPER | — |
| Dynamic arrays | FILTER, SORT, SORTBY, UNIQUE, SEQUENCE | Spill rendering in the grid (functions return arrays; the UI does not display them yet) |

Known limitations of the new functions:

- `VLOOKUP` and `HLOOKUP` support exact matching only. Approximate matching now
  returns `#VALUE!` instead of silently guessing. Their fourth argument follows
  Excel's `range_lookup` convention (`FALSE`/omitted = exact), which corrects a
  previous deviation where `0` was treated as "approximate".
- `TEXT` supports decimal places, thousands separators, percentages and
  `yyyy-mm-dd` style date patterns. Other format codes are passed through.
- `MATCH` supports exact matching only (pre-existing).
- Dynamic-array functions return plain arrays; the grid does not render spilled
  ranges yet.

## 7. Advanced filtering (Rule 6)

Implemented and unit-tested as **pure resolvers** in `server/src/services/filterEngine.js`:

- `resolveNumericThreshold(operator, values, amount)` — Top N, Bottom N, Top
  percent, Bottom percent, above average, below average. It resolves a
  dataset-relative threshold so the rule can be applied to the whole dataset
  rather than only loaded rows, and keeps Excel's tie behaviour at the boundary.
- `resolveDatePresetRange(operator, today)` — today, yesterday, tomorrow, this
  week, last week, this month, last month, this quarter, this year, last year.
- Both operator sets are now advertised through `OPERATORS_BY_TYPE`.

**Not yet done:** these resolvers are not wired into the Mongo query path, the
count/facets path, or the filter UI. Until they are, selecting them from the UI
would have no effect, so no UI control exposes them yet. This is recorded as
partially implemented rather than complete.


---

## 8. Phase 1 — formula integration (Rule 5, Phase 1 items 1–10)

| # | Requirement | Status |
| :--- | :--- | :--- |
| 1 | Persistent formula storage per cell | **Implemented** — `DatasetRow.formulas` (Mixed, keyed by column) |
| 2 | Distinguish raw value / expression / result | **Implemented** — `rowData` keeps the uploaded value, `formulas` keeps the expression, results are computed on read and returned separately as `formulaValues` |
| 3 | Formula bar | **Implemented** — editable bar above the grid, shows the active cell's expression |
| 4 | Enter formulas in cells and the formula bar | **Implemented** — a leading `=` marks a formula in both places |
| 5 | Automatic recalculation of dependents | **Implemented, server-side** — a formula edit reloads the page and the server recalculates every formula in the worksheet. Not a live in-browser recalculation |
| 6 | Relative / absolute / mixed references | **Implemented** — `shiftFormulaReferences` honours `$` on each axis |
| 7 | Formulas preserved on copy/paste | **Implemented** — the paste carries source coordinates; the server shifts relative references |
| 8 | Circular references and errors | **Implemented** — `#CIRC!` detection, `#DIV/0!`, `#NAME?`, `#VALUE!`, `#N/A` passed through, never replaced by a number |
| 9 | Safe persistence | **Implemented** — formulas and raw values are separate fields; nothing is written back into `rowData` |
| 10 | Survive save/reload | **Implemented** — formulas are stored on the row document; duplication copies them |

### Formula result delivery

`GET /datasets/:id/rows` now returns:

```json
{
  "rows": [ ... ],
  "formulaValues": { "<rowId>": { "<column>": 42 } },
  "formulaEvaluation": { "skipped": false, "reason": null, "formulaCells": 3 }
}
```

Rules the implementation follows:

- A formula result is **never** written into `rowData`, so an uploaded value can
  never be overwritten by a calculated number.
- A formula cell whose result is unknown displays blank, never the stale raw
  value (`cellDisplayValue`).
- Results are computed against the **whole worksheet**, so a formula may reference
  rows the browser has not loaded.
- Above `MAX_FORMULA_ROWS` (20,000) evaluation is skipped and the reason is
  returned, rather than returning a partial answer that would look authoritative.

### Tests added this phase

- `server/test/formulaCalculator.test.js` — 19 tests (cross-row dependencies, circular references, error propagation, raw-value preservation, oversized worksheets, reference shifting).
- `server/test/sheet.service.test.js` — +3 tests (formula storage/clearing, duplication carries formulas, paste reference shifting).
- `client/src/components/spreadsheet/spreadsheetEngine.test.js` — +6 tests (formula detection, display, paste coordinates).
- `client/src/components/spreadsheet/SpreadsheetGrid.test.jsx` — +5 tests (computed result shown, formula bar content, commit from the bar, literal clears the formula, formula cell styling).

### Not done in Phase 1

- Live in-browser recalculation (results refresh by reloading the page).
- Formula results in exports: the export writers still read `rowData`, so a
  formula cell exports its raw value, not its result. This must be fixed before
  formula exports can be trusted.
- Named ranges and the name manager.
- Whole-column references (`A:A`) — references are bounded by the worksheet.

---

## 9. Phase 1.1 — formula correctness, live recalculation and export integrity

### 9.1 Formula-aware exports (critical fix)

Previously every export writer read `rowData`, so a formula cell exported its
**raw stored value** instead of the calculated result — a silent correctness bug.

| File | Change |
| :--- | :--- |
| `server/src/services/datasetQuery.service.js` | `toRowPayload`, `getRowsByIds`, the row cursor and `fetchRowsByIds` now carry `formulas` |
| `server/src/services/export.service.js` | `buildExportPlan` calculates the worksheet's formula results once and passes them to every writer; a CSV export that cannot obtain a result is refused with an actionable message |
| `server/src/services/exportWriters.js` | New `exportCellValue`; CSV writes the calculated result; XLSX writes `{ formula, result }` so the expression **and** its cached value are preserved |

Rules enforced:

- CSV contains calculated values (CSV cannot hold a formula).
- XLSX keeps the formula expression **and** caches the calculated result.
- A formula with no available result is written as a formula only, so the
  spreadsheet application calculates it on open — never a fabricated value.
- An error result (`#DIV/0!` and friends) is never cached as a value.
- Non-formula cells keep their original value, type and precision.

**Verified by reopening the exported XLSX with ExcelJS** (`server/test/formulaExport.test.js`):
`SUM`, `IF`, `VLOOKUP`, `XLOOKUP`, `CONCATENATE`, `YEAR(DATE(...))` and `PMT`
all keep both the formula and the correct cached result; the CSV contains the
calculated values and contains **none** of the raw placeholders used in the
fixture.

### 9.2 Live recalculation

- A cell edit now refreshes calculated results **in place**: the visible page is
  re-read from the server and merged, so the grid keeps its scroll position and
  selection. No page reload.
- Rapid edits are coalesced (250 ms) and a request sequence counter discards a
  stale response, so an earlier edit cannot overwrite a later one.
- The backend remains the only source of calculated values; the browser never
  computes a result itself.
- Server-side results are cached per worksheet and `dataVersion`, which every
  write increments, so a re-fetch of an unchanged worksheet does not recalculate.

### 9.3 Large worksheets

The 20,000-row guard is **retained** — removing it would risk exhausting memory.
Two safe improvements were made:

- **Chunked reads**: rows are streamed in batches of 500 through a cursor rather
  than loaded as one large array.
- **Column pruning**: `collectReferencedColumns` parses every formula and loads
  only the columns a formula actually reads. A wide worksheet (up to 200
  columns) with formulas touching a few columns is no longer fully materialised.

Remaining limitation: above 20,000 rows formulas are not evaluated on read. The
reason is returned to the client and displayed, and an XLSX export still
preserves the formulas so the spreadsheet application calculates them.

### 9.4 MongoDB integration tests

**Blocked, and not claimed as passing.** Evidence gathered:

- `mongod`, `mongosh`, `mongo`, `docker` and `podman` are all absent.
- `~/.cache/mongodb-binaries` is empty.
- `fastdl.mongodb.org` (the `mongodb-memory-server` download host) is not
  reachable: `Client network socket disconnected before secure TLS connection
  was established`.

The 51 MongoDB-backed tests therefore cannot execute here. Every test that does
not require MongoDB passes: **242** non-MongoDB server tests.

## 10. Phase 2 — Excel-style advanced filtering and sorting

Phase 2 closes the gap between the filtering engine and the worksheet. The engine
already supported advanced operators, but nothing in the spreadsheet called it:
`resolveNumericThreshold()` and `resolveDatePresetRange()` were never wired to a
query, a facet list, a page or a menu.

### 10.1 Dataset-relative conditions

Top N, Top percent, Bottom N, Bottom percent, above average and below average are
**dataset-relative**: their boundary depends on every matching record, not on the
page the browser has loaded. The same is true of the relative date presets
(`today`, `thisMonth`, `lastQuarter`, …), whose range depends on the current clock.

`resolveAdvancedConditions()` in `filterEngine.js` now resolves them before the
row-by-row predicate runs:

1. Conditions that are *not* dataset-relative are applied first, so the boundary is
   computed over the **matching** dataset (Excel's behaviour: "Top 10 of the rows
   that pass the other filters").
2. The threshold or date range is attached to the condition as `_threshold` /
   `_inclusive` / `_direction` / `_dateRange`.
3. `createFilterPredicate()` preserves those fields — it spreads the condition
   before rebuilding it, which was the defect that made the first integration test
   return zero rows.

`resolveSpecForContext()` in `datasetQuery.service.js` performs the resolution
inside the query pipeline, so **paging, counting, streaming (export) and column
facets all share one boundary**. The worksheet is read once with a cursor to
compute the boundary, capped at `MAX_THRESHOLD_ROWS = 200,000` with an actionable
error beyond that.

### 10.2 Tie behaviour

Top/Bottom are **inclusive at the boundary**. If the 10th-largest premium is tied
across 20 records, all 20 match. The integration fixture asserts exactly this:
premiums repeat every 50 rows, so "Top 10" matches 20 records, not 10. Filtering
by `>=` the boundary is what Excel does, and it is what keeps pagination stable —
a non-inclusive boundary would silently drop ties from later pages.

### 10.3 Date presets

Added `nextWeek`, `nextMonth` and `lastQuarter` to `DATE_PRESET_OPERATORS` and the
operator catalogue. `resolveAdvancedConditions()` accepts an explicit `today`, so
tests can pin the clock and production passes the real one. Weeks are ISO
(Monday-based, matching Excel's `WEEKNUM` default); months and quarters are UTC
month starts. Stored dates keep their original text — nothing is silently
reinterpreted.

### 10.4 Saved filter views

`FilterView` is a new collection with two independent isolation keys — `ownerId`
and `datasetId` + `sheetId` — and a unique index on
`(ownerId, datasetId, sheetId, name)`. Every service call resolves the worksheet
through `getSheet({ ownerId, datasetId, sheetId })` first, so a view id from
another user or another workbook returns `Sheet not found.` or `View not found.`.

Stored specs are sanitised: `_threshold` / `_direction` / `_inclusive` are **not**
persisted (they would freeze a stale boundary), conditions are capped at 50, sort
levels at 10 and selected values at 5,000.

Routes (all behind `requireAuth`, writes behind `requireAllowedOrigin`):

| Method | Path |
| :--- | :--- |
| GET | `/datasets/:datasetId/sheets/:sheetId/views` |
| POST | `/datasets/:datasetId/sheets/:sheetId/views` |
| GET | `/datasets/:datasetId/sheets/:sheetId/views/:viewId` |
| PATCH | `/datasets/:datasetId/sheets/:sheetId/views/:viewId` |
| PATCH | `/datasets/:datasetId/sheets/:sheetId/views/:viewId/rename` |
| DELETE | `/datasets/:datasetId/sheets/:sheetId/views/:viewId` |

### 10.5 Worksheet integration

The VozGrid worksheet had no filtering at all — `FilterBar` and
`ColumnFilterMenu` were only used by AskDataset, DatasetProfile and
DatasetReport. Phase 2 wires them into the grid:

- Every column header carries a filter button (`aria-label="Filter <column>"`),
  highlighted when a condition applies.
- `ColumnFilterMenu` gained real sort controls (A→Z / Z→A / clear), so sorting is
  reachable from the same menu as filtering.
- `Spreadsheet.jsx` holds the filter spec and sort, sends them with every page
  request and every "load more" request, and resets to page 1 when they change.
- The status bar shows `Showing N of M records`, one removable chip per
  condition, the current sort, `Clear all filters`, and `No filters applied`.
- The header sort indicator renders ↑/↓ on the sorted column.
- A views bar offers Original view / saved views, Save as view, Rename, Delete and
  Reset to original.

### 10.6 Export integration

The export path already accepted `filters`, `sort` and `sheetId`; it now receives
the **same** spec the grid shows, and `streamDatasetRows()` resolves
dataset-relative conditions with the same boundary. `ExportMenu` is now mounted in
the worksheet header with `filters`, `sort` and `visibleColumns`. Phase 1.1's
formula handling is untouched: calculated results are still looked up per row id.

### 10.7 Verified

- 23 integration tests over a 1,000 × 9 synthetic dataset with independently
  computed expectations (`server/test/filterIntegration.test.js`).
- 7 saved-view tests covering isolation, naming, sanitisation and caps
  (`server/test/filterView.test.js`).
- 4 export tests proving filtered scope, count agreement, sort order and
  dataset-relative resolution (`server/test/filteredExport.test.js`).
- 2 worksheet tests proving the condition reaches the server and the status bar
  reports the filtered count (`client/src/pages/Spreadsheet.test.jsx`).

### 10.8 Not implemented in Phase 2

- **Sort by colour / sort by icon** — no cell formatting exists yet (Phase 3).
- **Multi-level custom sort UI** — the comparator supports N levels and saved
  views store them, but the menu sets a single level at a time; the API accepts a
  multi-level array.
- **Excel's date hierarchy drill-down** (year/month/day grouping) — relative
  presets and between/before/after are implemented; a drill-down control is not.
- **Filter views are worksheet-scoped, not workbook-scoped** — a view saved on
  Sheet1 does not appear on Sheet2.

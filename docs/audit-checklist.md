# VOZINSIGHT — AUDIT CHECKLIST & FIX PLAN

Produced before any code change. Each item records the evidence found during
inspection, the dependency that gates it, and the verification that closes it.

Status legend: **Open** · **Fixed** · **Verified** · **Blocked**

**Current state:** C1–C4, H1–H3, M1, M3 **Verified** (unit/integration tests green
against the fake-model harness). M2 **Open**. All MongoDB-backed suites remain
**Blocked** in this sandbox.

**Server suite:** 140 passing, 51 blocked. **Client:** 55 passing, build OK.

---

## 0. Inspection coverage

| Area | Files inspected | Result |
| :--- | :--- | :--- |
| Auth | `middleware/auth.middleware.js`, `utils/auth.js`, `controllers/auth.controller.js` | JWT HS256, `sub` validated, httpOnly cookie. **Gap:** `sameSite:'none'` in production. |
| App wiring | `app.js`, `routes/*.routes.js` | **Gap:** `/api/datasets` mounted without `requireAllowedOrigin`. |
| Error handling | `middleware/error.middleware.js` | 5xx messages sanitised; no stack traces leaked. OK. |
| Dataset service | `services/dataset.service.js` | **Gap:** `deleteDataset` orphans `DatasetSheet`. **Gap:** legacy `getDatasetRows` scans every worksheet. |
| Sheet service | `services/sheet.service.js` | **Gap (IDOR):** unscoped final row lookup. **Gap:** numeric-string coercion. |
| Query service | `services/datasetQuery.service.js` | In-memory filter/sort/paginate. Owner-scoped via `loadQueryContext`. |
| Models | `models/Dataset*.js` | **Gap:** unique index `{datasetId,rowIndex}` blocks worksheet duplication. |
| Export | `services/export*.js`, `controllers/export*.controller.js` | In-memory job store; owner-checked. |
| Analytics | `services/analysisService.js`, `visualiq.service.js`, `xlsxReport.service.js` | Owner-scoped. Full scans per request. |
| Tests | `server/test/*.test.js`, `client/src/**/*.test.{js,jsx}` | 85 server pass / 51 blocked on MongoDB binary; 55 client pass. |

---

## 1. Findings, ordered by severity

### CRITICAL

| ID | Finding | Evidence | Fix | Depends on |
| :--- | :--- | :--- | :--- | :--- |
| **C1** | **Cross-user data exposure (IDOR)** in `updateSheetCells` — **Verified** | `sheet.service.js` final response used `DatasetRow.find({ _id: { $in: rowIds } })` with **no `datasetId` and no `sheetId`**. `rowIds` is built from every user-supplied `rowId`. A caller could pass another user's row IDs and receive their `rowData` in the response. Writes were correctly scoped; the read was not. | Scope the response lookup by `datasetId` + `sheetFilterFor(sheet)`. | — |
| **C2** | **CSRF exposure on all dataset routes** — **Verified** | Cookie auth uses `sameSite:'none'` in production, but `app.js` mounts `/api/datasets` **without** `requireAllowedOrigin`. State-changing routes (upload, delete, export, ask, profile rerun) were therefore cross-site forgeable. | Mount `requireAllowedOrigin` on `/api/datasets` and remove the now-redundant per-route copies. | — |
| **C3** | **Worksheet duplication is impossible** — **Verified** | `datasetRowSchema.index({ datasetId: 1, rowIndex: 1 }, { unique: true })`. `duplicateSheet` inserts rows with `rowIndex` restarting at 0 and a new `sheetId`, colliding with the default sheet's rows on `(datasetId, rowIndex)`. | Unique index becomes `{datasetId, sheetId, rowIndex}`; add a migration that drops the old index and creates the new one. | — |
| **C4** | **Dataset deletion orphans worksheets** — **Verified** | `deleteDataset` deleted only `DatasetRow` and `Dataset`; `DatasetSheet` documents survived with no owning dataset. | Delete sheets in the same operation; make cleanup idempotent. | — |

### HIGH

| ID | Finding | Evidence | Fix | Depends on |
| :--- | :--- | :--- | :--- | :--- |
| **H1** | **Identifiers corrupted on edit** — **Verified** | `normalizeCellValue` converted any numeric-looking string to `Number`. `001234 → 1234`, `987654321012 → 987654321012` (precision-safe but re-typed), `1e5 → 100000`, `TRUE → true`. Column type was never consulted. | Type-aware coercion using the column's profiled type; identifiers stay strings. | C3 |
| **H2** | **Legacy row search ignores worksheets and is unbounded** — **Verified** | `getDatasetRows` filtered only by `datasetId`, mixing every worksheet, and `search` had no result cap. | Scope to the default worksheet and cap search results. | C3 |
| **H3** | **Profile never invalidated after edits** — **Verified** | `updateSheetCells` wrote cells without touching `profiledAt`/`columnMetadata`, so Data Health Score and column stats went stale immediately after any edit. | Mark the dataset profile stale on write; recompute lazily. | H1 |

### MEDIUM

| ID | Finding | Evidence | Fix | Depends on |
| :--- | :--- | :--- | :--- | :--- |
| **M1** | **Export jobs are in-memory** — **Verified** | `exportJob.store.js` uses a module-level `Map`; jobs and their files are lost on restart and not shared across instances. | MongoDB-backed job records with the same public API. | C4 |
| **M2** | **Filtering loads all matching rows into Node** — **Open** | `collectRowRefs` streams every matching row to build sort refs before paginating. | Push simple predicates/sorts to MongoDB; keep in-memory path only where type-aware comparison is required. | H2 |
| **M3** | **Ambiguous dates had no configuration** | `parseDateValue` already refused to guess, but no dataset-level setting existed to express intent. | Added `dateFormat` (auto \| day-first \| month-first), threaded through filtering, sorting, display and VisualIQ. — **Verified** | H1 |

---

## 2. Dependency graph

```
C1 (IDOR)          ─┐
C2 (CSRF)          ─┼─► independent, ship first
C3 (row index)     ─┤
C4 (delete)        ─┘
        │
        ▼
H1 (type-aware cells) ──► H3 (profile invalidation) ──► M3 (dates)
        │
        ▼
H2 (search scoping) ──► M2 (query pushdown)
        │
        ▼
M1 (durable export jobs)
```

C3 gates H1 because both touch `DatasetRow` uniqueness and the sheet write path.
C4 gates M1 because both change what "delete a dataset" must clean up.

---

## 3. Verification plan

| Check | Command | Expected |
| :--- | :--- | :--- |
| Server syntax | `node --check` on every changed file | clean |
| Server unit/integration | `node --test test/*.test.js` in `server/` | non-MongoDB suites pass; MongoDB suites blocked |
| Client unit | `npm run test --workspace client` | all pass |
| Client build | `npm run build --workspace client` | succeeds |
| Two-user IDOR regression | `server/test/security.test.js` | User A cannot read/write User B rows, sheets, datasets, or exports |
| Duplication regression | `server/test/sheet.service.test.js` | duplicate empty / 100 rows / repeat duplication |
| Identifier preservation | `server/test/cellValues.test.js` | leading zeros, long IDs, `1e5`, `TRUE` preserved |

**Environment blocker (unchanged):** `mongodb-memory-server` cannot download its
binary here (TLS disconnect / `ECONNRESET`) and no local `mongod` exists. All
MongoDB-backed suites are **Blocked**, not failing. Non-MongoDB suites are the
authoritative signal in this sandbox.

---

## 4. Explicitly out of scope for this pass

Recorded so nothing is silently dropped:

- PivotTables, slicers, PivotCharts (Phase 9 item 21) — **Not started**.
- Formula engine (Phase 9 item 20) — **Engine complete, UI not wired.** See below.
- Data transformation actions (Phase 9 item 19) — **Not started**.
- Top 10 / bottom 10 / above-below average / saved filter views (Phase 9 item 18) — **Not started**.
- Full UI/UX pass (Phase 10) — **Not started**.
- Durable multi-instance export storage on object storage — M1 covers disk persistence; shared object storage is still required for multi-instance deployments.

---

## 5. Formula engine (added)

`server/src/services/formulaEngine.js` — a tokeniser, recursive-descent parser and
AST interpreter. **`eval`, `Function` and dynamic code execution are never used**;
a formula can only call functions registered in the module.

| Capability | Status |
| :--- | :--- |
| Cell refs (`A1`, `$B$2`, `B$1`), ranges (`A1:B3`) | **Complete** |
| Arithmetic, `%`, `&`, comparisons, unary minus, precedence | **Complete** |
| 31 functions: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTIF, COUNTIFS, SUMIF, SUMIFS, IF, AND, OR, NOT, IFERROR, LEFT, RIGHT, MID, LEN, TRIM, CONCAT, VLOOKUP, XLOOKUP, INDEX, MATCH, TODAY, YEAR, MONTH, DAY, ROUND, DATEDIF | **Complete** |
| Excel error values (`#DIV/0!`, `#VALUE!`, `#REF!`, `#NAME?`, `#NUM!`, `#N/A`, `#CIRC!`) | **Complete** |
| Criteria matching (`>5`, `<>x`, wildcards, blanks) | **Complete** |
| Dependency tracking (`extractReferences`) | **Complete** |
| Circular-reference detection (`calculateWorkbook`) | **Complete** |
| Lazy IF / IFERROR branch evaluation | **Complete** |
| Grid UI wiring, formula persistence, recalculation on edit | **Not started** |

Tests: `server/test/formulaEngine.test.js` — **36 passing**, including a
`never executes arbitrary code` case that asserts `require("fs")`,
`process.exit(1)`, `globalThis.x=1`, `this.constructor` and `eval("1+1")` all
return `#NAME?`.

---

## Formula engine and advanced filtering (Rule 5 / Rule 6)

| ID | Finding | Status |
| :--- | :--- | :--- |
| F1 | Formula engine covered only 31 functions, far short of the Rule 5 list | **Verified fixed** — 93 functions across all eight Rule 5 categories, 53 new tests |
| F2 | `VLOOKUP`/`HLOOKUP` treated a fourth argument of `0` as "approximate", the opposite of Excel's `range_lookup` | **Verified fixed** — `FALSE`/omitted now means exact; approximate returns `#VALUE!` |
| F3 | `HLOOKUP` indexed the range column-major while cells are stored row-major, so it returned the wrong cell | **Verified fixed** — offset is now `row * width + column` |
| F4 | `SEARCH` anchored a regex at `^` and returned the match start rather than the found position | **Verified fixed** — returns `match.index + 1` |
| F5 | `SEARCH` did not lowercase its pattern, so a mixed-case search never matched | **Verified fixed** |
| F6 | `NPER` rejected valid inputs because it checked the signs of numerator and denominator separately instead of their ratio | **Verified fixed** |
| F7 | `RangeValue` carried no anchor, so `ROW()`/`COLUMN()` could not resolve a reference | **Verified fixed** — ranges now carry `start`/`end` |
| F8 | `SWITCH` contained a dead `hasDefault` assignment | **Verified fixed** |
| F9 | `evaluateFormula` dropped `context.now`, so `NOW()` could not be tested deterministically | **Verified fixed** |
| A1 | No dataset-relative numeric filters (Top 10, above/below average) | **Partially verified** — pure resolvers implemented and tested; not wired to the query pipeline or UI |
| A2 | No relative date presets | **Partially verified** — `resolveDatePresetRange` implemented and tested; not wired to the query pipeline or UI |

### Engine decision (Rule 19)

HyperFormula was **rejected** on licence grounds (GPLv3). SheetJS was **deferred**
(ExcelJS already covers XLSX). The in-house interpreter is retained and extended:
it never calls `eval` or `Function`, and the same engine can run server-side for
exports and reports.

---

## Phase 1 — formula integration

| ID | Finding | Status |
| :--- | :--- | :--- |
| P1-1 | Formulas had no persistent storage; the 93-function engine was unreachable from the UI | **Verified fixed** — `DatasetRow.formulas`, formula bar, commit path, reload |
| P1-2 | `HLOOKUP` indexed its range column-major while cells are stored row-major | **Verified fixed** in the previous phase |
| P1-3 | A formula that failed to parse surfaced as an empty cell instead of an error | **Verified fixed** — parse errors now surface as `#NAME?`/`#VALUE!` |
| P1-4 | Pasting a formula elsewhere kept its original references | **Verified fixed** — source coordinates travel with the paste and the server shifts them |
| P1-5 | Formula results were not returned by the rows API | **Verified fixed** — `formulaValues` + `formulaEvaluation` |
| P1-6 | Exports read `rowData`, so a formula cell exports its raw value | **Open** — export writers must prefer formula results |
| P1-7 | Recalculation requires a page reload | **Open by design** — server-side recalculation on read; no live in-browser recalc |
| P1-8 | Worksheets above 20,000 rows are not formula-evaluated | **Open by design** — skipped with an explicit reason rather than a partial answer |

---

## Phase 1.1 — export integrity and live recalculation

| ID | Finding | Status |
| :--- | :--- | :--- |
| E1 | CSV and XLSX exports read `rowData`, so a formula cell exported its raw value | **Verified fixed** — 5 tests reopen the exported XLSX with ExcelJS and assert formula + cached result |
| E2 | An XLSX export could cache an error code as if it were a value | **Verified fixed** — error results are written as a formula only |
| E3 | A CSV export could write a blank for a formula with no result | **Verified fixed** — the export is refused with an actionable message |
| E4 | Formula results required a full page reload | **Verified fixed** — in-place refresh, coalesced, with a stale-response guard |
| E5 | Every recalculation re-read the worksheet as one large array | **Verified fixed** — batched cursor reads plus column pruning |
| E6 | The shared fake-model harness lacked `DatasetRow.exists`, which broke export jobs | **Verified fixed** — harness extended; 9/9 export-job tests pass |
| E7 | MongoDB-backed behaviour is unverified | **Blocked** — no mongod, no docker, and `fastdl.mongodb.org` is unreachable |

## Phase 2 — Excel-style filtering and sorting

| ID | Finding | Status |
| :--- | :--- | :--- |
| F1 | `resolveNumericThreshold()` / `resolveDatePresetRange()` were never wired to any query, facet or page | **Verified fixed** — resolved inside `resolveSpecForContext()`, shared by paging, counting, streaming and facets |
| F2 | `createFilterPredicate()` rebuilt conditions and dropped resolved `_threshold` / `_dateRange` fields | **Verified fixed** — conditions are spread first; the defect was proven by a test that returned 0 rows |
| F3 | The worksheet had no filtering at all; filter components were only used by other pages | **Verified fixed** — header filter button per column, status bar, clear-all, chips |
| F4 | Filtering did not survive pagination or the export | **Verified fixed** — the spec travels with every page and with `streamDatasetRows`; 4 export tests |
| F5 | Top/Bottom N boundaries were page-relative in intent | **Verified fixed** — inclusive-at-boundary, resolved over the whole matching dataset |
| F6 | Date presets were missing `nextWeek`, `nextMonth`, `lastQuarter` | **Verified fixed** — added to catalogue and resolvers, with an injectable clock |
| F7 | No saved filter views existed | **Verified fixed** — `FilterView` model + 6 routes, isolated by owner and workbook |
| F8 | Saved views could persist stale thresholds | **Verified fixed** — `_threshold` / `_direction` / `_inclusive` are stripped on save |
| F9 | Sort controls were absent from the filter menu | **Verified fixed** — A→Z / Z→A / clear, plus header ↑/↓ indicator |
| F10 | MongoDB-backed filtering, facets and views are unverified | **Blocked** — no mongod, no docker, `fastdl.mongodb.org` unreachable |
| F11 | Sort by colour/icon and date hierarchy drill-down | **Not implemented** — formatting does not exist yet (Phase 3) |

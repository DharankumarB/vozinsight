# Phase 2.1 — Production Verification & Hardening Report

Branch `arena/403fd204-vozinsight` · commit range `197b867..HEAD`
Prepared by an independent verification pass. Every claim below is backed by a
command that was actually executed, or is explicitly marked **BLOCKED**.

---

## 1. Executive summary

Phase 2.1 was tasked with proving Phase 1, 1.1 and 2 work together **against a
real MongoDB instance**. That could not be done: MongoDB is unavailable in this
sandbox and no amount of configuration changes it (§2). **No MongoDB-backed test
was executed, and none is claimed as passing.**

What *was* done is substantial and found real defects:

- **5 defects found and fixed**, including one **critical** crash (`ReferenceError`
  on any date-typed value-selection filter) and one **high** severity
  performance defect (a 100k-row string sort took 3.7 seconds).
- The `caseSensitive` setting was **silently ignored in three separate places**.
  It is now implemented end-to-end (server predicate, API parser, and the UI
  control), with tests at each layer.
- A **16× speedup** on string sorting, verified by before/after measurement.
- Server suite went from 284 → **299 passing, 0 failing**; client 73 → **74**;
  production build clean.

**Phase 2 is not production-ready on the strength of this report alone.** The
filtering logic is well covered by unit and integration tests against fakes, but
the database layer — the part that actually holds user data — remains unverified
against a real server.

### Correction to the brief

The brief states *"Current PR: #5 (not merged)"*. **PR #5 is merged** — it was
merged at the user's explicit request in the previous turn:

```
{"mergeCommit":{"oid":"bdd59edf628196c1d7ed26e98a441b0980afd00f"},
 "mergedAt":"2026-12-26T18:58:48Z","state":"MERGED"}
```

No action was taken to merge or unmerge anything in this phase. Because #5 is
closed, the Phase 2.1 fixes need a **new follow-up PR**.

---

## 2. Environment

| Item | Value |
| :--- | :--- |
| Node | v22.22.3 |
| npm workspaces | `client`, `server` |
| MongoDB server | **Not available** |
| mongod / mongosh / mongo | **Not installed** (`command -v` finds none) |
| docker / podman | **Not installed** |
| `~/.cache/mongodb-binaries` | **Empty** |
| Sandbox egress allowlist | `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org` |

### 2.1 MongoDB attempt — exact evidence

`mongodb-memory-server@12.1.0` installs cleanly from the npm registry (which *is*
reachable), but its post-install binary download fails:

```
Download failed for url
  "https://fastdl.mongodb.org/linux/mongodb-linux-x86_64-debian12-8.3.16.tgz"
Details: Client network socket disconnected before secure TLS connection
         was established
code: 'ECONNRESET', maxRetries: 3, attempts: 3
```

`fastdl.mongodb.org` is not on the sandbox egress allowlist, so no mirror on an
allowed host exists. Downloading a `mongod` binary from an unofficial third-party
GitHub repository was considered and **rejected** — executing an unverified
database binary is a supply-chain risk that outweighs the benefit.

**Result: MongoDB integration testing is BLOCKED, not skipped and not passed.**

---

## 3. Previously blocked tests — actual results

| Suite | Tests | Result |
| :--- | ---: | :--- |
| `auth.test.js` | 8 | **BLOCKED** — requires MongoDB |
| `dataset.test.js` | 37 | **BLOCKED** — requires MongoDB |
| `user.test.js` | 5 | **BLOCKED** — requires MongoDB |
| `dataset.rateLimit.test.js` | 1 | **BLOCKED** — requires MongoDB |
| **Total** | **51** | **0 executed, 0 passed** |

None of the behaviours listed in Task 1 (dataset creation, ownership isolation,
pagination, filtering, Top-N thresholds, date presets, facets, FilterView CRUD,
unique index behaviour, cursor export, formula persistence, formula-aware
exports) has been verified **against a real database**. They are verified only
against in-memory fakes that mirror the documented Mongoose API — which is
useful, but is not the same thing and is not reported as such.

---

## 4. Test totals

| Suite | Passed | Failed | Skipped | Blocked |
| :--- | ---: | ---: | ---: | ---: |
| Server (non-MongoDB, run individually) | **299** | **0** | 0 | 51 |
| Client (vitest, 14 files) | **74** | **0** | 0 | 0 |
| Client production build | **OK** | — | — | — |
| **Total executed** | **373** | **0** | 0 | **51** |

Blocked tests are excluded from the pass count. They are not counted as passing
anywhere in this report.

New and extended tests added in Phase 2.1:

| File | Added | Purpose |
| :--- | ---: | :--- |
| `server/test/filterIntegration.test.js` | +7 | date-typed `in` regression, `caseSensitive` parsing, case-sensitive operators, OR vs AND threshold scoping, collator ordering, tie determinism |
| `server/test/formulaExport.test.js` | +2 | formulas survive filtering and sorting without renumbering |
| `server/test/filterView.test.js` | +3 | stale threshold stripping, case-sensitive round-trip, deleted-worksheet isolation |
| `server/test/datasetDeletion.test.js` | **new, 2** | saved views deleted with their workbook; no deletion on failed ownership |
| `server/test/performance.bench.mjs` | **new** | benchmark harness |
| `client/src/pages/Spreadsheet.test.jsx` | +1 | match-case control reaches the request |

---

## 5. Saved-view security — score **9/10**

Verified by code inspection **and** by tests that exercise the real service
functions (not the UI).

### 5.1 Authorization is server-side, at every entry point

All six routes carry `requireAuth`; all five mutating routes additionally carry
`requireAllowedOrigin`:

```
GET    /:datasetId/sheets/:sheetId/views            requireAuth
POST   /:datasetId/sheets/:sheetId/views            requireAllowedOrigin + requireAuth
GET    /:datasetId/sheets/:sheetId/views/:viewId    requireAuth
PATCH  /:datasetId/sheets/:sheetId/views/:viewId    requireAllowedOrigin + requireAuth
PATCH  /:datasetId/sheets/:sheetId/views/:viewId/rename  requireAllowedOrigin + requireAuth
DELETE /:datasetId/sheets/:sheetId/views/:viewId    requireAllowedOrigin + requireAuth
```

Every one of the six service functions begins with
`await getSheet({ ownerId, datasetId, sheetId })`, which resolves the worksheet
by `{_id, datasetId, ownerId}`. There is **no code path that reads a `FilterView`
without first passing that gate**, and no controller or route touches the model
directly (verified by grep).

### 5.2 Results

| Check | Result | Evidence |
| :--- | :--- | :--- |
| User A cannot read User B's views | **PASS** | `getFilterView` with B's owner on A's sheet → `Sheet not found` |
| User B's own worksheet shows an empty list | **PASS** | `listFilterViews` → `views.length === 0` |
| View id from another user resolves to nothing | **PASS** | → `View not found` |
| Changing `datasetId` breaks access | **PASS** | owner's own second workbook → `View not found` |
| Changing `sheetId` breaks access | **PASS** | → `View not found` |
| Unauthorized update / delete / rename rejected | **PASS** | → `Sheet not found` |
| Duplicate names rejected within a worksheet | **PASS** | → 409 `already exists` |
| Duplicate names allowed across worksheets | **PASS** | same name on another sheet succeeds |
| Deleted worksheet exposes no stale views | **PASS** | all four operations → `Sheet not found` |
| Deleted **dataset** leaves no orphan views | **FAIL → FIXED** | see §10, defect 5 |
| Stale Top-N threshold recalculated | **PASS** | `_threshold`/`_direction`/`_inclusive` stripped on save; re-resolved by the query pipeline |

### 5.3 Why 9 and not 10

The unique compound index
`(ownerId, datasetId, sheetId, name)` with `{ locale: 'en', strength: 2 }` has
**never been exercised by a real MongoDB server**. Duplicate detection is
currently enforced in application code by a `findOne` pre-check, which is
correct but is not atomic: two concurrent `POST`s with the same name could both
pass the check and one would then fail on the index. That race is unverified
because it cannot be reproduced without MongoDB. The index is the real
guarantee; the pre-check is the friendly error.

---

## 6. Filter correctness — score **8/10**

All checks run against a 1,000 × 9 synthetic fixture with expectations computed
independently in the test (never by calling the engine).

| Check | Result |
| :--- | :--- |
| Text equals / contains / begins with / ends with | **PASS** |
| Negated text: does not begin with, does not end with, not contains | **PASS** |
| Case-insensitive by default | **PASS** |
| **Case-sensitive when requested** | **FAIL → FIXED** (see §10, defect 2) |
| Numeric equality, `>`, `≥`, `<`, `≤`, between (inclusive) | **PASS** |
| Top N / Bottom N, user-defined N | **PASS** |
| Top / Bottom percent, user-defined | **PASS** |
| Above / below average | **PASS** |
| Threshold ties at the boundary | **PASS** — inclusive; "Top 10" returns 20 rows when the 10th value is tied 20 ways |
| Date before / after / between | **PASS** |
| Date presets (13, including the 3 added in Phase 2) | **PASS** |
| Multiple simultaneous column filters (AND) | **PASS** |
| OR combinations | **PASS** — and threshold scoping corrected (defect 3) |
| Multi-level sorting | **PASS** — verified pairwise, city asc then premium desc |
| Null / blank / missing values | **PASS** — 250 blank, 750 non-blank |
| Duplicate values | **PASS** |
| Consistency: grid ↔ pagination ↔ total count ↔ facets ↔ CSV ↔ XLSX | **PASS against fakes**; **NOT verified against MongoDB** |

### 6.1 Cross-surface consistency

The grid, the paginator, the total count, the facets and both export writers all
call the **same** `collectRowRefs` / `streamDatasetRows` path, which resolves
dataset-relative conditions once per request. That is the structural reason they
agree, and it is asserted by `filteredExport.test.js` (exported row count equals
the count reported to the UI). It has not been observed with real MongoDB
documents.

---

## 7. Formula regression — score **9/10**

| Check | Result | Suite |
| :--- | :--- | :--- |
| Formula entry and editing | **PASS** | `formulaEngine` (36), `formulaEngineExtended` (53) |
| Persistence after refresh | **PASS** | `sheet.service` (10) |
| Relative / absolute / mixed references | **PASS** | `formulaEngineExtended` |
| Copy/paste reference shifting | **PASS** | `formulaEngineExtended` |
| Dependent recalculation | **PASS** | `formulaCalculator` (24) |
| Circular-reference detection | **PASS** | `formulaCalculator` |
| Error propagation | **PASS** | `formulaEngineExtended` |
| CSV calculated-result export | **PASS** | `formulaExport` (7) |
| XLSX formula + cached result | **PASS** — reopened with ExcelJS | `formulaExport` |
| **Filtered exports with formulas** | **PASS** | `formulaExport` (new, 2 tests) |
| Filtering/sorting renumbers formula references | **PASS — does not** | new tests below |
| Raw source data modified | **PASS — never** | `datasetIntegrity` (6) |

Two new tests prove the property that matters most: a formula's cell references
are relative to **its own row index**, not its position in the filtered view. A
row that filtering moves off page 1 still exports `(rowIndex + 1) * 10`, and
sorting changes no exported calculated value.

**Why 9:** all of this runs against fakes. Formula *persistence across a real
database round-trip* has never been observed here.

---

## 8. Performance benchmarks

> **Read this first.** These numbers measure the Node-side pipeline
> (cursor iteration, predicate evaluation, sorting, threshold resolution)
> against an in-memory model stand-in. They do **not** include MongoDB I/O,
> network latency, index behaviour or the Express layer, because no MongoDB
> server exists in this sandbox. Peak memory is reported as a heap delta and is
> noisy (negative values are GC artifacts), so it is indicative only.

Harness: `server/test/performance.bench.mjs`. Run: `node server/test/performance.bench.mjs 1000 10000 50000 100000`.

### 8.1 After the collator fix (current code)

| Rows | Initial load | Text filter | Numeric filter | Top 10 | 3-column filter | 2-level sort | Facets | CSV export | XLSX export |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0.5 ms | 4.8 ms | 7.5 ms | 4.8 ms | 4.6 ms | **12.3 ms** | 1.6 ms | 2.6 ms | 1.2 ms |
| 10,000 | 0.1 ms | 14.2 ms | 16.9 ms | 18.0 ms | 9.2 ms | **26.4 ms** | 6.1 ms | 15.1 ms | 7.2 ms |
| 50,000 | 0.5 ms | 74.7 ms | 55.2 ms | 58.0 ms | 29.6 ms | **94.1 ms** | 28.9 ms | 241.7 ms | 61.0 ms |
| 100,000 | 0.6 ms | 79.9 ms | 120.2 ms | 130.6 ms | 70.9 ms | **184.7 ms** | 38.8 ms | 1,269.7 ms | 196.9 ms |

Records scanned equals the dataset size for every filtered operation — the
pipeline reads every matching row, which is the cost of correctness. Top-N scans
**2×** (one pass to find the boundary, one to page).

### 8.2 The defect the benchmark exposed

Isolated at 100,000 rows, sorting to return page 1 of 200:

| Sort | Before | After | Speedup |
| :--- | ---: | ---: | ---: |
| No sort | 0.8 ms | 1.3 ms | — |
| `premium` desc (numeric) | 144.8 ms | 173.7 ms | ~1× (noise) |
| `city` asc (string) | **3,713.1 ms** | **227.3 ms** | **16.3×** |
| `city` + `premium` (2 levels) | **6,057.4 ms** | **383.1 ms** | **15.8×** |
| `notes` asc (unique strings) | **1,200.9 ms** | **140.6 ms** | **8.5×** |

Root cause: `compareComparable` called
`String#localeCompare(value, 'en', { sensitivity: 'base' })` on **every**
comparison — O(n log n) locale resolutions. Fixed by hoisting a single
`Intl.Collator('en', { sensitivity: 'base' })` (identical semantics, verified by
a new regression test). The id tie-breaker took the same path.

### 8.3 Remaining bottlenecks

1. **CSV export at 100k rows: 1.27 s** to stream 20,000 matching rows. This is
   the slowest operation left. It sorts the full result set before streaming and
   holds the sorted refs in memory.
2. **Top-N double scan: ~50 ms extra** at 100k rows. Inherent to computing a
   boundary before paging.
3. **Numeric filter (120 ms at 100k) is slower than text filter (80 ms)** because
   each value is parsed with `parseNumericValue` per comparison.

### 8.4 Recommended next optimisation (measured, not assumed)

**Top-K selection instead of a full sort when the requested page is early.**
For page 1 of 200 out of 100,000 rows, a full sort does ~1.7M comparisons to
produce 200 results. A bounded selection (keep the best 200 while scanning) is
O(n·k) with a tiny constant and would cut the sort cost by roughly an order of
magnitude. It must fall back to a full sort for later pages, where the result
depends on the global order.

This is a **recommendation, not an implementation** — the brief forbids an
architectural rewrite without measurement, and the measurement now exists.

---

## 9. Frontend end-to-end — **BLOCKED**

**No browser testing was performed.** This sandbox has no browser automation
tool and no headless browser binary. Starting a dev server and fetching HTML with
`curl` would not be browser testing and is not reported as such.

What *was* verified, and its exact scope:

| Check | Result | Scope |
| :--- | :--- | :--- |
| Column filter menu opens | **PASS** | jsdom component test |
| Filter applied and sent to the server | **PASS** | jsdom — asserts the request payload |
| Filter removed / cleared | **PASS** | jsdom |
| Multiple filters combined | **PASS** | jsdom |
| Match-case control reaches the request | **PASS** | jsdom (new) |
| Status bar shows filtered count | **PASS** | jsdom |
| Sort ascending / descending | **NOT VERIFIED in UI** | engine verified; no jsdom test for the sort buttons |
| Save / reload / restore a view | **NOT VERIFIED in UI** | service verified; no jsdom test |
| Edit a formula in the grid | **PASS** | jsdom (pre-existing) |
| Export filtered data | **NOT VERIFIED in UI** | export service verified |
| Browser console errors | **BLOCKED** | requires a browser |
| Failed network requests | **BLOCKED** | requires a browser |
| Loading / empty states | **PARTIAL** | loading text asserted in jsdom |
| Pagination consistency in the UI | **BLOCKED** | requires a browser |
| UI responsiveness / scroll preservation | **BLOCKED** | requires a browser |

**These are jsdom tests, not a browser.** They do not catch layout, focus,
scroll-position, real-network or real-rendering problems.

---

## 10. Defects found and fixed

### Defect 1 — CRITICAL: date-typed value selection crashed the request

**Root cause.** `matchesListValue()` referenced `options`, which is not a
parameter of that function and is not module-scoped:

```js
function matchesListValue(value, type, candidate) {
  ...
  if (normalized === 'date') {
    const date = normalizeDateValue(value, options);   // ReferenceError
```

Reproduced before the fix:

```
THROWS: ReferenceError options is not defined
```

**Impact.** Any `in` / `notIn` filter on a date column — i.e. ticking several
dates in the column value list — threw a `ReferenceError` and failed the entire
request. Pre-existing; not introduced by Phase 2.

**Fix.** `matchesListValue(value, type, candidate, options = null,
caseSensitive = false)`; both call sites now pass the real `options`.

**Regression test.** `filterIntegration.test.js` — "date-typed value selection
does not throw", asserting 2 matches for two selected dates.

---

### Defect 2 — HIGH: `caseSensitive` was accepted and silently ignored

**Root cause.** Three independent places dropped the setting:

1. `textValue()` unconditionally lowercased: `String(value ?? '').trim().toLocaleLowerCase('en-US')`.
2. `parseFilterSpec()` rebuilt each condition and omitted the flag, so it never
   survived the API boundary.
3. `ColumnFilterMenu.apply()` rebuilt the condition and omitted the flag, so the
   UI checkbox never reached the request.

**Impact.** A user could tick "Match case", see it in the menu, and get
case-insensitive results with no warning. This is exactly the "silently accept a
setting that is ignored" failure the brief forbids.

**Fix.** Implemented genuine case sensitivity end-to-end:

- `textValue(value, caseSensitive)` returns the raw trimmed string when the flag
  is set.
- The flag threads through every text operator (`equals`, `notEquals`,
  `contains`, `notContains`, `startsWith`, `endsWith`, `doesNotBeginWith`,
  `doesNotEndWith`) and through `in` / `notIn` value matching.
- `parseFilterSpec()` preserves it, coerced with `=== true` so `"yes"` or `1`
  cannot switch folding off.
- The client `apply()` carries it, and the menu exposes a real "Match case"
  checkbox for text columns.

**Regression tests.** `filterIntegration.test.js` (parsing + 6 operator
behaviours), `filterEngine.test.js` (parser shape, non-boolean coercion),
`filterView.test.js` (save/apply round-trip), `Spreadsheet.test.jsx` (UI → request).

---

### Defect 3 — HIGH: OR specs resolved dataset-relative thresholds against the wrong set

**Root cause.** `resolveAdvancedConditions()` computed the Top-N / average
boundary from rows matching **all** non-relative conditions, regardless of
`logic`. Inside an `OR` spec each branch stands alone, so this computed the
boundary from a subset and silently excluded rows the OR should have included.

**Fix.** `candidatesFor(index)` now returns every row when `logic === 'or'`, and
the AND-scoped set otherwise. Both behaviours are asserted.

**Regression tests.** "OR specs resolve dataset-relative thresholds against every
row" and "AND specs still scope the threshold to the other conditions".

---

### Defect 4 — MEDIUM: `deleteDataset()` orphaned saved views

**Root cause.** `deleteDataset()` deleted `DatasetRow`, `DatasetSheet` and
`Dataset`, but `FilterView` documents were introduced later and never added.

**Impact.** Orphan documents accumulated forever. Not a security hole — every
service call gates on `getSheet`, so they are unreachable — but it is user data
that was not deleted with its owner.

**Fix.** `await FilterView.deleteMany({ datasetId: dataset._id, ownerId })` added
to `deleteDataset()`.

**Regression tests.** New `server/test/datasetDeletion.test.js` (2 tests), plus
`security.test.js`'s deletion test extended to assert views are removed for the
deleted workbook and preserved for the other user.

---

### Defect 5 — HIGH (performance): 100k-row string sort took 3.7 seconds

**Root cause.** `String#localeCompare(value, 'en', { sensitivity: 'base' })` was
called per comparison, O(n log n) times, re-resolving the locale each time.

**Fix.** A single module-level `Intl.Collator('en', { sensitivity: 'base' })`,
with identical collation semantics, used by both the value comparator and the id
tie-breaker.

**Measured result.** `city` asc: 3,713 ms → **227 ms**. Two-level: 6,057 ms →
**383 ms**. Unique strings: 1,201 ms → **141 ms**. Numeric sorts unchanged.

**Regression tests.** "string sort ordering is unchanged by the collator swap"
(case variants adjacent and in row order, accent variants adjacent, `"10"`
before `"2"`, descending direction, input-order independence) and "sorting still
breaks ties deterministically by row identity".

---

### Also added (not a defect)

- **Facet blank count.** `getColumnValueFacets()` now returns `blankCount`, and
  the menu shows `· N blank`. Blanks are counted separately rather than listed,
  because a real value could legitimately be the text `(Blanks)`.

---

## 11. Remaining limitations

1. **MongoDB is unverified.** This is the dominant gap. Nothing in this report
   proves behaviour against a real database: not the `FilterView` unique index,
   not cursor streaming, not `.select()` projections, not the collation index.
2. **No browser testing.** §9 lists what was and was not exercised.
3. **Sort by colour / icon** — not implemented; requires Phase 3 formatting.
4. **Multi-level sort UI** — the engine and saved views support N levels; the
   menu sets one level at a time.
5. **Date hierarchy drill-down** — not built.
6. **Case sensitivity is now real**, but Excel's own text comparison is
   case-insensitive, so the default matches Excel and the opt-in is an
   extension.
7. **Filter views are worksheet-scoped**, not workbook-scoped.
8. **Top/Bottom N are inclusive at the boundary**, so "Top 10" can return more
   than 10 rows when values tie. This matches Excel.
9. **Concurrent duplicate view names** could race the application-level
   pre-check; the unique index is the real guarantee and is unverified.
10. **CSV export at 100k rows takes ~1.27 s** in the harness before any actual
    CSV serialisation.
11. **Peak memory is not reliably measured** — heap deltas are noisy and
    sometimes negative due to GC.

---

## 12. Production-readiness assessment

| Area | Score | Status |
| :--- | ---: | :--- |
| Filter correctness | 8/10 | **PASS WITH LIMITATIONS** |
| Saved-view security | 9/10 | **PASS WITH LIMITATIONS** |
| Formula regression | 9/10 | **PASS WITH LIMITATIONS** |
| Performance | 8/10 | **PASS WITH LIMITATIONS** |
| Server test suite | 10/10 | **PASS** (299/299) |
| Client test suite | 10/10 | **PASS** (74/74) |
| MongoDB integration | — | **BLOCKED** |
| Frontend end-to-end | — | **BLOCKED** |
| **Overall** | **—** | **PASS WITH LIMITATIONS** |

**Phase 2 is not production-ready on this evidence alone.** The application logic
is in good shape — 373 tests pass, five real defects were found and fixed, and
the worst performance problem was measured and removed. But the two things that
would let anyone call it verified — a real MongoDB run and a real browser run —
both could not be performed here.

Merging Phase 2 into a production database without a MongoDB integration run
means shipping code whose database interactions have only ever been exercised
against fakes.

---

## 13. Recommended next engineering phase

**Phase 2.2 — Real-environment verification (blocking, before Phase 3).**

1. Run the 51 blocked MongoDB suites in an environment with a MongoDB binary
   (`mongodb-memory-server` with `fastdl.mongodb.org` reachable, a local
   `mongod`, or a container).
2. Run the new integration suites against the same database — especially
   `filterView.test.js` and `datasetDeletion.test.js`, which currently use fakes
   for exactly the operations that need a real server.
3. Verify the `FilterView` unique index rejects a concurrent duplicate, and
   verify the collation behaves as configured.
4. Run the frontend end-to-end flow in a real browser (Playwright or similar):
   filter, sort, save a view, reload, restore, edit a formula, export.
5. Then, and only then, start Phase 3.

**Phase 3 must not begin** until at least items 1–3 are complete.

---

## Appendix — exact commands used

```bash
# MongoDB attempt
cd /tmp/mongo-probe && npm install mongodb-memory-server
node -e "require('mongodb-memory-server').MongoMemoryServer.create()"
# -> Download failed for url https://fastdl.mongodb.org/linux/mongodb-linux-x86_64-debian12-8.3.16.tgz

# Server suite (non-MongoDB, individually)
for f in server/test/*.test.js; do node --test "$f"; done   # 299 pass / 0 fail

# Client suite and build
npm run test  --workspace client                              # 74 pass
npm run build --workspace client                              # OK

# Benchmarks
node server/test/performance.bench.mjs 1000 10000 50000 100000
```

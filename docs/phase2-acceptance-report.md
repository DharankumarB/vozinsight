# Phase 2 Acceptance Report — Excel-style advanced filtering and sorting

Branch `arena/403fd204-vozinsight`. Evidence is from commands actually executed in
this sandbox. Nothing below is asserted without a test that ran.

---

## 1. Files modified

### Server

| File | Change |
| :--- | :--- |
| `server/src/services/filterEngine.js` | Added `resolveAdvancedConditions()`; text operators `doesNotBeginWith` / `doesNotEndWith`; date presets `nextWeek` / `nextMonth` / `lastQuarter`; `_direction` on the resolved numeric threshold; the predicate now evaluates resolved thresholds and date ranges; `createFilterPredicate()` preserves resolved fields |
| `server/src/services/datasetQuery.service.js` | `resolveSpecForContext()` + `MAX_THRESHOLD_ROWS`; wired into `collectRowRefs`, `streamDatasetRows` and `getColumnValueFacets` |
| `server/src/models/FilterView.js` | **New** — saved view collection, isolated by `ownerId` + `datasetId` + `sheetId` |
| `server/src/services/filterView.service.js` | **New** — list / create / rename / update / delete / get, with sanitisation and caps |
| `server/src/controllers/sheet.controller.js` | Zod schemas and 6 handlers for views |
| `server/src/routes/dataset.routes.js` | 6 view routes behind `requireAuth` (+ `requireAllowedOrigin` on writes) |

### Client

| File | Change |
| :--- | :--- |
| `client/src/pages/Spreadsheet.jsx` | Filter/sort state, spec sent with every request, status bar, chips, clear-all, saved-views bar, `ExportMenu`, filter menu mounting, view dialog mode |
| `client/src/components/spreadsheet/SpreadsheetGrid.jsx` | Filter button on every column header + ↑/↓ sort indicator; new props |
| `client/src/components/ColumnFilterMenu.jsx` | Real sort controls (A→Z / Z→A / clear sort) |
| `client/src/components/spreadsheet/spreadsheetEngine.js` | `inferColumnType()` so the menu offers type-appropriate operators |
| `client/src/services/spreadsheetApi.js` | View CRUD client functions |
| `client/src/styles.css` | Phase 2 styles |

### Tests

| File | Tests |
| :--- | :--- |
| `server/test/filterIntegration.test.js` | **New** — 23 |
| `server/test/filterView.test.js` | **New** — 7 |
| `server/test/filteredExport.test.js` | **New** — 4 |
| `server/test/filterEngine.test.js` | Updated catalogue assertions |
| `client/src/pages/Spreadsheet.test.jsx` | +2 |
| `client/src/components/spreadsheet/spreadsheetEngine.test.js` | +2 |

### Docs

`docs/excel-parity.md` §10, `docs/audit-checklist.md` Phase 2 table (F1–F11),
this report.

---

## 2. Feature matrix

| Requirement | Status | Evidence |
| :--- | :--- | :--- |
| Filter menu on every column header | **Implemented** | `sheet-col-filter` button per header, `aria-label="Filter <column>"`; client test clicks it |
| Search values in the value list | **Implemented** (pre-existing) | debounced 250 ms, `MAX_LOADED_VALUES = 1000` |
| Select all / individual / deselect all | **Implemented** (pre-existing) | menu value actions |
| Apply / Clear filter | **Implemented** (pre-existing) | `apply`, `Clear column filter` |
| Sort ascending / descending from the menu | **Implemented** (new) | `column-filter-sort` block; header ↑/↓ |
| Sort by colour | **Not implemented** | no cell formatting exists yet (Phase 3) |
| Text: equals, not equals, contains, not contains, begins with, ends with, does not begin with, does not end with | **Implemented** | catalogue + integration tests; the two negative operators are new |
| Text: case sensitivity | **Partial** | `caseSensitive` is accepted and stored; the server predicate is case-insensitive by design |
| Number: =, ≠, >, ≥, <, ≤, between | **Implemented** | integration tests |
| Number: Top 10, Top 10 percent, Bottom 10, Bottom 10 percent (user-defined N/%) | **Implemented** | `topN` / `bottomN` / `topPercent` / `bottomPercent` resolved over the dataset |
| Number: above / below average | **Implemented** | dataset mean, `_direction` recorded |
| Number: AND / OR | **Implemented** | flat spec with `logic` |
| Date: before, after, equals, not equals, between | **Implemented** | integration tests |
| Date: today, yesterday, tomorrow, this/last/next week, this/last/next month, this/last quarter, this/last year | **Implemented** | `DATE_PRESET_OPERATORS` (13 presets), injectable clock |
| Date hierarchy (year/month/day drill-down) | **Not implemented** | no drill-down control |
| Value checkbox filters across the complete dataset | **Implemented** | `getColumnValueFacets` streams every matching row, excludes the column's own filter, caps unique values |
| Multi-column AND / OR | **Implemented** | integration tests, incl. clearing one column preserves the others |
| Multi-level sorting | **Partial** | comparator + saved views support N levels; the menu sets one level at a time |
| Sort never overwrites source data | **Implemented** | sorting operates on refs `{id,rowIndex,sortValues}`; `rowData` is never written |
| Filter views: create / name / save sort / save filters / apply / rename / delete / reset | **Implemented** | 6 routes + 7 tests |
| Views isolated by user and workbook | **Implemented** | `getSheet({ownerId, datasetId, sheetId})` gate on every call; 4 isolation assertions |
| Server-side filtering across the complete dataset | **Implemented** | cursor stream, no page limit |
| Deterministic sorting with a tie-breaker | **Implemented** | falls through to `rowIndex`, then `id` |
| Safe query validation | **Implemented** | Zod on every write route; `parseFilterSpec` / `parseSortSpec` / `validateFilterSpecForDataset` |
| Correct total / filtered counts | **Implemented** | `countFilteredRows` and `pagination.total` share `collectRowRefs` |
| Filtered export (CSV + XLSX) | **Implemented** | 4 export tests; formula results preserved (Phase 1.1) |
| Active filter indicators, count, clear-all, loading, empty, error | **Implemented** | status bar; loading text; error panel pre-existing |
| MongoDB query evidence | **Blocked** | no MongoDB server available |

---

## 3. MongoDB evidence (item 13) — attempted, blocked

Re-probed during Phase 2:

```
command -v mongod mongosh docker podman   -> (all absent)
~/.cache/mongodb-binaries                 -> empty directory
fastdl.mongodb.org (HEAD)                 -> Client network socket disconnected
                                             before secure TLS connection was established
```

The sandbox has outbound access only to `github.com`, `codeload.github.com`,
`api.github.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`;
`fastdl.mongodb.org` is not among them, so `mongodb-memory-server` cannot
download a binary. **No MongoDB test was executed and none is claimed as passing.**

Consequently the 51 MongoDB-backed tests (`auth.test.js`, `dataset.test.js`,
`user.test.js`, `dataset.rateLimit.test.js`) remain unexecuted, and the following
behaviours are **unverified against a real database**:

- `FilterView` collection creation, its unique index and collation behaviour
- `countDocuments` / `deleteOne` / `save()` round-trips on real documents
- `DatasetRow` cursor streaming under a real MongoDB cursor
- `loadQueryContext` `.select()` projection behaviour on real documents
- Index effectiveness for the filter paths (the proposed index is
  `{datasetId, sheetId, rowIndex}`, already unique)

All of the above are covered by fakes that mirror the documented API, but that is
not the same as a live integration run.

---

## 4. Pagination correctness

`server/test/filterIntegration.test.js` builds 1,000 records and asserts:

- the match set is **larger than one page** (200), so paging is genuinely exercised
- walking `offset = 0, 200, 400, …` yields each matching record **exactly once**
  (`seen.size === matched.length`, no duplicates across pages)
- the count equals the sum of the page sizes

`server/test/filteredExport.test.js` additionally asserts that the count reported
to the UI equals the number of rows the export stream produces.

---

## 5. Independent expected-result comparison

Every expectation in `filterIntegration.test.js` is computed by re-implementing
the rule in the test itself (plain JavaScript over the same fixture), never by
calling the engine:

| Scenario | Independent expectation | Result |
| :--- | :--- | :--- |
| text equals | `row.city.toLowerCase() === 'chennai'` | 200 |
| text contains | `String(row.notes).includes('Note 12')` | matches engine |
| does not begin/end with | negation of `startsWith` / `endsWith` | matches engine |
| number > | `row.premium > 10000` | matches engine |
| number between | `>= 10000 && <= 15000` (inclusive) | matches engine |
| top 10 | sorted desc, boundary = 10th value, `>= boundary` | **20** (ties) |
| bottom 10 | sorted asc, boundary = 10th value, `<= boundary` | matches engine |
| above/below average | `> mean` / `< mean` over all rows | matches engine |
| top 10 percent | `ceil(1000 × 10 / 100)` boundary | matches engine |
| date before / between | string day comparison | matches engine |
| this month (pinned clock 2024-03-15) | `>= '2024-03-01' && <= '2024-03-31'` | 31 |
| multi-column AND | all three predicates | matches engine |
| OR vs AND | two mutually exclusive cities | OR = 400, AND = 0 |
| clearing one column | other conditions only | matches engine |
| multi-level sort | city asc, then premium desc, verified pairwise | verified |
| checkbox values | `product === 'Auto' \|\| product === 'Life'` | matches engine |
| blank / non-blank | `String(v ?? '').trim() === ''` | 250 / 750 |
| pagination after filtering | unique id set over all pages | verified |
| export scope | same predicate | matches engine |
| clearing all | every row | 1,000 |

---

## 6. Export verification

- `server/test/filteredExport.test.js` (4 tests) — filtered scope streams only
  matching records; exported count equals the reported filtered count; sort order
  is preserved across the whole result and row identity is unchanged;
  dataset-relative filters are resolved over all 1,000 rows, not the first page.
- `server/test/formulaExport.test.js` (5 tests, Phase 1.1) — still passing: the
  exported XLSX is reopened with ExcelJS and asserts both the formula and its
  cached result; the CSV test asserts calculated values and that no raw fixture
  value (`999` / `RAW`) leaks.
- Phase 1.1 was not modified; the filtered path reuses the same
  `getWorksheetFormulaValues` lookup.

---

## 7. Test results (executed)

```
Server (non-MongoDB suites, run individually):  284 pass / 0 fail
Client (vitest, all 14 files):                  73 pass
Client production build:                        OK (vite build)
```

The 51 MongoDB-backed server tests could not run (see §3) and are excluded from
the count above rather than reported as passing.

---

## 8. Performance observations

- **Dataset-relative resolution reads the worksheet twice** (once to find the
  boundary, once to page). This is deliberate: computing a Top-N boundary from a
  partial read would be incorrect. Reads use a cursor in batches of 500, not a
  single array.
- `MAX_THRESHOLD_ROWS = 200,000` bounds the in-memory candidate set. Beyond it the
  request fails with an actionable message instead of exhausting memory.
- Facet lists are capped at `VALUE_FACET_LIMIT` unique values and paginated at
  50–100 per request; the browser never receives millions of distinct values.
- `inferColumnType()` only inspects loaded rows and is used solely to choose
  which operators the menu offers; the server re-validates, so a wrong guess can
  never execute an invalid filter.

---

## 9. Remaining limitations

1. **No live MongoDB run** — see §3. The largest single gap in this report.
2. **Sort by colour / icon** — not implemented; requires Phase 3 formatting.
3. **Multi-level sort is stored and honoured, but the UI sets one level at a
   time.** A custom multi-level ordering control is not built.
4. **Date hierarchy drill-down** (year → month → day) is not built; relative
   presets and between/before/after are.
5. **Case-sensitive filtering** is accepted by the API and stored in views, but
   the server predicate is case-insensitive by design. Excel's own text
   comparison is case-insensitive, so this matches Excel rather than the brief's
   "where appropriate".
6. **Filter views are worksheet-scoped.** A view saved on Sheet1 does not appear on
   Sheet2. This is intentional isolation, not a defect, but it differs from a
   workbook-wide view.
7. **Top/Bottom N are inclusive at the boundary**, so "Top 10" can return more
   than 10 records when values are tied. This matches Excel and is covered by an
   explicit test.
8. **Filtering remains a Node-side scan.** There is no MongoDB aggregation
   pushdown. It is correct for 100,000-row uploads, but an aggregation pipeline
   would be faster at scale.

---

## 10. Sign-off

Phase 2 is **substantially implemented and tested**, with the limitations above
documented rather than hidden. It does **not** satisfy the brief's item 13
(MongoDB integration testing), which is blocked by the sandbox network policy and
must be run in an environment with a MongoDB binary before Phase 3 begins.

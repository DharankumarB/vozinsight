# VOZINSIGHT Testing Documentation

## 1. Test Environment

- **OS:** Linux (sandbox)
- **Backend Test Runner:** Node.js built-in test runner (`node --test test/*.test.js`), Supertest, `mongodb-memory-server`
- **Frontend Test Runner:** Vitest (`vitest run`), React Testing Library, `jsdom`
- **Linting:** No ESLint/Prettier script is configured in `package.json`

---

## 2. Actual Test Results

### Backend (`npm run test --workspace @vozinsight/server`)
- **Status:** **PARTIAL** — 85 passed, 51 failed. Every failure is caused by `mongodb-memory-server` being unable to download its MongoDB binary in the sandbox (TLS disconnect / `ECONNRESET`); no local `mongod` is installed. The 85 passing tests are the suites that do not require MongoDB.
- **Duration:** ~30s (the Mongo download attempts dominate the runtime)
- **Coverage Areas Verified:**
  - **Authentication & Security (`auth.test.js`, `auth.rateLimit.test.js`, `env.test.js`):** Registration, email normalization, HttpOnly cookie issuance, duplicate email rejection, password strength validation, login/logout, `/api/auth/me`, cross-origin rejection, IP rate limiting, and `JWT_SECRET`/`MONGODB_URI` startup validation.
  - **Dataset Upload & Ownership (`dataset.test.js`, `dataset.rateLimit.test.js`):** CSV, XLSX, and XLS parsing; worksheet discovery/selection; blank and duplicate headers; unusual header names; title rows; ragged records; cell-type retention; batch insertion/rollback; file and row/column limits; pagination, search, sorting, and owner-scoping.
  - **DataCore Profiling (`profiling.service.test.js`):** Numeric/date/boolean/string/mixed type detection, identifier heuristics, missing/duplicate counts, median, standard deviation, outliers, date trends, associations, factual findings, and Data Health Score.
  - **VisualIQ Analytics (`dataset.test.js`):** KPIs, category comparisons, distributions, sampled scatter data, `Other` grouping, UTC day/month/year time series, date-range filtering and validation, overflow safety, and invalid column rejection.
  - **InsightAI (`questionMatcher.test.js`, `analysisService.test.js`, `dataset.test.js`):** Pattern matching, case-insensitive column resolution, totals, averages, highest/lowest categories, top 5 categories, lowest UTC periods, and owner-scoped API responses.
  - **Exports (`csvExport.test.js`, `dataset.test.js`):** Formula-injection neutralization, CSV escaping, header-only empty export, streaming row-order export, XLSX report contents/processed rows, and date-filtered CSV/XLSX data.
  - **Filtering engine (`filterEngine.test.js`, 12 tests):** Operator coverage per detected type, text/number/date/boolean comparisons, blanks and invalid values, `in`/`notIn`, AND/OR combinations, multi-column numeric/date/text sorting with blanks last, duplicate-value matching, and filter/sort spec parsing and validation.
  - **Query layer (`datasetQuery.service.test.js`, 9 tests):** Owner scoping, unfiltered pagination, filter-before-pagination, AND/OR results, numeric/date/alphabetical sorting, multi-column sort plus legacy search, streaming export order, searchable unique-value facets, and a 2,500-row dataset exercising filtered pagination and sorted streaming.
  - **Export writers (`exportWriters.test.js`, 3 tests):** CSV dates/formula escaping, XLSX number/date/boolean/text cell types, and PDF document validity.
  - **Background exports (`exportJob.test.js`, 9 tests):** Filtered CSV/XLSX/PDF exports, selected-record and visible-page scopes, complete-dataset scope ignoring filters, cross-owner export rejection, failed-job reporting, worksheet-scoped export contents, and rejection of a foreign worksheet.
  - **Worksheet engine (`sheet.service.test.js`, 4 tests):** Excel-compatible worksheet-name rules (length, illegal characters, reserved names), typed cell-value normalization, default-sheet creation, sheet CRUD, layout updates, and cell edits through the fake-model harness.
  - **Worksheet-scoped queries (`sheetQuery.test.js`, 8 tests):** `resolveSheetFilter` default/non-default/foreign/malformed cases, worksheet-aware context resolution, paginated row scoping, filtered counting, streaming, and filtering inside a worksheet.

### Frontend (`npm run test --workspace @vozinsight/client`)
- **Status:** **PASS** — 55 tests across 14 files.
- **Filtering coverage (`components/filterEngine.test.js`, 8 tests):** Query serialization, empty-spec handling, per-column condition lookup, default operators per type, operator coverage, human-readable condition descriptions, sort cycling, and client-side spec validation.
- **Spreadsheet engine coverage (`components/spreadsheet/spreadsheetEngine.test.js`, 7 tests):** Column labels/indexes, TSV clipboard round-trips, typed values, selection normalization/clamping, find matches, replace updates, multi-cell paste, and selection movement.
- **Spreadsheet grid coverage (`components/spreadsheet/SpreadsheetGrid.test.jsx`, 4 tests):** Real row/header rendering, inline cell edit commit, keyboard navigation, and hidden row/column rendering.
- **Spreadsheet page coverage (`pages/Spreadsheet.test.jsx`, 3 tests):** Worksheet loading, stored row rendering, new-worksheet creation, and error handling.

### Production Build (`npm run build`)
- **Status:** **PASS** — client bundle builds successfully (largest chunk `VisualIqDashboard` ≈ 472 kB minified).

### Deployment Verification
- **Status:** **PARTIAL (deployment smoke checks pass; requested changes are not deployed).**
- Frontend `https://vozinsight-frontend.vercel.app/` returned **200**; its deployed JavaScript and stylesheet assets returned **200**.
- The frontend bundle configures the API at `https://vozinsight-backend.vercel.app/api` (not the frontend URL). `/api/health` returned **200** with MongoDB connected; `/api/auth/me` returned the expected unauthenticated **401**.
- A browser-origin CORS preflight from the deployed frontend returned **204** with the correct credentialed origin. An anonymous upload request returned **401** without creating data.
- The deployed frontend bundle does not contain the new report follow-up UI, so the public deployment is stale relative to this worktree. An authenticated production upload, analysis, and export were not run; no production test account was provided, and smoke checks avoided writing user data.

---

## 3. Manual Testing Checklist

Still to verify end-to-end in a browser against a running MongoDB instance:
- [ ] Register a new account at `http://localhost:5173/register` and verify redirect to `/dashboard`.
- [ ] Log out and log back in at `http://localhost:5173/login`.
- [ ] Upload a sample CSV file and verify it appears in the Dataset Explorer.
- [ ] Upload a valid `.xlsx` workbook and verify it is profiled like a CSV dataset.
- [ ] Open the dataset profile and verify DataCore metrics and Data Health Score.
- [ ] Open VisualIQ and test metric/category/date/period/filter controls.
- [ ] Open InsightAI (`/ask`) and test a supported question with and without column filters.
- [ ] Open Dataset Report (`/report`) and verify print layout (`Ctrl+P`).
- [ ] In Dataset Preview, apply per-column filters, combine AND/OR conditions, remove chips, and confirm the table updates without re-downloading the dataset.
- [ ] Sort by numeric, date, and text columns (ascending and descending) and confirm blanks sort last.
- [ ] Use Excel-style value selection: search, Select All, Deselect All, multi-select, and selected counts.
- [ ] Export filtered, selected, complete-dataset, and current-page records as CSV, XLSX, and PDF; verify progress for large exports and that filters and column choices are respected.
- [ ] Confirm VisualIQ KPI cards, charts, summary statistics, and exported reports distinguish filtered from complete-dataset statistics.
- [ ] Verify exports of another user's dataset return `404`/`401` and never expose rows.
- [ ] Upload datasets covering blank/duplicate headers, multiple worksheets, XLS, missing values, mixed types, dates, empty/invalid files, and configured size limits.
- [ ] Export the report workbook, filtered CSV/XLSX rows, and print/PDF output; verify worksheet contents, selected date bounds, and numeric/date formatting.

# VOZINSIGHT Testing Documentation

## 1. Test Environment

- **OS:** Windows
- **Backend Test Runner:** Node.js built-in test runner (`node --test --test-concurrency=1`), Supertest, `mongodb-memory-server`
- **Frontend Test Runner:** Vitest (`vitest run`), React Testing Library, `jsdom`
- **Linting:** No ESLint/Prettier script is configured in `package.json`

---

## 2. Actual Test Results

### Backend (`npm run test --workspace @vozinsight/server`)
- **Status:** **PASS** (90 passed, 0 failed, 0 skipped)
- **Duration:** ~43.8s
- **Coverage Areas Verified:**
  - **Authentication & Security (`auth.test.js`, `auth.rateLimit.test.js`, `env.test.js`):** Registration, email normalization, HttpOnly cookie issuance, duplicate email rejection, password strength validation, login/logout, `/api/auth/me`, cross-origin rejection, IP rate limiting, and `JWT_SECRET`/`MONGODB_URI` startup validation.
  - **Dataset Upload & Ownership (`dataset.test.js`, `dataset.rateLimit.test.js`):** CSV, XLSX, and XLS parsing; worksheet discovery/selection; blank and duplicate headers; unusual header names; title rows; ragged records; cell-type retention; batch insertion/rollback; file and row/column limits; pagination, search, sorting, and owner-scoping.
  - **DataCore Profiling (`profiling.service.test.js`):** Numeric/date/boolean/string/mixed type detection, identifier heuristics, missing/duplicate counts, median, standard deviation, outliers, date trends, associations, factual findings, and Data Health Score.
  - **VisualIQ Analytics (`dataset.test.js`):** KPIs, category comparisons, distributions, sampled scatter data, `Other` grouping, UTC day/month/year time series, date-range filtering and validation, overflow safety, and invalid column rejection.
  - **InsightAI (`questionMatcher.test.js`, `analysisService.test.js`, `dataset.test.js`):** Pattern matching, case-insensitive column resolution, totals, averages, highest/lowest categories, top 5 categories, lowest UTC periods, and owner-scoped API responses.
  - **Exports (`csvExport.test.js`, `dataset.test.js`):** Formula-injection neutralization, CSV escaping, header-only empty export, streaming row-order export, XLSX report contents/processed rows, and date-filtered CSV/XLSX data.

### Frontend (`npm run test --workspace @vozinsight/client`)
- **Status:** **BLOCKED** before tests start. Windows Application Control denies Rollup's native module `node_modules/@rollup/rollup-win32-x64-msvc/rollup.win32-x64-msvc.node`.
- **JSX syntax:** **PASS** for the changed dashboard, dataset profile, report, VisualIQ, and export files using `@babel/parser`.

### Production Build (`npm run build`)
- **Status:** **BLOCKED** at startup by the same Application Control policy blocking Rollup's native module. No workaround was attempted.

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
- [ ] Open InsightAI (`/ask`) and test a supported question.
- [ ] Open Dataset Report (`/report`) and verify print layout (`Ctrl+P`).
- [ ] Click Export CSV and verify the downloaded file opens safely in a spreadsheet without formula execution.
- [ ] Upload datasets covering blank/duplicate headers, multiple worksheets, XLS, missing values, mixed types, dates, empty/invalid files, and configured size limits.
- [ ] Export the report workbook, filtered CSV/XLSX rows, and print/PDF output; verify worksheet contents and selected date bounds.

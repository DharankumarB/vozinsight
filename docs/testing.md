# VOZINSIGHT Testing Documentation

## 1. Test Environment

- **OS:** Windows
- **Backend Test Runner:** Node.js built-in test runner (`node --test --test-concurrency=1`), Supertest, `mongodb-memory-server`
- **Frontend Test Runner:** Vitest (`vitest run`), React Testing Library, `jsdom`
- **Linting:** No ESLint/Prettier script is configured in `package.json`

---

## 2. Actual Test Results

### Backend (`npm run test --workspace @vozinsight/server`)
- **Status:** **PASS** (69 passed, 0 failed, 0 skipped)
- **Duration:** ~14.1s
- **Coverage Areas Verified:**
  - **Authentication & Security (`auth.test.js`, `auth.rateLimit.test.js`, `env.test.js`):** Registration, email normalization, HttpOnly cookie issuance, duplicate email rejection, password strength validation, login/logout, `/api/auth/me`, cross-origin rejection, IP rate limiting, and `JWT_SECRET`/`MONGODB_URI` startup validation.
  - **Dataset Upload & Ownership (`dataset.test.js`, `dataset.rateLimit.test.js`):** CSV parsing, header trimming, batch row insertion, rollback on batch failure, Excel ZIP rejection, MIME/size/row/column limit enforcement, pagination, search, sorting, and owner-scoping (404 for other users).
  - **DataCore Profiling (`profiling.service.test.js`):** Numeric/date/boolean/string/mixed type detection, identifier heuristics, missing/duplicate counting, and Data Health Score formula.
  - **VisualIQ Analytics (`dataset.test.js`):** KPIs, category frequency bars (`Other` grouping), UTC day/month/year time series, overflow safety, and invalid column rejection.
  - **InsightAI (`questionMatcher.test.js`, `analysisService.test.js`, `dataset.test.js`):** Pattern matching, case-insensitive column resolution, totals, averages, highest/lowest categories, top 5 categories, lowest UTC periods, and owner-scoped API responses.
  - **CSV Export (`csvExport.test.js`, `dataset.test.js`):** Formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`), RFC-4180 escaping, header-only empty export, and streaming row-order export.

### Frontend (`npm run test --workspace @vozinsight/client`)
- **Status:** **PASS** (6 test files, 18 passed, 0 failed)
- **Duration:** ~6.9s
- **Test Files:**
  - `src/components/ProtectedRoute.test.jsx` (1 test)
  - `src/pages/Dashboard.test.jsx` (3 tests)
  - `src/pages/DatasetProfile.test.jsx` (4 tests)
  - `src/pages/VisualIqDashboard.test.jsx` (3 tests)
  - `src/pages/AskDataset.test.jsx` (3 tests)
  - `src/pages/DatasetReport.test.jsx` (4 tests)

### Production Build (`npm run build`)
- **Status:** **PASS** (`vite build` completed in 6.10s, 530 modules transformed, output in `client/dist/`)

---

## 3. Manual Testing Checklist

Before final submission, manually verify the following end-to-end in a browser against a running MongoDB instance:
- [ ] Register a new account at `http://localhost:5173/register` and verify redirect to `/dashboard`.
- [ ] Log out and log back in at `http://localhost:5173/login`.
- [ ] Upload a sample CSV file and verify it appears in the Dataset Explorer.
- [ ] Open the dataset profile and verify DataCore metrics and Data Health Score.
- [ ] Open VisualIQ and test metric/category/date/period/filter controls.
- [ ] Open InsightAI (`/ask`) and test a supported question.
- [ ] Open Dataset Report (`/report`) and verify print layout (`Ctrl+P`).
- [ ] Click Export CSV and verify the downloaded file opens safely in a spreadsheet without formula execution.

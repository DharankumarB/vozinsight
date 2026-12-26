# VOZINSIGHT System Architecture

**Product:** VOZINSIGHT  
**Positioning:** Modern SaaS Data Analytics Platform  
**Tagline:** Turn Data Into Decisions.

---

## 1. High-Level Architecture

VOZINSIGHT is a general-purpose dataset analytics application built with a React/Vite frontend, an Express 5 REST API, and MongoDB persistence via Mongoose.

```mermaid
flowchart TD
    Browser["React + Vite Client (localhost:5173)"]
    ViteProxy["Vite Dev Proxy (/api -> localhost:5000)"]
    Express["Express 5 API Server (localhost:5000)"]
    AuthMW["Auth & Origin Middleware (JWT Cookie + CORS + Rate Limiter)"]
    Controllers["Controllers (Auth, Dataset, Profiling, VisualIQ, Analysis, Export)"]
    Services["Domain Services (FilterEngine, DatasetQuery, Export, DataCore, VisualIQ, QuestionMatcher, Analysis)"]
    MongoDB["MongoDB (Users, Datasets, DatasetRows)"]

    Browser -->|"Same-origin /api/*"| ViteProxy
    ViteProxy -->|"Proxied HTTP"| Express
    Express --> AuthMW
    AuthMW --> Controllers
    Controllers --> Services
    Services --> MongoDB
```

---

## 2. React Frontend

- **Framework & Build:** React 19, Vite 6, React Router 7, Tailwind CSS 3, Recharts 2, Axios.
- **Routing & Access Control:**
  - `ProtectedRoute` and `PublicOnlyRoute` guard authenticated vs. public pages using `AuthContext` (`GET /api/auth/me`).
  - Routes include `/login`, `/register`, `/dashboard`, `/datasets/:datasetId` (DataCore profile & row preview), `/datasets/:datasetId/visualiq` (VisualIQ dashboard), `/datasets/:datasetId/ask` (InsightAI), and `/datasets/:datasetId/report` (print-ready report).
- **API Communication:**
  - `client/src/services/api.js` configures Axios with `withCredentials: true` against `/api` (proxied by Vite to the Express server in development).
  - No JWTs are stored in `localStorage` or `sessionStorage`; authentication relies on HttpOnly cookies.

---

## 3. Express Backend

- **Entry & App Setup:** `server/src/server.js` validates environment variables (`server/src/config/env.js`), connects to MongoDB, and starts the HTTP server. `server/src/app.js` configures CORS (`CLIENT_ORIGIN`, `credentials: true`), JSON body parsing (`10kb` limit), `cookie-parser`, and route mounting.
- **Middleware:**
  - `requireAllowedOrigin`: Enforces `Origin` / `Referer` checks on state-changing requests.
  - `requireAuth`: Verifies the JWT from the `HttpOnly` cookie and attaches `request.user`.
  - `express-rate-limit`: Protects `/api/auth/register` (5/15m), `/api/auth/login` (10/15m), `POST /api/datasets` (10/15m), `POST /api/datasets/:datasetId/ask` (30/15m), and export creation (`POST /api/datasets/:datasetId/exports` and `GET /api/datasets/:datasetId/export`, 20/15m).
  - `errorHandler` & `notFoundHandler`: Standardized JSON error responses without leaking stack traces in production.

---

## 4. MongoDB Database

Three Mongoose models store all application data:

1. **User (`server/src/models/User.js`)**:
   - `name`, `email` (unique, lowercase), `passwordHash` (`select: false`), `timestamps`.
2. **Dataset (`server/src/models/Dataset.js`)**:
   - `ownerId` (ref `User`), `name`, `originalFileName`, `columns` (`[String]`), `rowCount`, `profilingSummary`, `healthScore` (0–100), `scoreBreakdown`, `columnMetadata`, `profiledAt`, `status` (`'ready'`), `timestamps`.
   - Indexed by `{ ownerId: 1, createdAt: -1, _id: -1 }` and `{ ownerId: 1, name: 1, _id: 1 }` (case-insensitive collation).
3. **DatasetRow (`server/src/models/DatasetRow.js`)**:
   - `datasetId` (ref `Dataset`), `rowIndex`, `rowData` (mixed object of original column values), `timestamps`.
   - Unique compound index `{ datasetId: 1, rowIndex: 1 }` for ordered pagination and streaming export.

---

## 5. Authentication Flow

1. **Register (`POST /api/auth/register`)**: Validates `name`, `email`, and `password` (min 8 chars, upper, lower, number) with Zod; hashes password with `bcryptjs`; creates `User`; signs JWT and sets `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production).
2. **Login (`POST /api/auth/login`)**: Verifies email/password against `passwordHash`; issues JWT cookie.
3. **Session Check (`GET /api/auth/me`)**: Reads JWT cookie via `requireAuth` and returns current user profile.
4. **Logout (`POST /api/auth/logout`)**: Clears the auth cookie.

---

## 6. Dataset Upload & Storage Flow

1. For Excel files, the client uploads the workbook to `POST /api/datasets/workbook-sheets`, then lets the user select a worksheet before upload.
2. The client sends `multipart/form-data` (`file`, optional `name`, and optional `worksheet`) to `POST /api/datasets`.
3. `multer` (`memoryStorage`) enforces `MAX_CSV_FILE_SIZE_BYTES` (default 10 MiB). CSV is parsed with PapaParse; XLSX is parsed with ExcelJS; legacy XLS is parsed with `@e965/xlsx`.
4. Header normalization preserves non-empty names, generates names for blank headers, disambiguates duplicates case-insensitively, pads missing trailing cells, and adds generated columns rather than dropping extra cell values. A simple leading-title/header heuristic is applied.
5. Creates a `processing` Dataset and inserts `DatasetRow` documents in batches. If insertion or analysis fails, the Dataset and inserted rows are rolled back.
6. Triggers DataCore profiling and marks the Dataset `ready` only after persisting `profilingSummary`, `healthScore`, `scoreBreakdown`, `columnMetadata`, calculated findings, and `profiledAt`.

---

## 7. Profiling Pipeline (DataCore)

- `profiling.service.js` inspects stored rows and classifies each column:
  - Excludes missing cells (`null`, `undefined`, empty/whitespace-only strings).
  - Detects `boolean` (`true`/`false`), `date` (ISO, `YYYY/MM/DD`, slash dates, English month-name dates), `number` (strict finite numbers), or `string`. Multiple meaningful types mark the column `mixed`.
  - Identifier heuristic: column names like `customerId`, `sku`, `code`, or numeric values with leading zeroes are treated as identifier-like strings rather than numeric metrics.
- Computes numeric statistics (min, max, sum, mean, median, standard deviation, IQR outliers, and a histogram); categorical frequencies/percentages; date ranges and daily/weekly/monthly row-count trends; missing values; duplicate records; and deterministic factual findings.
- Distinguishes long-form text from categories heuristically. Without a source schema, type inconsistencies and statistical outliers are warnings, not business-rule violations.
- Computes **Data Health Score**: `100 - missingPenalty - duplicatePenalty - mixedTypePenalty` (weights: 40 missing, 30 duplicate, 30 mixed-type), clamped to `0–100` and rounded to 2 decimals.

---

## 8. Dashboard Analytics Pipeline (VisualIQ)

- `GET /api/datasets/:datasetId/dashboard` accepts `metric`, `category`, `dateColumn`, `period` (`day` | `month` | `year`), optional `filterValue` category filtering, optional `startDate`/`endDate`, and an optional JSON `filters` spec from the shared filter engine.
- `visualiq.service.js` validates requested columns against saved DataCore `columnMetadata`, loads owned `DatasetRow` documents on the server, applies category/date/filter predicates during the cursor scan, and computes:
  - **KPIs:** Total, Average, Valid Metric Count, Filtered Record Count.
  - **Category Breakdown:** Frequency counts (top 9 + `Other`, max 10 bars).
  - **Time Series:** Metric sums grouped by UTC `day`, `month`, or `year`, sorted chronologically.
- Only aggregated summaries and chart series are sent to the browser, alongside `scope` (filtered vs complete) and `statistics` comparing filtered and complete-dataset results.

---

## 9. Deterministic Question Engine (InsightAI)

- `POST /api/datasets/:datasetId/ask` accepts `{ question, filters? }`; when filters are supplied, the row cursor drops non-matching rows before calculation and reports `calculation.filtered` / `calculation.filteredOutCount`.
- `questionMatcher.js` parses the natural-language question against strict deterministic patterns (no external LLM or AI API):
  - Total / sum of a metric
  - Average / mean of a metric
  - Highest / lowest category by metric
  - Top 5 categories by metric
  - Lowest / highest time period (UTC day, month, year)
- `analysisService.js` executes the matched calculation directly on the owned dataset's stored `DatasetRow` documents and returns a structured answer with explanation and exclusion counts.

---

## 10. Report & Export Pipeline

- **Print-Ready Report:** `DatasetReport.jsx` reuses the owner-scoped DataCore profile, VisualIQ dashboard, and InsightAI endpoints to render a structured, print-friendly executive report.
- **Direct Export:** `GET /api/datasets/:datasetId/export` (`export.controller.js` + `export.service.js`) supports `format=csv|xlsx|pdf`, `scope=filtered|selected|all|visible`, JSON `filters`/`sort`, an explicit `columns` list, and `rowIds` for selected records. CSV sanitizes cells against spreadsheet formula injection (prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`), formats dates as DD/MM/YYYY, and preserves numeric precision; XLSX writes typed cells with a frozen header, autofilter, and `yyyy-mm-dd` date format; PDF renders a branded, paginated report with filter summary and numeric statistics.
- **Background Export Jobs:** `POST /api/datasets/:datasetId/exports` creates a job that runs on `setImmediate`, so large exports never block the request. `GET /api/datasets/:datasetId/exports/:jobId` returns status/progress (`queued` → `processing` → `completed`/`failed`), `.../download` streams the generated file, and `DELETE ...` removes it. Jobs and temporary files expire after 30 minutes; the job store keeps at most 500 jobs in the API process.
- **XLSX Analysis Export:** `GET /api/datasets/:datasetId/report.xlsx` generates branded executive, overview, numeric, categorical, quality, findings, data-quality follow-up, trends, and processed-data worksheets. Follow-ups are derived only from measured quality flags. Optional date bounds filter VisualIQ metrics/trends and processed rows; saved quality profiles and InsightAI remain full-dataset scope and are labelled.
---

## 11. Shared Filtering & Query Engine

VozInsight uses one backend contract for every dataset view and export, so filtering behaviour cannot drift between Dataset Preview, VisualIQ, InsightAI, and reports.

1. **`filterEngine.js`** defines the column-type operator matrix (`string`, `number`, `date`, `boolean`, `mixed`, `empty`), normalizes filter and sort specs, validates them against a dataset's columns, and builds comparison predicates. Numeric comparisons use parsed numbers, date comparisons use normalized calendar days, text comparisons are case-insensitive, and blank cells always sort last.
2. **`datasetQuery.service.js`** loads the owner-scoped dataset, resolves column types from saved profiling metadata, and runs the pipeline **filters → sort → pagination**. Unfiltered page requests use a direct `skip`/`limit` fast path; filtered or sorted requests collect row references, apply predicates, sort, then paginate. `streamDatasetRows` yields the same ordered results for exports, and `getColumnValueFacets` powers Excel-style unique-value lists with search and paging.
3. **`client/src/components/filterEngine.js`** mirrors the operator matrix and spec helpers for the UI, while `FilterBar.jsx`, `ColumnFilterMenu.jsx`, and `ExportMenu.jsx` render per-column dropdowns, multi-condition AND/OR chips, sortable headers, and export scopes.
4. **`export.service.js` + `exportWriters.js` + `exportJob.store.js`** turn the same resolved rows into CSV, XLSX, or PDF files, either streamed directly or queued as a background job with progress reporting.

Ownership is enforced at the query boundary: `loadQueryContext` requires `{ _id, ownerId }`, and every facet, page, export plan, and job lookup is scoped to the authenticated owner and dataset.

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
    Services["Domain Services (DataCore, VisualIQ, QuestionMatcher, Analysis, CsvExport)"]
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
  - `express-rate-limit`: Protects `/api/auth/register` (5/15m), `/api/auth/login` (10/15m), `POST /api/datasets` (10/15m), `POST /api/datasets/:datasetId/ask` (30/15m), and `GET /api/datasets/:datasetId/export` (20/15m).
  - `errorHandler` & `notFoundHandler`: Standardized JSON error responses without leaking stack traces in production.

---

## 4. MongoDB Database

Three Mongoose models store all application data:

1. **User (`server/src/models/User.js`)**:
   - `name`, `email` (unique, lowercase), `passwordHash` (`select: false`), `timestamps`.
2. **Dataset (`server/src/models/Dataset.js`)**:
   - `ownerId` (ref `User`), `name`, `originalFileName`, `columns` (`[String]`), `rowCount`, `profilingSummary`, `healthScore` (0–100 or unavailable), `scoreBreakdown`, `columnMetadata`, `qualityIssues`, `qualityProfileVersion`, `profiledAt`, `status` (`'ready'`), `timestamps`.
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
- Computes completeness (non-missing cells / total cells), uniqueness (duplicate identifier occurrences, or complete duplicate rows when no identifier-like column exists), validity (type/date-valid values / non-missing values), and consistency (format-variant categorical values / eligible categorical values).
- Computes **Data Health Score** as the weighted mean of available metrics, with weights of 40% completeness, 25% uniqueness, 25% validity, and 10% consistency. Unavailable metrics are excluded and the remaining weights are normalized; if all metrics are unavailable, the score is unavailable rather than fabricated. Scores are clamped to `0–100` and rounded to 2 decimals.
- Stores issue counts, explanations, recommended review actions, example values, and up to 10 stable affected-row references per issue group. Original source values are never modified by profiling.

---

## 8. Dashboard Analytics Pipeline (VisualIQ)

- `GET /api/datasets/:datasetId/dashboard` accepts `metric`, `category`, `date`, `period` (`day` | `month` | `year`), and optional `categoryFilter`.
- `visualiq.service.js` validates requested columns against saved DataCore `columnMetadata`, loads owned `DatasetRow` documents on the server, applies optional exact category filtering, and computes:
  - **KPIs:** Total, Average, Valid Metric Count, Filtered Record Count.
  - **Category Breakdown:** Frequency counts (top 9 + `Other`, max 10 bars).
  - **Time Series:** Metric sums grouped by UTC `day`, `month`, or `year`, sorted chronologically.
- Only aggregated summaries and chart series are sent to the browser.

---

## 9. Deterministic Question Engine (InsightAI)

- `POST /api/datasets/:datasetId/ask` accepts `{ question }`.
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
- **Streaming CSV Export:** `GET /api/datasets/:datasetId/export` (`export.controller.js` + `csvExport.service.js`) streams `DatasetRow` documents from MongoDB in `rowIndex` order using a cursor, sanitizes cells against spreadsheet formula injection (prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`), and streams RFC-4180 CSV with `Content-Disposition: attachment`.
- **XLSX Analysis Export:** `GET /api/datasets/:datasetId/report.xlsx` generates branded executive, overview, numeric, categorical, quality, findings, data-quality follow-up, trends, and processed-data worksheets. Follow-ups are derived only from measured quality flags. Optional date bounds filter VisualIQ metrics/trends and processed rows; saved quality profiles and InsightAI remain full-dataset scope and are labelled.

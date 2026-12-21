# VOZINSIGHT

**Turn Data Into Decisions.** — Modern SaaS Data Analytics Platform.

VOZINSIGHT is a full-stack dataset analytics application built with React, Vite, Express, and MongoDB. It enables users to securely upload CSV, XLS, and XLSX datasets, select Excel worksheets, automatically profile data quality and statistical patterns, explore interactive **VisualIQ** charts, ask deterministic questions via **InsightAI**, and generate branded reports and exports. VOZINSIGHT is a VozLook Studios product.

---

## 1. Problem Statement

Small teams and analysts often rely on raw CSV spreadsheets that lack immediate visibility into data quality (missing values, duplicate rows, mixed column types), require manual pivot tables for basic KPIs, and risk spreadsheet formula-injection when re-exporting data.

## 2. Solution Overview

VOZINSIGHT provides an end-to-end, owner-scoped analytics workflow:
- **Secure Authentication:** Cookie-based JWT authentication (`HttpOnly`, `SameSite=Lax`) with origin checks and rate limiting.
- **Dataset Ingestion & Validation:** UTF-8 CSV plus XLS/XLSX parsing with blank/duplicate-header normalization, worksheet selection, data-type preservation, configurable limits, and rollback on analysis failure.
- **DataCore Profiling:** Type detection, numeric distributions and outliers, categorical frequencies, date ranges/trends, duplicate/missing analysis, and a weighted **Data Health Score** (0–100).
- **VisualIQ Dashboard:** Dataset-driven KPIs and applicable category, time-trend, histogram, pie, category-comparison, and scatter charts.
- **InsightAI:** Dataset-aware natural-language question answering computed directly from stored dataset rows. It supports dynamic columns, filtering, aggregation, ranking, record retrieval, and follow-up context without sending entire datasets to an external AI service.
- **Reports & Export:** Print-to-PDF report layout, a formatted multi-sheet XLSX analysis report, processed analysis CSV, and a separate streaming original-data CSV export.
- **Date Filtering:** Date-range filters apply to VisualIQ report calculations and workbook KPIs when a profiled date column is available.

---

## 3. Main Features

- **Account Management:** Registration, login, session persistence (`/api/auth/me`), and logout.
- **Dataset Explorer:** Paginated dataset list (10 per page), debounced name search, sorting (`createdAt` / `name`), and paginated row preview (20 per page).
- **DataCore Profiling:** Column-level statistics (min, max, mean, median, standard deviation, IQR outliers, distributions, unique count, and category frequencies), quality issues, and saved findings.
- **VisualIQ Analytics:** Dynamic metric, category, and date selectors; KPI cards; Bar, Line, Pie, Histogram, category-comparison, and paired-numeric Scatter charts when applicable.
- **InsightAI Question Engine:** Deterministic pattern matching for totals, averages, highest/lowest categories, top 5 categories, and lowest/highest time periods.
- **Report & Export:** Print-ready report view (`DatasetReport`), original CSV export (`/api/datasets/:datasetId/export`), and streamed XLSX analysis report (`/api/datasets/:datasetId/report.xlsx`).

---

## 4. Screenshots

> [!NOTE]
> Capture and add screenshots of the running application before final submission:
> - `[Screenshot Placeholder: Login / Registration Page]`
> - `[Screenshot Placeholder: Dataset Explorer & CSV Upload]`
> - `[Screenshot Placeholder: DataCore Profile & Health Score]`
> - `[Screenshot Placeholder: VisualIQ Analytics Dashboard]`
> - `[Screenshot Placeholder: InsightAI Question Answering]`
> - `[Screenshot Placeholder: Print-Ready Dataset Report]`

---

## 5. Technology Stack

- **Frontend:** React 19, Vite 6, React Router 7, Tailwind CSS 3, Recharts 2, Axios
- **Backend:** Node.js (20.19+ / 22.12+), Express 5, Mongoose 9, Multer 2, PapaParse 5, ExcelJS, `@e965/xlsx` (legacy XLS), Zod 4, bcryptjs, jsonwebtoken, express-rate-limit, cookie-parser, cors
- **Database:** MongoDB
- **Testing:** Node.js built-in test runner (`node --test`), Supertest, `mongodb-memory-server` (backend); Vitest, React Testing Library, jsdom (frontend)

---

## 6. System Architecture

VOZINSIGHT uses a three-tier architecture:
1. **React + Vite Client** (`client/`): Communicates with `/api/*` via Vite's dev proxy (`withCredentials: true`).
2. **Express 5 API Server** (`server/`): Enforces CORS, origin checks, rate limiting, and JWT cookie authentication before routing to controllers and domain services.
3. **MongoDB** (`Users`, `Datasets`, `DatasetRows`): Stores user accounts, dataset metadata/profiles, and indexed row documents.

See [docs/architecture.md](docs/architecture.md) for the full architecture explanation and Mermaid diagram.

---

## 7. Folder Structure

```text
vozinsight/
├── client/                     # React + Vite frontend workspace
│   ├── src/
│   │   ├── components/         # ProtectedRoute, PublicOnlyRoute
│   │   ├── context/            # AuthContext
│   │   ├── layouts/            # AuthLayout, DashboardLayout
│   │   ├── pages/              # Login, Register, Dashboard, DatasetProfile, VisualIqDashboard, AskDataset, DatasetReport
│   │   └── services/           # Axios API client & export helpers
│   └── package.json
├── server/                     # Express + Mongoose backend workspace
│   ├── src/
│   │   ├── config/             # env.js, healthScore.js
│   │   ├── controllers/        # auth, dataset, profiling, visualiq, analysis, export
│   │   ├── middleware/         # auth, error, requireAllowedOrigin
│   │   ├── models/             # User, Dataset, DatasetRow
│   │   ├── routes/             # auth.routes.js, dataset.routes.js
│   │   ├── services/           # profiling, visualiq, questionMatcher, analysisService, csvExport, etc.
│   │   ├── utils/              # auth.js, dataset.constants.js
│   │   ├── validators/         # auth.validators.js
│   │   ├── app.js              # Express app configuration
│   │   └── server.js           # Server bootstrap & MongoDB connection
│   ├── test/                   # Backend unit & integration tests
│   └── package.json
├── docs/                       # Architecture, API, Testing, Code0, Assessment docs
├── .env.example                # Safe environment variable template
├── .gitignore                  # Git ignore rules
└── package.json                # Root npm workspaces configuration
```

---

## 8. Database Design

- **`User`**: `name`, `email` (unique, lowercase), `passwordHash` (`select: false`), `timestamps`.
- **`Dataset`**: `ownerId` (ref `User`), `name`, `originalFileName`, `columns`, `rowCount`, `profilingSummary`, `healthScore` (0–100 or unavailable), `scoreBreakdown`, `columnMetadata`, `qualityIssues`, `qualityProfileVersion`, `profiledAt`, `status` (`'ready'`), `timestamps`. The score is a weighted mean of completeness (40%), uniqueness (25%), validity (25%), and consistency (10%); unavailable metrics are excluded and the remaining weights are normalized. Indexed on `{ ownerId: 1, createdAt: -1, _id: -1 }` and `{ ownerId: 1, name: 1, _id: 1 }`.
- **`DatasetRow`**: `datasetId` (ref `Dataset`), `rowIndex`, `rowData` (mixed), `timestamps`. Unique compound index on `{ datasetId: 1, rowIndex: 1 }`.

---

## 9. API Endpoint Documentation

All endpoints are prefixed with `/api` (plus `/api/health`). See [docs/api-documentation.md](docs/api-documentation.md) for full request/response schemas, parameters, and error codes.

- **Health:** `GET /api/health`
- **Auth:** `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- **Datasets:** `POST /api/datasets/workbook-sheets`, `POST /api/datasets`, `GET /api/datasets`, `GET /api/datasets/:datasetId`, `GET /api/datasets/:datasetId/rows`, `DELETE /api/datasets/:datasetId`
- **Profiling:** `GET /api/datasets/:datasetId/profile`, `GET /api/datasets/:datasetId/quality`, `POST /api/datasets/:datasetId/profile`
- **VisualIQ:** `GET /api/datasets/:datasetId/dashboard`
- **InsightAI:** `POST /api/datasets/:datasetId/ask`
- **Export:** `GET /api/datasets/:datasetId/export`

---

## 10. Authentication & Security Overview

- **Password Hashing:** `bcryptjs` with `passwordHash` excluded from default Mongoose queries (`select: false`).
- **JWT Cookies:** Signed with `JWT_SECRET` (minimum 32 characters required at startup), stored in `HttpOnly`, `SameSite=Lax` cookies (`Secure` in production).
- **CSRF / Origin Protection:** `requireAllowedOrigin` validates `Origin`/`Referer` on state-changing requests; CORS is restricted to `CLIENT_ORIGIN` with `credentials: true`.
- **Rate Limiting:** Applied to registration (5/15m), login (10/15m), dataset uploads (10/15m), InsightAI questions (30/15m), and dataset exports (20/15m).
- **Owner Scoping:** Every dataset, row, profile, dashboard, question, and export query filters by `ownerId === request.user.id`.

---

## 11. Data Profiling & Health Score Formula

DataCore inspects stored rows and classifies each column (`boolean`, `date`, `number`, `string`, or `mixed`), applying identifier heuristics (`customerId`, `sku`, `code`, leading zeroes).

The **Data Health Score** is a weighted mean of four independently reported metrics:

- **Completeness (40%):** `(non-missing cells / total cells) * 100`
- **Uniqueness (25%):** `100 - (duplicate identifier occurrences / total rows) * 100`; when no identifier-like column exists, complete duplicate-row occurrences are used instead.
- **Validity (25%):** `(type- and date-valid values / non-missing values) * 100`
- **Consistency (10%):** `100 - (format-variant categorical values / eligible categorical cells) * 100`

Metrics with no eligible denominator are reported as unavailable; available weights are normalized before averaging. If every metric is unavailable, the overall score is also unavailable. Scores are bounded to 0–100 and rounded to two decimal places. Profiling flags are advisory and do not modify source records.

---

## 12. Supported InsightAI Questions

InsightAI (`questionMatcher.js` + `analysisService.js`) dynamically maps natural-language questions to actual dataset columns and deterministically answers:
- **Total / Sum:** e.g., `"What is the total revenue?"`
- **Average / Mean:** e.g., `"What is the average price?"`
- **Highest / Lowest Category:** e.g., `"Which category has the highest sales?"`
- **Top 5 Categories:** e.g., `"What are the top 5 regions by revenue?"`
- **Lowest / Highest Time Period:** e.g., `"Which month had the lowest revenue?"` (UTC day, month, year)

---

## 13. Dataset Upload & Report Export Details

- **Upload:** Multipart `POST /api/datasets` (`file` + optional `name` and `worksheet`). Accepts CSV, `.xlsx`, and legacy `.xls`; blank and duplicate headers are normalized without dropping row values. For workbooks, `POST /api/datasets/workbook-sheets` lists worksheets so the user can select one before upload.
- **Original export:** `GET /api/datasets/:datasetId/export` streams rows from MongoDB in `rowIndex` order, escapes RFC-4180 CSV fields, and neutralizes spreadsheet formula injection.
- **Analysis workbook:** `GET /api/datasets/:datasetId/report.xlsx` creates a branded workbook with executive summary, overview, numeric/categorical analysis, data quality, insights, data-quality follow-ups, trends, and processed rows. Follow-ups are derived only from measured quality flags. Optional `startDate`, `endDate`, and `dateColumn` parameters filter dashboard metrics, trends, and processed rows; profile statistics and InsightAI remain full-dataset results and are labelled accordingly.
- **Processed CSV:** The report page creates a CSV of available profile, dashboard, category, trend, and InsightAI results. It does not replace the original dataset export.
- **PDF/print:** The report page uses the browser print dialog. Choose “Save as PDF” in the print destination to produce a PDF.

---

## 14. Installation Instructions

```bash
# 1. Clone the repository
git clone <your-repo-url>
cd vozinsight

# 2. Install dependencies for all workspaces
npm install

# 3. Create .env from .env.example
cp .env.example .env
```

Generate a strong `JWT_SECRET` (at least 32 characters):
```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

---

## 15. Environment Variable Documentation

| Variable | Required | Default / Example | Description |
| :--- | :--- | :--- | :--- |
| `PORT` | No | `5000` | Express API port |
| `MONGODB_URI` | Yes | `mongodb://127.0.0.1:27017/vozinsight` | MongoDB connection string |
| `CLIENT_ORIGIN` | No | `http://localhost:5173` | Allowed frontend origin for CORS & origin checks |
| `JWT_SECRET` | Yes | *(none — min 32 chars)* | Secret key for signing JWT auth cookies |
| `MAX_CSV_FILE_SIZE_BYTES` | No | `10485760` | Max dataset upload size (10 MiB) |
| `MAX_CSV_ROWS` | No | `100000` | Max rows per CSV/XLSX upload |
| `MAX_CSV_COLUMNS` | No | `200` | Max columns per CSV/XLSX upload |

---

## 16. Frontend & Backend Startup Commands

```bash
# Run both client (localhost:5173) and server (localhost:5000) in development
npm run dev

# Build frontend for production
npm run build

# Start backend in production
npm start
```

---

## 17. Testing Instructions & Actual Results

```bash
# Run all tests (server + client)
npm test

# Run server tests only
npm run test --workspace @vozinsight/server

# Run client tests only
npm run test --workspace @vozinsight/client
```

See [docs/testing.md](docs/testing.md) for the full test breakdown and actual observed results.

---

## 18. Known Limitations

- **Synchronous, In-Memory Processing:** Upload parsing and profiling are synchronous; profiling and VisualIQ load owned `DatasetRow` documents into server memory. Uploads are bounded by 10 MiB, 100,000 rows, and 200 columns, but large valid uploads can still exceed serverless request-duration limits. No asynchronous job queue is implemented; production/serverless suitability needs load and deployment verification.
- **Date & Number Parsing:** Numeric detection does not infer currency symbols or locale-specific separators; ambiguous slash dates (`MM/DD/YYYY` vs `DD/MM/YYYY`) default to month-first when both components are $\le 12$.
- **Category Filter Cap:** VisualIQ category filter choices are capped at 100 distinct values.
- **Deterministic InsightAI:** Supports structured analytical patterns only; does not answer open-ended generative queries.

---

## 19. Future Roadmap

- MongoDB aggregation pipelines for large-scale VisualIQ and DataCore workloads.
- Background job queue for asynchronous profiling of large datasets.
- Saved report snapshots and scheduled email/PDF exports.
- Additional InsightAI question patterns (multi-metric comparisons, period-over-period growth).

---

## 20. Attribution

**VOZINSIGHT** — *Turn Data Into Decisions.*  
Prepared for **Frigga Cloud Software Developer Intern** assessment submission.

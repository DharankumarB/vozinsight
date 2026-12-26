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
- **Reports & Export:** Print-to-PDF report layout, a formatted multi-sheet XLSX analysis report, processed analysis CSV, and background CSV/XLSX/PDF exports across filtered, selected, complete-dataset, and current-page scopes.
- **Excel-Style Filtering Engine:** Per-column filter dropdowns with type-aware operators, unique-value selection, multi-condition AND/OR logic, removable filter chips, multi-column sorting, and backend filtering before sorting and pagination — shared by Dataset Preview, VisualIQ, InsightAI, and every export.
- **Date Filtering:** Date-range filters apply to VisualIQ report calculations and workbook KPIs when a profiled date column is available.

---

## 3. Main Features

- **Account Management:** Registration, login, session persistence (`/api/auth/me`), and logout.
- **Dataset Explorer:** Paginated dataset list (10 per page), debounced name search, sorting (`createdAt` / `name`), paginated row preview (20 per page), per-column filters, Excel-style value pickers, multi-condition AND/OR filters, multi-column sorting, and a column-selection menu.
- **Spreadsheet Workspace:** Multi-worksheet grid with cell selection, editing, copy/paste, keyboard navigation, row/column resizing, hide/unhide, freeze, find/replace, undo/redo, sticky headers, row virtualization, and persisted layout — backed by the same dataset query engine.
- **Export Menu:** Filtered records, selected records, complete dataset, current visible table, and professional PDF reports in CSV, XLSX, and PDF, with live progress and background processing for large datasets.
- **DataCore Profiling:** Column-level statistics (min, max, mean, median, standard deviation, IQR outliers, distributions, unique count, and category frequencies), quality issues, and saved findings.
- **VisualIQ Analytics:** Dynamic metric, category, and date selectors; KPI cards; Bar, Line, Pie, Histogram, category-comparison, and paired-numeric Scatter charts when applicable.
- **InsightAI Question Engine:** Deterministic pattern matching for totals, averages, highest/lowest categories, top 5 categories, and lowest/highest time periods.
- **Report & Export:** Print-ready report view (`DatasetReport`), original CSV export (`/api/datasets/:datasetId/export`), streamed XLSX analysis report (`/api/datasets/:datasetId/report.xlsx`), and asynchronous export jobs (`/api/datasets/:datasetId/exports`) for filtered/selected/complete/current-page CSV, XLSX, and PDF output.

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
│   │   ├── components/         # ProtectedRoute, PublicOnlyRoute, FilterBar, ColumnFilterMenu, ExportMenu, spreadsheet/ (grid + engine), shared filterEngine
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
│   │   ├── models/             # User, Dataset, DatasetRow, DatasetSheet
│   │   ├── routes/             # auth.routes.js, dataset.routes.js
│   │   ├── services/           # filterEngine, datasetQuery, export service/writers/jobs, profiling, visualiq, questionMatcher, analysisService, csvExport, etc.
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
- **`Dataset`**: `ownerId` (ref `User`), `name`, `originalFileName`, `columns`, `rowCount`, `profilingSummary`, `healthScore` (0–100), `scoreBreakdown`, `columnMetadata`, `profiledAt`, `status` (`'ready'`), `timestamps`. Indexed on `{ ownerId: 1, createdAt: -1, _id: -1 }` and `{ ownerId: 1, name: 1, _id: 1 }`.
- **`DatasetRow`**: `datasetId` (ref `Dataset`), `rowIndex`, `rowData` (mixed), `timestamps`. Unique compound index on `{ datasetId: 1, rowIndex: 1 }`.

---

## 9. API Endpoint Documentation

All endpoints are prefixed with `/api` (plus `/api/health`). See [docs/api-documentation.md](docs/api-documentation.md) for full request/response schemas, parameters, and error codes.

- **Health:** `GET /api/health`
- **Auth:** `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- **Datasets:** `POST /api/datasets/workbook-sheets`, `POST /api/datasets`, `GET /api/datasets`, `GET /api/datasets/:datasetId`, `GET /api/datasets/:datasetId/rows`, `GET /api/datasets/:datasetId/columns`, `GET /api/datasets/:datasetId/columns/:column/values`, `DELETE /api/datasets/:datasetId`
- **Worksheets:** `GET /api/datasets/:datasetId/sheets`, `POST /api/datasets/:datasetId/sheets`, `PATCH /api/datasets/:datasetId/sheets/:sheetId`, `POST /api/datasets/:datasetId/sheets/:sheetId/duplicate`, `PATCH /api/datasets/:datasetId/sheets/:sheetId/layout`, `PATCH /api/datasets/:datasetId/sheets/:sheetId/cells`, `DELETE /api/datasets/:datasetId/sheets/:sheetId`
- **Profiling:** `GET /api/datasets/:datasetId/profile`, `GET /api/datasets/:datasetId/quality`, `POST /api/datasets/:datasetId/profile`
- **VisualIQ:** `GET /api/datasets/:datasetId/dashboard`
- **InsightAI:** `POST /api/datasets/:datasetId/ask`
- **Export:** `GET /api/datasets/:datasetId/export` (direct CSV/XLSX/PDF), `POST /api/datasets/:datasetId/exports`, `GET /api/datasets/:datasetId/exports/:jobId`, `GET /api/datasets/:datasetId/exports/:jobId/download`, `DELETE /api/datasets/:datasetId/exports/:jobId`

---

## 10. Authentication & Security Overview

- **Password Hashing:** `bcryptjs` with `passwordHash` excluded from default Mongoose queries (`select: false`).
- **JWT Cookies:** Signed with `JWT_SECRET` (minimum 32 characters required at startup), stored in `HttpOnly`, `SameSite=Lax` cookies (`Secure` in production).
- **CSRF / Origin Protection:** `requireAllowedOrigin` validates `Origin`/`Referer` on state-changing requests; CORS is restricted to `CLIENT_ORIGIN` with `credentials: true`.
- **Rate Limiting:** Applied to registration (5/15m), login (10/15m), dataset uploads (10/15m), InsightAI questions (30/15m), and dataset exports (20/15m).
- **Owner Scoping:** Every dataset, row, profile, dashboard, question, column facet, and export query filters by `ownerId === request.user.id`; export jobs are bound to both the owner and the dataset, so a job ID from another account or dataset returns `404`.

---

## 11. Data Profiling & Health Score Formula

DataCore inspects stored rows and classifies each column (`boolean`, `date`, `number`, `string`, or `mixed`), applying identifier heuristics (`customerId`, `sku`, `code`, leading zeroes).

The **Data Health Score** is:

$$\text{Health Score} = \text{clamp}\left(100 - \text{missingPenalty} - \text{duplicatePenalty} - \text{mixedTypePenalty},\ 0,\ 100\right)$$

- **Missing Penalty (weight 40):** `(missingCells / totalCells) * 40`
- **Duplicate Penalty (weight 30):** `(duplicateRows / totalRows) * 30`
- **Mixed-Type Penalty (weight 30):** `(mixedTypeColumns / totalColumns) * 30`

Rounded to 2 decimal places.

---

## 12. Supported InsightAI Questions

InsightAI (`questionMatcher.js` + `analysisService.js`) dynamically maps natural-language questions to actual dataset columns and deterministically answers:
- **Total / Sum:** e.g., `"What is the total revenue?"`
- **Average / Mean:** e.g., `"What is the average price?"`
- **Highest / Lowest Category:** e.g., `"Which category has the highest sales?"`
- **Top 5 Categories:** e.g., `"What are the top 5 regions by revenue?"`
- **Lowest / Highest Time Period:** e.g., `"Which month had the lowest revenue?"` (UTC day, month, year)

---

## 13. Filtering & Export Engine Details

All filtering, sorting, pagination, and export selection run on the backend against stored `DatasetRow` documents — the browser never downloads the whole dataset.

- **Shared contract:** `server/src/services/filterEngine.js` defines the column-type operator matrix, validates filter/sort specs, and builds the comparison predicates. `client/src/components/filterEngine.js` mirrors the contract so the UI can render operators, chips, and sort state without duplicating rules.
- **Query pipeline:** `server/src/services/datasetQuery.service.js` loads the owned dataset, resolves column types from profiling metadata, then applies filters → sort → pagination. Filtered counts are returned alongside the page so the UI can show "X of Y records".
- **Dataset Preview:** Per-column dropdowns offer type-aware operators plus Excel-style unique-value lists (search, Select All, Deselect All, multi-select, counts). Multiple conditions per column combine with AND/OR, individual conditions can be removed, and active filters appear as removable chips.
- **Sorting:** Numeric columns sort by numeric value, dates by normalized date, and text alphabetically; blank cells always sort last, and up to five columns can be sorted together.
- **Exports:** The export menu offers filtered records, selected records, the complete dataset, the current visible table, and professional PDF reports in CSV, XLSX, and PDF. CSV/XLSX/PDF preserve types, dates, numeric precision, and headers; exports stream from MongoDB and run as background jobs with progress polling, expiring after 30 minutes.
- **Filtered vs complete:** VisualIQ and exports report the active scope and compare filtered statistics against complete-dataset statistics so the difference is explicit.

---

## 14. Dataset Upload & Report Export Details

- **Upload:** Multipart `POST /api/datasets` (`file` + optional `name` and `worksheet`). Accepts CSV, `.xlsx`, and legacy `.xls`; blank and duplicate headers are normalized without dropping row values. For workbooks, `POST /api/datasets/workbook-sheets` lists worksheets so the user can select one before upload.
- **Original export:** `GET /api/datasets/:datasetId/export` streams rows from MongoDB in `rowIndex` order, escapes RFC-4180 CSV fields, and neutralizes spreadsheet formula injection.
- **Analysis workbook:** `GET /api/datasets/:datasetId/report.xlsx` creates a branded workbook with executive summary, overview, numeric/categorical analysis, data quality, insights, data-quality follow-ups, trends, and processed rows. Follow-ups are derived only from measured quality flags. Optional `startDate`, `endDate`, and `dateColumn` parameters filter dashboard metrics, trends, and processed rows; profile statistics and InsightAI remain full-dataset results and are labelled accordingly.
- **Processed CSV:** The report page creates a CSV of available profile, dashboard, category, trend, and InsightAI results. It does not replace the original dataset export.
- **PDF/print:** The report page uses the browser print dialog. Choose “Save as PDF” in the print destination to produce a PDF.

---

## 15. Installation Instructions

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

## 16. Environment Variable Documentation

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

## 17. Frontend & Backend Startup Commands

```bash
# Run both client (localhost:5173) and server (localhost:5000) in development
npm run dev

# Build frontend for production
npm run build

# Start backend in production
npm start
```

---

## 18. Testing Instructions & Actual Results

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

## 19. Known Limitations

- **Synchronous, In-Memory Processing:** Upload parsing and profiling are synchronous; profiling and VisualIQ load owned `DatasetRow` documents into server memory. Uploads are bounded by 10 MiB, 100,000 rows, and 200 columns, but large valid uploads can still exceed serverless request-duration limits. Exports are processed asynchronously in memory (single-instance job store), so multi-instance deployments need a shared queue/store; production/serverless suitability needs load and deployment verification.
- **Date & Number Parsing:** Numeric detection does not infer currency symbols or locale-specific separators; ambiguous slash dates (`MM/DD/YYYY` vs `DD/MM/YYYY`) default to month-first when both components are $\le 12$.
- **Value Facet Caps:** Excel-style value pickers scan up to 5,000 distinct values per column and page through 200 at a time; the category filter in VisualIQ remains capped at 100 distinct values.
- **Export Job Lifetime:** Background export jobs and their temporary files live in the API process and expire after 30 minutes (500 jobs maximum). Restarting the API discards pending jobs.
- **Spreadsheet Scope:** The spreadsheet workspace currently exports and analyzes the default worksheet; worksheet-aware exports, VisualIQ, and InsightAI remain on the Phase 8–9 roadmap. Full freeze panes and column virtualization are also pending.
- **Phase Status:** Phase 1 (architecture + regression baseline) is complete and Phase 2 (spreadsheet grid + worksheets) is implemented with core unit/component tests. Live MongoDB CRUD integration, full freeze panes, column virtualization, and row insert/delete remain open. See [`docs/excel-parity.md`](docs/excel-parity.md).
- **Deterministic InsightAI:** Supports structured analytical patterns only; does not answer open-ended generative queries.

---

## 20. Future Roadmap

- MongoDB aggregation pipelines for large-scale VisualIQ and DataCore workloads.
- Background job queue for asynchronous profiling of large datasets.
- Saved report snapshots and scheduled email/PDF exports.
- Additional InsightAI question patterns (multi-metric comparisons, period-over-period growth).

---

## 21. Attribution

**VOZINSIGHT** — *Turn Data Into Decisions.*  
Prepared for **Frigga Cloud Software Developer Intern** assessment submission.

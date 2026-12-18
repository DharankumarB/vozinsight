# VOZINSIGHT API Documentation

**Base URL:** `http://localhost:5000/api` (or `/api` via Vite dev proxy)  
**Authentication:** `HttpOnly`, `SameSite=Lax` JWT cookie (`token`).  
**Origin Protection:** State-changing requests (`POST`, `DELETE`) require a valid `Origin` or `Referer` matching `CLIENT_ORIGIN`.

---

## 1. Health Endpoint

### `GET /api/health`
- **Auth:** None
- **Response (`200 OK`):**
  ```json
  {
    "status": "ok",
    "service": "vozinsight-api",
    "database": "connected"
  }
  ```

---

## 2. Authentication Endpoints

### `POST /api/auth/register`
- **Auth:** None (Rate limited: 5 requests / 15 min per IP)
- **Body (JSON):** `{ "name": "string", "email": "string", "password": "string" }`
  - Password requires min 8 chars, at least 1 uppercase, 1 lowercase, and 1 number.
- **Response (`201 Created`):** Sets `HttpOnly` cookie and returns `{ "success": true, "user": { "id", "name", "email" } }`.
- **Errors:** `400` (validation), `409` (email already exists), `429` (rate limit), `403` (invalid origin).

### `POST /api/auth/login`
- **Auth:** None (Rate limited: 10 requests / 15 min per IP)
- **Body (JSON):** `{ "email": "string", "password": "string" }`
- **Response (`200 OK`):** Sets `HttpOnly` cookie and returns `{ "success": true, "user": { "id", "name", "email" } }`.
- **Errors:** `400` (validation), `401` (invalid credentials), `429` (rate limit), `403` (invalid origin).

### `GET /api/auth/me`
- **Auth:** Required (`requireAuth`)
- **Response (`200 OK`):** `{ "success": true, "user": { "id", "name", "email" } }`.
- **Errors:** `401` (missing or invalid token).

### `POST /api/auth/logout`
- **Auth:** Required (`requireAuth`)
- **Response (`200 OK`):** Clears auth cookie and returns `{ "success": true, "message": "Logged out successfully." }`.
- **Errors:** `401` (unauthorized), `403` (invalid origin).

---

## 3. Dataset & Upload Endpoints

### `POST /api/datasets/workbook-sheets`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, rate limited).
- **Content-Type:** `multipart/form-data` with a required `.xls` or `.xlsx` `file`.
- **Response (`200 OK`):** `{ "success": true, "sheets": ["Sheet1", "..."] }`.
- **Errors:** `400` (empty or unreadable worksheet), `401`, `415` (unsupported or mismatched workbook), `429`.

### `POST /api/datasets`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, Rate limited: 10 requests / 15 min per IP)
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `file` (required): UTF-8 CSV or `.xls`/`.xlsx` workbook (max `MAX_CSV_FILE_SIZE_BYTES`, default 10 MiB).
  - `name` (optional): Custom dataset name (defaults to filename).
  - `worksheet` (optional): Selected worksheet name for Excel files; defaults to the first sheet if omitted.
- **Response (`201 Created`):** Returns dataset metadata, saved profile, quality score, and calculated findings. A Dataset is marked `ready` only after analysis completes.
- **Errors:** `400` (empty/uninterpretable file, malformed CSV, invalid worksheet, or invalid row/column limits), `401`, `413` (file/row/column size limit), `415` (unsupported file type), `429`.

### `GET /api/datasets`
- **Auth:** Required (`requireAuth`)
- **Query Params:**
  - `page` (default `1`)
  - `limit` (default `10`, max `100`)
  - `search` (optional substring match on dataset name)
  - `sortBy` (`createdAt` | `name`, default `createdAt`)
  - `order` (`asc` | `desc`, default `desc`)
- **Response (`200 OK`):** `{ "success": true, "datasets": [...], "pagination": { "page", "limit", "total", "totalPages" } }`.
- **Errors:** `400` (invalid query params), `401` (unauthorized).

### `GET /api/datasets/:datasetId`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Response (`200 OK`):** `{ "success": true, "dataset": { ... } }` including saved profiling metadata.
- **Errors:** `400` (invalid ID), `401` (unauthorized), `404` (not found or not owned).

### `GET /api/datasets/:datasetId/rows`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Query Params:** `page` (default `1`), `limit` (default `20`, max `100`).
- **Response (`200 OK`):** `{ "success": true, "rows": [...], "pagination": { "page", "limit", "total", "totalPages" } }`.
- **Errors:** `400` (invalid ID/params), `401` (unauthorized), `404` (not found).

### `DELETE /api/datasets/:datasetId`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Response (`200 OK`):** Deletes dataset metadata and all associated `DatasetRow` documents.
- **Errors:** `400` (invalid ID), `401` (unauthorized), `404` (not found).

---

## 4. Profiling Endpoints (DataCore)

### `GET /api/datasets/:datasetId/profile`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Response (`200 OK`):** Complete column profile (`columnMetadata`, `profilingSummary`, deterministic `insights`, `healthScore`, `scoreBreakdown`, `profiledAt`). Numeric columns include median, standard deviation, IQR bounds/outlier count, and histogram bins; categorical columns include capped frequencies and percentages; date columns include ranges and capped daily/weekly/monthly row-count trends.
- **Errors:** `401`, `404`.

### `GET /api/datasets/:datasetId/quality`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Response (`200 OK`):** Summary quality metrics, `healthScore`, and `scoreBreakdown`.
- **Errors:** `401`, `404`.

### `POST /api/datasets/:datasetId/profile`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Response (`200 OK`):** Recalculates and persists the DataCore profile from stored rows.
- **Errors:** `401`, `404`.

---

## 5. Dashboard Endpoint (VisualIQ)

### `GET /api/datasets/:datasetId/dashboard`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Query Params:**
  - `metric` (optional numeric column name)
  - `category` (optional categorical column name)
  - `dateColumn` (optional date column name)
  - `period` (`day` | `month` | `year`, default `month`)
  - `filterValue` (optional exact category value)
  - `startDate` / `endDate` (`YYYY-MM-DD`; require a profiled date column)
- **Response (`200 OK`):** Server-computed KPIs, category frequency and metric comparisons, time series, a numeric histogram, paired numeric samples for scatter plots when available, and dimension selectors.
- **Errors:** `400` (invalid column selection or period), `401`, `404`.

---

## 6. InsightAI Endpoint

### `POST /api/datasets/:datasetId/ask`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped, Rate limited: 30 requests / 15 min per IP)
- **Body (JSON):** `{ "question": "string" }`
- **Response (`200 OK`):** Deterministic analytical answer, matched pattern, computed values, and exclusion explanations.
- **Errors:** `400` (empty/unsupported question), `401`, `404`, `429` (rate limit).

---

## 7. Report & Export Endpoint

### `GET /api/datasets/:datasetId/export`
- **Auth:** Required (`requireAuth`, owner-scoped, Rate limited: 20 requests / 15 min per IP)
- **Query Params:** `format` (optional, must be `csv` if provided); optional `dateColumn` with `startDate` and/or `endDate` (`YYYY-MM-DD`) to export only rows in the selected range. A date column is required when a date bound is supplied.
- **Response (`200 OK`):** `text/csv; charset=utf-8` with `Content-Disposition: attachment; filename="<safe-name>.csv"`. Streams rows in `rowIndex` order with spreadsheet formula-injection neutralization.
- **Errors:** `400` (unsupported format or invalid ID), `401`, `404`, `429` (rate limit).

### `GET /api/datasets/:datasetId/report.xlsx`
- **Auth:** Required (`requireAuth`, owner-scoped, rate limited).
- **Query Params:** `startDate` and/or `endDate` in `YYYY-MM-DD`, `dateColumn` (profiled date column, required when a date bound is supplied), and optional `period` (`day` | `month` | `year`).
- **Response (`200 OK`):** XLSX report with `Executive Summary`, `Dataset Overview`, `Numeric Analysis`, `Categorical Analysis`, `Data Quality`, `Insights`, `Recommendations`, and `Processed Data` sheets (plus KPI/trend tabs). Recommendations are generated only from measured quality flags. Date bounds filter dashboard results and processed rows; full-profile quality statistics and InsightAI findings remain full-dataset.
- **Errors:** `400` (invalid or reversed date bounds), `401` (unauthorized), `404` (not found or not owned), `409` (profile unavailable).

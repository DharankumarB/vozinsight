# VOZINSIGHT API Documentation

**Base URL:** `http://localhost:5000/api` (or `/api` via Vite dev proxy)  
**Authentication:** `HttpOnly`, `SameSite=Lax` JWT cookie (`vozinsight_token`).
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
- **Query Params:**
  - `page` (default `1`), `limit` (default `20`, max `100`)
  - `search` (optional case-insensitive multi-term match across all columns)
  - `filters` (optional JSON filter spec, max 20,000 chars — see [Filter Spec](#filter-spec))
  - `sort` (optional JSON sort spec, max 4,000 chars, up to 5 columns)
- **Response (`200 OK`):** `{ "success": true, "rows": [...], "pagination": { "page", "limit", "total", "totalPages", "filtered" }, "filters": { "spec", "summary", "active", "totalRows", "filteredRows" } }`.
- **Filtering order:** filters → sort → pagination, all applied on the backend.
- **Errors:** `400` (invalid ID/params/filter/sort), `401` (unauthorized), `404` (not found).

### `GET /api/datasets/:datasetId/columns`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Response (`200 OK`):** `{ "success": true, "columns": [{ "name", "type", "uniqueCount", "missingCount" }] }` — used to render per-column filter operators and value pickers.

### `GET /api/datasets/:datasetId/columns/:column/values`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Query Params:** `q` (optional search), `offset` (default `0`), `limit` (default `100`, max `200`), `filters` (optional JSON filter spec excluding this column)
- **Response (`200 OK`):** `{ "success": true, "column", "type", "values": [{ "value", "count" }], "total", "offset", "limit", "hasMore" }` — Excel-style unique value selection, capped at 5,000 distinct values.
- **Errors:** `400` (unknown column/filter), `401`, `404`.

### Filter Spec

A filter spec is a JSON object: `{ "logic": "and" | "or", "conditions": [ ... ] }`.

| Type | Operators |
| :--- | :--- |
| `string` / `mixed` | `equals`, `notEquals`, `contains`, `notContains`, `startsWith`, `endsWith`, `in`, `notIn`, `isBlank`, `isNotBlank` |
| `number` | `equals`, `notEquals`, `greaterThan`, `greaterThanOrEqual`, `lessThan`, `lessThanOrEqual`, `between`, `in`, `notIn`, `isBlank`, `isNotBlank` |
| `date` | `equals`, `notEquals`, `before`, `after`, `between`, `in`, `notIn`, `isBlank`, `isNotBlank` |
| `boolean` | `isTrue`, `isFalse`, `isBlank`, `isNotBlank` |
| `empty` | `isBlank`, `isNotBlank` |

A condition uses `{ "column", "operator", "value", "value2"?, "values"? }` (`value2` for `between`, `values` for `in`/`notIn`). Up to 50 conditions and 1,000 values per condition are accepted. Unknown columns, unsupported operators, invalid typed values, and reversed ranges return `400`.

A sort spec is a JSON array of `{ "column", "direction": "asc" | "desc" }`, sorted numerically for numeric columns, by normalized date for date columns, and alphabetically for text, with blank cells last. At most 5 columns may be sorted.

### `DELETE /api/datasets/:datasetId`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Response (`200 OK`):** Deletes dataset metadata and all associated `DatasetRow` documents.
- **Errors:** `400` (invalid ID), `401` (unauthorized), `404` (not found).

---

## 3.5 Worksheet Endpoints (Spreadsheet Engine)

All worksheet endpoints require authentication and are owner-scoped. The default worksheet uses the existing `DatasetRow` documents with no `sheetId`; additional worksheets create `DatasetSheet` documents and rows scoped by `sheetId`.

### `GET /api/datasets/:datasetId/sheets`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Response (`200 OK`):** `{ "success": true, "dataset": { "id", "name", "columns", "rowCount" }, "sheets": [{ "id", "name", "position", "columns", "rowCount", "isDefault", "columnWidths", "rowHeights", "hiddenColumns", "hiddenRows", "frozenRows", "frozenColumns" }] }`
- **Errors:** `401`, `404`.

### `POST /api/datasets/:datasetId/sheets`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Body (JSON):** `{ "name": "string (1–31 chars)", "columns"?: string[] }`
- **Response (`201 Created`):** `{ "success": true, "sheet": { ... } }`
- **Errors:** `400` (invalid/duplicate/reserved name), `401`, `404`.

### `PATCH /api/datasets/:datasetId/sheets/:sheetId`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Body (JSON):** `{ "name": "string" }`
- **Response (`200 OK`):** `{ "success": true, "sheet": { ... } }`
- **Errors:** `400`, `401`, `404`.

### `POST /api/datasets/:datasetId/sheets/:sheetId/duplicate`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Response (`201 Created`):** `{ "success": true, "sheet": { ... } }` — copies the worksheet's columns, layout, and rows (capped at `MAX_CSV_ROWS`).
- **Errors:** `400`, `401`, `404`.

### `PATCH /api/datasets/:datasetId/sheets/:sheetId/layout`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Body (JSON):** `{ "hiddenRows"?: number[], "hiddenColumns"?: string[], "columnWidths"?: Record<string, number>, "rowHeights"?: Record<string, number>, "frozenRows"?: number, "frozenColumns"?: number }`
- **Response (`200 OK`):** `{ "success": true, "sheet": { ... } }`
- **Errors:** `400`, `401`, `404`.

### `PATCH /api/datasets/:datasetId/sheets/:sheetId/cells`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Body (JSON):** `{ "updates": [{ "rowId": "string", "column": "string", "value": string | number | boolean | null }] }` (max 2,000 cells)
- **Response (`200 OK`):** `{ "success": true, "updated": number, "rejected": [{ "rowId", "reason" }], "rows": [{ "id", "rowIndex", "rowData" }] }`
- **Errors:** `400` (no valid rows/columns, too many updates), `401`, `404`.

### `DELETE /api/datasets/:datasetId/sheets/:sheetId`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Response (`200 OK`):** `{ "success": true, "deleted": true, "id": "..." }` — deletes the worksheet and its rows; the default worksheet cannot be deleted.
- **Errors:** `400` (default sheet), `401`, `404`.

### Worksheet-scoped existing endpoints

Every query endpoint accepts an optional `sheetId` (query parameter for GET, JSON body field for POST). When omitted, the default worksheet is used. Filters, sorting, search, and pagination always apply to the selected worksheet.

| Endpoint | `sheetId` location |
| :--- | :--- |
| `GET /api/datasets/:datasetId/rows` | query |
| `GET /api/datasets/:datasetId/columns` | query |
| `GET /api/datasets/:datasetId/columns/:column/values` | query |
| `GET /api/datasets/:datasetId/dashboard` | query |
| `POST /api/datasets/:datasetId/ask` | body |
| `GET /api/datasets/:datasetId/export` | query |
| `POST /api/datasets/:datasetId/exports` | body |
| `GET /api/datasets/:datasetId/report.xlsx` | query |

An unknown or foreign `sheetId` returns `404 Dataset not found.` — worksheet ownership is enforced with the same owner check as the dataset itself.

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
  - `filters` (optional JSON filter spec — see [Filter Spec](#filter-spec))
- **Response (`200 OK`):** Server-computed KPIs, category frequency and metric comparisons, time series, a numeric histogram, paired numeric samples for scatter plots when available, dimension selectors, `scope` (filtered vs complete), and `statistics` comparing filtered and complete-dataset results.
- **Errors:** `400` (invalid column selection, period, or filter), `401`, `404`.

---

## 6. InsightAI Endpoint

### `POST /api/datasets/:datasetId/ask`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped, Rate limited: 30 requests / 15 min per IP)
- **Body (JSON):** `{ "question": "string", "filters"?: FilterSpec }`
- **Response (`200 OK`):** Deterministic analytical answer, matched pattern, computed values, exclusion explanations, plus `calculation.filtered` / `calculation.filteredOutCount` when filters were applied.
- **Errors:** `400` (empty/unsupported question or invalid filter), `401`, `404`, `429` (rate limit).

---

## 7. Report & Export Endpoint

### `GET /api/datasets/:datasetId/export`
- **Auth:** Required (`requireAuth`, owner-scoped, Rate limited: 20 requests / 15 min per IP)
- **Query Params:**
  - `format` (optional: `csv`, `xlsx`, `pdf`; default `csv`)
  - `scope` (optional: `filtered` | `selected` | `all` | `visible`; default `filtered`)
  - `filters` (optional JSON filter spec), `sort` (optional JSON sort spec), `columns` (optional comma-separated column names)
  - `rowIds` (optional comma-separated row IDs for the `selected` scope)
  - `dateColumn` with `startDate` and/or `endDate` (`YYYY-MM-DD`) to export only rows in the selected range
  - `page` / `limit` (default `1000`, max `1000`) for the `visible` scope
- **Response (`200 OK`):** `text/csv`, XLSX, or PDF with `Content-Disposition: attachment`. CSV uses CRLF, DD/MM/YYYY dates, formula-injection neutralization, and preserves types/precision; XLSX preserves numbers, dates, booleans, and text cells; PDF is a branded, paginated report.
- **Errors:** `400` (unsupported format/scope, invalid filter/sort/columns/IDs), `401`, `404`, `429` (rate limit).

### `POST /api/datasets/:datasetId/exports`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped, Rate limited: 20 requests / 15 min per IP)
- **Body (JSON):** `{ "format": "csv" | "xlsx" | "pdf", "scope": "filtered" | "selected" | "all" | "visible", "filters"?: FilterSpec, "sort"?: SortSpec, "columns"?: string[], "rowIds"?: string[], "page"?: number, "limit"?: number }`
- **Response (`202 Accepted`):** `{ "success": true, "job": { "id", "status": "queued", "progress", "processedRows", "totalRows", "format", "scope", "createdAt", "expiresAt" } }` — the export is processed in the background so large datasets never block the request.
- **Errors:** `400` (invalid body/format/scope/filter/sort), `401`, `404` (not found or not owned), `429` (rate limit).

### `GET /api/datasets/:datasetId/exports/:jobId`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Response (`200 OK`):** Job status (`queued` | `processing` | `completed` | `failed`), `progress` (0–100), `processedRows`, `totalRows`, `filename`, `error`, `downloadUrl` when complete.
- **Errors:** `401`, `404` (job not found, expired, or belongs to another dataset/user).

### `GET /api/datasets/:datasetId/exports/:jobId/download`
- **Auth:** Required (`requireAuth`, owner-scoped)
- **Response (`200 OK`):** The generated file stream with `Content-Disposition: attachment`.
- **Errors:** `401`, `404`, `409` (job not completed).

### `DELETE /api/datasets/:datasetId/exports/:jobId`
- **Auth:** Required (`requireAuth`, `requireAllowedOrigin`, owner-scoped)
- **Response (`200 OK`):** Removes the job and its temporary file. Jobs expire automatically after 30 minutes.
- **Errors:** `401`, `404`.

### `GET /api/datasets/:datasetId/report.xlsx`
- **Auth:** Required (`requireAuth`, owner-scoped, rate limited).
- **Query Params:** `startDate` and/or `endDate` in `YYYY-MM-DD`, `dateColumn` (profiled date column, required when a date bound is supplied), and optional `period` (`day` | `month` | `year`).
- **Response (`200 OK`):** XLSX report with `Executive Summary`, `Dataset Overview`, `Numeric Analysis`, `Categorical Analysis`, `Data Quality`, `Insights`, `Recommendations`, and `Processed Data` sheets (plus KPI/trend tabs). Recommendations are generated only from measured quality flags. Date bounds filter dashboard results and processed rows; full-profile quality statistics and InsightAI findings remain full-dataset.
- **Errors:** `400` (invalid or reversed date bounds), `401` (unauthorized), `404` (not found or not owned), `409` (profile unavailable).

# VOZINSIGHT Assessment Walkthrough & Interview Guide

**Product:** VOZINSIGHT | **Tagline:** Turn Data Into Decisions.

---

## 1. Live Demonstration Script (5–7 Minutes)

1. **Product Introduction:**
   - Introduce VOZINSIGHT as a full-stack CSV business analytics platform built with React 19, Vite, Express 5, and MongoDB.
2. **Registration & Login:**
   - Register a new user at `/register` (show password strength validation) and highlight that the JWT is stored in an `HttpOnly`, `SameSite=Lax` cookie—never in `localStorage`.
3. **CSV Upload:**
   - Upload a sample CSV from `/dashboard`. Mention UTF-8 validation, header checks, configurable row/column/size limits, and batch insertion with automatic rollback on failure.
4. **Data Profiling & Health Score:**
   - Open the dataset profile (`/datasets/:datasetId`) to show DataCore's column type detection, identifier heuristics, quality issue evidence, and the weighted Data Health Score (40% completeness, 25% uniqueness, 25% validity, 10% consistency). Unavailable metrics are excluded and remaining weights are normalized.
5. **Dashboard & Visualizations (VisualIQ):**
   - Click **Open VisualIQ** to show server-computed KPIs, category frequency bars (top 9 + `Other`), UTC time-series trends, and exact category filtering.
6. **InsightAI Question Answering:**
   - Navigate to **Ask Dataset** (`/ask`) and ask a supported question (e.g., *"What is the total revenue?"* or *"Which category has the highest sales?"*). Emphasize that it is 100% deterministic—computed directly from stored rows with no external LLM.
7. **Report Generation:**
   - Open **Dataset Report** (`/report`) to show the print-ready executive summary combining DataCore quality, VisualIQ analytics, and InsightAI results.
8. **CSV Export:**
   - Click **Export CSV** to demonstrate streaming RFC-4180 CSV export with spreadsheet formula-injection neutralization.
9. **Security & Ownership:**
   - Explain that every dataset, row, profile, dashboard, question, and export endpoint enforces `ownerId === request.user.id` and returns `404` for unauthorized access, plus rate limiting and origin checks.
10. **Technical Architecture:**
    - Summarize the React/Vite client -> Vite `/api` proxy -> Express 5 API (controllers/services) -> MongoDB (`User`, `Dataset`, `DatasetRow`).

---

## 2. Likely Interviewer Questions & Concise Answers

- **Q: Why store JWTs in `HttpOnly` cookies instead of `localStorage`?**  
  A: `HttpOnly` cookies cannot be read by JavaScript, protecting against XSS token theft. We pair this with `SameSite=Lax`, `requireAllowedOrigin` checks, and strict CORS (`CLIENT_ORIGIN`) to mitigate CSRF.
- **Q: How do you prevent spreadsheet formula injection on CSV export?**  
  A: `csvExport.service.js` inspects every cell and prefixes leading `=`, `+`, `-`, `@`, `\t`, or `\r` (even after whitespace/control characters) with a single quote `'`, while preserving valid numbers and plain text.
- **Q: Does InsightAI use an external LLM?**  
  A: No. `questionMatcher.js` matches strict analytical patterns and `analysisService.js` computes exact answers from stored `DatasetRow` documents, returning exclusion counts for transparency.
- **Q: How are large CSV uploads handled?**  
  A: `multer` enforces `MAX_CSV_FILE_SIZE_BYTES` (10 MiB default), `papaparse` validates structure, and rows are inserted in batches into `DatasetRow` with a unique `(datasetId, rowIndex)` index. If a batch fails, the `Dataset` and inserted rows are rolled back.
- **Q: What happens if two users upload datasets with the same name?**  
  A: Datasets are scoped by `ownerId`. Every query filters by `ownerId: request.user.id`, so users only ever see and access their own datasets.

# Phase 2.2 — Real MongoDB + Browser Acceptance Report

Branch `arena/403fd204-vozinsight` · commit `c45d776`
PR: **https://github.com/DharankumarB/vozinsight/pull/6** — **MERGED** into `main` as merge commit `8689d3a` (2026-12-27T06:13:19Z)

---

## 1. Executive summary

Both verification gaps from Phase 2.1 are closed with real infrastructure, and
both defects found during that verification are fixed.

| Gap | Phase 2.1 | Phase 2.2 |
| :--- | :--- | :--- |
| MongoDB integration | **BLOCKED** — no binary, `fastdl.mongodb.org` unreachable | **PASS** — 51 previously blocked tests + 9 new integration tests + 3 lifecycle tests, all green against a real mongod |
| Browser E2E | **BLOCKED** — no browser available | **PASS** — 2 Playwright tests in real Chromium against a real API and real MongoDB |

All four CI jobs are green, **on four consecutive runs**:

| Job | Contents |
| :--- | :--- |
| Server tests (real MongoDB) | readiness gate, 365 tests, plus a dedicated step for the 51 previously blocked suites |
| MongoDB integration (index + concurrency + deletion) | 9 tests against a pinned `mongo:7.0` service container |
| Client tests + build | 74 unit tests + production build |
| Browser E2E (Playwright) | 2 tests in Chromium, with an exact-count guard |

**Final status: PASS.**

---

## 2. Environment

| Item | Value |
| :--- | :--- |
| CI | GitHub Actions, `ubuntu-latest` |
| Node | 22 (`actions/setup-node`) |
| MongoDB | official image **`mongo:7.0`** (service container, port 27017), used by both the server job and the integration job |
| Browser | Chromium via `npx playwright install --with-deps chromium` |
| Test databases | per-process, derived from `MONGODB_TEST_URI` |

**Exact MongoDB patch level:** the tag is `mongo:7.0`. The readiness step prints
`serverInfo().version`, but CI job logs are **not downloadable from the
development sandbox** (the Azure blob host is outside the egress allowlist), so
the precise build is recorded in the CI run rather than here.

**Local reproduction:**

```bash
docker run --rm -d -p 27017:27017 --name voz-mongo mongo:7.0
cd server
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/vozinsight_local \
  node --test --test-concurrency=1 test/mongoIntegration.test.js
```

Without `MONGODB_TEST_URI` the suites fall back to `mongodb-memory-server`, which
requires `fastdl.mongodb.org` to be reachable.

---

## 3. Executed test suites

### 3.1 Server — 365 tests, all passing

| Group | Tests | Result |
| :--- | ---: | :--- |
| Formula engine (`formulaEngine`, `formulaEngineExtended`) | 89 | **PASS** |
| Filtering (`filterEngine`, `filterIntegration`, `advancedFilters`) | 63 | **PASS** |
| Formula calculation (`formulaCalculator`) | 24 | **PASS** |
| Export (`formulaExport`, `exportWriters`, `exportJob`, `exportJobPersistence`, `filteredExport`, `csvExport`) | 31 | **PASS** |
| Dataset / sheets / query | 36 | **PASS** |
| Saved views (`filterView`) | 10 | **PASS** |
| Security, dates, profiling, analysis, env, exceljs | 43 | **PASS** |
| **Mongo lifecycle helper (`mongoTestServer`)** | **3** | **PASS** |
| **Previously blocked MongoDB suites** | **51** | **PASS** |
| **mongoIntegration (real `mongo:7.0`)** | **9** | **PASS** |
| **Total** | **365** | **PASS** |

### 3.2 Previously blocked suites — actual results

| Suite | Tests | Phase 2.1 | Phase 2.2 |
| :--- | ---: | :--- | :--- |
| `auth.test.js` | 8 | BLOCKED | **PASS** |
| `dataset.test.js` | 37 | BLOCKED | **PASS** |
| `user.test.js` | 5 | BLOCKED | **PASS** |
| `dataset.rateLimit.test.js` | 1 | BLOCKED | **PASS** |
| **Total** | **51** | **0 executed** | **51 executed, 51 passed** |

Verified by a **dedicated CI step** that runs only those four files, so a green
step is direct evidence independent of the aggregate result.

### 3.3 Client — 74 tests, 14 files, build OK

---

## 4. Objective 1 — MongoDB CI stability

### 4.1 Root cause

The four suites each called `MongoMemoryServer.create()` in their own `before()`
hook. A single invocation therefore started **up to four mongod processes at
once**, each allocating a port and — on a cold binary cache — downloading the same
archive. That is the most plausible explanation for a step that passed on one run
and failed on the next with no code change.

### 4.2 What was implemented

`server/test/helpers/mongoTestServer.js`:

| Requirement | Implementation |
| :--- | :--- |
| Explicit readiness verification | `assertMongoReady()` pings with `admin().command({ ping: 1 })` in a bounded retry loop and returns the server version |
| Reliable startup | Suites call `startMongo()`; when `MONGODB_TEST_URI` is set they **share one server** instead of starting their own |
| Connection timeout handling | `serverSelectionTimeoutMS: 3000` per attempt, 30 s overall budget, then a descriptive error naming the host |
| Clear failure diagnostics | Failures report the redacted URI, the elapsed budget and the underlying driver message; each suite logs the server it is running against |
| Isolation between concurrent processes | Each process gets its own database: `vozinsight_test_p<pid>` |
| Reliable cleanup | `stopMongo()` drops only that process's database, so nothing accumulates and the shared server stays up for the others |
| Secret hygiene | `redactUri()` strips credentials before any URI is logged |

The `server` job now runs the **same pinned `mongo:7.0` container** as the
integration job, so the four suites no longer start mongod processes at all. A
dedicated **readiness gate** runs before any suite and fails fast if the
container is not answering.

Three unit tests cover the URI rewriting and redaction (`mongoTestServer.test.js`).

### 4.3 Repeated-run evidence

| Run | Commit | Result |
| :--- | :--- | :--- |
| https://github.com/DharankumarB/vozinsight/actions/runs/52065253594 | `99476fe` | **success** |
| https://github.com/DharankumarB/vozinsight/actions/runs/52065483181 | `2106170` | **success** |
| https://github.com/DharankumarB/vozinsight/actions/runs/52065717856 | `a49ed7b` | **success** |
| https://github.com/DharankumarB/vozinsight/actions/runs/52066082949 | `c45d776` | **success** |

Runs 2 and 3 were empty commits — no code changed between them, which is the
point: the same step that previously flaked passed three times in a row.

In every run, `Verify MongoDB readiness`, `Run server test suite` and
`Run the 51 previously blocked MongoDB suites` all reported **success**, and the
`Fail the job if the blocked suites failed` step was **skipped** (i.e. not
triggered).

**Verdict: resolved.** No retries, no suppression, no tolerance was added.

---

## 5. Objective 2 — formula browser test

### 5.1 What was wrong

The formula assertion was wrapped in `if (await formulaInput.count())`. If the
formula bar were missing or renamed, the whole sequence — entry, calculation,
persistence, dependency tracking — would be **silently skipped** while the test
still reported green.

### 5.2 What it does now

A separate, unconditional test. If the control is absent it fails immediately.

| Step | Assertion | Result |
| :--- | :--- | :--- |
| 1. Open a worksheet | `getByRole('grid')` visible | **PASS** |
| 2. Identify the real control | `getByLabel('Formula bar')` must be visible — **fails if missing** | **PASS** |
| 3. Enter a formula | fill `=2+3`, commit with Enter | **PASS** |
| 4. Verify the calculated value | cell shows `5` (server-computed, not client-side) | **PASS** |
| 5. Verify a dependency | `=A1*2` in the next cell shows `10` | **PASS** |
| 6. Reload | both formulas and both results persist | **PASS** |
| 7. Edit the precedent | `=2+3` → `=2+4` | **PASS** |
| 8. Verify recalculation | precedent shows `6`, dependent cell follows to `12` | **PASS** |
| 9. No console errors / failed requests / 5xx | asserted empty | **PASS** |

The selector was correct all along — the control carries
`aria-label="Formula bar"` and class `.sheet-formula-input`; the test now uses the
accessible label rather than a CSS class.

### 5.3 Guard against a silently empty run

Playwright exits `0` when it finds no tests, so an empty run would look green.
The job now emits JSON and **fails unless the executed count equals the expected
count** (`EXPECTED_E2E_TESTS=2`). That step passed, which is evidence both
browser tests genuinely ran — including the unconditional formula test.

**Verdict: resolved.**

---

## 6. Unique index and concurrency evidence

`server/test/mongoIntegration.test.js`, against the real `mongo:7.0` container.

| Check | Result |
| :--- | :--- |
| Unique index exists (inspected at runtime via `collection.indexes()`) | **PASS** |
| Index key is exactly `(ownerId, datasetId, sheetId, name)` | **PASS** |
| Collation is `en` / strength 2 | **PASS** |
| 8 simultaneous creates of one name → exactly 1 document | **PASS** |
| The 7 losers get a controlled **409**, not a 500 | **PASS** |
| Different users may reuse a name | **PASS** |
| Different datasets/sheets may reuse a name | **PASS** |
| Authorization still enforced; cross-owner delete leaves the document | **PASS** |

**Defect exposed and fixed here:** duplicate-key (`E11000`) errors escaped as
unhandled **500s** when two concurrent requests both passed the application-level
`findOne` pre-check. All three write paths now translate `E11000` into the same
controlled `409`.

---

## 7. Dataset deletion verification

| Check | Result |
| :--- | :--- |
| Deleting a dataset removes its `FilterView` documents | **PASS** |
| Another user's saved views survive | **PASS** |
| Another dataset's saved views survive | **PASS** |
| Rows and worksheets of the deleted dataset are removed | **PASS** |
| Another user's rows remain | **PASS** |
| Repeated deletion is safe and idempotent | **PASS** |
| Deleting a dataset the caller does not own touches nothing | **PASS** |

**Transactions:** deliberately not used. A standalone `mongod` does not support
multi-document transactions, and the service container is standalone. Deletion is
sequential `deleteMany` calls — idempotent and safe to retry. Partial-failure
behaviour is documented but **not fault-injected**.

---

## 8. Defects found and fixed

| # | Severity | Defect | Fix |
| :--- | :--- | :--- | :--- |
| 1 | **High** | Duplicate-key (`E11000`) errors from concurrent saved-view creates escaped as unhandled **500s** | `isDuplicateKeyError` + `conflictFromDuplicate`; all write paths return a controlled 409 |
| 2 | Medium | `vitest` collected `client/e2e/worksheet.spec.js` and failed — its default include matches `*.spec.js`, and that file imports `@playwright/test` | `test.exclude` now includes `**/e2e/**` |
| 3 | Medium | Playwright exits `0` when it finds zero tests, letting an empty run look green | JSON reporter + exact-count guard |
| 4 | Medium | Four suites each started their own mongod, causing an intermittent CI failure | Shared `mongo:7.0` container + per-process database + explicit readiness gate |
| 5 | Medium | Formula browser assertions were conditional and could silently skip | Unconditional test with the accessible-name selector |

---

## 9. Remaining limitations

1. **MongoDB patch level not recorded here** — pinned to `mongo:7.0`; the exact
   build is printed in the CI log, which is not downloadable from this sandbox.
2. **Partial-deletion failure is not fault-injected.** Sequential `deleteMany` is
   idempotent, but a failure between calls has not been simulated.
3. **Two browser tests, not a suite.** They cover the happy path end to end; they
   do not cover multi-user isolation in the UI, empty states, or error states.
4. **`FilterView` concurrency was tested with 8 simultaneous requests**, not under
   sustained load.
5. **Sort by colour/icon, multi-level sort UI, and date hierarchy drill-down**
   remain unimplemented (unchanged from Phase 2, and out of scope here).
6. **The diagnostic step that publishes detail to the check run is non-fatal**
   because the default token cannot write check-run output. It is informational
   only.

---

## 10. Final Phase 2 acceptance

| Acceptance condition | Status |
| :--- | :--- |
| Real MongoDB integration tests pass | **PASS** |
| Unique index concurrency is verified | **PASS** |
| Saved-view isolation is verified | **PASS** |
| Dataset deletion is verified | **PASS** |
| Real browser E2E tests pass | **PASS** |
| No regression in formula or filtering functionality | **PASS** (365 server + 74 client) |
| MongoDB CI is stable across repeated runs | **PASS** (4 consecutive green) |
| Formula browser test is unconditional | **PASS** |

### Scores

| Area | Score | Status |
| :--- | ---: | :--- |
| Real MongoDB integration | 10/10 | **PASS** |
| Unique index & concurrency | 9/10 | **PASS** |
| Saved-view security | 9/10 | **PASS** |
| Dataset deletion | 8/10 | **PASS WITH LIMITATIONS** |
| Filter correctness | 9/10 | **PASS** |
| Formula regression | 10/10 | **PASS** |
| Browser E2E | 8/10 | **PASS WITH LIMITATIONS** |
| CI reliability | 9/10 | **PASS** |
| **Overall** | **—** | **PASS** |

### Recommendation

**Both Phase 2.2 objectives are genuinely resolved.** The MongoDB flakiness was
fixed at its root cause rather than papered over with retries, and the formula
browser test can no longer skip itself.

**PR #6 is merged** into `main` as merge commit `8689d3a`, so both Phase 2.2
objectives are accepted and closed. Phase 3 has not been started.

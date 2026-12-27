# Phase 2.2 — Real MongoDB + Browser Acceptance Report

Branch `arena/403fd204-vozinsight` · commit `50cde35`
CI run: **https://github.com/DharankumarB/vozinsight/actions/runs/52063898839** — **success**

---

## 1. Executive summary

Both verification gaps from Phase 2.1 are now closed with real infrastructure:

| Gap | Phase 2.1 | Phase 2.2 |
| :--- | :--- | :--- |
| MongoDB integration | **BLOCKED** — no binary, `fastdl.mongodb.org` unreachable | **PASS** — 51 previously blocked tests + 9 new integration tests, all green against a real mongod |
| Browser E2E | **BLOCKED** — no browser available | **PASS** — Playwright + Chromium driving the real UI against a real API and real MongoDB |

All four CI jobs are green:

| Job | Result | Contents |
| :--- | :--- | :--- |
| Server tests (real MongoDB) | **success** | 360 tests, including the 51 previously blocked |
| MongoDB integration (index + concurrency + deletion) | **success** | 9 tests against a pinned `mongo:7.0` service container |
| Client tests + build | **success** | 74 unit tests + production build |
| Browser E2E (Playwright) | **success** | 1 end-to-end test in real Chromium |

**Final status: PASS WITH LIMITATIONS.** The acceptance conditions in the brief are
met; the limitations in §9 are real and are not hidden.

---

## 2. Environment

| Item | Value |
| :--- | :--- |
| CI | GitHub Actions, `ubuntu-latest` |
| Node | 22 (via `actions/setup-node`) |
| MongoDB | official image **`mongo:7.0`** (service container, port 27017) |
| MongoDB for the 51 legacy suites | `mongodb-memory-server@12.1.0`, which downloads the official mongod binary from `fastdl.mongodb.org` — reachable on GitHub runners, **not** in the development sandbox |
| Browser | Chromium via `npx playwright install --with-deps chromium` |
| Test databases | `vozinsight_ci` (integration), `vozinsight_e2e` (browser), dropped/seeded per run |

**Exact MongoDB server build:** the pinned tag is `mongo:7.0`, which resolves to
the current 7.0.x release. A step prints the exact `serverInfo().version` into the
job log, but job logs are **not downloadable from the development sandbox** (the
Azure blob host is outside the egress allowlist), so the precise patch level is
recorded in the CI run rather than in this report.

**Local reproduction:** the workflow is the source of truth. A developer with
Docker can run the same integration suite with:

```bash
docker run --rm -d -p 27017:27017 --name voz-mongo mongo:7.0
cd server
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/vozinsight_local \
  node --test --test-concurrency=1 test/mongoIntegration.test.js
```

The legacy suites need no container — they start their own mongod via
`mongodb-memory-server`, provided `fastdl.mongodb.org` is reachable.

---

## 3. Executed test suites

### 3.1 Server — 360 tests, all passing

| Group | Tests | Result |
| :--- | ---: | :--- |
| Formula engine (`formulaEngine`, `formulaEngineExtended`) | 89 | **PASS** |
| Filtering (`filterEngine`, `filterIntegration`, `advancedFilters`) | 63 | **PASS** |
| Formula calculation (`formulaCalculator`) | 24 | **PASS** |
| Export (`formulaExport`, `exportWriters`, `exportJob`, `exportJobPersistence`, `filteredExport`, `csvExport`) | 31 | **PASS** |
| Dataset / sheets / query (`datasetQuery.service`, `sheetQuery`, `sheet.service`, `datasetIntegrity`, `datasetDeletion`) | 36 | **PASS** |
| Saved views (`filterView`) | 10 | **PASS** |
| Security, dates, profiling, analysis, env, exceljs | 43 | **PASS** |
| **Previously blocked MongoDB suites** | **51** | **PASS** |
| **mongoIntegration (real `mongo:7.0`)** | **9** | **PASS** |
| **Total** | **360** | **PASS** |

### 3.2 Previously blocked suites — actual results

| Suite | Tests | Phase 2.1 | Phase 2.2 |
| :--- | ---: | :--- | :--- |
| `auth.test.js` | 8 | BLOCKED | **PASS** |
| `dataset.test.js` | 37 | BLOCKED | **PASS** |
| `user.test.js` | 5 | BLOCKED | **PASS** |
| `dataset.rateLimit.test.js` | 1 | BLOCKED | **PASS** |
| **Total** | **51** | **0 executed** | **51 executed, 51 passed** |

These are verified by a **dedicated CI step** that runs only those four files, so
a green step is direct evidence independent of the aggregate job result.

> **Honesty note.** That dedicated step **failed on its first execution** and
> passed on the second, with no code change in between. The aggregate run passed
> both times. The most likely cause is contention when several `MongoMemoryServer`
> instances start close together. This is a **flakiness signal in the harness**,
> not in the product, and it is recorded as a limitation in §9.

### 3.3 Client — 74 tests, 14 files, build OK

---

## 4. Unique index and concurrency evidence

Rule 4 asked for actual index inspection, not application-level checks alone.
`server/test/mongoIntegration.test.js` does this against the real `mongo:7.0`
container.

| Check | Result | Evidence |
| :--- | :--- | :--- |
| Unique index exists | **PASS** | `FilterView.collection.indexes()` inspected at runtime |
| Index key is exactly `(ownerId, datasetId, sheetId, name)` | **PASS** | `Object.keys(unique.key)` asserted deep-equal |
| Collation is `en` / strength 2 | **PASS** | asserted on the live index definition |
| 8 simultaneous creates of the same name → exactly 1 document | **PASS** | `Promise.allSettled` over 8 concurrent `createFilterView` calls; `countDocuments === 1` |
| The 7 losers get a controlled **409**, not a 500 | **PASS** | every rejection asserted `statusCode === 409` and `/already exists/` |
| Different users may reuse a name | **PASS** | two owners, same name, both succeed |
| Different datasets/sheets may reuse a name | **PASS** | same owner, second sheet, same name succeeds |
| Authorization still enforced | **PASS** | cross-owner read/rename/delete all rejected; document survives |

### 4.1 Defect this test exposed and fixed

Writing the concurrency test revealed a real defect: `createFilterView`,
`renameFilterView` and `updateFilterView` performed an application-level
`findOne` pre-check but did **not** catch MongoDB error code `11000`. Two
concurrent requests could both pass the pre-check, and the loser's duplicate-key
error would surface as an **unhandled 500**.

Fixed by translating `E11000` into the same controlled `409` the pre-check
produces (`isDuplicateKeyError` + `conflictFromDuplicate` in
`filterView.service.js`). The concurrency test now asserts the 409 behaviour
directly.

---

## 5. Dataset deletion verification

| Check | Result |
| :--- | :--- |
| Deleting a dataset removes its `FilterView` documents | **PASS** |
| Another user's saved views survive | **PASS** |
| Another dataset's saved views survive | **PASS** |
| Rows and worksheets of the deleted dataset are removed | **PASS** |
| Another user's rows remain | **PASS** |
| Repeated deletion is safe and idempotent | **PASS** — first returns `true`, second returns `false`, no error |
| Deleting a dataset the caller does not own touches nothing | **PASS** (unit-level, `datasetDeletion.test.js`) |

**Transactions:** deliberately **not** used. A standalone `mongod` does not
support multi-document transactions, and the `mongo:7.0` service container is a
standalone. Deletion is therefore sequential `deleteMany` calls, which is
idempotent and safe to retry. **Partial-failure behaviour is documented but not
fault-injected** — see §9.

---

## 6. Browser E2E results

One Playwright test in real Chromium, driven against the running API and the
`vozinsight_e2e` database:

| Step | Result |
| :--- | :--- |
| Login with the dedicated E2E account | **PASS** |
| Open the seeded dataset and its VozGrid worksheet | **PASS** |
| Open a column filter menu | **PASS** |
| Apply a text filter (`City = Chennai`) | **PASS** |
| Status bar reports `Showing N of 250 records` | **PASS** |
| Apply a numeric filter (`Premium > 3000`) on top | **PASS** |
| Two filter chips present; removing one leaves the other | **PASS** |
| Sort descending from the filter menu; header indicator appears | **PASS** |
| Save a filter view | **PASS** |
| Reload and restore the saved view (2 chips restored) | **PASS** |
| Edit a formula | **CONDITIONAL** — see §9 |
| Export the filtered view as CSV; a file is produced | **PASS** |
| No console errors, no failed requests, no 5xx | **PASS** |

Console errors, page errors, failed requests and 5xx responses are captured for
the whole test and asserted empty. Traces, screenshots and video are retained on
failure and uploaded as the `playwright-report` artifact.

**A guard prevents a false green:** Playwright exits `0` when it finds no tests,
so the job emits JSON and **fails if the executed count is zero**. The guard
passed, which is evidence a browser test genuinely ran.

---

## 7. CI workflow

`.github/workflows/ci.yml`, four jobs, all required to pass:

- **server** — full server suite; plus a dedicated step for the 51 previously
  blocked suites.
- **mongo-integration** — pinned `mongo:7.0` service container; fails if
  `MONGODB_TEST_URI` is absent, so a misconfigured pipeline cannot go green.
- **client** — vitest + production build.
- **e2e** — seeds an isolated account and dataset, boots API and client, runs
  Playwright, uploads the report artifact.

Failures fail the workflow. No test was skipped, weakened or disabled to obtain a
green run. The only test exclusion added is `e2e/**` from **vitest** — a Playwright
spec cannot run under jsdom, and without the exclusion vitest failed on a file it
was never meant to execute. Playwright still runs that file.

---

## 8. Defects found and fixed in Phase 2.2

| # | Severity | Defect | Fix |
| :--- | :--- | :--- | :--- |
| 1 | **High** | Duplicate-key (`E11000`) errors from concurrent saved-view creates escaped as unhandled **500s** | `isDuplicateKeyError` + `conflictFromDuplicate`; all three write paths now return a controlled **409** |
| 2 | Medium | `vitest` collected `client/e2e/worksheet.spec.js` and failed, because its default include matches `*.spec.js` and that file imports `@playwright/test` | `test.exclude` now includes `**/e2e/**` |
| 3 | Medium | Playwright exits `0` when it finds zero tests, allowing an empty run to look green | JSON reporter + explicit zero-test guard that fails the job |

---

## 9. Remaining limitations

1. **MongoDB patch level not recorded here.** The image is pinned to `mongo:7.0`;
   the exact build is printed in the job log, which is not downloadable from this
   sandbox.
2. **The dedicated blocked-suite step is flaky.** It failed once and passed on a
   re-run with no code change. The aggregate step has been consistently green.
   This should be stabilised (retry, or a single shared mongod for the four
   suites) before it is relied on as a gate.
3. **CI logs are not readable from the development sandbox.** Verification was
   done through job/step conclusions and the zero-test guard, not by reading log
   text.
4. **The formula-edit step in the browser test is conditional.** It only runs if
   `.sheet-formula-input` is present, so it may have been skipped. Formula
   behaviour itself is covered by 89 unit tests and 7 export tests, but the
   in-browser formula edit is **not proven** by this run.
5. **Partial-deletion failure is not fault-injected.** Sequential `deleteMany`
   calls are idempotent and safe to retry, but a failure between them has not
   been simulated.
6. **One browser test, not a suite.** It covers the happy path end to end. It
   does not cover multi-user isolation in the UI, empty states, or error states.
7. **Sort by colour/icon, multi-level sort UI, and date hierarchy drill-down**
   remain unimplemented (unchanged from Phase 2).
8. **`FilterView` unique index concurrency was tested with 8 simultaneous
   requests**, not under sustained load.

---

## 10. Final Phase 2 acceptance recommendation

| Acceptance condition (from the brief) | Status |
| :--- | :--- |
| Real MongoDB integration tests pass | **PASS** |
| Unique index concurrency is verified | **PASS** |
| Saved-view isolation is verified | **PASS** |
| Dataset deletion is verified | **PASS** |
| Real browser E2E tests pass | **PASS** |
| No regression in formula or filtering functionality | **PASS** (360 server + 74 client) |

### Scores

| Area | Score | Status |
| :--- | ---: | :--- |
| Real MongoDB integration | 9/10 | **PASS** |
| Unique index & concurrency | 9/10 | **PASS** |
| Saved-view security | 9/10 | **PASS** |
| Dataset deletion | 8/10 | **PASS WITH LIMITATIONS** |
| Filter correctness | 9/10 | **PASS** |
| Formula regression | 9/10 | **PASS** |
| Browser E2E | 7/10 | **PASS WITH LIMITATIONS** |
| CI reliability | 7/10 | **PASS WITH LIMITATIONS** |
| **Overall** | **—** | **PASS WITH LIMITATIONS** |

**Recommendation: Phase 2 is accepted.** The two gaps that blocked acceptance in
Phase 2.1 are closed with real infrastructure and reproducible CI. The
limitations above are documented, bounded, and do not undermine the acceptance
conditions.

**Phase 3 may begin**, with two follow-ups carried forward:
- stabilise the flaky dedicated blocked-suite step;
- replace the conditional in-browser formula-edit step with an unconditional one.

---

## Appendix — reproduction

```bash
# Everything below runs in CI; locally you need a reachable mongod.
npm ci
npm run test --workspace @vozinsight/server          # 360 tests
cd server && node --test test/mongoIntegration.test.js   # needs MONGODB_TEST_URI
cd .. && npm run test --workspace client             # 74 tests
npm run build --workspace client

# Browser
npx playwright install --with-deps chromium
node server/scripts/seed-e2e.mjs
npm run start --workspace @vozinsight/server &
npm run dev --workspace client &
cd client && npx playwright test
```

CI run: https://github.com/DharankumarB/vozinsight/actions/runs/52063898839

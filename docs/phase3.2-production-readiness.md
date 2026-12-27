# Phase 3.2 — production-readiness hardening pass

**Date:** 2026-12-27 (UTC)
**PR:** [DharankumarB/vozinsight#7](https://github.com/DharankumarB/vozinsight/pull/7) — **open, not merged**
**Branch:** `arena/403fd204-vozinsight` @ `041929a`
**Baseline:** `origin/main` @ `8689d3a`

> The brief asked for a branch named `feature/vozgrid-phase-3-2-font-formatting`. This session is
> pinned to `arena/403fd204-vozinsight` by the agent platform and cannot create or rename
> branches, so the work is on the pinned branch.

---

## 1. Verdict

**Ready to merge, with two documented caveats** (§9).

Every number in this report was produced by a CI run and is published on that run's check run,
so it can be re-read from the API rather than taken on trust.

| Suite | Tests | Pass | Fail | Skipped |
| --- | --- | --- | --- | --- |
| Aggregate server suite — **this branch**, real MongoDB 7.0 | 418 | **418** | **0** | 0 |
| Aggregate server suite — **`origin/main`**, real MongoDB 7.0 | 319 | 313 | **6** | 0 |
| Phase 3.2 formatting suites, real MongoDB 7.0 | 44 | **44** | **0** | 0 |
| Client unit + component | 160 | **160** | **0** | 0 |
| Playwright, real Chromium | 4 | **4** | **0** | 0 |
| Migration verification, real MongoDB 7.0 | 5 checks | **5** | **0** | 0 |

Both final CI runs are green on every job:

- push [52127740719](https://github.com/DharankumarB/vozinsight/actions/runs/52127740719) — success
- pull_request [52127747198](https://github.com/DharankumarB/vozinsight/actions/runs/52127747198) — success

The identical counts were also observed at `59cfa44` (runs 52126711347 / 52126720255), so the
result is not a one-off.

---

## 2. Baseline comparison: which failures are genuinely on `main`

The brief asked for the identical command, environment and test order against both revisions.
A temporary `baseline-main` job checked out `origin/main`, ran `npm ci`, verified MongoDB, and
then ran the same command as the branch's aggregate step:

```
npm run test --workspace @vozinsight/server 2>&1 | tee /tmp/main-baseline.log
```

with the same `mongo:7.0` service, the same `MONGODB_TEST_URI` shape, the same `JWT_SECRET`
placeholder, and the same runner image. Run:
[52125647114](https://github.com/DharankumarB/vozinsight/actions/runs/52125647114), job
*"Baseline — aggregate server suite on main"*, check run `161180458614`. The job was removed
once the comparison was recorded, so the workflow does not carry a permanently red job.

### 2.1 `origin/main` @ `8689d3a`

```
# tests 319
# pass 313
# fail 6
# skipped 0
```

| # | Failure | Location | Cause |
| --- | --- | --- | --- |
| 1 | `test/auth.test.js` | `server/test/auth.test.js:1` | The file cannot load: `mongoTestServer.js` does not export `stopMongo`, which it imports. **No test in the file ran.** |
| 2 | `test/dataset.test.js` | `server/test/dataset.test.js:1` | Same import error. **No test in the file ran** — including the export-format test. |
| 3 | `test/user.test.js` | `server/test/user.test.js:1` | Same import error. **No test in the file ran.** |
| 4 | `deleting a dataset removes its saved views and leaves other users untouched` | `mongoIntegration.test.js:141` | `2 !== 1`: it counted every view for the second owner, including one an earlier test created. |
| 5 | `repeated deletion of the same dataset is safe and idempotent` | `mongoIntegration.test.js:156` | `Sheet not found.` — test 4 deleted the shared dataset and its worksheets. |
| 6 | `a saved Top N view stores no stale threshold when written to MongoDB` | `mongoIntegration.test.js:163` | Same cause: it needs the dataset test 4 deleted. |

Two things follow, and both matter:

- **Main is worse than the branch by 99 tests and 6 failures.** Three whole files never executed
  on main — 50 test declarations between `auth.test.js`, `dataset.test.js` and `user.test.js` —
  so the "4 failures" the previous report saw were not a complete picture: the real count on main
  is 6, and those 50 tests were silently not running at all. The remaining difference is the
  Phase 3.1 schema tests and the 44 formatting tests.
- **The export-format failure is genuinely on main but was invisible there**, because
  `dataset.test.js` could not load. Fixing the missing `stopMongo` export (§3.1) is what made it
  runnable, and running it is what exposed the wrong expectation.

### 2.2 Attribution summary

| Failure | Present on main? | Fixed by | How |
| --- | --- | --- | --- |
| `auth`/`dataset`/`user` fail to load | Yes (3 file-level) | `4401156` | `stopMongo` exported from `mongoTestServer.js` |
| `dataset.test.js` export-format expectation | Yes, but masked by the import error | `4401156` | Expectation corrected to an unsupported format |
| `mongoIntegration` view-count isolation | Yes | `4401156` | Assertion scoped to the test's own fixture |
| `mongoIntegration` "Sheet not found." ×2 | Yes | `4401156` | Each destructive test now seeds its own fixture |

No failure was suppressed, skipped or excluded. `skipped: 0` on both revisions.

---

## 3. The fixes

### 3.1 Missing `stopMongo` export

`server/test/auth.test.js`, `dataset.test.js` and `user.test.js` all import
`stopMongo` from `./helpers/mongoTestServer.js`, but the module never exported it. In Node's
ESM that is a load-time `SyntaxError`, so those three suites reported as failed *before a single
test ran*. Added the export; it delegates to the handle's own `stop()` and tolerates an
already-closed handle so a teardown error cannot mask the real failure.

### 3.2 Incorrect expectation: `validates export format and hides missing or malformed dataset ids`

The test asked for `400` on `/api/datasets/<valid-id>/export?format=xlsx`. `xlsx` **is** a
supported format — `exportQuerySchema` accepts `csv`, `xlsx` and `pdf` — so the handler correctly
skips validation and reaches the ownership lookup, which answers `404` without revealing whether
the dataset exists. The test's own name says it validates the format, so the intent is clear.

Verified against the controller before changing anything: `exportDataset` validates the ObjectId,
then parses the query with the `.strict()` schema, then loads the context. An unsupported format
therefore produces `400` *before* any dataset lookup. The assertion now uses `format=xml`, which
exercises the branch the test was written for, with a comment explaining why `xlsx` cannot.

### 3.3 Test isolation: `mongoIntegration.test.js`

Three tests shared the module-level `DATASET_A`/`SHEET_A1` fixtures, and one of them deletes
them. Whichever ran first decided whether the others could run at all, and one counted every
saved view an owner had rather than the ones its own fixture created.

Added `seedFixture(ownerId, label)`, which creates a private dataset, worksheet and row. Each
destructive test now owns its fixture, and the view assertion is scoped to that fixture's
`sheetId`. The file's order no longer matters.

### 3.4 E2E flakiness: aborted navigations counted as failures

`Dashboard.jsx` calls `/health` and `/datasets`. Navigating to the worksheet cancels those
in-flight requests, and Playwright surfaces a cancelled request through `requestfailed` with
`net::ERR_ABORTED`. The observer recorded it as a problem, so the suite failed at random: the
same commit (`4401156`) passed in the push run and failed in the parallel pull_request run, with
nothing different but timing.

An aborted request is not a failed resource. It is now ignored, and every other failure is
recorded *with its reason* (`(net::ERR_CONNECTION_REFUSED)` and so on) instead of just the URL.

---

## 4. CI reporting is now unambiguous

### 4.1 What was wrong

| Problem | Effect |
| --- | --- |
| `npm run test … \| tee log` | `tee`'s exit status (0) replaced the suite's. The step could not fail. |
| `continue-on-error: true` on the test step | Even a real failure was converted to a warning. |
| A separate "Fail the job if …" step | Depended on `steps.X.outcome`, which the masked step never set. |
| One aggregate number | A Phase 3.2 regression could hide inside a larger count. |
| `checks: write` missing | Publishing the detail returned `403` and was silently swallowed. |

### 4.2 What it does now

- `set -o pipefail` on every test command, so a failing suite fails its step.
- **No `continue-on-error` on any test step.** The only remaining `continue-on-error` is the step
  that *publishes* counts; it produces no test result and cannot mask one.
- The aggregate server step fails the job directly. There is no longer a separate guard step to
  skip.
- The formatting suites are a **separate step with a separate section and its own counts**.
- The migration verification is a third step, reported separately.
- The check run carries `step outcome:` next to each section, so a failed suite can never be
  described as successful.
- Failing tests are published with their **file, line, failure type, error message and stack**
  (`grep -A9 '^\s*not ok'`), not just a count.
- The job declares `permissions: { contents: read, checks: write }` — the minimum that makes the
  publish work. No job gets `write-all`.

The gate is not theoretical: at `dde3197` the "Run the Phase 3.2 formatting suites" step failed
and the whole server job went red (run `52117867972`), which is the behaviour the removed
`continue-on-error` used to prevent.

---

## 5. Behaviour verification

Every item the brief asked to verify, mapped to the test that actually proves it. All of these
run in CI against real MongoDB and, where marked, in real Chromium.

| Behaviour | Test | Where |
| --- | --- | --- |
| **Single-cell formatting** | `applies a style to one cell and leaves the value and formula untouched` | `sheetFormatting.test.js` |
| | `renders stored formatting as inline styles without touching the value` | `SpreadsheetGrid.test.jsx` |
| **Range formatting** | `writes one document per row when a range spans several cells` — 3 cells across 2 rows is 2 writes, `updated: 2`, `cells: 3` | `sheetFormatting.test.js` |
| | `buildFormattingUpdates` for a single cell and for a range | `cellStyle.test.js` |
| **Concurrent updates** | `does not lose a concurrent write to a different cell of the same row` — two `Promise.all` requests, both styles present afterwards | `mongoFormatting.test.js` |
| **Undo / redo** | `undoes and redoes a formatting change` — asserts the inverse patch carries every property (`bold: null`, `fontSize: null`, `fillColor: null`) and that redo re-applies `bold: true` | `Spreadsheet.test.jsx` |
| | End-to-end: undo clears the fill but keeps bold and colour; redo restores the fill | `worksheet.spec.js` test 4 |
| **Copy / paste** | `carries formatting with a paste and replaces the destination style` — bold carried, the destination's fill and size cleared | `SpreadsheetGrid.test.jsx` |
| | `pastes values without formatting when the clipboard came from outside the app` | `SpreadsheetGrid.test.jsx` |
| **Sorting** | `keeps a style on the right row after a sort` — sorted by Premium descending, the style stays on its row and no other row inherits it | `mongoFormatting.test.js` |
| **Filtering** | `keeps a style on the right row through filtering` | `mongoFormatting.test.js` |
| **Pagination** | `keeps a style on the right row across pages` — absent from page 1, present on page 2 | `mongoFormatting.test.js` |
| **Formula recalculation** | `leaves rowData and formulas byte-identical after a formatting write` | `mongoFormatting.test.js` |
| | `does not invalidate the formula cache or the profile` — no `Dataset.updateOne` call | `sheetFormatting.test.js` |
| | `shows the calculated result of a formula cell, not the raw stored value` | `SpreadsheetGrid.test.jsx` |
| | Formula entry and dependent recalculation across a reload | `worksheet.spec.js` test 2 |
| **XLSX export** | `applies font and fill to the right cells`, the unformatted row inherits nothing, formula results keep their formatting, a malformed stored style is dropped rather than written | `exportFormatting.test.js` |
| **CSV export** | `writes values only, with no style vocabulary` — asserts the output contains none of `bold`, `fillColor`, `fontColor`, `#123456`, `#1f6feb`, `formatting` | `exportFormatting.test.js` |
| **Dataset ownership** | `refuses a row that belongs to another dataset` | `mongoFormatting.test.js` |
| | `rejects a row that is not in this worksheet` | `sheetFormatting.test.js` |
| **Worksheet ownership** | `refuses a worksheet owned by another user` (404) | `sheetFormatting.test.js` |
| | `refuses to format another owner's worksheet` and the row is left untouched | `mongoFormatting.test.js` |

Additional coverage that the brief did not ask for but which guards the same ground: unknown
property rejected, disallowed font family rejected, out-of-range/fractional/non-numeric size
rejected, malformed colour rejected, non-boolean toggle rejected, empty and >2000-cell batches
rejected, mixed valid/invalid batch applies the valid cells and reports the rest, `false`/`null`
means removal, the style is deleted entirely when the last property is cleared, and a second
`up()` writes nothing.

---

## 6. Migration evidence

`server/scripts/verify-migration.mjs`, run in CI against a real `mongo:7.0` service in its own
database (`vozinsight_migration_verify`, so it cannot disturb the test databases). Every
assertion throws; a failure fails the process and the step.

Final run at `59cfa44`:

```
MIGRATION-CHECK {"step":"empty database","skipped":true,
                 "reason":"every row already carries a formatting field","ms":1.02}
MIGRATION-CHECK {"step":"existing rows backfilled","rows":20000,"seedMs":136.05,
                 "upMs":117.06,"rowsPerSecond":170853,
                 "dataDigest":"98e9a7b582a988e3","dataUnchanged":true}
MIGRATION-CHECK {"step":"idempotent re-run","skipped":true,
                 "reason":"every row already carries a formatting field","ms":5.17}
MIGRATION-CHECK {"step":"rollback","reverted":true,"unset":20000,
                 "ms":90.95,"dataUnchanged":true}
MIGRATION-CHECK {"step":"re-apply after rollback","applied":true,
                 "backfilled":20000,"ms":106.3}
```

| Requirement | Evidence |
| --- | --- |
| Empty database | `up()` returns `skipped: true` in **1.02 ms**; nothing is written. |
| Database with existing rows | 20,000 rows seeded **without** a `formatting` field; `up()` backfilled all **20,000**. |
| Idempotency | Second `up()` returns `skipped: true` in **5.17 ms** and writes nothing; the data digest is unchanged. |
| Rollback | `down()` unset the field on all **20,000** rows in **90.95 ms**; no row keeps it; data unchanged. |
| Re-apply after rollback | `up()` backfilled all 20,000 again in **106.3 ms**. |
| `rowData` / `formulas` unchanged | A **sha256 digest** of `(_id, rowIndex, rowData, formulas)` for all 20,000 rows is identical before and after `up()`, after the re-run, after `down()`, and after the re-apply. Digest `98e9a7b582a988e3`. |
| No invented values | `countDocuments({'formatting.0': {$exists: true}})` is **0** — the backfill creates empty styles, never values. |
| Performance | **20,000 rows in 117.06 ms ≈ 170,853 rows/second**; rollback 90.95 ms. An earlier run of the same script measured 136.77 ms / 146,231 rows per second. |

The migration is a single `updateMany` over documents missing the field, so cost scales with the
number of un-migrated rows and not with the size of the collection. At this rate, one million
rows is roughly **6 seconds**.

### 6.1 Safe production deployment order

1. **Take a backup** and confirm it restores. The migration is additive, but `down()` is
   destructive by design (it deletes every style).
2. **Deploy the migration runner first, the application second.** `node server/migrations/run.js up`
   with `MONGODB_URI` set. The new application code tolerates a missing `formatting` field
   (every reader falls back to `{}`), so running the migration before or after the deploy is
   safe — but running it first means the first request after deploy already sees uniform rows.
3. **Verify**: `countDocuments({ formatting: { $exists: false } })` should be `0`.
4. **Deploy the application.**
5. **Rollback of the application** needs no database change: the previous version ignores the
   extra field. Only roll back the migration if the field itself is the problem, and only after
   accepting that every style is lost.
6. `server/package.json` has no `migrate` script, so invoke the runner directly:
   `node server/migrations/run.js up`.

---

## 7. Real MongoDB and Playwright

- **MongoDB**: pinned `mongo:7.0` service container in three jobs (server, baseline, mongo
  integration). The server job verifies the container answers before running anything, so a dead
  database fails loudly instead of producing 418 connection errors.
- **Playwright**: real Chromium, real API on `:5000`, real client on `:5173`, real seeded account.
  The API is now polled on `/api/health` before the browser starts, because `wait-on tcp:…`
  returns as soon as the socket listens, which is before the API serves.
  `EXPECTED_E2E_TESTS` is asserted exactly, so a run that silently collects nothing fails.

Four tests, all passing:

1. filters, sorts, saves a view, restores it after reload, and exports;
2. enters a formula, recalculates a dependent cell, and persists both across reload;
3. switches ribbon tabs without disturbing the worksheet;
4. formats cells (bold, font colour, fill), asserts the computed CSS, asserts the stored value is
   unchanged, undoes and redoes, reloads and re-asserts, then resets with Default.

---

## 8. Diff review

Reviewed the complete `origin/main...HEAD` diff.

| Check | Result |
| --- | --- |
| `.env` files | **None** added, modified or read. |
| Real credentials | **None.** The only secrets in the diff are the pre-existing CI placeholder `JWT_SECRET: ci-only-secret-not-a-real-credential-0000000000` and the pre-existing E2E test password `E2eTestPassword!234`, both already on `main`. No connection string, token or key appears. |
| Temporary diagnostics | **None.** No `console.log` in changed source, no `it.only`/`describe.only`, no debug or scratch files. |
| Excessive permissions | **None.** `contents: read` + `checks: write` on the server job (the minimum for publishing to its own check run); `contents: write` on the e2e job, which is what pushes the captured screenshots back to the branch. Triggers are `push` and `pull_request` — no `pull_request_target`. |
| Accidental changes | **None.** Every changed file is in scope: the ribbon/formatting source and tests, the migration and its verifier, the CI workflow, and the two docs. The only other doc difference is `docs/phase2.2-acceptance-report.md`, whose Phase 3.1 commit records PR #6 as merged — a status update, not a content change. |
| Skipped tests | **None** in CI (`skipped: 0` in every run). The `{ skip: !URI }` guards are inert when `MONGODB_TEST_URI` is set, which it always is in CI. |

---

## 9. Remaining risks

1. **`dataset.test.js` and `user.test.js` are still only exercised through the aggregate run.**
   They now load and pass, but nothing isolates them the way the formatting suites are isolated.
   A regression there would be reported inside the aggregate number. Low risk, since the
   aggregate is now a hard gate.
2. **The migration verifier runs in CI only.** It is not part of the deploy path, so a production
   database with a shape CI does not cover (for example a collection with an index that conflicts
   with `$set` on a dotted path) would not be caught. Mitigation: the operation is a single
   `updateMany` over documents missing the field, with no schema change.
3. **`docs/phase3.1-screenshots/` still carries the Phase 3.1 name.** The screenshots published
   by the e2e job land there, including `formatting.png`. Renaming the directory would orphan the
   Phase 3.1 captures, so it was left alone; the report refers to the file by path.
4. **The branch name deviates** from the requested `feature/vozgrid-phase-3-2-font-formatting`
   (§ preamble). This is a platform constraint, not a choice.
5. **Formatting supports font and fill only.** Alignment, borders, number formats, merges and
   conditional formatting are not implemented and are not claimed, in the UI or the export.

None of these blocks the merge; each is either cosmetic, out of scope, or covered by the gates
that now exist.

---

## 10. Reproducing this

```bash
# aggregate server suite, exactly as CI runs it
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/vozinsight_server_tests \
JWT_SECRET=ci-only-secret-not-a-real-credential-0000000000 \
MONGODB_URI=mongodb://127.0.0.1:27017/vozinsight_unused \
npm run test --workspace @vozinsight/server

# formatting suites only
cd server && node --test --test-concurrency=1 \
  test/cellFormat.test.js test/sheetFormatting.test.js \
  test/exportFormatting.test.js test/mongoFormatting.test.js

# migration verification (needs a real mongod)
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/vozinsight_server_tests \
  node server/scripts/verify-migration.mjs

# client
npm run test --workspace client

# performance
node docs/perf/formatting-benchmark.mjs
```

The development sandbox cannot run MongoDB (`fastdl.mongodb.org` is unreachable and there is no
local `mongod`), which is why every count in this report comes from CI rather than from a local
run.

---

## 11. Commits in this pass

| Commit | Subject |
| --- | --- |
| `4401156` | test(server): fix the four aggregate failures and make the server job a gate |
| `420b035` | docs: publish Phase 3.1 ribbon screenshots *(bot)* |
| `502a4e1` | test(e2e): stop counting aborted navigations as failed requests |
| `3874a1c` | docs: publish Phase 3.1 ribbon screenshots *(bot)* |
| `48c2ae6` | ci: let each test step fail its own job |
| `59cfa44` | test(client): cover undo and redo of a formatting change |
| `041929a` | docs: Phase 3.2 production-readiness report |

## 12. `.env` confirmation

**No `.env` file was read, opened, printed, modified or committed at any point in this pass.**
The only credentials used were inline environment variables for local runs (`JWT_SECRET` for the
auth-dependent suites), never sourced from a file and never echoed into a commit, a log or this
report.

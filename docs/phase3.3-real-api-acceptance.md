# Phase 3.3 — real-API browser acceptance

Closes the last gap in the Phase 3.3 evidence: a Playwright suite that drives the
real frontend against the real API and the real MongoDB, on a worksheet of its
own, and proves a border write end to end — request, response, rendered pixels,
reloaded page, and the document the database returned.

PR: [#8](https://github.com/DharankumarB/vozinsight/pull/8) · branch
`arena/403fd204-vozinsight` · head `c4634b0`

---

## 1. New tests

Both live in `client/e2e/realApi.spec.js` and run in the same Playwright project
as the existing suite, against the same servers:

| # | Test | Location |
|---|------|----------|
| 1 | `draws outside borders with a custom colour on a range, persists them, and clears them` | `client/e2e/realApi.spec.js:240` |
| 2 | `rejects malformed border properties at the real HTTP controller` | `client/e2e/realApi.spec.js:470` |

Test 1 walks the required flow in order:

1. authenticates through the real login form with the test-only E2E account;
2. seeds its own dataset and opens its worksheet;
3. selects a 3×3 range with the grid's own shift-click;
4. applies **Outside Borders**, then **Dashed**, then **Thick**, then a **custom
   colour** (`#1f8a4c`) typed into the ribbon's native colour input — not a
   palette preset;
5. asserts the actual `PATCH …/sheets/:id/formatting` request body *and* the
   HTTP response for each of the four writes;
6. asserts the rendered border on computed CSS (width, style and colour, all
   four edges, eight cells);
7. reloads and asserts the same computed styles again;
8. fetches `GET /datasets/:id/rows` from the real API and asserts the stored
   `formatting[column].borders` values, including that the interior cell carries
   nothing;
9. clears the borders, reloads, and asserts they stay cleared in both the DOM
   and the document;
10. deletes the dataset through `DELETE /datasets/:id` and asserts the
    subsequent `GET` returns 404.

Test 2 sends six malformed border payloads straight to the HTTP controller and
asserts each is rejected with 400, then asserts the row still carries no
formatting — a rejected write must not leave a partial style behind.

## 2. Exact counts

| Gate | Result | Baseline on `main` |
|---|---|---|
| **Playwright (Chromium, real API + real MongoDB)** | **7 passed** (37.5 s) — 2 new + 5 existing | 4 passed |
| Server aggregate suite (real MongoDB 7.0) | **459 / 459 pass**, 0 fail | 418 / 418 |
| Phase 3.2/3.3 formatting suites (dedicated CI step) | **84 / 84 pass** — `cellFormat` 34, `sheetFormatting` 25, `exportFormatting` 8, `mongoFormatting` 17 | 44 / 44 |
| Client (Vitest) | **17 files / 193 tests pass** | 160 |
| Client production build | succeeded | — |
| Migration verification | 20,000 rows, `dataUnchanged: true`, `dataDigest 738c3b0703cb6737`, up 127.55 ms, rollback 99.14 ms, re-apply 116.42 ms | unchanged |

`EXPECTED_E2E_TESTS` in the workflow is now `7`; the guard fails the job if the
suite runs a different number of tests, so the count cannot drift silently.

## 3. Evidence that nothing relevant was mocked

`client/e2e/realApi.spec.js` contains **no** `page.route`, no `route.fulfill`,
no `page.routeFromHAR`, no request interception and no stubbed client module.
Every byte the browser sends goes to `http://localhost:5000/api`, which is the
real Express server started by the CI job against the `mongo:7.0` service
container.

Three things in the suite touch MongoDB directly, and each is setup or
teardown, never a substitute for an API call:

* `server/scripts/seed-realapi-fixture.mjs seed` creates the throwaway dataset
  and prints its ids. It writes only a dataset, one sheet and twelve rows.
* `… purge <datasetId>` removes it, and runs in `afterEach` so a test that fails
  halfway still cleans up.
* The test itself deletes the dataset through `DELETE /api/datasets/:id` and
  proves it is gone with a `GET` that returns 404.

Everything the test *asserts* comes from HTTP: the request body read off the
response's own request, the response body, `GET /datasets/:id/rows`, and the
rendered computed style.

The existing `worksheet.spec.js` was already unmocked; its `observe` and `login`
helpers moved to `client/e2e/helpers/ui.js` so both suites authenticate and
judge browser problems the same way. Its five tests are unchanged in behaviour
and still pass.

## 4. MongoDB persistence verification

Persistence is checked at three independent layers, so a pass cannot come from
one layer papering over another:

1. **Rendered.** After `page.reload()` the grid re-reads the worksheet from the
   API, and all eight bordered cells still compute `3px / dashed /
   rgb(31, 138, 76)` on their outer edges.
2. **Document.** `GET /api/datasets/:id/rows?limit=50&sheetId=…` returns, for
   each of the eight cells, exactly
   `{ style: 'dashed', width: 3, color: '#1f8a4c' }` on the expected sides, and
   `{}` for the interior cell. The stored `rowData` values are asserted
   untouched, because formatting is presentation.
3. **After clearing.** The document is re-read *before* the DOM is judged: all
   nine cells return `{}`. Then the DOM is asserted, then the page is reloaded
   and both are asserted again.

The CI log also carries a per-cell dump of the inline `style` attribute and all
four computed edges, taken after applying and after clearing. It is the evidence
that the clear really happened rather than the assertion being wrong — see
`DIAG after-colour …` / `DIAG after-clear …` in the check-run summary:

```
DIAG after-colour r0c0 inline=height: 28px; border-top: 3px dashed rgb(31, 138, 76); border-left: 3px dashed rgb(31, 138, 76);
DIAG after-colour r1c1 inline=height: 28px;                      <- interior cell: no border at all
DIAG after-clear  r0c2 inline=height: 28px;                      <- cleared: no border declaration left
```

## 5. CI runs

| Run | Commit | Result |
|---|---|---|
| [52154439278](https://github.com/DharankumarB/vozinsight/actions/runs/52154439278) | `c4634b0` | **success — all four jobs** |
| [52153406760](https://github.com/DharankumarB/vozinsight/actions/runs/52153406760) | `e1a1d20` | E2E green (`7 passed`); client job red on a pre-existing race, since fixed |
| [52152347908](https://github.com/DharankumarB/vozinsight/actions/runs/52152347908) | `f0fbbab` | E2E red — cleared-edge assertion contradicted the grid's own separator |
| [52150971733](https://github.com/DharankumarB/vozinsight/actions/runs/52150971733) | `2e687f5` | E2E red — fixture script emitted an undefined variable |
| [52150254094](https://github.com/DharankumarB/vozinsight/actions/runs/52150254094) | `fe7f2c8` | E2E red — first run of the new suite |

Each failure above was diagnosed from the check run, not guessed at, and fixed
at root cause. The five defects found along the way are recorded in §7.

## 6. CI status reporting

**Why the PR shows UNSTABLE.** Not the docs publish, and not CI. Two Vercel
projects post commit statuses on every push, and two of the three report
`failure` with a build-rate-limit link:

```
combined: failure  total: 3
  Vercel – vozinsight-frontend | failure | https://vercel.com/dharankumarb?upgradeToPro=build-rate-limit
  Vercel – vozinsight          | failure | https://vercel.com/dharankumarb?upgradeToPro=build-rate-limit
  Vercel – vozinsight-backend  | success | https://vercel.com/dharankumarb/vozinsight-backend/3JN34Z…
```

That is a third-party GitHub App hitting its own account limit. Nothing in this
repository controls it, and it cannot be fixed from a workflow. All four CI jobs
report `SUCCESS` twice over (once per triggering event).

**The docs publish was a real defect, separately.** The CI bot pushed
`docs: publish … [skip ci]` commits onto the branch. A commit that skips CI
carries **zero** check runs — verified: commit `14de2db` has `total_count: 0` —
so whenever that commit became the PR head, the pull request showed no
verification for its own head commit. The step is removed. Screenshots stay a
workflow artifact, and `docs/phase3.1-screenshots/` keeps the copies committed
with the acceptance report.

**Permissions tightened, not widened.** With no branch push left, the e2e job
drops `contents: write` for `contents: read`. `checks: write` stays, and only
for writing failure details onto the job's own check run.

**Two reporting bugs fixed in the same pass:**

* On a `pull_request` event `GITHUB_SHA` is the *merge* commit, which carries no
  check runs, so both publishers queried an empty list and exited 0. They now
  use the event's head sha.
* Both publishers matched check runs by job id, which is not `github.job`, so
  they fell back to "the newest run with this name" — the *other* event's run.
  Each check run's `html_url` carries the id of the run that created it, so the
  lookup now matches that run id together with the job name. Verified against
  the live API: each of the two runs now publishes to its own check run.

A skip is now reported as a workflow notice rather than silence, so a publisher
that cannot find its check run is visible instead of invisible.

## 7. Defects found and fixed during this work

| Defect | Root cause | Fix |
|---|---|---|
| Both new tests failed before reaching the browser | the fixture script renamed its purge counter to `removed` but still emitted `purged` | emit the right name; print the stack on failure |
| Cleared borders appeared to survive | **the grid's own 1px separator** on `.sheet-cell`'s right and bottom edges. The received value was `1px` — the separator, not the border. `top`/`left` have no separator, which is why the existing suite never noticed | assert `0px` on top/left, the separator's colour and style on right/bottom, and no border declaration in the inline style |
| Check-run details never appeared | the filter was passed to `gh api --jq`, which takes exactly one argument, so `--arg` made gh reject the command (`accepts 1 arg(s), received 4`); both lookups returned empty and the step exited 0 | pipe the filter to the real `jq` |
| Details published to the wrong run | job id ≠ `github.job`; the fallback picked the other event's run | match on the run id carried in `html_url`, plus the job name |
| Client job failed once on CI | `findByRole('grid')` resolves before the rows arrive, and the test read them synchronously | the first read waits with `findByText` |

## 8. Remaining limitations

* **The fixture is seeded directly into MongoDB, not through the upload API.**
  The suite proves the formatting path end to end, but it does not exercise
  `POST /datasets` (CSV parsing, profiling). That path has its own server and
  integration coverage; it is simply not what this suite is for.
* **A cleared edge on `right`/`bottom` cannot be asserted by width**, because
  the grid separator is 1px there. The assertion uses the separator's colour and
  style plus the absence of an inline border declaration. This is a property of
  the grid, not of the feature.
* **The login rate limit is 10 per 15 minutes per IP.** The browser suite now
  performs 7 logins, so there are 3 of headroom. Adding more than three
  browser tests that each log in will start returning 429. Sharing one session
  across the suite via `storageState` would remove the coupling; it was left
  alone because it would mean rewriting the five existing tests.
* **`page.request` shares the browser context's cookies**, so the API assertions
  run as the same session the UI uses. That is deliberate — it proves the
  session the user has can read back what it wrote — but it is not an
  independent client.
* **Test 2 sends malformed payloads with `page.request`, not through the UI.**
  The UI never constructs a malformed border, so driving it would prove
  nothing; the point is the controller's boundary.
* **Job logs are not downloadable from this environment** (`gh run view --log`,
  the job-logs endpoint and `gh run download` all fail with `EOF`, because the
  log URL points at a host that is not reachable here). Diagnosis relies on the
  workflow annotations and the check-run summaries, which is why both were
  improved rather than worked around.
* **Vercel statuses keep the PR `UNSTABLE`.** Outside this repository's control.

## 9. Merge recommendation

**PR #8 is ready to merge on the evidence, and I have not merged it.**

* All four required CI jobs pass on the head commit `c4634b0`, twice over.
* `mergeable: MERGEABLE`; `mergeStateStatus: UNSTABLE` is caused solely by the
  two Vercel commit statuses described in §6, not by any check this repository
  runs.
* The branch head is an ordinary commit with full CI; no `[skip ci]` commit is
  created any more.
* Phase 3.4 has not been started.

The one thing a reviewer should look at before merging is §8's login-rate-limit
note, since it is the only place where this suite could become a maintenance
trap rather than a guard.

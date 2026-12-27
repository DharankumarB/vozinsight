# Phase 3.2 — Font & Text Formatting: acceptance report

**Status:** implemented, tested against a real MongoDB and a real Chromium, and open for review.
**Date:** 2026-12-27 (UTC)

| | |
| --- | --- |
| Pull request | [DharankumarB/vozinsight#7](https://github.com/DharankumarB/vozinsight/pull/7) — **open, not merged** |
| Feature branch | `arena/403fd204-vozinsight` |
| Base | `main` @ `8689d3a` |
| Head commit | `bcf463b` |
| CI (push) | [run 52122150893](https://github.com/DharankumarB/vozinsight/actions/runs/52122150893) — **success** |
| CI (pull request) | [run 52122156391](https://github.com/DharankumarB/vozinsight/actions/runs/52122156391) — **success** |

> **Branch-name deviation.** The brief asked for `feature/vozgrid-phase-3-2-font-formatting`.
> This session is pinned to `arena/403fd204-vozinsight` by the agent platform and cannot create
> or rename branches, so the work landed on the pinned branch. The PR already existed for
> Phase 3.1 on this branch and is deliberately left unmerged.

---

## 1. What was built

Cell formatting for VozGrid: font family, font size, bold, italic, underline, strikethrough,
font colour and cell fill, plus a **Default** reset. It applies to one cell or to a selected
range, survives reload, and participates in undo/redo and copy/paste.

### 1.1 The rule everything follows

Formatting is **presentation, not data**. It is stored beside `rowData` and `formulas` on the
row document, keyed by column name:

```js
datasetrows: {
  _id: ObjectId,
  datasetId: ObjectId,
  sheetId: ObjectId | null,
  rowIndex: 3,
  rowData:   { City: 'Mumbai', Premium: 3000 },   // imported value — never touched
  formulas:  { Premium: '=1000*3' },              // formula definition — never touched
  formatting: { City: { italic: true },           // presentation — added by this phase
                Premium: { bold: true, fillColor: '#123456' } }
}
```

Two consequences follow directly, and both are enforced rather than assumed:

1. **A style can never overwrite a value or a formula.** They are different fields.
2. **A style follows its cell through reordering.** Sorting, filtering and pagination change
   only *which* rows are returned; the style travels with the row's `_id` and the column name,
   both of which are stable. No positional bookkeeping exists that could detach a style from
   the cell it belongs to.

### 1.2 Server

| File | Responsibility |
| --- | --- |
| `server/src/services/cellFormat.js` *(new)* | The single source of truth for what a style may contain: a closed vocabulary (`fontFamily`, `fontSize`, `bold`, `italic`, `underline`, `strike`, `fontColor`, `fillColor`), per-property validation, and XLSX mapping. |
| `server/src/services/sheet.service.js` | `updateSheetFormatting` — the write path. |
| `server/src/controllers/sheet.controller.js` | `formattingSchema` — request validation (`.strict()`, 1…2000 updates, `style` is a record of string/number/boolean/null). |
| `server/src/routes/dataset.routes.js` | `PATCH /api/datasets/:datasetId/sheets/:sheetId/formatting`. |
| `server/src/models/DatasetRow.js` | `formatting` as a `Mixed` map beside `rowData` and `formulas`. |
| `server/src/services/datasetQuery.service.js` | `formatting` added to the row projection and to `toRowPayload`. |
| `server/src/services/exportWriters.js` | `styleToXlsx` applied to the XLSX writer; the CSV writer is untouched. |
| `server/migrations/002_datasetrow_formatting.js` *(new)* | Additive backfill, idempotent, reversible. |

Write path properties:

- **One document write per touched row**, never one per cell and never a whole-dataset
  rewrite. Formatting 2000 cells across 200 rows is 200 writes.
- **Each changed cell is its own field path** (`$set: { 'formatting.City': … }`,
  `$unset: { 'formatting.Premium': '' }`). Two concurrent requests formatting different cells
  of the same row therefore both survive. Writing the whole per-row map would let the later
  write silently discard the earlier one — that is a data-loss bug, so the code avoids it.
- **No data invalidation.** A style change is not a data change: neither `dataVersion` nor
  `profileStale` moves, so formatting cannot invalidate the formula cache or the profile.
- **Ownership and dataset scope are enforced server-side** by `getSheet`, and the row query
  repeats the dataset and worksheet scope, so a caller cannot pass another user's row ids.
- **Invalid cells are reported, not swallowed.** A mixed batch applies the valid cells and
  returns a per-cell `details[]` describing each rejection; a batch with nothing valid is a 400.

Response: `{ updated, cells, rejected, rows }` — `updated` is documents written, `cells` is
cells changed, so a range reports both numbers honestly.

### 1.3 Client

| File | Responsibility |
| --- | --- |
| `client/src/components/spreadsheet/cellStyle.js` *(new)* | Style merge/serialise/patch helpers, the palette, the range patch builder, the selection matrix, and the paste formatting builder. |
| `client/src/components/spreadsheet/ribbon/RibbonColorPicker.jsx` *(new)* | Font-colour and fill pickers, keyboard accessible. |
| `client/src/components/spreadsheet/ribbon/ribbonConfig.js` | Font group commands, their enabled state, and their selected state. |
| `client/src/components/spreadsheet/ribbon/RibbonCommand.jsx` | Delegates `kind === 'color'` to the picker. |
| `client/src/components/spreadsheet/SpreadsheetGrid.jsx` | Renders stored styles inline, handles Ctrl/Cmd+B/I/U, and carries styles through the internal clipboard. |
| `client/src/pages/Spreadsheet.jsx` | Applies formatting, records the exact inverse patch in history, and wires the ribbon commands. |
| `client/src/services/spreadsheetApi.js` | `updateSheetFormatting`. |
| `client/src/styles.css` | The selected-cell ring, the colour pickers, and the ribbon controls. |

Behaviour:

- **Range semantics.** A bold toggle turns the property *off* only when every selected cell
  already has it, which is how a spreadsheet toggle behaves for a selection.
- **Colour changes merge.** Choosing a fill does not clear bold or a font size.
- **Copy/paste carries formatting only when the clipboard holds this app's copy.** Text
  pasted from outside stays values-only, and the destination style is *replaced* rather than
  blended, so pasting onto a cell with its own fill clears that fill.
- **Undo/redo** records `{ kind: 'formatting', updates, inverse }` where `inverse` is a full
  patch that restores each cell's previous style exactly, including clearing properties.
- **Shortcuts** Ctrl/Cmd+B, +I, +U toggle formatting. A plain `b` is not treated as a
  shortcut, and clipboard shortcuts keep working.
- **`styleToCss` is memoised by style identity**, so a large sheet does not re-allocate the
  same inline style objects on every render.

### 1.4 Export

- **XLSX** keeps font family, size, bold, italic, underline, strikethrough, font colour and
  fill. Stored styles are re-sanitised on read, so a malformed value can never reach an
  exported workbook.
- **CSV** stays values-only: no style vocabulary, no colour strings, nothing but data.
- **Deliberately not claimed:** alignment, borders, number formats, merged cells, conditional
  formatting and row/column-level styles are not supported, in the UI or in the export. The
  XLSX writer emits only `font` and `fill`.

---

## 2. Database schema and migration

### 2.1 Schema

`datasetrows` gains one field:

```
formatting : Mixed        // { <columnName>: { <styleKey>: <value> } }, default {}
```

No index is added. Formatting is always read through the row's own `_id` or through the
existing row query, so an index would buy nothing and cost write amplification.

### 2.2 Migration

`server/migrations/002_datasetrow_formatting.js` is additive:

- **up** — sets `formatting: {}` on every row that does not have the field. Idempotent, so it
  can be re-run; it never rewrites `rowData` or `formulas`.
- **down** — removes the `formatting` field.

The runner discovers `^\d{3}_.*\.js$` and takes `up`|`down`:

```bash
node server/migrations/run.js up      # or: down
```

Note that `server/package.json` has no `migrate` script, so the runner is invoked directly
with `MONGODB_URI` set. **Back up the database before running it in production.**

---

## 3. Tests executed

Every count below is the exact number the runner reported, not an estimate.

### 3.1 Server — formatting suites, real MongoDB 7.0

Run as a dedicated CI step (`Run the Phase 3.2 formatting suites`) that fails the job if any
test fails:

| Suite | Tests | Result |
| --- | --- | --- |
| `server/test/cellFormat.test.js` | 18 | pass |
| `server/test/sheetFormatting.test.js` | 13 | pass |
| `server/test/exportFormatting.test.js` | 4 | pass |
| `server/test/mongoFormatting.test.js` | 9 | pass |
| **Total** | **44** | **44 pass / 0 fail** |

What the 44 cover:

- **Per property:** every supported property accepted; colours lowercased so a stored value is
  always canonical; `false`/`null` means removal, not a stored value; an empty style clears a
  cell; unknown properties rejected; disallowed font families rejected; out-of-range,
  fractional and non-numeric sizes rejected; malformed colours rejected; non-boolean toggles
  and non-object styles rejected.
- **Single cell and range:** one cell formatted; a range collapsed to one document per row;
  a patch merged into an existing style; a property removed; the whole style deleted when the
  last property is cleared.
- **Data integrity:** `rowData` and `formulas` are byte-identical after formatting — asserted
  both against the fake model and against real MongoDB.
- **Validation and permissions:** unknown column rejected (400); foreign row rejected (404);
  invalid values rejected with per-cell `details[]`; valid cells applied while rejected ones
  are reported; another owner's worksheet refused (404) and left untouched; a row belonging to
  another dataset rejected; **no `Dataset.updateOne` call** (no `dataVersion`/profile bump);
  only caller-owned rows returned; empty and >2000-cell batches rejected.
- **Real MongoDB:** persistence across separate reads; a style stays on the right row after a
  sort, through a filter and across pages; owner isolation; foreign-dataset rejection;
  invalid values not written; **concurrent formatting of two cells in the same row both
  persisting**.
- **Export:** XLSX applies font and fill to the right cells and the unformatted row inherits
  nothing; formula results keep their formatting; CSV contains values only with no style
  vocabulary; an unreadable stored style is dropped rather than written.

### 3.2 Server — aggregate run, real MongoDB 7.0

`node --test --test-concurrency=1` over the whole server suite:

```
# tests 418
# pass 414
# fail 4
# skipped 0
```

**All four failures predate this phase** and are in files this branch does not touch
(`server/test/dataset.test.js`, `server/test/mongoIntegration.test.js`). They are listed in
§6 with evidence.

The 51 tests that could not run in the development sandbox (auth, dataset, rate limit, user)
were run separately: **51 tests, 50 pass, 1 fail** — the one failure is the same pre-existing
export-format test.

### 3.3 Client — unit and component tests

```
Test Files  17 passed (17)
     Tests  159 passed (159)
```

29 of those tests are new in this phase:

- `client/src/components/spreadsheet/cellStyle.test.js` — **20** assertions on the pure style
  helpers: closed vocabulary, CSS mapping (including `underline line-through`), immutable
  merge, `false`/`null` removal, unknown-property rejection, `replaceStylePatch`,
  `RESET_STYLE_PATCH`, `buildFormattingUpdates` for a single cell and a range, `allCellsHave`,
  `selectionStyle`, `selectionStyleMatrix`, and the paste builder (replace semantics, clearing
  an unformatted source, empty source).
- `SpreadsheetGrid.test.jsx`, `SpreadsheetGrid formatting` block — **6** tests: stored
  formatting renders as inline styles without touching the value; an unformatted cell has no
  style attribute; Ctrl/Cmd+B/I/U shortcuts work; a plain `b` is ignored; a paste carries
  formatting and replaces the destination style; a paste from outside the app carries values
  only.
- `Spreadsheet.test.jsx`, `formatting` block — **3** tests: a bold toggle reaches the API and
  records undo history; a colour picker sends a merge patch that does not clear bold or size;
  a rejected write is reported rather than claimed as success.

### 3.4 Client — production build

`npm run build --workspace client` succeeds: `Spreadsheet` chunk 82.90 kB (25.27 kB gzip).

### 3.5 Playwright — real Chromium, real API, real MongoDB

`EXPECTED_E2E_TESTS` was raised from 3 to 4 and the CI guard asserts that exact count, so a
run that silently collects nothing fails the job. All four tests passed:

1. filters, sorts, saves a view, restores it after reload, and exports;
2. enters a formula, recalculates a dependent cell, and persists both across reload;
3. switches ribbon tabs without disturbing the worksheet;
4. **formats cells, survives a reload, and undoes the change** *(new in this phase)*.

Test 4 drives the real interface and asserts the rendered style, not an internal flag:

- select a cell, click **Bold**, assert `font-weight: 700` and `aria-pressed="true"`;
- pick **Gold** from the font-colour picker, assert the computed colour;
- pick **Deep violet** from the fill picker, assert the computed background;
- assert the stored value is unchanged by every step;
- **Undo** clears the fill but keeps bold and the font colour; **Redo** restores the fill;
- **reload** the page and assert bold, fill and font colour are all still rendered;
- click **Default** and assert bold and fill are both cleared.

---

## 4. Screenshots

Captured by the Playwright job and published onto the branch
(`docs/phase3.1-screenshots/`), because artifact downloads are not reachable from the
development environment.

| Before (Phase 3.1 ribbon, no formatting) | After (Phase 3.2 formatting) |
| --- | --- |
| `docs/phase3.1-screenshots/home.png` | `docs/phase3.1-screenshots/formatting.png` |

Supporting captures from the same run: `tablet-home.png` (820 px) and `mobile-view.png`
(390 px) show the ribbon collapsing without the worksheet becoming unusable.

---

## 5. Performance on large datasets

`docs/perf/formatting-benchmark.mjs` measures the client work formatting adds to a worksheet
of **5,000 rows × 12 columns = 60,000 cells, 5,455 of them formatted** (one cell in eleven,
which is what an imported sheet looks like). 20 iterations per measurement, warm JIT.

| Measurement | Time |
| --- | --- |
| `styleToCss` over all 60,000 cells — warm cache (a later render) | **1.07 ms** |
| `styleToCss` over all 60,000 cells — cold cache (fresh data) | **10.4 ms** |
| `buildFormattingUpdates` for a 2,004-cell range | **0.001 ms** |
| `selectionStyleMatrix` for a 2,004-cell range | **0.004 ms** |
| `parseCellStyle` — server validation of a 2,000-cell batch | **0.83 ms** |

Interpretation: rendering 60,000 cells costs about a millisecond of formatting work per
render once styles are cached, and about ten milliseconds on the first render after data
arrives. Building and validating a maximum-size batch is sub-millisecond. Formatting a range
costs one document write per touched row, not per cell.

Reproduce with `node docs/perf/formatting-benchmark.mjs` (`ROWS` and `ITERATIONS` are
configurable).

---

## 6. Known limitations and pre-existing failures

### 6.1 Limitations of this phase

- **Not supported:** alignment, borders, number formats, merged cells, conditional
  formatting, row/column-level styles, and a format painter. The ribbon shows unbuilt commands
  as natively disabled with a reason rather than simulating them.
- **XLSX compatibility is partial by design.** Only `font` and `fill` are written. The
  workbook opens in Excel, but it is not a claim of full Excel formatting fidelity, and the UI
  does not make one.
- **CSV never carries formatting.** That is a deliberate contract, not a gap.
- **The colour palette is deliberately small** (12 swatches plus a custom picker) to keep the
  compact ribbon uncluttered.
- **The maximum batch is 2,000 cells per request**, matching the existing cell-edit limit.
- **The migration must be run before deploying** the new build, and the database should be
  backed up first.

### 6.2 Pre-existing failures in the aggregate server run

The aggregate server run reports 4 failures. **None is caused by this phase**, and none is in
a file this branch modifies:

| Test | File | Why it fails |
| --- | --- | --- |
| `validates export format and hides missing or malformed dataset ids` | `server/test/dataset.test.js:966` | The test expects `400` for `?format=xlsx` against a non-existent dataset, but `xlsx` is a valid format, so the handler correctly continues to the ownership check and returns `404`. A test/code mismatch that predates this branch. |
| `deleting a dataset removes its saved views and leaves other users untouched` | `server/test/mongoIntegration.test.js:141` | `2 !== 1`: an earlier test in the same file leaves a saved view for the second owner, so the count is two. Test isolation inside that file. |
| `repeated deletion of the same dataset is safe and idempotent` | `server/test/mongoIntegration.test.js:156` | `Sheet not found.` — the previous test deleted that dataset and its worksheets, so this test cannot run against them. |
| `a saved Top N view stores no stale threshold when written to MongoDB` | `server/test/mongoIntegration.test.js:163` | Same cause: it creates a view for a dataset the previous test deleted. |

Evidence that these are not regressions:

- `git diff origin/main...HEAD` touches no line of either test file or of the code they
  exercise (`dataset.service.js`, `filterView.service.js`, `export.controller.js`).
- The second and third failures are self-evidently order-dependent: the first of the three
  deletes the dataset that the next two require.
- The aggregate server job has been non-fatal (`continue-on-error`) throughout, and its exit
  status was masked by piping through `tee`, so these failures were never surfaced. This phase
  made the counts readable (see §7) and now publishes them, which is why they are visible.

They are reported rather than fixed, because fixing them means changing unrelated test suites
that this brief explicitly excludes.

---

## 7. CI changes made by this phase

The server job could not report its own results, which made "did the tests pass?" unanswerable
from the API. Three small fixes:

1. `server/test/helpers/mongoTestServer.js` did not export `stopMongo`, although three suites
   import it. Those suites failed at module load, before a single test ran. Added the export.
2. The step that publishes detail looked up its own check run by name. A push to a branch with
   an open PR produces **two** check runs with that name, so the lookup returned two ids and
   the PATCH failed. It now takes exactly one.
3. The repository's default token is read-only for checks, so the PATCH returned `403`. The
   server job now declares `permissions: { contents: read, checks: write }` — scoped to the one
   job that needs it.

The job now publishes its exact counts, the failing-test list with locations and reasons, and
the formatting suites' own output onto its check run, and a dedicated step fails the job if any
formatting suite fails.

4. The browser job waited on `tcp:127.0.0.1:5000`, which returns as soon as the socket is
   listening — before the API is serving. One run of the same commit failed with
   `requestfailed: GET http://localhost:5000/api/health` while the parallel run passed, so the
   gate was racing the server. It now polls `/api/health` until it answers and prints the API
   log if it never does.

> **A note on the run history.** An earlier run of `baee557` failed only in the browser job for
> the readiness race described above; the same commit passed in parallel. That is why the
> final two runs, at `bcf463b`, are the ones cited here.

---

## 8. Security and data-integrity review

| Concern | How it is handled |
| --- | --- |
| **Ownership** | Every request goes through `getSheet({ ownerId, datasetId, sheetId })`, which 404s for a worksheet the caller does not own. The row query repeats the dataset and worksheet scope, so a caller cannot pass another user's row ids even with a valid worksheet. |
| **Dataset isolation** | A row belonging to another dataset is rejected with `Row not found in this sheet.` and nothing is written. Asserted against real MongoDB. |
| **Input validation** | `.strict()` schema rejects unknown keys; 1…2000 updates; `rowId` ≤50, `column` ≤200; `style` values restricted to string/number/boolean/null. The style vocabulary itself is closed and validated per property, so an unknown property cannot be smuggled into the document. |
| **No data loss** | Formatting lives in its own field. `rowData` and `formulas` are asserted byte-identical after every write. Concurrent writes to different cells of the same row are field-path isolated, so neither is lost. |
| **No silent partial success** | A batch that is partly invalid applies the valid cells and returns a per-cell `details[]` describing every rejection; a batch with nothing valid is a 400. The client reports the server's message and rolls back its optimistic update rather than claiming success. |
| **Stored-value hygiene** | Stored styles are re-sanitised on read and before export, so a value written by an older client or a hand-edited document cannot produce an invalid workbook or an unsafe CSS value. Colours are canonicalised to lowercase hex. |
| **XSS / CSS injection** | Styles are mapped through a closed allow-list to specific CSS properties with validated values; a stored `fontFamily` that is not in the list yields no CSS at all. Raw user strings never reach `style`. |
| **No data invalidation** | Formatting does not bump `dataVersion` or `profileStale`, so it cannot trigger a recalculation or invalidate a cached profile. |
| **Rate limiting / transport** | The endpoint sits behind the existing authentication and dataset routes; no new unauthenticated surface is introduced. |

---

## 9. `.env` confirmation

**No `.env` file was read, opened, printed, modified or committed at any point in this phase.**
The only credentials used were inline environment variables for local test runs
(`JWT_SECRET` for the auth-dependent suites), never sourced from a file, and never echoed into
a commit, a log or this report. No connection string, token or secret appears in the diff.

---

## 10. Commits and CI

### 10.1 Commits on this branch (oldest first, this phase only)

| Commit | Subject |
| --- | --- |
| `20a3651` | feat(vozgrid): font and text formatting with per-row storage (Phase 3.2) |
| `995e6e6` | docs: publish Phase 3.1 ribbon screenshots *(bot, includes `formatting.png`)* |
| `ddb0822` | ci: publish server test counts to the check run |
| `170b25a` | ci: grant the server job checks:write so its counts can be published |
| `b01e403` | ci: publish the failing-test list with the server counts |
| `c4cc95e` | ci: include the location and reason of each failing test |
| `dde3197` | test(server): fix the real-MongoDB formatting suite and gate it in CI |
| `b8ddb5e` | ci: fold the formatting suite output into the published server summary |
| `baee557` | ci: run the formatting suites from the server workspace |
| `ae57d07` | docs: Phase 3.2 acceptance report |
| `bcf463b` | ci: wait for the API health route before running the browser tests |

### 10.2 CI runs

| Run | Event | Commit | Result |
| --- | --- | --- | --- |
| [52122150893](https://github.com/DharankumarB/vozinsight/actions/runs/52122150893) | push | `bcf463b` | **success** — all four jobs |
| [52122156391](https://github.com/DharankumarB/vozinsight/actions/runs/52122156391) | pull_request | `bcf463b` | **success** |

Jobs at `bcf463b`: Server tests (real MongoDB) ✔ · Client tests + build ✔ ·
MongoDB integration (index + concurrency + deletion) ✔ · Browser E2E (Playwright) ✔.

The commit after `bcf463b` is docs-only and is pushed with `[skip ci]`, so `bcf463b` is the
last commit whose behaviour CI actually exercised.

---

## 11. Files changed

**Added (this phase)**

```
server/src/services/cellFormat.js
server/migrations/002_datasetrow_formatting.js
server/test/cellFormat.test.js
server/test/sheetFormatting.test.js
server/test/exportFormatting.test.js
server/test/mongoFormatting.test.js
client/src/components/spreadsheet/cellStyle.js
client/src/components/spreadsheet/cellStyle.test.js
client/src/components/spreadsheet/ribbon/RibbonColorPicker.jsx
docs/perf/formatting-benchmark.mjs
docs/phase3.2-acceptance-report.md
```

**Modified (this phase)**

```
server/src/models/DatasetRow.js
server/src/services/sheet.service.js
server/src/controllers/sheet.controller.js
server/src/routes/dataset.routes.js
server/src/services/datasetQuery.service.js
server/src/services/exportWriters.js
server/test/helpers/fakeModels.js
server/test/helpers/mongoTestServer.js
client/src/pages/Spreadsheet.jsx
client/src/pages/Spreadsheet.test.jsx
client/src/components/spreadsheet/SpreadsheetGrid.jsx
client/src/components/spreadsheet/SpreadsheetGrid.test.jsx
client/src/components/spreadsheet/ribbon/ribbonConfig.js
client/src/components/spreadsheet/ribbon/ribbonConfig.test.js
client/src/components/spreadsheet/ribbon/ribbonIcons.js
client/src/components/spreadsheet/ribbon/RibbonCommand.jsx
client/src/components/spreadsheet/ribbon/SpreadsheetRibbon.test.jsx
client/src/services/spreadsheetApi.js
client/src/styles.css
client/e2e/worksheet.spec.js
.github/workflows/ci.yml
```

The remainder of the branch diff against `main` is Phase 3.1 (the ribbon), which is still
unmerged in PR #7.

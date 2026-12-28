# Phase 3.3 — Borders & Cell Appearance: acceptance report

**Status:** implemented, tested against a real MongoDB and a real Chromium, and open for review. **Not merged.**
**Date:** 2026-12-27 (UTC)

| | |
| --- | --- |
| Pull request | [DharankumarB/vozinsight#8](https://github.com/DharankumarB/vozinsight/pull/8) — **open, not merged** |
| Feature branch | `arena/403fd204-vozinsight` |
| Base | `main` @ `579ab00` (the Phase 3.2 merge) |
| Feature commit | `7c76ff6` |
| Head commit | `84e05ee` |
| CI (push, head) | [run 52145274916](https://github.com/DharankumarB/vozinsight/actions/runs/52145274916) — **success**, all four jobs |

> **Branch-name deviation.** The brief asked for `feature/vozgrid-phase-3-3-borders`.
> This session is pinned to `arena/403fd204-vozinsight` by the agent platform and cannot
> create or rename branches, so the work landed on the pinned branch. Phase 3.3 sits on top
> of Phase 3.2 on that branch; the PR is deliberately left unmerged.

---

## 1. What was built

Cell borders — all, outside, inside, top, bottom, left, right and none — with a colour
picker, three weights and three line styles, plus a wider fill palette, fill presets, a
clear-borders command and a reset-cell-formatting command.

Everything applies to a single cell or to a selected range, survives reload, participates in
undo/redo and copy/paste, and exports to XLSX.

### 1.1 Where borders live

Borders are **presentation**, stored inside the existing per-cell formatting object, one
entry per edge:

```js
datasetrows: {
  _id: ObjectId,
  rowData:   { City: 'Mumbai', Premium: 3000 },   // imported value — never touched
  formulas:  { Premium: '=1000*3' },              // formula definition — never touched
  formatting: {
    City: {
      bold: true,                                  // Phase 3.2 properties, unchanged
      fillColor: '#efe4ff',
      borders: {                                   // Phase 3.3, one entry per edge
        top:    { style: 'solid',  color: '#1f6feb', width: 1 },
        bottom: { style: 'dotted', color: '#e8b64c', width: 3 },
        left:   { style: 'dashed', color: '#3ddc97', width: 2 },
        right:  { style: 'solid',  color: '#ff7a7a', width: 1 },
      },
    },
  },
}
```

**No migration was needed and none was added.** `formatting` is a Mongoose `Mixed` field, so
the nested `borders` object is stored exactly as written. The existing
`002_datasetrow_formatting.js` migration is untouched and still passes its verification
(§3.4).

### 1.2 The vocabulary, defined once per side of the contract

| Constant | Values |
| --- | --- |
| `BORDER_SIDES` | `top`, `bottom`, `left`, `right` |
| `BORDER_STYLES` | `solid`, `dashed`, `dotted` |
| `BORDER_WIDTHS` | `1`, `2`, `3` (thin, medium, thick) |

`server/src/services/cellFormat.js` owns the authoritative list. `client/.../cellStyle.js`
declares the same three lists and a test asserts they are equal, so the two cannot drift.

### 1.3 Merge semantics

A patch is merged **side by side**, never as a whole map:

- `{ borders: { top: { color } } }` changes one property of one edge and leaves the other
  three edges and the other two properties of that edge alone.
- `{ borders: { top: null } }` removes one edge only.
- `{ borders: null }` removes every edge.
- An edge map that becomes empty is dropped, so a cell with no formatting at all carries no
  `formatting` entry.

`applyStylePatch` (server) and `mergeStyle`/`mergeBorders` (client) implement the same rule,
so an optimistic update in the browser matches what is stored.

### 1.4 Commands

| Ribbon command | Effect on a range |
| --- | --- |
| All Borders | every edge of every cell |
| Outside Borders | only the outer rectangle of the range |
| Inside Borders | only the edges between two cells of the range |
| Top / Bottom / Left / Right Border | that edge of the range's outer rectangle |
| No Borders | removes every edge |
| Border Colour | colour of the edges the cells already carry |
| Border Style | line style of the edges the cells already carry |
| Border Weight | thickness of the edges the cells already carry |
| Clear Borders | removes every edge, leaving every other property |
| Fill Presets | six presets, including "No Fill" |
| Clear Formatting | removes every property, borders included |
| Reset Borders | removes every edge, leaving every other property |

"Clear Borders" and "Reset Borders" are the same operation reached from two groups; both are
listed so the behaviour is unambiguous.

### 1.5 XLSX export mapping

| Stored | ExcelJS |
| --- | --- |
| `solid` × 1 / 2 / 3 | `thin` / `medium` / `thick` |
| `dashed` × 1 / 2 / 3 | `dashed` / `mediumDashed` / `dashed` |
| `dotted` × 1 / 2 / 3 | `dotted` / `dotted` / `dotted` |

Colour is written as `{ argb: 'FF' + hex }`. CSV stays values-only: a bordered cell exports
its value and nothing else (§3.3).

---

## 2. Files changed

### Server

| File | What changed |
| --- | --- |
| `server/src/services/cellFormat.js` | Border vocabulary, `parseBorderSide`, `cloneStyle`, `deletePath`, `sanitizeStoredBorderSide`, `sanitizeStoredBorders`, `styleToXlsxBorder`, `XLSX_BORDER_STYLES`. `parseCellStyle`/`applyStylePatch`/`sanitizeStoredStyle` now handle borders side by side. |
| `server/src/controllers/sheet.controller.js` | `formattingSchema` now admits the nested `borders` object (see §7.1 — this was the defect that broke the browser suite). |
| `server/src/services/exportWriters.js` | Writes `mapped.border` onto the cell, alongside font and fill. |
| `server/src/models/DatasetRow.js` | Comment documenting the nested border shape. No schema change. |

### Client

| File | What changed |
| --- | --- |
| `client/src/components/spreadsheet/cellStyle.js` | Border vocabulary, `mergeBorders`, `buildBorderUpdates`, `borderSidesForCell`, `allCellsHaveBorder`, `selectionBorders`, `previewBorder`, `BORDER_COMMANDS`, `BORDER_THICKNESS`, `BORDER_STYLES_UI`. `styleToCss` draws the four edges. `replaceStylePatch` expands borders into an explicit entry per side. Fill palette widened from 12 to 29 swatches; new `BORDER_PALETTE` and `FILL_PRESETS`. |
| `client/src/components/spreadsheet/ribbon/ribbonConfig.js` | New **Borders** group and new **Appearance** group (replacing the placeholder **Styles** group); border-colour command carries `palette: 'border'`. |
| `client/src/components/spreadsheet/ribbon/RibbonColorPicker.jsx` | Picks its palette from the command, so the border picker uses the darker border ramp. |
| `client/src/components/spreadsheet/ribbon/RibbonDropdown.jsx` | Renders a swatch and marks the currently selected option. |
| `client/src/components/spreadsheet/ribbon/ribbonIcons.js` | Nine border icons registered (`border-all`, `border-outside`, `border-inside`, `border-top/bottom/left/right`, `border-clear`). |
| `client/src/pages/Spreadsheet.jsx` | `applyBorderCommand`, `setBorderProperty`, `selectionBorders`, `borderPreview`, and the ribbon handlers for every new command. |
| `client/src/styles.css` | Dropdown swatch and selected-option styles. |

### Tests and docs

| File | What changed |
| --- | --- |
| `server/test/cellFormat.test.js` | +16 tests (borders describe block, and the existing tests extended for the new key). |
| `server/test/sheetFormatting.test.js` | +12 tests (four border write tests and eight request-schema tests). |
| `server/test/exportFormatting.test.js` | +4 tests (XLSX borders, border + fill, unsupported style dropped, CSV stays clean). |
| `server/test/mongoFormatting.test.js` | +8 tests against real MongoDB. |
| `server/test/performance.formatting.bench.mjs` | New harness (§5). Not a test file; not run by CI. |
| `client/src/components/spreadsheet/cellStyle.test.js` | +28 tests. |
| `client/src/components/spreadsheet/ribbon/ribbonConfig.test.js` | +5 tests. |
| `client/src/components/spreadsheet/ribbon/SpreadsheetRibbon.test.jsx` | Group list updated for Borders/Appearance. |
| `client/e2e/worksheet.spec.js` | +1 real-Chromium test (the fifth); both tests now locate cells by the row header the grid renders. |
| `docs/excel-parity.md` | Two documented limits (§6). |
| `.github/workflows/ci.yml` | §8. |

---

## 3. Tests executed

All numbers below are from CI run [52145274916](https://github.com/DharankumarB/vozinsight/actions/runs/52145274916)
on head `84e05ee`, which is **success on all four jobs**.

### 3.1 Aggregate server suite — real MongoDB 7.0

```
# tests 459   # pass 459   # fail 0   # cancelled 0   # skipped 0   # todo 0
```

The Phase 3.2 baseline on `main` @ `579ab00` was **418/418**; this phase adds 41 tests and
keeps every previous one passing.

### 3.2 Formatting suites — real MongoDB 7.0

Reported separately by CI so a formatting regression cannot hide inside the aggregate:

```
# tests 84   # pass 84   # fail 0
```

The Phase 3.2 baseline was **44/44**; this phase adds 40.

| File | Tests | Pass |
| --- | --- | --- |
| `cellFormat.test.js` | 34 | 34 |
| `sheetFormatting.test.js` | 25 | 25 |
| `exportFormatting.test.js` | 8 | 8 |
| `mongoFormatting.test.js` | 17 | 17 |

`mongoFormatting.test.js` runs against the pinned `mongo:7.0` service. It covers: a border map
persisted beside the value and the formula; one edge merged without disturbing the other
three; one edge removed with `null` while the rest survive; the whole cell unset when its
last edge goes; a border staying on the right row after a sort; an unsupported style and an
unsupported weight both rejected without writing anything; and two edges sent in one request
both persisting.

### 3.3 Client unit and component tests

```
Test Files  17 passed (17)
     Tests  193 passed (193)
```

The Phase 3.2 baseline was 160; this phase adds 33.

The files this phase touched:

| File | Tests | Pass |
| --- | --- | --- |
| `cellStyle.test.js` | 48 | 48 |
| `ribbonConfig.test.js` | 22 | 22 |
| `SpreadsheetRibbon.test.jsx` | 29 | 29 |
| `Spreadsheet.test.jsx` | 22 | 22 |

The remaining 13 files are unchanged and contribute the other 72.

### 3.4 Migration verification (unchanged, re-run on this head)

```
rows 20,000   upMs 130.87   rowsPerSecond 152,823   dataDigest ad9fe626e0dff599
dataUnchanged true   downMs 101.21   reapplyMs 121.73
```

`formatting` is a `Mixed` field, so the nested border object needed no schema change and no
new migration. The existing migration's data digest is unchanged by this phase.

### 3.5 Real Chromium — Playwright

```
Running 5 tests using 1 worker
  5 passed (20.5s)
```

The fifth test is new. It drives the real UI: selects a 2×2 block with shift-click, applies
**All Borders**, changes the style to dashed, the weight to thick and the colour to violet,
clears the borders, applies **Outside Borders**, reloads the page, and resets the borders from
the Appearance group. Every assertion reads the rendered computed style of a real cell.

The first four tests are the Phase 3.1/3.2 acceptance tests and still pass unchanged in
behaviour; two of them were made more robust (§7.3).

### 3.6 What is *not* covered, and why

- **No local MongoDB.** This sandbox has no `mongod`, `mongosh` or cached
  `mongodb-memory-server` binary, so the real-MongoDB suites can only run in CI. Locally they
  report SKIPPED rather than pretending to have verified anything; `CI=true` makes a missing
  `MONGODB_TEST_URI` a hard failure instead.
- **No local browser run.** The Playwright suite needs the API, MongoDB and the client
  running together, which only CI provides.

---

## 4. Screenshots

The CI job captures one screenshot per ribbon tab, plus two new ones from the border test:

| File | What it shows |
| --- | --- |
| `ribbon-shots/borders-all.png` | a 2×2 block with all four edges drawn on every cell |
| `ribbon-shots/borders-styled.png` | the same block with dashed, thick, violet edges |

They are uploaded as the `vozgrid-ribbon-screenshots` artifact and published to the branch by
the existing step. The full-page screenshots of the other six tabs are unchanged from
Phase 3.2.

---

## 5. Performance on large datasets

`node server/test/performance.formatting.bench.mjs` (Node 22.22.3, linux x64). These numbers
are from the sandbox, not from a production host, and they measure the JavaScript work only —
no MongoDB I/O, because no MongoDB server is available here.

### 5.1 Border patch merge — `applyStylePatch`

| Operation | Throughput | Per op |
| --- | --- | --- |
| merge one edge into a bordered style | 779,507 ops/s | 1.28 µs |
| merge one flat property (baseline) | 950,426 ops/s | 1.05 µs |
| clear every edge (four `null` sides) | 337,463 ops/s | 2.96 µs |

A border merge costs about 1.2× a flat merge, which is the price of one extra level of
copying.

### 5.2 Border → ExcelJS mapping — `styleToXlsx`

| Operation | Throughput | Per op |
| --- | --- | --- |
| map a fully bordered style | 232,683 ops/s | 4.30 µs |
| map a style with no borders (baseline) | 632,080 ops/s | 1.58 µs |

This path sanitises the stored value before mapping it, so it is the most expensive per-cell
step. It was 8.20 µs/op before the stored-edge validator was rewritten to skip the
throw/catch machinery, and the rewrite is what brought it to 4.30 µs/op.

### 5.3 Real XLSX export

| Dataset | Cells | Time | Throughput |
| --- | --- | --- | --- |
| 1,000 rows, bordered | 6,000 | 178.9 ms | 33,547 cells/s |
| 5,000 rows, bordered | 30,000 | 411.5 ms | 72,901 cells/s |
| 20,000 rows, bordered | 120,000 | 1,359.5 ms | 88,270 cells/s |
| 5,000 rows, unformatted | 30,000 | 174.4 ms | 172,016 cells/s |
| 20,000 rows, unformatted | 120,000 | 655.2 ms | 183,157 cells/s |

A 20,000-row worksheet whose cells carry borders exports in about 1.36 s — roughly twice the
unformatted cost, and linear in cell count. Every other row of the benchmark dataset carries a
border on every column, so this is a worst case rather than a typical one.

---

## 6. Known limitations

1. **Thick dashed and thick dotted collapse to the medium weight in XLSX.** The spreadsheet
   format has no separate thick dashed or thick dotted style. The screen renders the weight
   the user chose; the exported file shows the medium weight. Documented in
   `docs/excel-parity.md`.
2. **Diagonal borders are not part of this phase.** Four edges only.
3. **Two concurrent requests that border different edges of the same cell overwrite each
   other.** The write is one field per changed cell, so the last writer wins for that cell.
   This is the same behaviour Phase 3.2 has for two concurrent writes to different properties
   of the same cell, and it was deliberately kept rather than replaced with a per-edge write:
   the per-edge write was implemented first and broke undo in the real browser (§7.2).
   Concurrent writes to *different cells* of the same row are unaffected and are covered by a
   real-MongoDB test.
4. **The palette is curated, not exhaustive.** 29 fill swatches and 12 border swatches, plus a
   native colour input for anything else. Excel offers a full spectrum picker.
5. **No border preview on hover.** The ribbon shows the active cell's border in the style,
   weight and colour controls, but there is no live preview of a command before it is applied.
6. **The Appearance group replaced the placeholder Styles group.** The two planned commands
   (Conditional Formatting, Cell Styles) moved with it and are still disabled with a reason.

---

## 7. Defects found and fixed during this phase

These are recorded because each one is a gap in the test suite as much as a bug in the code.

### 7.1 The request schema rejected every border patch

`formattingSchema` in `sheet.controller.js` validated `style` as a flat record of
string/number/boolean/null. A nested `borders` object failed Zod validation and the request
was rejected with a 400 and the message *"Please check the worksheet details."* — before the
service ever saw it.

The service-level tests never caught this because they call `updateSheetFormatting` directly,
bypassing the controller. Only the real browser saw it: "All Borders" drew nothing, and undo
of a fill failed because the inverse patch an undo sends also carries
`borders: {top: null, ...}`.

**Fixed** by admitting the nested object in the schema, and **covered** by eight new tests
that import `formattingSchema` and assert the exact shapes the client produces — a border
patch on each side, the All Borders patch, removing one side, removing every side, and the
inverse patch an undo sends — plus the shapes that must still be rejected.

### 7.2 The per-edge write broke undo

The first implementation wrote each border edge at its own dotted path so that two concurrent
requests could border different edges of the same cell without overwriting each other. In the
real browser this broke undo: undoing a fill left the fill in place.

**Reverted** to one field per changed cell, which is the Phase 3.2 behaviour the browser suite
already proves. The concurrency benefit is recorded as a known limitation (§6.3) rather than
claimed.

### 7.3 The browser tests could assert against the wrong cell

Both worksheet tests located a cell by taking the number out of the formula bar and searching
for a row header with that number. The border test additionally hard-coded rows 1 and 2.

Both now read the row number off the row they actually clicked. No assertion was weakened: the
undo, redo, reload and reset checks are unchanged, so a genuine formatting regression still
fails.

### 7.4 Two assertion mistakes in the new border test

- **Weight asserted on the inline declaration.** The grid writes four longhand border
  declarations; the CSSOM serialises them back into `border-width`/`border-style`/`border-color`
  when all four sides match, so matching `border-top: …` never matched. Now asserted on the
  computed style, which is what is drawn.
- **Presence asserted by `border-top-style`.** The stylesheet reset gives every cell
  `border-style: solid` with a width of 0, so "style is solid" is true whether or not a border
  was drawn, and "style is none" can never be true. Every "is there a border here" check now
  reads the border **width**: 1px when a command drew one, 0px when it removed it. The Border
  Style step still asserts `border-top-style: dashed`, which the reset cannot fake.

---

## 8. CI changes made by this phase

| Change | Why |
| --- | --- |
| `checks: write` on the e2e job | Without it the job cannot write failure details onto its check run, and job logs and artifacts are not downloadable from every environment. |
| New step: publish browser failure details to the check run | The failing spec, its assertion message and the tail of the Playwright log are written onto the "Browser E2E" check run, where they can be read from the API. This is what made §7.1 diagnosable at all. |
| `EXPECTED_E2E_TESTS` moved to the e2e job's `env` | It was set only on the "Run Playwright" step, so the step that asserts the suite actually ran read the fallback of 4 and failed with "Expected 4 passing browser tests, got 5" while all five passed. |
| `EXPECTED_E2E_TESTS` 4 → 5 | One browser test was added. |
| Formatting gate renamed | The step still runs the same four suites; the comment now says Phase 3.3 and notes that it includes the Phase 3.2 coverage. |

---

## 9. Security and data-integrity review

- **Validation happens twice, and the two layers agree.** The controller's Zod schema
  guarantees the envelope; `parseCellStyle` owns the meaning of every property and rejects
  an unknown side, an unsupported style, an out-of-range width, a malformed colour and an
  unknown property inside a side. `sanitizeStoredStyle` re-validates anything read back from
  the database, so a hand-edited or older document can never put an unusable value into an
  XLSX file.
- **No silent loss of existing formatting.** Every test that changes a border asserts the
  properties it must not touch. `applyStylePatch` deep-copies the stored style before merging,
  so a request can never mutate the object the caller still holds.
- **Formatting can never overwrite data.** `rowData` and `formulas` are separate fields and
  are untouched by every formatting path. The real-MongoDB suite asserts this byte-for-byte.
- **Ownership is unchanged.** Formatting writes are scoped by owner, dataset and worksheet
  exactly as before; the Phase 3.2 rejection tests still pass.
- **Export integrity.** XLSX writes only the supported border styles; an unsupported stored
  style is dropped rather than written. CSV exports values only, and a test asserts that no
  style vocabulary appears anywhere in the file.
- **No secrets, no `.env`.** No `.env` file was read, modified or exposed. The only
  credentials in the repository are the CI test-only values already present before this phase.

---

## 10. Commits

| Commit | What |
| --- | --- |
| `7c76ff6` | feat: borders and appearance controls (the phase) |
| `9629a01` | fix: real-MongoDB and browser suites green after the first CI run |
| `a99c0b9` | fix: remaining real-MongoDB assertions; surface browser failures |
| `e5adb51` | fix: revert the per-edge write (§7.2) |
| `08ed60b` | test: locate cells by the row header the grid renders (§7.3) |
| `883ff64` | test: temporary diagnostic dump (removed in `13a39e4`) |
| `4dee973` | ci: publish browser diagnostics to the check run |
| `d935bb7` | ci: `checks: write` on the browser job |
| `13a39e4` | fix: the request schema accepts a border patch (§7.1) |
| `1fc2f1a` | test: assert border weight and colour on the computed style (§7.4) |
| `4e32778` | test: assert borders by width, not by style (§7.4) |
| `84e05ee` | ci: the browser test-count guard sees its expected count |

CI history on this branch: runs `52134797393`, `52135912151`, `52136682920`, `52139157198`,
`52140664576`, `52141405467`, `52142021205`, `52142540170`, `52143825212`, `52144383732`,
`52144837474`, `52145274916`. The last is green on all four jobs; each earlier failure is
explained in §7.

---

## 11. Recommendation

**Merge after review.** Every acceptance criterion in the brief is implemented and covered:

- borders on all four edges plus all/outside/inside/none, colour, three weights, three styles
- a wider fill palette, custom colours, presets, clear-borders and reset-formatting
- formatting metadata extended in place, keyed by stable row id and column name
- validation on both client and server, with the two layers tested against each other
- sorting, filtering, pagination, copy/paste, reload, formula recalculation, XLSX and CSV
  export, and Phase 3.2 compatibility all still green
- 459 server tests, 84 formatting tests, 193 client tests and 5 real-Chromium tests passing,
  plus a migration verification over 20,000 rows with an unchanged data digest

The three things a reviewer should weigh before merging:

1. **The branch name is not the one the brief asked for** (§ preamble). This is a platform
   constraint, not a choice.
2. **The per-edge concurrent write is a known limitation**, not a delivered feature (§6.3).
3. **Thick dashed and thick dotted lose their thickness in XLSX** (§6.1), because the format
   has no such style.

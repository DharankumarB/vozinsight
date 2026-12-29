# Phase 3.4 — Alignment, Text Wrapping & Cell Merging

**VozGrid / VozInsight — VozLook Studios**

| | |
|---|---|
| PR | [#9](https://github.com/DharankumarB/vozinsight/pull/9) |
| Branch | `arena/403fd204-vozinsight` |
| Base | `main` at `8232f14` (tree byte-identical at branch point) |
| CI run | [52365241617](https://github.com/DharankumarB/vozinsight/actions/runs/52365241617) — 4/4 jobs green |
| Vercel | `vozinsight-frontend` success, `vozinsight-backend` success |

> **Branch note.** The brief asked for `feature/vozgrid-phase-3-4-alignment-merging`. This session is pinned to its own branch and cannot create or push another, so the work is on `arena/403fd204-vozinsight`. The tree started byte-identical to `main`, so PR #9 is exactly the Phase 3.4 delta and nothing else.

---

## 1. Files changed

**Server**

| File | Change |
|---|---|
| `src/services/cellFormat.js` | `horizontalAlign`, `verticalAlign`, `wrap`, `indent` added to `STYLE_KEYS`, validated in `parseCellStyle`, mapped by `styleToXlsxAlignment` |
| `src/services/cellMerge.js` | **new** — merge geometry: validation, overlap by column *position*, covered cells, affected cells, lookup |
| `src/services/sheet.service.js` | `updateSheetMerges` — full-list replacement, 409 with the exact affected cells |
| `src/services/exportWriters.js` | alignment in XLSX, merges, column widths, row heights; `columnLetter` |
| `src/services/export.service.js` | passes `meta.sheetLayout` |
| `src/models/DatasetSheet.js` | `mergedRanges` subdocument array |
| `src/controllers/sheet.controller.js` | `mergesSchema` (strict), `updateDatasetSheetMerges` |
| `src/routes/dataset.routes.js` | `PUT /:datasetId/sheets/:sheetId/merges` |

**Client**

| File | Change |
|---|---|
| `src/components/spreadsheet/cellMerge.js` | **new** — mirror of the server geometry for the grid |
| `src/components/spreadsheet/autoFit.js` | **new** — row-height and column-width fitting |
| `src/components/spreadsheet/cellStyle.js` | new style keys, alignment/wrap/indent → CSS, `canOverflow`, `indentSteps` |
| `src/components/spreadsheet/SpreadsheetGrid.jsx` | merged-cell rendering, window clamping, overflow gating |
| `src/pages/Spreadsheet.jsx` | merge/alignment/auto-fit handlers, confirmation dialog |
| `src/services/spreadsheetApi.js` | `updateSheetMerges` |
| `src/components/spreadsheet/ribbon/ribbonConfig.js` | alignment commands enabled; indent, merge, auto-fit added |
| `src/styles.css` | merged cell and confirmation-dialog styling |

**Tests & CI**

`server/test/cellMerge.test.js` (new), `server/test/cellFormat.test.js`, `server/test/exportWriters.test.js`, `client/src/components/spreadsheet/cellMerge.test.js` (new), `client/src/components/spreadsheet/autoFit.test.js` (new), `client/src/components/spreadsheet/cellStyle.test.js`, `client/src/components/spreadsheet/ribbon/*`, `client/e2e/alignmentMerge.spec.js` (new), `.github/workflows/ci.yml`.

---

## 2. Architecture and schema

### Presentation is stored beside data, never inside it

```
DatasetRow
  rowData      { City: "Mumbai", ... }      ← imported values, untouched
  formulas     { Premium: "=B1*C1" }        ← expressions, untouched
  formatting   { Premium: { bold, borders, horizontalAlign, wrap, indent } }
DatasetSheet
  mergedRanges [ { startRow, endRow, startColumn, endColumn } ]
  columnWidths, rowHeights, hiddenRows, hiddenColumns
```

A style can never overwrite a value, and a value can never be mistaken for a style. Changing formatting never invalidates the formula cache or the profile, because no data changed.

### Merge addressing

A rectangle is addressed by the row's **immutable `rowIndex`** and by **column name** — the same two identifiers `rowHeights`, `hiddenRows`, `hiddenColumns` and `formatting` already use.

This is the decision that makes sorting, filtering and pagination correct: those operations only change *which rows are returned and in what order*, never which row a `rowIndex` belongs to. A merge therefore follows its rows instead of being left behind on a position.

A merge is stored on the **worksheet**, not on a row, because it spans several rows — storing it on one of them would move it with that row's data while the others stayed behind.

### Merge semantics: hide, never delete

| Operation | What happens to covered cells |
|---|---|
| Merge | Values and formulas **kept**; hidden by the rectangle |
| Unmerge | Every covered cell drawn again, exactly as it was |
| Undo / redo | Only the merge list changes; no value was ever touched |

The first attempt to merge a rectangle that covers populated cells is refused with **409** and the exact cells listed in `details.affected`. The editor shows them in a confirmation dialog and only then writes with `confirm: true`.

This deliberately differs from Excel, which deletes the covered cells' contents. It is the safer behaviour, and it is documented rather than hidden.

---

## 3. Features implemented

**Horizontal alignment** — left, centre, right, justify. Single cells and ranges.

**Vertical alignment** — top, middle, bottom. Independent of the horizontal axis, so a cell can be centred across and pinned to the bottom of a tall row at once.

**Wrapping** — three modes:
- `wrap` — text breaks onto more lines and the row grows;
- `clip` — cut at the cell edge (the default);
- `overflow` — spills right, **but only into an empty neighbour**. Where the neighbour holds a value *or a formula*, the cell falls back to clipping. A value can never paint over someone else's data.

**Indentation** — increase/decrease, 0–10 steps. Implemented as padding rather than `text-indent`, so every wrapped line moves, not just the first.

**Merging** — merge, merge & centre, merge across rows, unmerge. Overlapping rectangles are rejected. The grid draws one rectangle per merge (`rowSpan`/`colSpan`), always addressed by its anchor, and shortens the span when the anchor is scrolled out of the rendered window so a merge never leaves a hole.

**Dimensions** — manual row height and column width (already persisted, now also honoured in the export), plus auto-fit for both, computed from the text the grid will actually wrap. Sensible clamps: rows 28–200 px, columns 40–600 px.

**Export** — XLSX keeps alignment, wrapping, indentation, merges, column widths and row heights. CSV stays values-only.

**UI** — the established VozGrid ribbon: the Alignment group's commands are enabled, with indent, merge variants and auto-fit added. Same dark violet foundation, purple accents and restrained gold highlights as the rest of the ribbon; dropdowns and the confirmation dialog are keyboard-reachable and labelled.

---

## 4. Test results

### CI — run [52365241617](https://github.com/DharankumarB/vozinsight/actions/runs/52365241617)

| Job | Result |
|---|---|
| Server tests (real MongoDB 7.0) | **pass** |
| MongoDB integration (index + concurrency + deletion) | **pass** |
| Client tests + build | **pass** |
| Browser E2E (Playwright, real Chromium) | **pass** — 9 tests |
| Vercel `vozinsight-frontend` | **success** |
| Vercel `vozinsight-backend` | **success** |

### Exact counts

| Suite | Tests | Where |
|---|---|---|
| Server — merge geometry | **16** | `server/test/cellMerge.test.js` (new) |
| Server — formatting incl. 12 new alignment tests | **46** | `server/test/cellFormat.test.js` |
| Server — export incl. 4 new | **7** | `server/test/exportWriters.test.js` |
| Server — whole suite | **491** | all files |
| Client — merge geometry | **12** | `cellMerge.test.js` (new) |
| Client — auto-fit | **9** | `autoFit.test.js` (new) |
| Client — formatting incl. 7 new alignment tests | **54** | `cellStyle.test.js` |
| Client — ribbon | **3 new** | `SpreadsheetRibbon.test.jsx` |
| Client — whole suite | **222** | all files, 19 files |
| Browser — real API, real MongoDB | **2 new / 9 total** | `client/e2e/alignmentMerge.spec.js` |

`EXPECTED_E2E_TESTS` raised from 7 to 9, and CI enforces it.

### What the browser tests actually prove

Both drive the real frontend against the real API with **nothing intercepted, stubbed or fulfilled by Playwright**, and each assertion is made three ways: on the rendered computed style, on the bytes the browser sent, and on the document MongoDB returned through `GET /datasets/:id/rows`.

**Test 1 — alignment, wrapping and indentation.**
A 3×2 range is centred, vertically middled, wrapped and indented. Each step asserts the PATCH payload, the computed CSS, and then **reloads the page** and asserts the same values again — proving persistence through MongoDB, not client state.

**Test 2 — merging.**
1. A 2×2 range covering three populated cells is merged. The first attempt returns **409** with the three cells listed.
2. The confirmation dialog names each cell and states that nothing is deleted.
3. Confirming writes the merge; the response reports the rectangle and the affected cells.
4. The grid draws **one** rectangle with `rowspan=2`/`colspan=2` showing the anchor's value.
5. **Every covered value is still in MongoDB**, compared field by field against what was read before the merge.
6. The page reloads and the merge is still there.
7. Unmerging restores the rectangle to four cells and **every hidden value is drawn again**.
8. Malformed merges — an unknown column, overlapping rectangles, a rogue property — are rejected with **400** at the real HTTP controller, and a rejected write stores nothing.

### Data-integrity verification

| Check | Result |
|---|---|
| Values under a merge survive the merge | ✅ read back from MongoDB, field by field |
| Formulas under a merge survive the merge | ✅ `formulas` compared before and after |
| Values reappear on unmerge | ✅ rendered again in the grid |
| A rejected merge writes nothing | ✅ `mergedRanges` still `[]` |
| Rejected alignment writes nothing | ✅ stored formatting still `{}` |
| `rowData` never touched by formatting | ✅ formatting lives in a sibling field |
| No `.env` read, written or exposed | ✅ no environment file touched |

---

## 5. Performance

The merge and alignment work is O(cells) over the cells a rectangle actually covers, and the grid builds one lookup per render.

- **Merge lookup** — built once per render from `sheet.mergedRanges`; a worksheet is capped at 500 ranges.
- **Rendering** — a merged rectangle removes cells from the DOM rather than adding them, so merging a range makes the grid cheaper to draw, not more expensive.
- **Export** — with no merges the streaming path is unchanged. With merges, rows are held back by the tallest merge's height, capped at 100 rows, so a merge cannot turn a streaming export into a full in-memory one.
- **Writes** — a merge is one worksheet document write; alignment is one row-document write per affected row, batched, exactly as borders are.

---

## 6. Known limitations

Documented rather than hidden. This is **not** full Excel compatibility.

1. **XLSX merged rectangles show only the top-left value**, exactly as Excel does. The values a merge hides remain in the database and return on unmerge; the file is a snapshot of what the merge displays. ExcelJS's streaming writer blanks the covered cells when it writes a merge, and preserving them would require hand-writing the merge XML.
2. **ExcelJS has no `clip` or `overflow` concept**, so both are written as unwrapped. The grid's clipping is a VozGrid behaviour, not an Excel one.
3. **Merges taller than 100 rows are not written to XLSX.** The cap bounds how many rows the streaming writer must hold open.
4. **A merge whose rows are filtered out of an export is skipped** rather than written in the wrong place.
5. **Auto-fit is an estimate** from character counts, not a glyph measurement. It is guaranteed tall enough for the text the grid will wrap, not pixel-exact.
6. **A merge follows its rows through sorting.** If a sort separates the rows a multi-row merge spans, the rectangle is drawn across the rows it now covers. This is the consequence of anchoring on stable row identity rather than on screen position, and it is the behaviour that keeps a merge attached to the data it belongs to.
7. **Editing a merged cell whose anchor is scrolled out of the rendered window** edits the anchor's value; the rectangle is drawn from the first visible row.

---

## 7. Security review

- **Input validation** — every new property is validated server-side against a closed vocabulary. An unknown alignment, wrap mode, column name or merge property is rejected with 400; an out-of-range indent or row index is rejected rather than clamped silently.
- **Strict schemas** — `mergesSchema` is `.strict()`, so an unrecognised key is refused. `parseMergeRange` independently rejects unknown properties, so the service is safe even if a future caller bypasses the controller.
- **Ownership** — `updateSheetMerges` resolves the sheet through `getSheet`, which requires `{ _id, datasetId, ownerId }`. A user cannot merge, read or write another user's worksheet.
- **Origin** — the route carries `requireAllowedOrigin`, like every other write route.
- **Limits** — 500 merged ranges per worksheet; row indices bounded by the sheet's `rowCount`; columns must exist in the sheet.
- **Stored values** — `sanitizeStoredRanges` drops a stored range that no longer validates instead of rendering it, so a hand-edited document cannot produce a malformed rectangle.
- **No secrets** — no `.env` file was read, written or exposed; no credential appears in any log, test or document.

---

## 8. Merge recommendation

**Recommend merging after review.** CI is green on all four jobs, the two new browser tests pass against real MongoDB and real Chromium, and the data-preservation guarantees are asserted rather than assumed.

No automatic merge has been performed.

# VozGrid Phase 3.1 — Ribbon Architecture & Navigation

**Acceptance report** · branch `arena/403fd204-vozinsight` · status: **implemented, verified in CI, PR open (not merged)**

This phase delivers the foundational Excel-style ribbon: seven tabs, each backed by its
own group configuration, integrated into the real VozGrid worksheet. It deliberately does
**not** implement the formatting, print, review or zoom features — those commands render
disabled with a stated reason rather than faking behaviour.

---

## 1. Existing architecture inspected

Inspection happened before any code was written. The relevant findings:

| Area | What already existed | Consequence for the ribbon |
| --- | --- | --- |
| Worksheet page | `client/src/pages/Spreadsheet.jsx` (~813 lines) owned dataset/sheet loading, selection, filters, sort, saved views, formula refresh and undo/redo. | The ribbon was wired into this page; no state was duplicated. |
| Grid | `client/src/components/spreadsheet/SpreadsheetGrid.jsx` rendered the virtualised table, the in-grid toolbar, the formula bar, the column filter menu and the pagination footer. | Extended with `forwardRef` + an imperative API instead of a second control surface. |
| Toolbar controls | `ExportMenu.jsx`, `FilterBar.jsx`, `ColumnFilterMenu.jsx` already provided export, the filter bar and the per-column operator/sort dialog. | The Data tab reuses these; it does not reimplement filtering or sorting. |
| Styling | `client/src/styles.css` with CSS custom properties and existing 1100/900/640 px breakpoints. | The ribbon block follows the same conventions. |
| Query layer | `server/src/services/datasetQuery.service.js` (`queryDatasetRowsPage`, `getWorksheetFormulaValues`). | Ribbon commands call the existing endpoints; no new query behaviour. |
| Formula engine | `server/src/services/formulaEngine.js` with 93 supported functions. | The Formulas tab only inserts `=NAME(` into the existing formula bar. |
| Existing ribbon | **None.** No ribbon, tab strip or command-group abstraction existed. | Nothing was duplicated or removed. |

No existing functionality was removed or rewritten.

## 2. Components created or modified

**Created — ribbon architecture** (`client/src/components/spreadsheet/ribbon/`)

| File | Responsibility |
| --- | --- |
| `ribbonTabs.js` | The seven tab definitions and lookup helpers. Data, not markup. |
| `ribbonConfig.js` | Every tab's command groups: `RIBBON_GROUPS`, `EMPTY_RIBBON_CONTEXT`, and the `command` / `planned` / `dropdown` / `plannedDropdown` builders plus `resolveDisabled`, `resolveDisabledReason`, `resolveSelected`, `groupsForTab`. Pure data — no React, no side effects. |
| `ribbonIcons.js` | Icon registry (93 names) so config refers to icons by name. |
| `formulaFunctions.js` | Curated function library, categories and most-used list, each name asserted against the server's `SUPPORTED_FUNCTIONS`. |
| `RibbonContext.jsx` | Context object carrying worksheet state into the ribbon. |
| `SpreadsheetRibbon.jsx` | Top-level ribbon: tab strip + active panel. |
| `RibbonTabs.jsx` | Tab strip with roving tabindex (Arrow Left/Right, Home, End). |
| `RibbonTabContent.jsx` | Renders the groups of the active tab. |
| `RibbonGroup.jsx` | One command group with its label. |
| `RibbonCommand.jsx` | One command: button, radio or dropdown trigger, with disabled state and reason. |
| `RibbonDropdown.jsx` | Accessible dropdown (`role="listbox"` / `role="option"`, outside-click and Escape handling). |
| `useRibbonCommands.js` | Dispatches command ids to the page's handlers; keeps `onCommand` stable through a ref. |

**Created — tests**: `ribbonConfig.test.js` (17), `SpreadsheetRibbon.test.jsx` (25).

**Modified**

- `client/src/components/spreadsheet/SpreadsheetGrid.jsx` — `forwardRef` with an imperative API (`copy`, `cut`, `paste`, `clear`, `insertFormula`, `focus`), `showFormulaBar` / `showGridlines` toggles, `cutSelection()`, `Ctrl/Cmd+X`.
- `client/src/pages/Spreadsheet.jsx` — builds `ribbonContext`, derives `activeColumn`, holds `ribbonHandlers`, and renders `<SpreadsheetRibbon>` above the sheet tabs.
- `client/src/styles.css` — ribbon styling plus 1100 / 900 / 640 px breakpoints.
- `.github/workflows/ci.yml`, `client/e2e/worksheet.spec.js` — browser acceptance coverage and screenshot capture.

**Defects found and fixed while wiring the ribbon** (all pre-existing, all covered by new tests):

1. **No cell could be saved from the browser.** `cellsSchema` in `server/src/controllers/sheet.controller.js` was `.strict()` without `formula`, so every edit returned `400 Unrecognized key: "formula"`. The service layer had supported formulas, relative-reference shifting and the positional hints all along. The schema now accepts the real payload; `server/test/cellsSchema.test.js` (7 tests) pins it in both directions.
2. **The per-column sort indicator never rendered.** `Spreadsheet.jsx` did not pass `sort` to `SpreadsheetGrid`, so the header showed no arrow while the status bar correctly said "Sorted by City". The prop is now forwarded and a grid test asserts the arrow and its accessible label.
3. **Formulas were dropped after every recalculation.** `queryDatasetRowsPage` has two paths; the unfiltered fast path selected only `rowIndex rowData`, so `toRowPayload` defaulted `formulas` to `{}`. The browser merges fresh rows back after recalculating, so each merge wiped the stored formulas and formula cells fell back to displaying their raw text. The projection now includes `formulas`; a regression test records the projection and fails if it is missing.

## 3. Ribbon tabs implemented

Seven tabs, each with its own modular group configuration. Switching tabs changes only the
active panel — the worksheet is never reloaded, refetched or remounted.

| Tab | Groups |
| --- | --- |
| **Home** | Clipboard · Font · Alignment · Number · Styles · Editing |
| **Insert** | Tables · Charts · PivotTables · Illustrations · Links |
| **Page Layout** | Page Setup · Sheet Options · Print |
| **Formulas** | Function Library · Calculation · Formula Auditing |
| **Data** | Sort & Filter · Queries · Data Tools |
| **Review** | Notes · Protect · Changes |
| **View** | Workbook Views · Show · Freeze · Zoom |

## 4. Functional and disabled commands

**Live (wired to existing behaviour)**

| Command | Behaviour |
| --- | --- |
| Paste / Cut / Copy | Grid imperative clipboard API; Cut also clears the source cells. |
| Find / Replace / Clear | Opens the existing `FindBar`; Clear empties the selection. |
| Insert Function / Function Library / Recently Used | Inserts `=NAME(` into the existing formula bar and records the function as recently used. Never touches the formula engine. |
| Calculate Now | Re-reads the worksheet so the server recalculates dependents in place. |
| Sort Ascending / Sort Descending | Applies the existing server-side sort to the active column. |
| Filter | Opens the existing per-column `ColumnFilterMenu` for the active column. |
| Clear Filters | Clears all active conditions through the existing filter path. |
| Refresh | Re-reads the current worksheet page. |
| Normal | Restores the default worksheet view. |
| Gridlines / Formula Bar | Toggles the existing grid chrome. |
| Freeze Panes | Freezes or unfreezes the first column through the existing layout persistence. |

**Disabled, with a reason shown on hover** — no fake behaviour:

- **Home → Font / Alignment / Number / Styles**: cell formatting is out of scope for 3.1.
- **Home → Clipboard → Format Painter**: needs cell formatting.
- **Insert** (all five): tables, charts, pivot tables, images and links arrive later.
- **Page Layout** (all): margins, orientation, paper size, print area, page breaks, print gridlines, print preview. **No print functionality this phase.**
- **Formulas → Calculation Options, Trace Precedents, Trace Dependents, Show Formulas**.
- **Data → Remove Duplicates, Data Validation**.
- **Review** (all): notes, comments, protect sheet, protect workbook, show changes.
- **View → Page Layout, Page Break Preview, Zoom In / Zoom Out / Zoom to Selection**.
- **View → Freeze Panes → Freeze top row**: `frozenRows` is persisted server-side but the grid renders frozen columns only, so this option is disabled with that stated reason.

Every disabled command renders as a natively `disabled` button with an accessible name and a
`title` explaining why, and the configuration test asserts that no planned command is
accidentally enabled.

## 5. Design and responsive behaviour

- Premium dark theme on the existing black + deep violet foundation; purple accents
  (`rgba(122, 76, 255, …)`), hairline borders (`rgba(255,255,255,.06)`) and a restrained
  gold (`#e8b64c`) active-tab underline used only for the selected tab.
- Professional spreadsheet density: compact 56 px command columns on desktop, no large
  rounded cards, minimal gradients.
- The worksheet remains the visual focus — the ribbon sits above the sheet tabs and never
  covers grid content.
- **Responsive**: 1100 px → 56 px commands, 900 px → 52 px, 640 px → 48 px with group
  labels hidden. All seven tabs stay reachable at phone width, and the grid, formula bar
  and sheet tabs remain usable. Desktop spreadsheet usability was not traded away for a
  mobile look.
- **Accessibility**: tab strip is a `role="tablist"` with roving tabindex and
  Arrow/Home/End keys; groups are `role="group"` with accessible names; dropdowns are
  `role="listbox"` / `role="option"`; every command has an accessible name and a
  disabled reason exposed through `title`.

## 6. Regression test results

| Suite | Result |
| --- | --- |
| Client unit + component (vitest) | **126 tests / 16 files — all passing** |
| — ribbon config | 17 passing |
| — ribbon components | 25 passing |
| — worksheet page integration | 18 passing |
| Server unit (non-MongoDB subset, local) | **310 passing / 0 failing** |
| Server unit + integration (CI, real MongoDB) | **success** |
| MongoDB integration job (indexes, concurrency, deletion) | **success** |
| Browser E2E (Playwright, real Chromium) | **3 tests passing** — dataset opening, worksheet navigation, cell selection/editing, formula bar, formula recalculation and persistence across reload, advanced filtering, sorting, saved filter views, pagination, formula-aware export, ribbon tab switching, per-tab command groups, disabled commands, accessible names, responsive layouts |
| CI run | `52082982347` at `075391f` — **all four jobs success** |

The browser suite is guarded so it cannot report green without running: it asserts
`unexpected === 0` and an exact passing count, and fails the job if the expected number of
screenshots were not captured.

## 7. Production build result

`npm run build --workspace client` — **succeeds**.

```
dist/assets/Spreadsheet-jDVLJ2rk.js     74.93 kB │ gzip: 23.31 kB
dist/assets/index-CLXvM_U0.js          426.69 kB │ gzip: 133.74 kB
✓ built in 6.65s
```

## 8. Screenshots

Captured from the real rendered interface by the Playwright run, at the viewports shown.

| Home (desktop 1280×720) | Insert |
| --- | --- |
| ![Home](phase3.1-screenshots/home.png) | ![Insert](phase3.1-screenshots/insert.png) |

| Page Layout | Formulas |
| --- | --- |
| ![Page Layout](phase3.1-screenshots/page-layout.png) | ![Formulas](phase3.1-screenshots/formulas.png) |

| Data | Review |
| --- | --- |
| ![Data](phase3.1-screenshots/data.png) | ![Review](phase3.1-screenshots/review.png) |

| View | Tablet Home (820×900) |
| --- | --- |
| ![View](phase3.1-screenshots/view.png) | ![Tablet](phase3.1-screenshots/tablet-home.png) |

| Mobile View (390×844) |
| --- |
| ![Mobile](phase3.1-screenshots/mobile-view.png) |

The same files are attached to the CI run as the `vozgrid-ribbon-screenshots` artifact.

## 9. Known limitations

- Formatting (font, alignment, number formats, styles), Insert, Page Layout, Review and
  Zoom commands are present but **disabled** — they are later phases, not partial
  implementations.
- **No print functionality** in Page Layout this phase, by design.
- Row freezing is stored server-side but not rendered, so "Freeze top row" is disabled.
- The Formulas tab offers a curated subset of the server's 93 supported functions; it
  inserts text into the existing formula bar and never evaluates formulas itself.
- Zoom is not implemented; the View tab's zoom commands are disabled.
- Saved views, advanced filtering and sorting are unchanged from Phase 2/2.1 and are
  reused, not reimplemented.

## 10. Changed files

```
.github/workflows/ci.yml                                     (modified)
client/e2e/worksheet.spec.js                                 (modified)
client/src/components/spreadsheet/SpreadsheetGrid.jsx        (modified)
client/src/components/spreadsheet/SpreadsheetGrid.test.jsx   (modified)
client/src/components/spreadsheet/ribbon/RibbonCommand.jsx           (new)
client/src/components/spreadsheet/ribbon/RibbonContext.jsx           (new)
client/src/components/spreadsheet/ribbon/RibbonDropdown.jsx          (new)
client/src/components/spreadsheet/ribbon/RibbonGroup.jsx             (new)
client/src/components/spreadsheet/ribbon/RibbonTabContent.jsx        (new)
client/src/components/spreadsheet/ribbon/RibbonTabs.jsx              (new)
client/src/components/spreadsheet/ribbon/SpreadsheetRibbon.jsx       (new)
client/src/components/spreadsheet/ribbon/SpreadsheetRibbon.test.jsx  (new)
client/src/components/spreadsheet/ribbon/formulaFunctions.js         (new)
client/src/components/spreadsheet/ribbon/ribbonConfig.js             (new)
client/src/components/spreadsheet/ribbon/ribbonConfig.test.js        (new)
client/src/components/spreadsheet/ribbon/ribbonIcons.js              (new)
client/src/components/spreadsheet/ribbon/ribbonTabs.js               (new)
client/src/components/spreadsheet/ribbon/useRibbonCommands.js        (new)
client/src/pages/Spreadsheet.jsx                            (modified)
client/src/pages/Spreadsheet.test.jsx                       (modified)
client/src/styles.css                                       (modified)
server/scripts/seed-e2e.mjs                                 (modified)
server/src/controllers/sheet.controller.js                  (modified)
server/src/services/datasetQuery.service.js                 (modified)
server/test/cellsSchema.test.js                             (new)
server/test/datasetQuery.service.test.js                    (modified)
docs/phase3.1-acceptance-report.md                          (new)
docs/phase3.1-screenshots/*.png                             (new, 9 files)
```

## 11. Commit hash and PR URL

- **Implementation commit:** `075391f0d15ed78bd011a487d76850f8347fc729`
- **Screenshot commit:** `1d74663` (published by CI from the passing Playwright run)
- **Branch:** `arena/403fd204-vozinsight`
- **Pull request:** https://github.com/DharankumarB/vozinsight/pull/7

> **Branch naming note.** The task specified a branch named `feature/vozgrid-phase-3-1-ribbon`.
> This session is pinned to `arena/403fd204-vozinsight` and cannot create or push to another
> branch, so the PR is opened from the pinned branch instead. Everything else in the
> acceptance criteria is unchanged.

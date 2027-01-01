# Responsive audit — findings, fixes and verification

A responsive audit of the whole frontend, followed by fixes for the defects it
actually found. This is not a CSS rewrite: the existing design identity,
breakpoints and component structure are preserved, and every change is targeted at
a specific broken behaviour.

**What the audit was for.** The application had real responsive defects that no
unit test could see. A unit test renders into jsdom, which has no layout engine —
it will happily report that a `display: none` rule is fine and that a 320px grid
column fits inside a 248px box. Only a real browser can answer "does this page
scroll sideways on a 320px phone". So the audit had two halves: a static reading of
the stylesheet and components, and a new browser suite that measures the real thing.

**What the browser found that the static reading did not.** The static pass found
seven defects. The browser found five more, including the two most consequential
ones in this document. That gap is the argument for the suite, and it is recorded
here rather than smoothed over.

---

## 1. Defects found by static audit

| # | Defect | User-visible effect |
|---|---|---|
| 1 | Mobile drawer hid `.nav-link:not(.active)` | The workspace nav has **one** destination, so on any route but `/` the drawer opened to an **empty box** |
| 2 | No document scroll lock behind the drawer | Page scrolled underneath the overlay; content moved out of view |
| 3 | Drawer never closed on navigation | Menu covered the page the user had just navigated to |
| 4 | Toggle `aria-label`/`aria-expanded` used the desktop collapse flag | Phone users heard "Collapse sidebar" for a button that opens a drawer |
| 5 | `.confirm-modal` had no `max-height`; backdrop no `overflow` | On a 375px-tall landscape phone the dialog was clipped and **Cancel/Delete were unreachable** |
| 6 | `.profile-column-list` used `minmax(320px, 1fr)` | At 320px the box is ~248px and the section clips → **DataCore columns silently cut off** |
| 7 | `.report-skeleton-grid` = 304px in a 284px box | Page scrolled sideways while the report loaded |

Defect 5 is worth noting: `.sheet-dialog` **already** capped its height correctly.
The confirm dialog simply didn't match it. The fix aligns them rather than inventing
a new approach.

Also added `100dvh` (so the collapsing mobile URL bar doesn't clip or gap) and
`overscroll-behavior: contain` (so scrolling to the end of an overlay doesn't chain
into the page behind it).

## 2. Defects found only by the browser

These were invisible to the static pass. Each one is a container that could not
shrink, and each is fixed at the container rather than by trimming content.

| # | Defect | User-visible effect |
|---|---|---|
| 8 | The topbar overflowed the document at 320px | Every workspace route scrolled sideways on the narrowest phone |
| 9 | All five page roots are `display: grid` with **no** `grid-template-columns` | An implicit `auto` track takes its minimum from its widest child, so one unshrinkable element widened the **entire page** — DataCore overflowed at 768px and 844×390, VisualIQ at 320px |
| 10 | Seven heading/control rows were `display: flex` with no `flex-wrap` | Buttons cannot shrink (a button's min-content is its own label), so the rows pushed past the viewport instead of breaking |

### Defect 8 — the topbar, and three failed attempts before the right one

The topbar is a `space-between` flex row. At 320px it had 296px of content box and
needed about 3px more than that. The fix that finally worked was to stop rendering
the breadcrumb on phones:

```css
@media (max-width: 640px) {
  .breadcrumb { display: none; }
}
```

Every workspace route renders its own `<h1>` — verified in all four page
components — so the breadcrumb's "Workspace / Overview" restates what the page
already says two hundred pixels below it. Nothing is concealed that the page does
not already state.

Two earlier attempts were wrong, and both were wrong in the same instructive way:

- **`min-width: 0` on `.topbar-right` made it worse.** It let the group shrink
  below its own content, so the connection indicator and profile trigger spilled
  *past* the viewport. Overflow went 323px → 331px, and it broke
  `aboutPage.spec.js`, which had been passing.
- **`white-space: nowrap` on `.breadcrumb` made it worse.** It raised the
  breadcrumb's min-content contribution from "the longest unbreakable word" to
  "the entire text", so the row could never yield. It pushed the document to 461px
  and broke `aboutPage.spec.js` at both 390px and 768px.

The lesson, recorded so it is not repeated: **`white-space: nowrap` and flex
shrinking do not compose the way the usual advice suggests.** A `nowrap` element
becomes rigid, and a rigid element inside a `space-between` row sets the floor for
the whole row. Truncation only works when the truncating element is the one
allowed to shrink.

### Defect 9 — the page roots

All five page roots — `.profile-page`, `.visualiq-page`, `.ask-page`,
`.report-page`, `.user-profile-page` — are `display: grid` with no
`grid-template-columns`. That leaves one implicit `auto` track, and an `auto`
track's minimum is the largest item's min-content contribution.

The measurements show that shape exactly. On DataCore the page heading, the
overview grid, the health panel and every profile section all reported the
**identical 631px** inside a 507px content box; on VisualIQ the heading, record
search, filter bar, controls and scope banner all reported **390px** inside a 284px
one. Nothing was individually too wide — the track was. That is also why the first
two overflow fixes missed: they chased individual elements that were only ever
symptoms.

```css
.profile-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
```

`minmax(0, 1fr)` gives the track a zero floor so it takes the container's width,
and the wide child then wraps or scrolls inside its own box instead of widening the
document. This is the idiom the rest of the stylesheet already uses for precisely
this reason — `.profile-overview-grid`, `.visualiq-kpis`, `.visualiq-chart-grid`
and `.visualiq-individual-fields` are all `minmax(0, 1fr)`. The page roots were
simply never given it. At desktop widths the track fills the container either way,
so nothing changes there.

### Defect 10 — the control rows

`.profile-heading-actions` holds three buttons and measured 500px wide inside a
507px content box at 768px, sharing a `space-between` row with a title block it
could not fit beside. `.visualiq-heading-actions` holds two and reported
`self=25` — its own content 25px wider than its own box at 320px. That number is
the signature of a flex row that has run out of room and has nowhere left to go.

`flex-wrap: wrap` on the seven rows that had it missing. The existing `gap`
already supplies the row gap, so wrapped lines stay spaced. No button is hidden or
made smaller; the row becomes two rows when it has to.

## 3. A test-fixture defect the suite exposed

`seed-realapi-fixture.mjs` writes datasets and rows straight into the database,
which skips the profiling step every real upload performs. `createDataset` ends
with `profileStoredDataset(...)` and throws if it returns null, so a dataset that
came through the upload path is always profiled; a seeded one is not.

That single gap explained a run of 45-second timeouts. With no profile,
`DatasetProfile` returns its `needsProfile` branch — "This dataset has not been
profiled yet." — and never reaches the `.profile-page` body that contains
`.profile-column-list`. VisualIQ had no analysis to chart and the report had
nothing to render. The routes existed and the pages loaded; they were showing the
honest empty state for an unprofiled dataset.

The fixture now calls the same `profileStoredDataset` the upload path uses, which
makes it representative of a real dataset instead of a half-created one. This is
test-fixture work only: no application code, no API contract, no `rowData` change,
and the profiling engine itself is untouched.

It also explains a gap in the existing suite: VozGrid reads rows and needs no
profile, which is why every existing browser test passed against this fixture, and
why the DataCore, VisualIQ and report views had **never been exercised by a browser
test at all**. Those views are now covered.

## 4. Verification

### The constraint, stated plainly

**Browser tests cannot execute in the development sandbox.** There is no Chromium
binary and the Playwright CDN is unreachable:

```
$ npx playwright install chromium
Error: Failed to download Chrome for Testing ... Download failure, code=1
```

Consequence: every browser result in this document was produced by **CI**, which
installs Chromium, starts a real MongoDB, seeds the E2E account and runs the suite
against the real API. No viewport result below is inferred, estimated or assumed
from a local run.

### Browser suite — executed in CI

| Check | Result |
|---|---|
| `Browser E2E (Playwright)` | **61 passed, 0 failed** |
| `Client tests + build` | success |
| `Server tests (real MongoDB)` | success |
| `MongoDB integration` | success |

The responsive suite covers **18 viewports** — six phone widths, two phone
landscapes, four tablets, three laptops, three desktops — across the workspace
routes and five dataset views, asserting per viewport that:

- `document.scrollWidth <= clientWidth + 1`, except VozGrid's own contained
  horizontal scrolling, which is intentional and asserted separately;
- no console errors, no uncaught page errors, no failed application API requests;
- controls are visible and reachable, not merely present in the DOM.

### Executed locally and passing

| Check | Result |
|---|---|
| Client unit suite | **444 passed / 27 files** |
| Production build | **exit 0** |
| `playwright test --list` | **61 tests in 9 files** (collection only — not execution) |

`EXPECTED_E2E_TESTS` in CI was updated 56 → 61. Its breakdown comment was also
corrected: it listed four spec files summing to **15** while the guard asserted
**56**, so it could not have identified a missing test.

## 5. What was deliberately not changed

- **No feature was removed to make testing easier**, and no interaction is mocked.
- **No formula engine, database schema, authentication or API contract change.**
  The Google Sign-In implementation is untouched.
- **`rowData` is never modified for display.** The fixture change writes rows
  exactly as an upload would and then profiles them through the production path.
- **No dependency was added.**
- **No broad CSS rewrite.** The stylesheet gained 12 rules; the mobile drawer,
  dialog fit and grid defects are targeted fixes, and the responsive foundation
  (contained ribbon scrolling, clamped dropdown panels, the working drawer
  transform, stacked KPI grids) was already correct and was left alone.

## 6. Known limitations

- The audit covers the routes the browser suite reaches with the seeded fixture.
  Routes requiring a real uploaded workbook are covered through the fixture's
  profiled dataset rather than through a live file upload.
- Real-device behaviour (iOS Safari's URL bar, Android back gesture) is not
  observable from Chromium in CI. `100dvh` and `overscroll-behavior` are used
  because they are the correct primitives, not because they were measured on
  hardware.

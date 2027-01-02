import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, expect } from '@playwright/test';
import { login, observe } from './helpers/ui.js';

/**
 * Responsive regression coverage.
 *
 * Every assertion here is made in real Chromium against the real API and the real
 * MongoDB, exactly like the other specs in this directory: nothing is intercepted
 * or fulfilled by Playwright.
 *
 * The suite exists because the application had responsive defects that no unit
 * test could see. A unit test renders into jsdom, which has no layout engine —
 * it will happily report that a `display: none` rule is fine and that a 320px
 * grid column fits inside a 248px box. Only a real browser can answer "does this
 * page scroll sideways on a 320px phone", which is why these are browser tests.
 *
 * Prerequisites (provided by CI, or set up manually):
 *   - API on :5000, client on :5173, real MongoDB reachable through MONGODB_URI
 *   - `server/scripts/seed-e2e.mjs` has created the E2E account
 */

const execFileAsync = promisify(execFile);
const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SCRIPT = path.join(SPEC_DIR, '..', '..', 'server', 'scripts', 'seed-realapi-fixture.mjs');

/**
 * The viewports the product claims to support, taken from the acceptance list.
 *
 * The two landscape entries matter more than their number suggests: a phone on
 * its side is the shortest viewport the app will ever see (375px tall), which is
 * where a centred dialog is most likely to push its own buttons off screen.
 */
const VIEWPORTS = [
  { name: 'mobile-320x568', width: 320, height: 568, group: 'mobile' },
  { name: 'mobile-360x800', width: 360, height: 800, group: 'mobile' },
  { name: 'mobile-375x812', width: 375, height: 812, group: 'mobile' },
  { name: 'mobile-390x844', width: 390, height: 844, group: 'mobile' },
  { name: 'mobile-414x896', width: 414, height: 896, group: 'mobile' },
  { name: 'mobile-430x932', width: 430, height: 932, group: 'mobile' },
  { name: 'mobile-landscape-812x375', width: 812, height: 375, group: 'mobile' },
  { name: 'mobile-landscape-844x390', width: 844, height: 390, group: 'mobile' },
  { name: 'tablet-600x960', width: 600, height: 960, group: 'tablet' },
  { name: 'tablet-768x1024', width: 768, height: 1024, group: 'tablet' },
  { name: 'tablet-820x1180', width: 820, height: 1180, group: 'tablet' },
  { name: 'tablet-landscape-1024x768', width: 1024, height: 768, group: 'tablet' },
  { name: 'laptop-1280x720', width: 1280, height: 720, group: 'laptop' },
  { name: 'laptop-1366x768', width: 1366, height: 768, group: 'laptop' },
  { name: 'laptop-1440x900', width: 1440, height: 900, group: 'laptop' },
  { name: 'desktop-1600x900', width: 1600, height: 900, group: 'desktop' },
  { name: 'desktop-1920x1080', width: 1920, height: 1080, group: 'desktop' },
  { name: 'desktop-2560x1440', width: 2560, height: 1440, group: 'desktop' },
];

/** The workspace routes, which need no dataset. */
const WORKSPACE_ROUTES = [
  { name: 'overview', path: '/', ready: '.welcome-row' },
  { name: 'about', path: '/about', ready: '.about-page' },
  { name: 'profile', path: '/profile', ready: '.user-profile-page' },
  { name: 'edit-profile', path: '/profile/edit', ready: '.user-profile-page' },
];

/**
 * The dataset-scoped routes: DataCore, VisualIQ, InsightAI, the report and VozGrid.
 *
 * These are heavier to load, so they are checked at a representative spread of
 * viewports rather than all eighteen. The spread still covers the narrowest phone,
 * the shortest landscape phone, both tablet orientations, a laptop and a desktop.
 */
const DATASET_ROUTE_SLICE = [
  'mobile-320x568',
  'mobile-landscape-844x390',
  'tablet-768x1024',
  'tablet-landscape-1024x768',
  'laptop-1366x768',
  'desktop-1920x1080',
];

let fixture = null;

test.beforeAll(async () => {
  const { stdout } = await execFileAsync('node', [FIXTURE_SCRIPT, 'seed'], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const lines = stdout.trim().split('\n').filter(Boolean);
  try {
    fixture = JSON.parse(lines[lines.length - 1]);
  } catch (error) {
    throw new Error(`The fixture script did not print JSON. stdout was: ${stdout.slice(0, 800)}`, { cause: error });
  }
  expect(fixture.datasetId, 'the fixture script must report a dataset id').toMatch(/^[a-f0-9]{24}$/);
});

test.afterAll(async () => {
  if (!fixture) return;
  await execFileAsync('node', [FIXTURE_SCRIPT, 'purge', fixture.datasetId], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
});

/**
 * Measures whether the document itself scrolls sideways.
 *
 * `documentElement` is the right thing to measure. VozGrid scrolls a spreadsheet
 * horizontally on purpose, but that scrolling happens inside `.sheet-scroll`; the
 * page must never be the thing that scrolls.
 */
async function horizontalOverflow(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const limit = root.clientWidth;

    /**
     * Walk up from `element` and report whether some ancestor clips its
     * overflow. A clipped descendant cannot contribute to `scrollWidth`, so it is
     * a false positive — but it is still worth *listing*, annotated, because the
     * previous version of this diagnostic dropped them silently and that is how a
     * real overflow went unnamed for a whole CI cycle.
     */
    function clippingAncestor(element) {
      for (let node = element.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          return `${node.tagName.toLowerCase()}.${
            typeof node.className === 'string' ? node.className.trim().split(/\s+/)[0] : ''
          }`;
        }
      }
      return null;
    }

    /**
     * Does this element own an absolutely-positioned pseudo-element?
     *
     * Pseudo-elements have no DOM node, so `querySelectorAll('body *')` cannot
     * see them and no rect can be measured for them — yet they can still widen
     * the document. When nothing else explains an overflow, this is the usual
     * reason, so flag the owner rather than leaving the report empty.
     */
    function positionedPseudo(element) {
      for (const which of ['::before', '::after']) {
        const style = getComputedStyle(element, which);
        const hasContent = style.content && style.content !== 'none' && style.content !== 'normal';
        if (hasContent && style.position === 'absolute') return which;
      }
      return null;
    }

    /**
     * Report the widest offenders unconditionally.
     *
     * The earlier version only reported an element whose *parent* stayed inside
     * the viewport, on the theory that this walks up to the first real breaker.
     * That is true when the breaker is a DOM element, and false otherwise: with
     * every element skipped, the report came back empty while the document was
     * still 15px too wide, which is worse than no diagnostic at all. Ranking by
     * right edge always names something.
     */
    const all = [];
    for (const element of document.querySelectorAll('body *')) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.right <= limit + 0.5) continue;
      const className = typeof element.className === 'string'
        ? element.className.trim().split(/\s+/)[0]
        : '';
      const style = getComputedStyle(element);
      all.push({
        right: rect.right,
        label: `${element.tagName.toLowerCase()}${className ? `.${className}` : ''}`,
        width: Math.round(rect.width),
        self: element.scrollWidth - element.clientWidth,
        minWidth: style.minWidth,
        overflowX: style.overflowX,
        clippedBy: clippingAncestor(element),
        pseudo: positionedPseudo(element),
      });
    }

    all.sort((a, b) => b.right - a.right);

    /**
     * Fallback evidence when no element's rect is past the edge.
     *
     * `scrollWidth` can exceed every element's right edge when the overflow is
     * produced by a pseudo-element, a box-shadow-free fixed/absolute child, or a
     * container whose own `scrollWidth` grows from content that is itself
     * scroll-clipped. In that case report the widest elements regardless of
     * whether they break the viewport, plus any element that is internally
     * scrollable — those two lists are what actually locate the culprit.
     */
    const widest = [...document.querySelectorAll('body *')]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const className = typeof element.className === 'string'
          ? element.className.trim().split(/\s+/)[0]
          : '';
        return {
          label: `${element.tagName.toLowerCase()}${className ? `.${className}` : ''}`,
          right: rect.right,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          position: getComputedStyle(element).position,
        };
      })
      .filter((e) => e.right > 0)
      .sort((a, b) => b.right - a.right)
      .slice(0, 6)
      .map((e) => `${e.label} right=${Math.round(e.right)} `
        + `scroll=${e.scrollWidth}/${e.clientWidth} pos=${e.position}`);

    const scrollers = [...document.querySelectorAll('body *')]
      .filter((element) => element.scrollWidth - element.clientWidth > 0)
      .slice(0, 6)
      .map((element) => {
        const className = typeof element.className === 'string'
          ? element.className.trim().split(/\s+/)[0]
          : '';
        return `${element.tagName.toLowerCase()}${className ? `.${className}` : ''} `
          + `scroll=${element.scrollWidth}/${element.clientWidth} `
          + `overflow-x=${getComputedStyle(element).overflowX}`;
      });

    return {
      scrollWidth: root.scrollWidth,
      clientWidth: limit,
      bodyScrollWidth: document.body.scrollWidth,
      widest,
      scrollers,
      offenders: all.slice(0, 8).map((o) => {
        const notes = [];
        if (o.clippedBy) notes.push(`clipped-by=${o.clippedBy}`);
        if (o.pseudo) notes.push(`has-${o.pseudo}-absolute`);
        return `${o.label} right=${Math.round(o.right)} width=${o.width} `
          + `self=${o.self} min-width=${o.minWidth} overflow-x=${o.overflowX}`
          + (notes.length ? ` ${notes.join(' ')}` : '');
      }),
    };
  });
}

function overflowMessage(label, measured) {
  const detail = measured.offenders?.length
    ? ` — overflowing: ${measured.offenders.join(', ')}`
    : measured.widest
      ? ` — no element past the edge; widest: ${measured.widest.join(', ')}`
        + `; internally scrolling: ${(measured.scrollers || []).join(', ') || 'none'}`
      : '';
  return `${label}: document is ${measured.scrollWidth}px wide but the viewport is `
    + `${measured.clientWidth}px (body ${measured.bodyScrollWidth}px)${detail}`;
}

test('the workspace pages never scroll sideways at any target viewport', async ({ page }) => {
  test.setTimeout(420_000);
  const problems = [];
  observe(page, problems);
  await login(page);

  const violations = [];
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const route of WORKSPACE_ROUTES) {
      await page.goto(route.path);
      await page.waitForSelector(route.ready, { timeout: 30_000 });
      const measured = await horizontalOverflow(page);
      // One pixel of tolerance absorbs sub-pixel rounding in border widths.
      if (measured.scrollWidth > measured.clientWidth + 1) {
        violations.push(overflowMessage(`${viewport.name} ${route.name}`, measured));
      }
    }
  }

  expect(violations, `Horizontal page overflow:\n${violations.join('\n')}`).toEqual([]);
  expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
});

test('the dataset views never scroll sideways, and VozGrid keeps its own scrolling contained', async ({ page }) => {
  test.setTimeout(420_000);
  const problems = [];
  observe(page, problems);
  await login(page);

  const base = `/datasets/${fixture.datasetId}`;
  const routes = [
    { name: 'datacore', path: base, ready: '.profile-page' },
    { name: 'visualiq', path: `${base}/dashboard`, ready: '.visualiq-page' },
    { name: 'insightai', path: `${base}/ask`, ready: '.ask-composer' },
    { name: 'report', path: `${base}/report`, ready: '.report-page' },
    { name: 'vozgrid', path: `${base}/spreadsheet`, ready: '[role="grid"]' },
  ];

  const violations = [];
  for (const name of DATASET_ROUTE_SLICE) {
    const viewport = VIEWPORTS.find((candidate) => candidate.name === name);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const route of routes) {
      await page.goto(route.path);
      await page.waitForSelector(route.ready, { timeout: 45_000 });

      const measured = await horizontalOverflow(page);
      if (measured.scrollWidth > measured.clientWidth + 1) {
        violations.push(overflowMessage(`${viewport.name} ${route.name}`, measured));
      }

      // VozGrid must still present its working parts on a phone: the ribbon, the
      // formula bar and the grid itself. A responsive fix that hides the toolbar
      // to stop it overflowing would pass the check above and break the product.
      if (route.name === 'vozgrid') {
        for (const part of ['.ribbon', '.sheet-formula-address', '[role="grid"]']) {
          const visible = await page.locator(part).first().isVisible().catch(() => false);
          if (!visible) violations.push(`${viewport.name} vozgrid: ${part} is not visible`);
        }
      }
    }
  }

  expect(violations, `Dataset view problems:\n${violations.join('\n')}`).toEqual([]);
  expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
});

/**
 * The drawer regression.
 *
 * On a phone the sidebar is an off-canvas drawer, and the stylesheet used to hide
 * every nav link that was not the active one. The workspace navigation has a
 * single destination, so on any route other than the overview the drawer opened
 * to an empty box — the one destination you could not reach from it was the one
 * you were not already on. These assertions are made on `/about`, precisely
 * because that is the route where the old rule hid everything.
 */
test('the mobile drawer lists every destination, locks the page behind it, and closes itself', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page);
  await page.goto('/about');
  await page.waitForSelector('.about-page', { timeout: 30_000 });

  const toggle = page.locator('.sidebar-toggle');
  const shell = page.locator('.app-shell');

  // The toggle must describe the drawer, not the desktop collapse behaviour.
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveAttribute('aria-label', 'Open navigation menu');

  await toggle.click();
  await expect(shell).toHaveClass(/mobile-sidebar-open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toHaveAttribute('aria-label', 'Close navigation menu');

  // Every destination is present and visible — this is the assertion the old
  // `display: none` on non-active links would have failed.
  const links = page.locator('.sidebar-nav .nav-link');
  expect(await links.count(), 'the drawer must contain the navigation').toBeGreaterThan(0);
  for (let index = 0; index < await links.count(); index += 1) {
    await expect(links.nth(index), `nav link ${index} must be visible in the drawer`).toBeVisible();
  }

  // The page behind an overlay must not scroll.
  const bodyOverflow = await page.evaluate(() => document.body.style.overflow);
  expect(bodyOverflow, 'the document must be locked while the drawer is open').toBe('hidden');

  // Each link must be a usable touch target, not a sliver.
  const box = await links.first().boundingBox();
  expect(box?.height ?? 0, 'nav link height must be a comfortable touch target').toBeGreaterThanOrEqual(40);

  // Selecting a destination closes the drawer and reveals the page.
  await links.first().click();
  await expect(shell).not.toHaveClass(/mobile-sidebar-open/);
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => document.body.style.overflow), 'the lock must be released').not.toBe('hidden');

  // Escape dismisses the drawer too, without navigating.
  await toggle.click();
  await expect(shell).toHaveClass(/mobile-sidebar-open/);
  await page.keyboard.press('Escape');
  await expect(shell).not.toHaveClass(/mobile-sidebar-open/);
});

/**
 * The dialog regression.
 *
 * `.confirm-modal` had no height limit and its backdrop had no overflow, so on a
 * short viewport the centred dialog was clipped at both ends and its own action
 * buttons sat outside the visible area with no way to scroll to them. A dialog
 * whose "Delete dataset" button cannot be reached is worse than no dialog.
 *
 * The delete confirmation now renders through the shared `DialogShell`, so it is
 * `.sheet-dialog` rather than `.confirm-modal`. The property under test is
 * unchanged and still asserted against the real element: the shell's backdrop
 * scrolls and the dialog is capped at 88vh, so both actions stay reachable on a
 * 320x568 viewport.
 */
test('a confirm dialog keeps its actions reachable on a short viewport', async ({ page }) => {
  // The shortest viewport the product claims to support.
  await page.setViewportSize({ width: 320, height: 568 });
  await login(page);
  await page.goto('/');
  await page.waitForSelector('.welcome-row', { timeout: 30_000 });

  await page.getByRole('button', { name: /^Delete / }).first().click();
  const dialog = page.locator('.sheet-dialog');
  await expect(dialog).toBeVisible();

  const viewport = page.viewportSize();
  const box = await dialog.boundingBox();
  expect(box, 'the dialog must have a measurable box').not.toBeNull();

  // The dialog must fit inside the viewport rather than being centred across it.
  expect(box.y, 'the dialog must not start above the viewport').toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, 'the dialog must not end below the viewport').toBeLessThanOrEqual(viewport.height);

  // Both actions must be on screen and clickable — the point of the fix.
  for (const name of [/^Cancel$/, /Delete dataset/]) {
    const button = dialog.getByRole('button', { name });
    await expect(button).toBeVisible();
    const buttonBox = await button.boundingBox();
    expect(buttonBox?.y ?? -1, `${name} must start inside the viewport`).toBeGreaterThanOrEqual(0);
    expect((buttonBox?.y ?? 0) + (buttonBox?.height ?? 0), `${name} must end inside the viewport`)
      .toBeLessThanOrEqual(viewport.height);
  }
});

/**
 * The Dataset Preview filter bar must be sized by its content.
 *
 * The reported defect: on a phone the filter section was hundreds of pixels
 * tall with large empty space above and below the controls, pushing the records
 * far below the fold.
 *
 * Root cause, for the record: `.preview-toolbar .filter-bar` is
 * `flex: 1 1 420px`. That is a WIDTH while the toolbar lays out in a row. The
 * `max-width: 640px` media query switches the toolbar to
 * `flex-direction: column`, and in a column container the main axis is vertical
 * — so the same declaration silently became a 420px HEIGHT. `.filter-bar` is a
 * grid, so its rows stretched to fill the surplus.
 *
 * The assertion here is deliberately not "the bar is shorter than N pixels". A
 * cap would pass for the wrong reason and would have to be re-tuned every time
 * the controls change. Instead it measures the bar against the content it
 * actually contains: padding, plus each visible child, plus the row gaps. A
 * content-driven box matches that sum; a stretched one exceeds it. That is the
 * property that broke, so it is the property under test.
 */
const FILTER_BAR_WIDTHS = [
  { name: 'mobile-320x568', width: 320, height: 568 },
  { name: 'mobile-360x800', width: 360, height: 800 },
  { name: 'mobile-375x667', width: 375, height: 667 },
  { name: 'mobile-390x844', width: 390, height: 844 },
  { name: 'mobile-412x915', width: 412, height: 915 },
  { name: 'mobile-414x896', width: 414, height: 896 },
  { name: 'mobile-430x932', width: 430, height: 932 },
  // Landscape and a short viewport: the cases where a stretched bar costs the
  // most, because there is the least vertical room to waste.
  { name: 'mobile-landscape-844x390', width: 844, height: 390 },
  { name: 'short-360x480', width: 360, height: 480 },
];

test('the dataset preview filter bar is sized by its content on every mobile width', async ({ page }) => {
  test.setTimeout(300_000);
  const problems = [];
  observe(page, problems);
  await login(page);

  const failures = [];
  for (const viewport of FILTER_BAR_WIDTHS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto(`/datasets/${fixture.datasetId}`);
    await page.waitForSelector('.filter-bar', { timeout: 45_000 });

    const measured = await page.evaluate(() => {
      const bar = document.querySelector('.filter-bar');
      if (!bar) return null;

      const box = bar.getBoundingClientRect();

      /*
        Measure the height the bar *wants*, not the height its children report.

        Summing the children does not work here, and the reason is the defect
        itself. `.filter-bar` is `display: grid` with a single row, and grid's
        initial `align-content` is `normal`, which behaves as `stretch`: when the
        container is inflated to 420px the row stretches to fill it, so the child
        reports ~392px and the sum comes back to ~420px. The comparison would then
        match and the test would pass against the very bug it exists to catch.

        So ask the element directly. Removing the flex basis makes the container
        content-sized, and what it reports is the intrinsic height — which is
        exactly the property under test. The style is restored immediately, inside
        a finally, so a throw cannot leave the page dirty.
      */
      const previousFlex = bar.style.flex;
      let intrinsic;
      try {
        bar.style.flex = '0 0 auto';
        intrinsic = bar.getBoundingClientRect().height;
      } finally {
        bar.style.flex = previousFlex;
      }


      // Every control the user named must be inside the bar's own box. A bar
      // that grew around its controls rather than because of them would still
      // contain them, so this is a check on clipping, not on height.
      const controls = [...bar.querySelectorAll('button, input, select')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            label: (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 28),
            inside: r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
            width: Math.round(r.width),
            height: Math.round(r.height),
          };
        });

      return {
        barHeight: box.height,
        // The height the bar would take if it were sized by its content.
        intrinsic,
        controls,
        // Where the records actually start, relative to the viewport: the
        // symptom the user described was records pushed below the fold.
        tableTop: (document.querySelector('.preview-table-scroll')
          || document.querySelector('.preview-table'))?.getBoundingClientRect().top ?? null,
      };
    });

    if (!measured) {
      failures.push(`${viewport.name}: no .filter-bar on the dataset preview page`);
      continue;
    }

    // 1px tolerance for sub-pixel rounding between getBoundingClientRect and the
    // computed box.
    if (measured.barHeight > measured.intrinsic + 1) {
      failures.push(`${viewport.name}: filter bar is ${measured.barHeight.toFixed(0)}px tall but wants `
        + `only ${measured.intrinsic.toFixed(0)}px — `
        + `${(measured.barHeight - measured.intrinsic).toFixed(0)}px of stretched blank space`);
    }

    const clipped = measured.controls.filter((c) => !c.inside);
    if (clipped.length) {
      failures.push(`${viewport.name}: filter controls outside the bar — `
        + clipped.map((c) => c.label).join(', '));
    }

    // Touch targets: 24x24 minimum (WCAG 2.5.8) for the controls in this bar.
    const small = measured.controls.filter((c) => c.height < 24 || c.width < 24);
    if (small.length) {
      failures.push(`${viewport.name}: undersized filter controls — `
        + small.map((c) => `${c.label} ${c.width}x${c.height}`).join(', '));
    }
  }

  if (problems.length) failures.push(...problems);
  expect(failures, failures.join('\n')).toEqual([]);
});

/**
 * Dialog focus management, in a real browser.
 *
 * The audit found that no dialog in the app trapped Tab or restored focus on
 * close. The delete confirmation was one of two still hand-rolling its own
 * markup; it now renders through the shared DialogShell.
 *
 * This is a browser test rather than a unit test on purpose. jsdom has no real
 * focus model: it reports `document.activeElement` as whatever was assigned
 * last, which is exactly the property a trap has to get right. Only Chromium can
 * answer "after twelve Tabs, is focus still inside the modal".
 */
test('a confirm dialog traps Tab and hands focus back to its opener', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await login(page);
  await page.goto('/');
  await page.waitForSelector('.welcome-row', { timeout: 30_000 });

  const opener = page.getByRole('button', { name: /^Delete / }).first();
  await opener.focus();
  await expect(opener).toBeFocused();

  await opener.click();
  const dialog = page.locator('.sheet-dialog');
  await expect(dialog).toBeVisible();

  // Focus must move into the dialog. A modal that leaves focus on the page
  // behind it is not modal from the keyboard's point of view: the first
  // keystroke still goes to whatever sits underneath.
  const insideDialog = () => page.evaluate(() => {
    const d = document.querySelector('.sheet-dialog');
    return Boolean(d) && d.contains(document.activeElement);
  });
  expect(await insideDialog(), 'focus must move into the dialog on open').toBe(true);

  // Tabbing must never escape behind the backdrop. Twelve presses is well past
  // the dialog's two buttons, so a missing wrap shows up immediately.
  // `insideDialog()` must stay true on every pass: the assertion is that focus
  // is still inside the modal, not that it has left it. Twelve presses is well
  // past the dialog's two buttons, so a missing wrap shows up immediately.
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    expect(await insideDialog(), `focus escaped the dialog after Tab #${i + 1}`).toBe(true);
  }

  // Escape belongs to the modal wherever focus currently is.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Focus returns to the control that opened the dialog, not the top of the
  // document. This is what makes Escape feel like "undo" rather than "jump".
  await expect(opener).toBeFocused();
});

/**
 * The DataCore clipping regression.
 *
 * `.profile-column-list` used `minmax(320px, 1fr)`. At a 320px viewport the page
 * padding and the list's own padding leave roughly 248px, and the enclosing
 * section clips its overflow — so the right edge of every column card was cut
 * off, silently, with no scrollbar to reveal it.
 */
test('the DataCore column list is not clipped on the narrowest phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await login(page);
  await page.goto(`/datasets/${fixture.datasetId}`);
  await page.waitForSelector('.profile-page', { timeout: 45_000 });

  const list = page.locator('.profile-column-list').first();
  await expect(list).toBeVisible();

  const measured = await list.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(
    measured.scrollWidth,
    `the column list is ${measured.scrollWidth}px of content in a ${measured.clientWidth}px box`,
  ).toBeLessThanOrEqual(measured.clientWidth + 1);

  const card = page.locator('.profile-column').first();
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  expect(box?.x ?? -1, 'a column card must start inside the viewport').toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0), 'a column card must end inside the viewport')
    .toBeLessThanOrEqual(page.viewportSize().width);
});

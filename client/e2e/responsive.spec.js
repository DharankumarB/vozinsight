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

    // Name the element that is actually too wide. "The page is 3px too wide" is
    // not actionable on its own — the fix depends entirely on which element is
    // poking past the edge, and guessing at it costs a full CI cycle per guess.
    //
    // An element is reported only when its own right edge passes the viewport but
    // its parent's does not. That walks up to the first element that actually
    // breaks out, instead of listing every descendant dragged along with it.
    /**
     * Is this element clipped by an ancestor, and therefore harmless?
     *
     * `getBoundingClientRect` reports an element's box whether or not anything
     * actually shows it. `.metric-decoration` is absolutely positioned with a
     * negative offset inside `.metric-card`, which clips its overflow — its box
     * pokes past the viewport, but nothing is visible and it cannot contribute to
     * `scrollWidth`. Reporting it would send the next person chasing a decoration
     * that is working exactly as intended.
     *
     * So: if some ancestor clips its overflow and that ancestor's own right edge
     * is inside the viewport, anything poking past the viewport within it is cut
     * off there and is not the cause.
     */
    function isClippedByAncestor(element) {
      for (let node = element.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        if (node.getBoundingClientRect().right <= limit + 0.5) return true;
      }
      return false;
    }

    const offenders = [];
    for (const element of document.querySelectorAll('body *')) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.right <= limit + 0.5) continue;
      if (isClippedByAncestor(element)) continue;
      const parent = element.parentElement;
      if (parent && parent !== document.body) {
        const parentRect = parent.getBoundingClientRect();
        if (parentRect.right > limit + 0.5) continue;
      }
      const className = typeof element.className === 'string' ? element.className.trim().split(/\s+/)[0] : '';
      const style = getComputedStyle(element);
      // Which of these is the actual cause? A stretched sibling and the element
      // that forced the stretch look identical from the outside — same width,
      // same right edge. The difference is that the cause is too wide *for its
      // own box*, so its content overflows it (`self`), and it usually says so in
      // its computed style: a `min-width` floor, `white-space: nowrap`, or an
      // `overflow-x` that is not clipping. Reporting those turns the next failure
      // into a diagnosis instead of another guess.
      const self = element.scrollWidth - element.clientWidth;
      offenders.push(
        `${element.tagName.toLowerCase()}${className ? `.${className}` : ''} `
        + `right=${Math.round(rect.right)} width=${Math.round(rect.width)} `
        + `self=${self} min-width=${style.minWidth} `
        + `nowrap=${style.whiteSpace === 'nowrap'} overflow-x=${style.overflowX}`,
      );
      if (offenders.length >= 6) break;
    }

    return {
      scrollWidth: root.scrollWidth,
      clientWidth: limit,
      bodyScrollWidth: document.body.scrollWidth,
      offenders,
    };
  });
}

function overflowMessage(label, measured) {
  const detail = measured.offenders?.length ? ` — overflowing: ${measured.offenders.join(', ')}` : '';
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
 */
test('a confirm dialog keeps its actions reachable on a short viewport', async ({ page }) => {
  // The shortest viewport the product claims to support.
  await page.setViewportSize({ width: 320, height: 568 });
  await login(page);
  await page.goto('/');
  await page.waitForSelector('.welcome-row', { timeout: 30_000 });

  await page.getByRole('button', { name: /^Delete / }).first().click();
  const dialog = page.locator('.confirm-modal');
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

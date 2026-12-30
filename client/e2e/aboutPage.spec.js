import { test, expect } from '@playwright/test';
import { observe, login } from './helpers/ui.js';

/**
 * Real-Chromium acceptance for the About page.
 *
 * Why this exists
 * ---------------
 * The About page was rewritten to describe the product instead of the studio, and
 * the change is almost entirely presentational: type scale, card grid, section
 * spacing, and the four workflow stages. jsdom cannot show any of that — it has no
 * layout engine, so a card grid that collapses to one column, a heading that
 * overflows its container, or a viewport where the page scrolls sideways all pass
 * a jsdom test and fail only in a browser.
 *
 * These tests run in Chromium against the real dev server and the real API, so
 * they check the things only a browser can: computed layout, overflow, and the
 * console the page actually produces.
 *
 * What is checked
 * ---------------
 *  - the approved copy is present, and the removed sections have not returned;
 *  - the four capability cards and the four workflow stages render in order;
 *  - no horizontal overflow at desktop, laptop, tablet and mobile widths;
 *  - the page produces no console error, page error, failed request or HTTP >= 400;
 *  - the hero link reaches the workspace;
 *  - `/about` is still an authenticated route.
 */

const WIDTHS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'laptop', width: 1280, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

const SHOT_DIR = process.env.ABOUT_SHOT_DIR || 'about-shots';

/** Signs in and lands on the About page, waiting for its heading. */
async function openAbout(page) {
  await login(page);
  await page.goto('/about');
  await page.getByRole('heading', { level: 1, name: 'About VozInsight' }).waitFor({ timeout: 30_000 });
}

test.describe('About page — real Chromium', () => {
  test('renders the approved product copy', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await openAbout(page);

    // The h1 is asserted against the document: exactly one top-level heading on
    // the page is a real accessibility property, and the workspace layout
    // renders no h1 of its own.
    await expect(page.getByRole('heading', { level: 1, name: 'About VozInsight' })).toBeVisible();

    // The body copy is asserted inside `.about-page`. The tagline
    // "Turn Data Into Decisions." also appears in AuthLayout, Dashboard and
    // DatasetReport, so a document-wide query would be ambiguous the moment any
    // of those renders on the same route.
    const aboutPage = page.locator('.about-page');
    await expect(aboutPage.getByText('Turn Data Into Decisions.')).toBeVisible();
    await expect(
      aboutPage.getByText(/VozInsight is an intelligent data analytics platform that transforms raw datasets into meaningful insights/i),
    ).toBeVisible();
    await expect(
      aboutPage.getByText(/Upload your data, understand its quality, explore interactive visualisations and discover answers/i),
    ).toBeVisible();
    await expect(
      aboutPage.getByText(/Make data analysis more accessible, understandable and actionable/i),
    ).toBeVisible();
    await expect(aboutPage.getByText(/VozInsight is a product by/)).toBeVisible();

    expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('shows the four capability cards that name real products', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await openAbout(page);

    const cards = page.locator('.about-feature-card');
    await expect(cards).toHaveCount(4);

    // Read the titles in DOM order, so a reorder or a stray card is caught.
    const titles = await cards.locator('h3').allInnerTexts();
    expect(titles.map((t) => t.trim())).toEqual(['DataCore', 'VisualIQ', 'InsightAI', 'VozGrid']);

    // Each card must actually be laid out as a card, not collapsed to zero height.
    const box = await cards.first().boundingBox();
    expect(box.width).toBeGreaterThan(200);
    expect(box.height).toBeGreaterThan(80);

    expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('shows the four workflow stages in order', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await openAbout(page);

    const steps = page.locator('.about-step');
    await expect(steps).toHaveCount(4);

    const titles = await steps.locator('h3').allInnerTexts();
    expect(titles.map((t) => t.trim())).toEqual(['Upload', 'Analyse', 'Explore', 'Discover']);

    expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('does not contain any of the removed sections', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await openAbout(page);

    // These were the page's bulk. They are gone on purpose; this is what stops
    // them quietly returning.
    //
    // Every assertion is scoped to `.about-page`, not to the whole document.
    // The About page renders inside `DashboardLayout`, whose sidebar carries a
    // VozLook Studios lockup containing "Imagine. Design. Build. Impact." —
    // persistent workspace chrome that is legitimately present on every page and
    // has nothing to do with the About page. Asserting against the document made
    // this test fail on text the rewrite never touched; asserting against the
    // page itself is what actually tests the change.
    const aboutPage = page.locator('.about-page');
    await expect(aboutPage).toHaveCount(1);

    for (const heading of [
      'Our Vision',
      'Our Mission',
      'Making Data Intelligence Accessible.',
      'Everything You Need to Understand Your Data.',
      'More Than Data. A Clearer Perspective.',
      'Building Technology That Creates Impact.',
      'Your Data Has More to Tell.',
    ]) {
      await expect(aboutPage.getByRole('heading', { name: heading })).toHaveCount(0);
    }

    await expect(aboutPage.getByText(/Imagine\. Design\. Build\. Impact\./i)).toHaveCount(0);
    await expect(aboutPage.getByText(/AI × DESIGN × INNOVATION/i)).toHaveCount(0);
    await expect(aboutPage.getByText(/Creative & Graphic Design/i)).toHaveCount(0);
    await expect(aboutPage.getByText(/Don.t just build projects to show what you can create/i)).toHaveCount(0);

    expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
  });

  for (const view of WIDTHS) {
    test(`lays out without horizontal overflow at ${view.name} width (${view.width}px)`, async ({ page }) => {
      const problems = [];
      observe(page, problems);

      await page.setViewportSize({ width: view.width, height: view.height });
      await openAbout(page);

      // The document must not scroll sideways. One pixel of tolerance absorbs
      // sub-pixel rounding, which is not a layout defect.
      const documentOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        documentOverflow.scrollWidth,
        `document overflows at ${view.width}px: scrollWidth ${documentOverflow.scrollWidth} > clientWidth ${documentOverflow.clientWidth}`,
      ).toBeLessThanOrEqual(documentOverflow.clientWidth + 1);

      // The About page itself must not overflow its own container either.
      const pageOverflow = await page.evaluate(() => {
        const node = document.querySelector('.about-page');
        if (!node) return null;
        return { scrollWidth: node.scrollWidth, clientWidth: node.clientWidth };
      });
      expect(pageOverflow, '.about-page should exist').not.toBeNull();
      expect(
        pageOverflow.scrollWidth,
        `.about-page overflows at ${view.width}px: ${pageOverflow.scrollWidth} > ${pageOverflow.clientWidth}`,
      ).toBeLessThanOrEqual(pageOverflow.clientWidth + 1);

      // The hero heading must be fully inside the viewport, not clipped.
      const headingBox = await page.getByRole('heading', { level: 1, name: 'About VozInsight' }).boundingBox();
      expect(headingBox, 'the h1 should have a layout box').not.toBeNull();
      expect(headingBox.x).toBeGreaterThanOrEqual(0);
      expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(view.width + 1);

      // Every capability card must be fully on-screen horizontally.
      const cards = page.locator('.about-feature-card');
      const count = await cards.count();
      for (let index = 0; index < count; index += 1) {
        const box = await cards.nth(index).boundingBox();
        expect(box, `card ${index} should have a layout box`).not.toBeNull();
        expect(
          box.x + box.width,
          `card ${index} overflows the right edge at ${view.width}px`,
        ).toBeLessThanOrEqual(view.width + 1);
        expect(box.x, `card ${index} overflows the left edge at ${view.width}px`).toBeGreaterThanOrEqual(-1);
      }

      await page.screenshot({
        path: `${SHOT_DIR}/about-${view.name}-${view.width}.png`,
        fullPage: true,
      });

      expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
    });
  }

  test('navigates to the workspace from the hero link', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await openAbout(page);

    await page.getByRole('link', { name: /Explore VozInsight/ }).click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'About VozInsight' })).toHaveCount(0);

    expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('redirects an unauthenticated visitor away from /about', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    // No login: the route must not render.
    await page.goto('/about');
    await page.waitForURL((url) => url.pathname.includes('/login'), { timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'About VozInsight' })).toHaveCount(0);

    // The 401 from the session probe is the expected answer before login, and
    // `observe` already excludes it; anything else is a real problem.
    const unexpected = problems.filter((entry) => !entry.includes('/auth/me'));
    expect(unexpected, `unexpected browser problems: ${unexpected.join(' | ')}`).toEqual([]);
  });
});

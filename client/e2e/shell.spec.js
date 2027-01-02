import { test, expect } from '@playwright/test';
import { login, observe } from './helpers/ui.js';

/**
 * The application shell.
 *
 * The sidebar, the topbar and the mobile drawer are the one piece of UI present
 * on every authenticated route, so a defect in them is a defect everywhere. They
 * are also the piece most likely to be broken by a restyle, because they are
 * almost entirely layout: a width here, a transform there, a label hidden to save
 * twenty pixels.
 *
 * Everything here runs in real Chromium against the real API and the real
 * MongoDB, like the rest of this directory. Nothing is intercepted.
 *
 * Prerequisites (provided by CI, or set up manually):
 *   - API on :5000, client on :5173, real MongoDB reachable through MONGODB_URI
 *   - `server/scripts/seed-e2e.mjs` has created the E2E account
 */

/** The viewports the shell is measured at. The two ends are the ones that bite. */
const GEOMETRY_WIDTHS = [320, 360, 375, 414, 640, 768, 900, 1024, 1280, 1440, 1920, 2560];

/** Every destination the shell must reach. */
const DESTINATIONS = [
  { label: 'Overview', href: '/' },
  { label: 'Profile', href: '/profile' },
  { label: 'About', href: '/about' },
];

test.describe('desktop shell', () => {
  test('lists every destination and marks the active one', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });

    const nav = page.locator('#app-navigation');
    for (const { label, href } of DESTINATIONS) {
      const link = nav.locator(`a[href="${href}"]`);
      await expect(link, `${label} must be in the navigation`).toBeVisible();
      await expect(link, `${label} must be named for a screen reader`).toHaveText(label);
    }

    // The active indicator is a class on the link, not a colour: it has to
    // survive greyscale and reduced colour discrimination.
    await expect(nav.locator('a[href="/"]')).toHaveClass(/active/);
    await expect(nav.locator('a[href="/about"]')).not.toHaveClass(/active/);

    await nav.locator('a[href="/about"]').click();
    await page.waitForSelector('.about-page', { timeout: 30_000 });
    await expect(nav.locator('a[href="/about"]')).toHaveClass(/active/);
    // `/` must not stay active everywhere — that is the bug a `to="/"` NavLink
    // without `end` produces.
    await expect(nav.locator('a[href="/"]')).not.toHaveClass(/active/);

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });

  test('collapses, gives the space back, and remembers the choice', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });

    const sidebar = page.locator('.sidebar');
    const main = page.locator('.main-column');
    const toggle = page.locator('.sidebar-toggle');

    const expanded = await sidebar.boundingBox();
    await expect(toggle).toHaveAttribute('aria-label', 'Collapse sidebar');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await toggle.click();
    await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/);
    await expect(toggle).toHaveAttribute('aria-label', 'Expand sidebar');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // The collapse animates over 220ms, so sampling the box immediately would
    // measure a rail halfway between the two widths. Polling waits for the
    // transition to settle instead of guessing how long it takes.
    await expect.poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0)).toBe(72);

    const collapsed = await sidebar.boundingBox();
    expect(collapsed.width, 'the rail must actually narrow').toBeLessThan(expanded.width);
    // The main column has to follow, or the content is pushed under the rail.
    const collapsedMain = await main.boundingBox();
    expect(collapsedMain.x, 'the content must move left with the rail').toBeCloseTo(collapsed.width, 0);

    // Every destination is still reachable in the 72px rail, and still named.
    for (const { label, href } of DESTINATIONS) {
      const link = page.locator(`#app-navigation a[href="${href}"]`);
      await expect(link).toBeVisible();
      expect(await link.getAttribute('title'), `${label} needs a tooltip in the rail`).toBe(label);
      expect(await link.evaluate((el) => el.textContent.trim()), `${label} keeps its accessible name`).toContain(label);
    }

    // The choice is persisted, so a returning user does not re-collapse by hand.
    await page.reload();
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });
    await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/);

    // And it can be expanded again.
    await page.locator('.sidebar-toggle').click();
    await expect(page.locator('.app-shell')).not.toHaveClass(/sidebar-collapsed/);

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });

  test('opens the account dropdown, works from the keyboard, and closes on Escape', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });

    const trigger = page.locator('.profile-trigger');
    await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await trigger.click();
    const menu = page.getByRole('menu', { name: 'Profile menu' });
    await expect(menu).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');

    // The identity block carries the real account, not a placeholder.
    await expect(menu).toContainText('e2e@example.test');

    // Arrow keys move between items, and the menu is fully operable without a
    // pointer.
    await expect(menu.getByRole('menuitem', { name: 'View Profile' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Edit Profile' })).toBeFocused();
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem', { name: 'Sign Out' })).toBeFocused();

    // About is navigation now, not account management, so it must not be in here.
    await expect(menu.getByRole('menuitem', { name: /About/ })).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // Clicking outside dismisses it too.
    await trigger.click();
    await expect(menu).toBeVisible();
    await page.locator('h1').click();
    await expect(menu).toHaveCount(0);

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });

  test('signing out ends the session', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });

    await page.locator('.profile-trigger').click();
    await page.getByRole('menuitem', { name: 'Sign Out' }).click();

    // The protected route redirects once the session is gone. This is the whole
    // point of the control: if it only cleared local state, the API would still
    // hold a session.
    await page.waitForURL((url) => url.pathname.includes('/login'), { timeout: 30_000 });
    await expect(page.locator('.sidebar')).toHaveCount(0);

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });
});

test.describe('mobile drawer', () => {
  test('opens, traps focus, and closes on Escape', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });

    const toggle = page.locator('.sidebar-toggle');
    const shell = page.locator('.app-shell');
    const sidebar = page.locator('.sidebar');

    await expect(toggle).toHaveAttribute('aria-label', 'Open navigation menu');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // A closed drawer must not be reachable by Tab: it is translated off-screen,
    // so focus would land on something the user cannot see.
    expect(await sidebar.evaluate((el) => el.inert), 'the closed drawer must be inert').toBe(true);

    await toggle.click();
    await expect(shell).toHaveClass(/mobile-sidebar-open/);
    await expect(toggle).toHaveAttribute('aria-label', 'Close navigation menu');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await sidebar.evaluate((el) => el.inert)).toBe(false);

    // Focus moves into the drawer on open.
    const inside = await page.evaluate(() => document.querySelector('.sidebar').contains(document.activeElement));
    expect(inside, 'focus must move into the drawer').toBe(true);

    // The page behind an overlay must not scroll.
    expect(await page.evaluate(() => document.body.style.overflow), 'the document must be locked').toBe('hidden');

    // Tab is trapped: cycling through the drawer's controls must not escape onto
    // the page behind the scrim.
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Tab');
      const stillInside = await page.evaluate(() => document.querySelector('.sidebar').contains(document.activeElement));
      expect(stillInside, `Tab ${i + 1} escaped the drawer`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(shell).not.toHaveClass(/mobile-sidebar-open/);
    await expect(toggle).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow), 'the lock must be released').not.toBe('hidden');

    // The backdrop dismisses it too.
    await toggle.click();
    await expect(shell).toHaveClass(/mobile-sidebar-open/);
    // Clicked clear of the sidebar: the backdrop's centre sits underneath the
    // 248px drawer, where the drawer would intercept the tap.
    await page.locator('.sidebar-mobile-backdrop').click({ position: { x: 340, y: 400 } });
    await expect(shell).not.toHaveClass(/mobile-sidebar-open/);

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });

  test('shows full labels in the drawer even after the rail was collapsed on desktop', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    /*
      The collapse flag lives in localStorage, so a user who collapsed the rail on
      a laptop and then opened the app on a phone arrives with `sidebar-collapsed`
      already on the shell. Every rule that reshapes the 72px rail then applied to
      a 248px drawer — and the visible symptom was the worst one: `.nav-label` is
      clipped to a pixel in the rail, so the drawer opened with icons and no text
      at all.
    */
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });
    await page.locator('.sidebar-toggle').click();
    await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/);

    // Now open the same session on a phone, with the flag still set.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(300);
    await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/);
    await page.locator('.sidebar-toggle').click();
    await expect(page.locator('.app-shell')).toHaveClass(/mobile-sidebar-open/);

    // Every label is visible and readable, not clipped to a pixel.
    for (const { label, href } of DESTINATIONS) {
      const link = page.locator(`#app-navigation a[href="${href}"]`);
      await expect(link, `${label} must be visible`).toBeVisible();
      const labelBox = await link.locator('.nav-label').boundingBox();
      expect(labelBox?.width ?? 0, `${label} label must not be clipped`).toBeGreaterThan(20);
      expect(labelBox?.height ?? 0, `${label} label must not be clipped`).toBeGreaterThan(8);
      await expect(link.locator('.nav-label')).toHaveText(label);
    }

    // And the drawer is the full-width column, not a 72px rail.
    const sidebar = await page.locator('.sidebar').boundingBox();
    expect(sidebar.width, 'the drawer must be the full column width').toBeGreaterThan(200);

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });

  test('reaches every destination and closes itself on selection', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page);
    // Start on a route that is not the overview, which is where the old rule
    // hid every link except the active one.
    await page.goto('/about');
    await page.waitForSelector('.about-page', { timeout: 30_000 });

    const toggle = page.locator('.sidebar-toggle');
    const shell = page.locator('.app-shell');

    for (const { label, href } of DESTINATIONS) {
      await toggle.click();
      await expect(shell).toHaveClass(/mobile-sidebar-open/);
      const link = page.locator(`#app-navigation a[href="${href}"]`);
      await expect(link, `${label} must be visible in the drawer`).toBeVisible();

      // A touch target, not a sliver.
      const box = await link.boundingBox();
      expect(box?.height ?? 0, `${label} must be a comfortable touch target`).toBeGreaterThanOrEqual(44);

      await link.click();
      await expect(shell).not.toHaveClass(/mobile-sidebar-open/);
      await page.waitForURL((url) => url.pathname === href, { timeout: 30_000 });
      expect(await page.evaluate(() => document.body.style.overflow), 'the lock must be released').not.toBe('hidden');
    }

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });

  test('works when the phone is narrow and short', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    // 640px is the drawer breakpoint, so this is the shortest viewport in which
    // the drawer actually exists — a phone in split-screen, or a small handset.
    await page.setViewportSize({ width: 640, height: 375 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });

    const toggle = page.locator('.sidebar-toggle');
    await expect(toggle).toHaveAttribute('aria-label', 'Open navigation menu');
    await toggle.click();
    const sidebar = page.locator('.sidebar');
    await expect(page.locator('.app-shell')).toHaveClass(/mobile-sidebar-open/);

    // The drawer is capped to the viewport and scrolls inside itself, so its
    // contents stay reachable rather than being clipped.
    const box = await sidebar.boundingBox();
    expect(box.height, 'the drawer must fit the viewport').toBeLessThanOrEqual(375);
    const scrollable = await sidebar.evaluate(
      (el) => el.scrollHeight > el.clientHeight || getComputedStyle(el).overflowY === 'auto',
    );
    expect(scrollable, 'the drawer must be able to scroll').toBe(true);

    // Every destination is still reachable by scrolling to it.
    for (const { href } of DESTINATIONS) {
      const link = page.locator(`#app-navigation a[href="${href}"]`);
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeVisible();
    }

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });
});

test.describe('short viewports', () => {
  /**
   * A landscape phone is 812px wide, which is above the 640px drawer breakpoint —
   * so it gets the desktop shell, not the drawer. That makes the desktop rail the
   * thing that has to survive a 375px-tall viewport, and it did not: the brand
   * mark is 104px tall, and with three nav rows and the company lockup the rail's
   * contents come to about 390px. A fixed element with no `overflow-y` clips
   * silently, so the lockup at the foot was simply unreachable.
   */
  test('does not clip the desktop rail on a landscape phone', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await page.setViewportSize({ width: 812, height: 375 });
    await login(page);
    await page.waitForSelector('.welcome-row', { timeout: 30_000 });

    // This is desktop mode: the toggle collapses, it does not open a drawer.
    await expect(page.locator('.sidebar-toggle')).toHaveAttribute('aria-label', 'Collapse sidebar');

    const sidebar = page.locator('.sidebar');
    const state = await sidebar.evaluate((el) => ({
      overflowY: getComputedStyle(el).overflowY,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(state.overflowY, 'the rail must be able to scroll').toBe('auto');
    if (state.scrollHeight > state.clientHeight) {
      expect(state.overflowY, 'a rail taller than the viewport must scroll, not clip').toBe('auto');
    }

    // The lockup at the foot of the rail is reachable rather than cut off.
    const lockup = page.locator('.company-lockup');
    await lockup.scrollIntoViewIfNeeded();
    await expect(lockup).toBeVisible();

    // The topbar stays compact and the page does not scroll sideways.
    const topbar = await page.locator('.topbar').boundingBox();
    expect(topbar.height, 'the topbar must stay compact').toBeLessThanOrEqual(64);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'the shell must not widen the document').toBeLessThanOrEqual(1);

    // And the account dropdown still fits, with Sign Out inside the viewport.
    await page.locator('.profile-trigger').click();
    const menu = page.getByRole('menu', { name: 'Profile menu' });
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox.y + menuBox.height, 'the dropdown must not run past the bottom edge').toBeLessThanOrEqual(375);
    await expect(menu.getByRole('menuitem', { name: 'Sign Out' })).toBeVisible();

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });
});

test.describe('responsive geometry', () => {
  test('measures the shell from 320px to 2560px', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await login(page);

    const report = [];
    for (const width of GEOMETRY_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.waitForSelector('.welcome-row', { timeout: 45_000 });

      const measured = await page.evaluate(() => {
        const rect = (selector) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const box = el.getBoundingClientRect();
          return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) };
        };
        const root = document.documentElement;
        const toggle = document.querySelector('.sidebar-toggle');
        const trigger = document.querySelector('.profile-trigger');
        const navLink = document.querySelector('#app-navigation a[href]');
        return {
          scrollWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
          sidebar: rect('.sidebar'),
          topbar: rect('.topbar'),
          main: rect('.main-column'),
          content: rect('.page-content'),
          toggle: rect('.sidebar-toggle'),
          trigger: rect('.profile-trigger'),
          navLink: rect('#app-navigation a[href]'),
          toggleHeight: toggle ? Math.round(toggle.getBoundingClientRect().height) : 0,
          triggerHeight: trigger ? Math.round(trigger.getBoundingClientRect().height) : 0,
          navLinkHeight: navLink ? Math.round(navLink.getBoundingClientRect().height) : 0,
          isMobile: window.matchMedia('(max-width: 640px)').matches,
        };
      });

      report.push({ width, ...measured });

      // No horizontal overflow, at any width. This is the assertion that caught
      // the 2.0 shell's `min-width: 0` regression.
      expect(measured.scrollWidth, `${width}px: page is wider than the viewport`).toBeLessThanOrEqual(measured.clientWidth + 1);

      // The main column must sit beside the sidebar, not under it, and must not
      // be pushed past the viewport.
      if (!measured.isMobile) {
        expect(measured.main.x, `${width}px: content must start after the sidebar`).toBeGreaterThanOrEqual(measured.sidebar.w - 1);
        expect(measured.main.w, `${width}px: content must not exceed the viewport`).toBeLessThanOrEqual(measured.clientWidth - measured.main.x + 1);
      } else {
        expect(measured.main.x, `${width}px: the drawer must not offset the content`).toBe(0);
      }

      // Touch targets. WCAG 2.5.8's floor is 24px; a phone gets 44.
      const floor = measured.isMobile ? 44 : 24;
      expect(measured.toggleHeight, `${width}px: the nav toggle is too small`).toBeGreaterThanOrEqual(floor);
      expect(measured.navLinkHeight, `${width}px: a nav link is too small`).toBeGreaterThanOrEqual(floor);
      if (measured.triggerHeight > 0) {
        expect(measured.triggerHeight, `${width}px: the account trigger is too small`).toBeGreaterThanOrEqual(floor);
      }

      // The topbar must stay compact — a shell that eats vertical space pushes
      // the workspace down, and on a 375px-tall phone that is the whole budget.
      expect(measured.topbar.h, `${width}px: the topbar is too tall`).toBeLessThanOrEqual(measured.isMobile ? 56 : 64);
    }

    /*
      The sidebar must not grow with the viewport: the rail is 248px on a laptop
      and 208px below 900px, and a shell that widened it further at 2560px would
      be stealing workspace for no reason. Both numbers are the designed ones.
    */
    for (const row of report.filter((candidate) => !candidate.isMobile)) {
      const expected = row.width <= 900 ? 208 : 248;
      expect(row.sidebar.w, `${row.width}px: the rail is not the designed width`).toBe(expected);
    }

    // The mobile drawer must not be wider than the phone, and must not be so
    // wide that it leaves no scrim to tap.
    const mobile = report.filter((row) => row.isMobile);
    for (const row of mobile) {
      expect(row.sidebar.w, `${row.width}px: the drawer must fit the phone`).toBeLessThanOrEqual(row.width);
      expect(row.sidebar.w, `${row.width}px: the drawer must leave a scrim`).toBeLessThan(row.width);
    }

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });

  test('keeps the account dropdown inside the viewport at both extremes', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await login(page);

    for (const width of [320, 2560]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await page.waitForSelector('.welcome-row', { timeout: 45_000 });

      await page.locator('.profile-trigger').click();
      const menu = page.getByRole('menu', { name: 'Profile menu' });
      await expect(menu).toBeVisible();

      const box = await menu.boundingBox();
      expect(box.x, `${width}px: the dropdown starts off-screen`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${width}px: the dropdown runs past the right edge`).toBeLessThanOrEqual(width);
      expect(box.y + box.height, `${width}px: the dropdown runs past the bottom edge`).toBeLessThanOrEqual(800);

      // And it must not have widened the document.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${width}px: the dropdown caused horizontal overflow`).toBeLessThanOrEqual(1);

      await page.keyboard.press('Escape');
    }

    expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
  });
});

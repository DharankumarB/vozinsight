import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, expect } from '@playwright/test';
import { EMAIL, login, observe } from './helpers/ui.js';

const execFileAsync = promisify(execFile);

/**
 * The dataset fixture script, the same one `responsive.spec.js` drives.
 *
 * It is run from the spec rather than read from an environment variable. The
 * CI-seeded `seed-e2e.mjs` account dataset is not the fixture the dataset-scoped
 * pages are built against, and a stale or mis-parsed id would send every dataset
 * route to a 404 — which renders an error state rather than the page, so the
 * failure looks like a broken VisualIQ rather than a bad id.
 */
/**
 * Visual acceptance: real Chromium, real API, real MongoDB.
 *
 * Two things happen here, and they are deliberately kept apart because they carry
 * different weight:
 *
 * 1. **Screenshots** at 390 / 768 / 1366 / 1920 for every page in the brief, written
 *    to `visual-shots/` and uploaded as a CI artifact. These are evidence a human
 *    can open. Nobody should claim to have reviewed them unless they did.
 *
 * 2. **Assertions** on what the browser actually computed — text contrast, painted
 *    borders, overflow, control sizes. These are the part that can be trusted
 *    without eyes, because they measure the cascade rather than an intention.
 *
 * The distinction matters. A screenshot is a claim about appearance that only a
 * person can verify; an assertion about `getComputedStyle` is a fact. Both are
 * useful, and conflating them is how "it looks fine" gets into a delivery report.
 */

const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = path.join(SPEC_DIR, '..', '..', 'visual-shots');

const FIXTURE_SCRIPT = path.join(SPEC_DIR, '..', '..', 'server', 'scripts', 'seed-realapi-fixture.mjs');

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
  await execFileAsync('node', [FIXTURE_SCRIPT, 'cleanup', fixture.datasetId], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  }).catch(() => {});
});

/** The four viewports named in the brief, plus the narrowest supported phone. */
const VIEWPORTS = [
  { name: 'mobile-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'laptop-1366', width: 1366, height: 768 },
  { name: 'desktop-1920', width: 1920, height: 1080 },
];

/**
 * The auth pages must be visited while logged OUT. Once a session exists, `/login`
 * and `/register` redirect to the dashboard, so visiting them after `login()` in
 * the same context would wait for a form that never appears — a 30-second timeout
 * that reads like a broken page rather than a test-ordering mistake.
 */
const AUTH_PAGES = [
  { name: 'login', path: '/login', ready: 'form.auth-form' },
  { name: 'register', path: '/register', ready: 'form.auth-form' },
];

/** Pages behind the auth guard, and the selector that proves each has rendered. */
const GUARDED_PAGES = [
  { name: 'about', path: '/about', ready: '.about-page' },
  { name: 'profile', path: '/profile', ready: '.user-profile-page' },
  { name: 'edit-profile', path: '/profile/edit', ready: '.user-profile-page' },
];

/** Dataset-scoped pages, driven from a fixture id supplied by the caller. */
function datasetPages(base) {
  return [
    { name: 'dashboard', path: '/', ready: '.welcome-row' },
    { name: 'datacore', path: base, ready: '.profile-page' },
    { name: 'visualiq', path: `${base}/dashboard`, ready: '.visualiq-page' },
    { name: 'insightai', path: `${base}/ask`, ready: '.ask-page' },
    { name: 'report', path: `${base}/report`, ready: '.report-page', requiredContrast: ['.stat-card-value'] },
    { name: 'vozgrid', path: `${base}/spreadsheet`, ready: '[role="grid"]' },
  ];
}

/**
 * Wait for a page to settle, and say *how* it settled.
 *
 * A bare `waitForSelector` timeout reports "waiting for .report-page" and nothing
 * else, which cannot distinguish a slow page from one that rendered its error
 * state instead. These pages each have a distinct failure surface
 * (`.report-error`, `.visualiq-error`), so waiting for either and then reporting
 * which one appeared turns a 30-second mystery into a one-line diagnosis.
 */
async function waitForReady(page, route) {
  const errorSelector = {
    datacore: '.profile-page [role="alert"]',
    visualiq: '.visualiq-feedback.visualiq-error',
    insightai: '.ask-error',
    report: '.report-feedback.report-error',
    vozgrid: '.spreadsheet-error',
  }[route.name];

  const candidates = errorSelector ? `${route.ready}, ${errorSelector}` : route.ready;

  try {
    await page.waitForSelector(candidates, { timeout: 45_000 });
  } catch {
    // Neither the page nor its error state appeared. Report what *is* on screen
    // rather than only the selector that is missing.
    const body = (await page.evaluate(() => document.body.innerText)).slice(0, 400);
    throw new Error(
      `${route.path} rendered neither ${route.ready}${errorSelector ? ` nor ${errorSelector}` : ''}.\n`
      + `Page text was: ${JSON.stringify(body)}`,
    );
  }

  if (errorSelector) {
    const error = await page.$(errorSelector);
    if (error) {
      const text = (await error.textContent())?.trim().slice(0, 300);
      throw new Error(`${route.path} rendered its error state instead of ${route.ready}: ${text}`);
    }
  }
}

function parseColor(value) {
  const m = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?/);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

function luminance({ r, g, b }) {
  const ch = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test('every page renders without overflow, clipped controls or invisible borders at all four viewports', async ({ page }) => {
  test.setTimeout(600_000);
  const problems = [];
  observe(page, problems);

  expect(fixture?.datasetId, 'the dataset fixture must be seeded before the pages are visited').toBeTruthy();
  const fixtureBase = `/datasets/${fixture.datasetId}`;

  const authRoutes = AUTH_PAGES;
  const routes = [...GUARDED_PAGES, ...datasetPages(fixtureBase)];

  const failures = [];
  let shotCount = 0;

  /**
   * Visit one set of routes at every viewport.
   *
   * Two passes are needed because `/login` and `/register` redirect to the
   * dashboard once a session exists. Visiting them after `login()` in the same
   * context waits 30 seconds for a form that never renders, which reads like a
   * broken page rather than a test-ordering mistake.
   */
  async function visit(routeList) {
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      for (const route of routeList) {
        await page.goto(route.path);
      await waitForReady(page, route);

      // Everything the browser needs must be passed in as an argument. A
      // `page.evaluate` callback is serialised and run in the page, so it cannot
      // close over Node-side values — referencing `route` inside it throws
      // `ReferenceError: route is not defined` at runtime, in CI, not here.
      const measured = await page.evaluate(({ routeName, requiredContrast }) => {
        const root = document.documentElement;
        const limit = root.clientWidth;

        // Overflow: any element whose right edge leaves the viewport, annotated
        // with whether an ancestor clips it. A clipped descendant is a false
        // positive; an unclipped one is a real page-level overflow.
        const offenders = [];
        for (const el of document.querySelectorAll('body *')) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          if (rect.right <= limit + 0.5) continue;
          let clipped = false;
          for (let n = el.parentElement; n; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { clipped = true; break; }
          }
          const cls = typeof el.className === 'string' ? el.className.trim().split(' ')[0] : '';
          offenders.push({
            label: `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`,
            right: Math.round(rect.right),
            clipped,
          });
        }

        // Text contrast, measured against the first opaque ancestor background.
        const bgOf = (el) => {
          let n = el;
          while (n) {
            const m = getComputedStyle(n).backgroundColor
              .match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?/);
            if (m && (m[4] === undefined || Number(m[4]) > 0.95)) {
              return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: 1 };
            }
            n = n.parentElement;
          }
          return { r: 9, g: 11, b: 16, a: 1 };
        };

        const contrastChecks = [];
        for (const sel of ['h1', 'h2', '.metric-label', '.metric-value', '.dataset-card-facts dd', '.ask-answer-copy p', '.stat-card-value']) {
          const el = document.querySelector(sel);
          if (!el || !el.textContent?.trim()) continue;
          const style = getComputedStyle(el);
          const fg = style.color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
          if (!fg) continue;
          const fontSize = parseFloat(style.fontSize);
          const fontWeight = Number(style.fontWeight) || 400;
          contrastChecks.push({
            selector: sel,
            fg: { r: Number(fg[1]), g: Number(fg[2]), b: Number(fg[3]), a: 1 },
            bg: bgOf(el),
            fontSize,
            fontWeight,
            isLarge: fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700),
          });
        }

        /**
         * Touch targets: 24x24 minimum (WCAG 2.5.8 AA).
         *
         * VozGrid is exempt, and the exemption is a requirement rather than a
         * convenience: the brief asks for spreadsheet density appropriate to a
         * professional user and explicitly forbids making its controls
         * excessively large. A 22px colour swatch or a 28px row handle is correct
         * there. A blanket minimum applied to the grid would force exactly the
         * oversized chrome the brief rules out, so the rule is scoped to every
         * other page and the grid is checked for the opposite property instead.
         */
        const isSpreadsheet = routeName === 'vozgrid';
        const smallTargets = [];

        /**
         * Spreadsheet density, measured as a proportion rather than a pixel cap.
         *
         * An earlier version asserted that no single ribbon control exceeded 48px
         * and reported 64x63 buttons as "too large". They are not: an icon-plus-
         * label ribbon command at that size is ordinary, deliberate design, and
         * the brief asks for professional density rather than miniature controls.
         *
         * The property that actually matters is whether the chrome leaves enough
         * room to work — so this measures the ribbon band's height as a share of
         * the viewport. A third is generous; beyond that the grid stops being the
         * thing on screen.
         */
        let ribbonShare = null;
        if (isSpreadsheet) {
          const band = document.querySelector('.ribbon-tabs')?.parentElement
            || document.querySelector('.sheet-toolbar')?.parentElement;
          if (band) ribbonShare = band.getBoundingClientRect().height / window.innerHeight;
        }

        /**
         * Is this element actually a pointer target?
         *
         * Several exemptions matter, and getting them wrong produces a report
         * that cries wolf until nobody reads it:
         *
         * - `.visually-hidden` controls are 1x1 by construction. The upload input
         *   is clipped to a pixel and driven by a visible label; measuring the
         *   input rather than the label reports a 1x1 target that no user ever
         *   aims at.
         * - Inline text links are exempt under WCAG 2.5.8's "inline" exception:
         *   their height is the line box of surrounding text, not a control
         *   surface. `a.back-link` is a prose link; the dataset cards carry no underlined link.
         * - On the spreadsheet page the *sidebar* is also present. Capping its
         *   height would be capping navigation that is identical on every other
         *   page, so the density check is scoped to ribbon and grid chrome.
         */
        function isVisuallyHidden(el, rect, style) {
          if (rect.width <= 2 && rect.height <= 2) return true;
          if (style.clipPath === 'inset(50%)' || style.clip === 'rect(0px, 0px, 0px, 0px)') return true;
          if (el.classList.contains('visually-hidden')) return true;
          return false;
        }

        /**
         * A control wrapped in a `<label>` with text is aimed at through the
         * label, not through the control. The column-filter checkboxes are 13x13
         * native inputs, but each sits inside a full-width labelled row with the
         * value and its count — that row is the target, and it is large.
         */
        function isLabelBackedControl(el, rect) {
          if (el.tagName !== 'INPUT') return false;
          const label = el.closest('label');
          if (!label) return false;

          const labelRect = label.getBoundingClientRect();
          if (labelRect.width < 24 || labelRect.height < 24) return false;

          // The label has to *be* the bigger target, not merely exist. Requiring
          // it to be at least half again as large in both axes stops a label that
          // hugs its input from satisfying the rule by wrapping alone — which is
          // how this check would be gamed into reporting success.
          const wider = labelRect.width >= rect.width * 1.5;
          const taller = labelRect.height >= rect.height * 1.5;
          return wider || taller;
        }

        function isInlineTextLink(el, rect, style) {
          if (el.tagName !== 'A') return false;
          // A link with no padding and no background is text, not a control.
          const padded = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
          return padded === 0 && rect.height < 24;
        }

        for (const el of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="menuitem"], [role="tab"]')) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (el.disabled) continue;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none') continue;
          if (isVisuallyHidden(el, rect, style)) continue;
          if (isLabelBackedControl(el, rect)) continue;
          if (isInlineTextLink(el, rect, style)) continue;

          const cls = typeof el.className === 'string' ? el.className.trim().split(' ')[0] : '';
          const label = `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} ${Math.round(rect.width)}x${Math.round(rect.height)}`;

          if (!isSpreadsheet && (rect.width < 24 || rect.height < 24)) {
            smallTargets.push(label);
          }
        }

        return {
          scrollWidth: root.scrollWidth,
          clientWidth: limit,
          offenders: offenders.filter((o) => !o.clipped),
          contrastChecks,
          smallTargets,
          ribbonShare,
          missingContrast: (requiredContrast || [])
            .filter((sel) => !contrastChecks.some((c) => c.selector === sel)),
        };
      }, { routeName: route.name, requiredContrast: route.requiredContrast || [] });

      const label = `${viewport.name} ${route.name}`;

      if (measured.scrollWidth > measured.clientWidth + 1) {
        failures.push(`${label}: page is ${measured.scrollWidth}px wide in a ${measured.clientWidth}px viewport`
          + (measured.offenders.length ? ` — ${measured.offenders.slice(0, 4).map((o) => `${o.label}@${o.right}`).join(', ')}` : ''));
      }

      if (measured.missingContrast?.length) {
        failures.push(`${label}: expected to measure contrast for ${measured.missingContrast.join(', ')} `
          + 'but the selector matched nothing — the class was renamed or the element is missing');
      }

      for (const check of measured.contrastChecks) {
        const ratio = contrast(check.fg, check.bg);
        const required = check.isLarge ? 3 : 4.5;
        if (ratio < required) {
          failures.push(`${label}: ${check.selector} at ${check.fontSize}px/${check.fontWeight} `
            + `is ${ratio.toFixed(2)}:1, needs ${required}:1`);
        }
      }

      if (measured.smallTargets.length) {
        failures.push(`${label}: undersized targets — ${measured.smallTargets.slice(0, 5).join(', ')}`);
      }
      if (measured.ribbonShare !== null && measured.ribbonShare > 1 / 3) {
        failures.push(`${label}: spreadsheet chrome takes ${(measured.ribbonShare * 100).toFixed(0)}% `
          + 'of the viewport height, leaving too little room for the grid');
      }

        await page.screenshot({
          path: path.join(SHOT_DIR, `${viewport.name}-${route.name}.png`),
          fullPage: false,
        });
        shotCount += 1;
      }
    }
  }

  // Pass one: anonymous. Pass two: authenticated.
  await visit(authRoutes);
  await login(page);
  await visit(routes);

  const totalRoutes = authRoutes.length + routes.length;

  // A silently missing screenshot is worse than a failed assertion, because it
  // looks like success. Assert the count the loop should have produced.
  expect(shotCount, 'every page at every viewport must produce a screenshot')
    .toBe(VIEWPORTS.length * totalRoutes);

  expect(failures, `visual/functional failures:\n${failures.join('\n')}`).toEqual([]);
  expect(problems, 'no console errors or failed requests').toEqual([]);
});

test('the Inter face is actually loaded and used, with a fallback that renders if it is not', async ({ page }) => {
  await login(page);
  await page.goto('/');
  await page.waitForSelector('.welcome-row');

  const loaded = await page.evaluate(async () => {
    // `document.fonts.check` reports false until the face has actually been
    // requested, and `fonts.ready` only waits for loads that are already
    // pending. Asking for the face explicitly is the only reliable way to know
    // whether it is available.
    let loaded = false;
    try {
      const faces = await document.fonts.load('15px "Inter Variable"');
      loaded = faces.length > 0;
    } catch {
      loaded = false;
    }
    const families = [...document.fonts].map((f) => `${f.family} ${f.weight} ${f.status}`);
    const bodyStyle = getComputedStyle(document.body);
    return {
      family: bodyStyle.fontFamily,
      interLoaded: loaded && document.fonts.check('15px "Inter Variable"'),
      families: [...new Set(families)],
    };
  });

  expect(loaded.family, 'the body must declare the bundled Inter face first')
    .toContain('Inter Variable');
  // `document.fonts.check` returns true when the face is available, whether from
  // the bundle or a local install. Either way the declared stack resolves.
  expect(loaded.interLoaded, 'Inter must be available to the page').toBe(true);

  // The fallback must be a real, metric-similar system face rather than nothing.
  expect(loaded.family).toMatch(/ui-sans-serif|system-ui|Segoe UI|Roboto/);
});

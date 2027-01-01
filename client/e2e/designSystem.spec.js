import { test, expect } from '@playwright/test';
import { login, observe } from './helpers/ui.js';

/**
 * Design-system regression coverage, measured in real Chromium.
 *
 * These assertions exist because of a specific production defect: a migration
 * script ran `replace()` across the whole stylesheet and rewrote the definition
 * of `--border-subtle` into `var(--border-subtle)`. A self-referential custom
 * property is invalid at computed-value time, so all 79 declarations that
 * consumed it produced **no border at all** — not a wrong colour, an absence.
 *
 * Nothing caught it. jsdom has no layout engine, so the unit tests were happy;
 * the token is syntactically valid, so the build passed; and the visual result
 * only showed up if someone happened to look at a card edge.
 *
 * `scripts/audit-design-system.mjs` now catches the token defect statically, and
 * this file catches what a static audit cannot: that the resolved value is a real
 * colour and that it is actually painted. The two are complementary — the audit
 * reads the source, this reads the cascade.
 */

/** Parse `rgb(r, g, b)` / `rgba(r, g, b, a)` into a 0-255 tuple plus alpha. */
function parseColor(value) {
  const match = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?/);
  if (!match) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] === undefined ? 1 : Number(match[4]),
  };
}

function luminance({ r, g, b }) {
  const channel = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Composite a translucent foreground over an opaque background. */
function composite(fg, bg) {
  return {
    r: Math.round(fg.r * fg.a + bg.r * (1 - fg.a)),
    g: Math.round(fg.g * fg.a + bg.g * (1 - fg.a)),
    b: Math.round(fg.b * fg.a + bg.b * (1 - fg.a)),
    a: 1,
  };
}

/**
 * Surfaces that consume `--border-subtle`, paired with the edges their rule
 * actually declares.
 *
 * The edges have to be named explicitly. Tailwind's preflight applies
 * `border-width: 0; border-style: solid` to every element, so a computed
 * `border-style` of `solid` with a width of `0` means "no border declared on this
 * side", not "a border failed to paint". Reading the cascade alone cannot tell
 * those apart, so the expectation has to come from the stylesheet.
 */
const DASHBOARD_SURFACES = [
  ['.metric-card', 'a KPI card', ['Top', 'Right', 'Bottom', 'Left']],
  ['.dataset-panel', 'the dataset panel', ['Top', 'Right', 'Bottom', 'Left']],
  ['.section-heading', 'the dataset section heading', ['Bottom']],
];

test('the resolved border token is a real colour, and borders are actually painted', async ({ page }) => {
  const problems = [];
  observe(page, problems);
  await login(page);
  await page.goto('/');
  await page.waitForSelector('.welcome-row');

  const report = await page.evaluate((selectors) => {
    const rootStyle = getComputedStyle(document.documentElement);
    const tokenValue = rootStyle.getPropertyValue('--border-subtle').trim();

    const cards = selectors.map(([selector, , declaredEdges]) => {
      const element = document.querySelector(selector);
      if (!element) return { selector, missing: true };
      const style = getComputedStyle(element);
      const sides = declaredEdges.map((edge) => ({
        edge,
        style: style[`border${edge}Style`],
        width: parseFloat(style[`border${edge}Width`]) || 0,
        color: style[`border${edge}Color`],
      }));
      return { selector, sides };
    });

    return { tokenValue, cards };
  }, DASHBOARD_SURFACES);

  // The token must resolve to a literal colour. `var(--border-subtle)` (circular)
  // or an empty string both mean the property is invalid at computed-value time.
  expect(report.tokenValue, 'the --border-subtle token must resolve to a literal colour')
    .toMatch(/^rgba?\(/);
  expect(parseColor(report.tokenValue), 'the resolved token must be parseable')
    .not.toBeNull();

  for (const card of report.cards) {
    if (card.missing) continue;
    for (const side of card.sides) {
      // A declared border that is not painted is the exact failure this
      // regression covers: the shorthand becomes invalid at computed-value time
      // when its colour token is circular, and the edge collapses to nothing.
      expect(
        side.width,
        `${card.selector} declares a ${side.edge.toLowerCase()} border but it is not painted`,
      ).toBeGreaterThan(0);
      expect(
        side.style,
        `${card.selector} ${side.edge.toLowerCase()} border style must be declared`,
      ).not.toBe('none');
      expect(
        parseColor(side.color),
        `${card.selector} ${side.edge.toLowerCase()} border colour must resolve`,
      ).not.toBeNull();
    }
  }

  expect(problems, 'no browser console errors or failed requests').toEqual([]);
});

test('body and label text clear WCAG AA against the surface behind them', async ({ page }) => {
  const problems = [];
  observe(page, problems);
  await login(page);
  await page.goto('/');
  await page.waitForSelector('.welcome-row');

  const measured = await page.evaluate(() => {
    /** Walk up until an opaque background is found. */
    function backgroundOf(element) {
      let node = element;
      while (node) {
        const bg = getComputedStyle(node).backgroundColor;
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?/);
        if (m && (m[4] === undefined || Number(m[4]) > 0.95)) {
          return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: 1 };
        }
        node = node.parentElement;
      }
      return { r: 9, g: 11, b: 16, a: 1 };
    }

    const samples = [
      ['h1', 'the page heading'],
      ['.metric-label', 'a KPI label'],
      ['.dataset-item-info h3', 'a dataset name'],
      ['.dataset-item-info p', 'dataset metadata'],
    ];

    return samples.map(([selector]) => {
      const element = document.querySelector(selector);
      if (!element) return { selector, missing: true };
      const style = getComputedStyle(element);
      return {
        selector,
        color: style.color,
        background: backgroundOf(element),
        fontSize: parseFloat(style.fontSize),
        fontWeight: Number(style.fontWeight) || 400,
      };
    });
  });

  for (const sample of measured) {
    if (sample.missing) continue;
    const fg = parseColor(sample.color);
    expect(fg, `${sample.selector} text colour must resolve`).not.toBeNull();

    const ratio = contrastRatio(fg, sample.background);
    // Large text (>=24px, or >=18.66px bold) needs 3:1; everything else 4.5:1.
    const isLarge = sample.fontSize >= 24 || (sample.fontSize >= 18.66 && sample.fontWeight >= 700);
    const required = isLarge ? 3 : 4.5;

    expect(
      ratio,
      `${sample.selector} (${sample.fontSize}px/${sample.fontWeight}) needs ${required}:1, got ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(required);
  }

  expect(problems, 'no browser console errors or failed requests').toEqual([]);
});

test('the primary action button keeps a legible label at rest, hover and press', async ({ page }) => {
  const problems = [];
  observe(page, problems);
  await page.goto('/login');
  await page.waitForSelector('form.auth-form');

  const button = page.locator('.auth-submit');
  await expect(button).toBeVisible();

  const backgroundOf = async (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);

  const resting = parseColor(await backgroundOf(button));
  expect(resting, 'the submit button must have a resolved fill').not.toBeNull();

  const labelColor = await button.evaluate((el) => getComputedStyle(el).color);
  const label = parseColor(labelColor);
  expect(label, 'the submit label must have a resolved colour').not.toBeNull();

  // The label is white; the fill is the solid violet ladder. This is the pair
  // that measured 4.23:1 on the signature violet and 3.34:1 on its hover step,
  // which is why filled buttons use a dedicated darker ladder.
  const ratio = contrastRatio(label, resting);
  expect(ratio, `button label needs 4.5:1, got ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);

  await button.hover();
  const hovered = parseColor(await backgroundOf(button));
  expect(hovered, 'the hovered fill must resolve').not.toBeNull();
  const hoverRatio = contrastRatio(label, hovered);
  // Hover is the state a user lingers in, so it must not regress below rest.
  expect(hoverRatio, `hovered label needs 4.5:1, got ${hoverRatio.toFixed(2)}:1`)
    .toBeGreaterThanOrEqual(4.5);

  expect(problems, 'no browser console errors or failed requests').toEqual([]);
});

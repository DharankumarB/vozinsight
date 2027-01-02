import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Accessibility invariants that live in the stylesheet.
 *
 * These are CSS-only regressions, so no component test can catch them: jsdom has
 * no layout engine and does not apply `styles.css` at all. A rule that quietly
 * removes a control's accessible name would pass every unit test in the project
 * and every build.
 *
 * The checks are deliberately narrow. They assert the specific property that
 * matters, not the whole rule, so a restyle does not fail them for no reason.
 */

const CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), 'styles.css');
const rawCss = readFileSync(CSS_PATH, 'utf8');

/**
 * Comments are stripped before parsing. Without this a comment sitting directly
 * above a rule is glued onto the front of its selector by the `[^{}]+` capture,
 * so `.sidebar-collapsed .sidebar` is looked up as
 * `/* ---- Collapsed desktop sidebar ---- *\/ .sidebar-collapsed .sidebar` and
 * never matches — the helper would report zero blocks and the test would pass
 * vacuously.
 */
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every declaration block whose selector list contains `selector`. */
function blocksFor(selector) {
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const selectors = m[1].split(',').map((s) => s.trim());
    if (selectors.includes(selector)) blocks.push(m[2]);
  }
  return blocks;
}

describe('the collapsed sidebar keeps its navigation labels', () => {
  /**
   * Collapsing the rail to 72px used to put `.nav-label` in the same
   * `display: none` group as the workspace label and the company lockup. That
   * takes the text out of the accessible name computation, and the nav link's
   * only other content is an `aria-hidden` glyph — so the link was left with no
   * name at all except a `title`, which never appears on a touch device and
   * cannot be triggered by a keyboard.
   */
  it('does not hide the nav label with display: none', () => {
    const blocks = blocksFor('.sidebar-collapsed .nav-label');
    expect(blocks.length, 'the collapsed nav label should have its own rule').toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block).not.toMatch(/display\s*:\s*none/);
    }
  });

  it('hides it visually instead, so assistive technology still reads it', () => {
    const block = blocksFor('.sidebar-collapsed .nav-label').join('\n');
    // The clip technique: out of the layout, still in the accessibility tree.
    expect(block).toMatch(/clip-path\s*:\s*inset\(50%\)/);
    expect(block).toMatch(/overflow\s*:\s*hidden/);
    expect(block).toMatch(/position\s*:\s*absolute/);
  });

  it('still collapses the rail, so the visual fix did not undo the layout one', () => {
    // Several blocks target this selector: the mobile drawer deliberately
    // restores 248px, so the assertion is that the 72px rail still exists
    // somewhere rather than that every block agrees.
    const blocks = blocksFor('.sidebar-collapsed .sidebar');
    expect(blocks.some((b) => /width\s*:\s*72px/.test(b))).toBe(true);
  });
});

describe('the sidebar logo is sized by height, not width', () => {
  /**
   * The logo asset is a 512x512 square. `width: min(100%, 104px); height: auto`
   * therefore rendered it at 104x104 — 28% of a 375px-tall landscape viewport,
   * and the reason the rail's contents came to ~390px and clipped.
   *
   * Constrained by height with `width: auto`, the replaced element's own
   * intrinsic ratio does the arithmetic, so the aspect ratio cannot drift
   * whatever the asset's dimensions are. A fixed width plus `height: auto` only
   * preserves the ratio by accident of the asset being square.
   */
  it('constrains height and lets width follow', () => {
    const block = blocksFor('.sidebar .brand-logo').join('\n');
    expect(block, 'the sidebar logo needs its own rule').not.toBe('');
    expect(block).toMatch(/height\s*:\s*\d+px/);
    expect(block).toMatch(/width\s*:\s*auto/);
  });

  it('does not pin a width, which would fight the intrinsic ratio', () => {
    for (const block of blocksFor('.sidebar .brand-logo')) {
      expect(block).not.toMatch(/(^|;)\s*width\s*:\s*\d+px/);
    }
  });

  it('is smaller in the collapsed rail than in the expanded one', () => {
    const heightOf = (selector) => {
      const match = blocksFor(selector).join('\n').match(/height\s*:\s*(\d+)px/);
      return match ? Number(match[1]) : null;
    };
    const expanded = heightOf('.sidebar .brand-logo');
    const collapsed = heightOf('.sidebar-collapsed .brand-logo');
    expect(expanded, 'the expanded logo must have a height').toBeGreaterThan(0);
    expect(collapsed, 'the rail logo must have a height').toBeGreaterThan(0);
    expect(collapsed, 'the rail logo must be smaller than the expanded one').toBeLessThan(expanded);
  });

  it('has its own size in the drawer, which is not the rail', () => {
    // The drawer is a full-width column, so its logo is the expanded size and not
    // the 32px rail size. Both rules exist; the point is that they differ.
    const heights = ['.sidebar .brand-logo', '.sidebar-collapsed .brand-logo']
      .map((selector) => blocksFor(selector).join('\n').match(/height\s*:\s*(\d+)px/)?.[1]);
    expect(new Set(heights).size, 'the two logo sizes must not be identical').toBe(2);
  });

  it('sizes the drawer logo separately from the rail', () => {
    // The mobile block used to set an unscoped `.brand-logo { max-width: 80px }`,
    // which also reached the auth page. It is now scoped to the sidebar.
    const unscoped = blocksFor('.brand-logo').filter((block) => /max-width\s*:\s*80px/.test(block));
    expect(unscoped, 'the 80px mobile cap must not be unscoped').toHaveLength(0);
  });
});

describe('the mobile drawer undoes the desktop rail', () => {
  /**
   * The collapse flag is persisted in localStorage. A user who collapsed the rail
   * on a laptop and then opened the app on a phone arrives with
   * `sidebar-collapsed` already on the shell, and every rule that reshapes the
   * 72px rail then applies to a 248px drawer.
   *
   * The visible symptom is the worst one: `.nav-label` is clipped to a pixel, so
   * the drawer opens with icons and no labels at all.
   */
  it('restores the clipped nav label inside the drawer', () => {
    const blocks = blocksFor('.sidebar-collapsed .nav-label');
    expect(blocks.length, 'the drawer needs its own rule for the nav label').toBeGreaterThan(1);
    const drawer = blocks.find((block) => /position\s*:\s*static/.test(block));
    expect(drawer, 'no rule restores the label inside the drawer').toBeTruthy();
    expect(drawer).toMatch(/clip-path\s*:\s*none/);
    expect(drawer).toMatch(/overflow\s*:\s*visible/);
    expect(drawer).toMatch(/width\s*:\s*auto/);
  });

  it('restores the full-size nav links inside the drawer', () => {
    const blocks = blocksFor('.sidebar-collapsed .nav-link');
    const drawer = blocks.find((block) => /justify-content\s*:\s*flex-start/.test(block));
    expect(drawer, 'no rule restores the link geometry inside the drawer').toBeTruthy();
    expect(drawer).toMatch(/width\s*:\s*auto/);
  });

  it('keeps the 72px rail rule, so the drawer fix did not undo the collapse', () => {
    const blocks = blocksFor('.sidebar-collapsed .sidebar');
    expect(blocks.some((b) => /width\s*:\s*72px/.test(b))).toBe(true);
    expect(blocks.some((b) => /width\s*:\s*248px/.test(b))).toBe(true);
  });
});

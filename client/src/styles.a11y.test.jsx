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

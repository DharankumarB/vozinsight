import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Motion invariants.
 *
 * These are stylesheet properties, so no component test can see them: jsdom has
 * no layout or animation engine. A looping animation added anywhere in the app
 * would pass every unit test and every build.
 *
 * The brief is specific — purposeful transitions, nothing distracting, nothing
 * computationally expensive, and reduced-motion respected. Each of those is a
 * property that can be checked statically, so each is checked here.
 */

const CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), 'styles.css');
const css = readFileSync(CSS_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every `@keyframes` block, by name. */
function keyframes() {
  const out = new Map();
  const re = /@keyframes\s+([\w-]+)\s*\{/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') depth -= 1;
      i += 1;
    }
    out.set(m[1], css.slice(re.lastIndex, i - 1));
  }
  return out;
}

/** Every declaration block, paired with its selector list. */
function blocks() {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    out.push({ selectors: m[1].trim(), body: m[2] });
  }
  return out;
}

describe('animations', () => {
  /**
   * Perpetual motion is only legitimate on a loading indicator.
   *
   * A shimmer or a spinner is the signal that something is still arriving, and it
   * stops the moment the content does — so its loop is bounded by the request,
   * not by the session. Everything else in a working tool must be a one-shot
   * transition into a resting state: an element that animates forever is a
   * distraction, and it keeps a compositor layer alive for as long as the tab is
   * open.
   *
   * The allowlist is by name rather than by a wildcard, so a new looping
   * animation has to justify itself here instead of inheriting an exemption.
   */
  // `spin` is the class on the `LoaderCircle` icons in ColumnFilterMenu and
  // ExportMenu, which rotate only while a request is in flight.
  const LOADING_ALLOWED = ['skeleton', 'spinner', 'spin', 'loading', 'progress'];

  it('loops only on loading indicators', () => {
    const looping = [];
    for (const { selectors, body } of blocks()) {
      const anim = body.match(/animation(?:-name)?\s*:\s*([^;]+)/);
      const longhand = body.match(/animation-iteration-count\s*:\s*infinite/);
      if (!anim && !longhand) continue;
      const value = (anim ? anim[1] : 'infinite').trim();
      if (!/\binfinite\b/.test(value) && !longhand) continue;
      for (const sel of selectors.split(',').map((s) => s.trim())) {
        const allowed = LOADING_ALLOWED.some((word) => sel.includes(word));
        if (!allowed) looping.push(`${sel} → ${value}`);
      }
    }
    expect(looping).toEqual([]);
  });

  it('only animates transform, opacity, colour and stroke properties', () => {
    // Animating width, height, top or margin re-runs layout every frame. On a
    // page with a dataset table that is a visible stutter, not a polish.
    const expensive = [];
    for (const [name, body] of keyframes()) {
      const props = [...body.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:/g)].map((m) => m[1]);
      for (const prop of props) {
        if (['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'padding'].includes(prop)) {
          expensive.push(`${name}: ${prop}`);
        }
      }
    }
    expect(expensive).toEqual([]);
  });

  it('defines every keyframe that an animation references', () => {
    // An undefined keyframe name is not an error — the element simply never
    // animates, which reads as "the transition is broken" with nothing to grep.
    const defined = new Set(keyframes().keys());
    const referenced = new Set();
    for (const { body } of blocks()) {
      const anim = body.match(/animation(?:-name)?\s*:\s*([^;]+)/);
      if (!anim) continue;
      const value = anim[1];
      // Skip shorthand keywords and timing functions.
      for (const token of value.split(/[\s,]+/)) {
        if (/^[a-z][\w-]*$/.test(token) && !['none', 'ease', 'linear', 'forwards', 'backwards', 'both', 'normal', 'reverse', 'alternate', 'infinite', 'running', 'paused', 'ease-in', 'ease-out', 'ease-in-out'].includes(token)) {
          if (!token.startsWith('cubic') && !token.startsWith('steps')) referenced.add(token);
        }
      }
    }
    const missing = [...referenced].filter((name) => !defined.has(name));
    expect(missing).toEqual([]);
  });
});

describe('reduced motion', () => {
  const reduced = css.match(/@media\s*\(prefers-reduced-motion\s*:\s*reduce\)\s*\{[\s\S]*?\n\}/g) || [];
  const reducedText = reduced.join('\n');

  it('has a reduced-motion block', () => {
    expect(reduced.length).toBeGreaterThan(0);
  });

  it('suppresses every animation, by name or by the universal override', () => {
    // Any selector carrying an `animation` must be covered inside a
    // reduced-motion block, or a vestibular-sensitive user gets exactly the
    // motion the preference exists to prevent.
    //
    // Coverage can be by name or by the blanket `*` rule, which is the
    // conventional way to do this and is what the stylesheet actually uses. An
    // earlier version of this test only looked for literal selector matches and
    // so reported `.skeleton` and `.spinner` as unprotected when the universal
    // rule already covered them — a false alarm, not a defect.
    const blanket = reduced.some(
      (block) => /(^|[,{\s])\*(\s*,|\s*\{)/.test(block)
        && /animation-iteration-count\s*:\s*1/.test(block),
    );

    const animated = blocks()
      .filter(({ selectors, body }) => /animation\s*:/.test(body) && !/animation\s*:\s*none/.test(body))
      .map(({ selectors }) => selectors);

    const unprotected = animated.filter(
      (selectors) => !selectors.split(',').some((sel) => reducedText.includes(sel.trim())),
    );
    expect(unprotected.length === 0 || blanket).toBe(true);
  });

  it('leaves transitions off as well, not just keyframe animations', () => {
    // A hover transform still moves under the pointer even with keyframes
    // disabled, and that is exactly the motion the preference is about.
    expect(reducedText).toMatch(/transition\s*:\s*none/);
  });
});

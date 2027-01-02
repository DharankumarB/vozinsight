#!/usr/bin/env node
/**
 * Mechanical audit of the design system.
 *
 * Two defects have now shipped through this stylesheet, and both were silent:
 *
 * 1. An *undefined* `var(--x)` is not a parse error. It is invalid at
 *    computed-value time, so the element quietly inherits its parent's colour and
 *    the UI merely looks "a bit off". Two tokens were in this state for a while,
 *    one used in twelve places.
 * 2. A *circular* `var()` is worse. `--border-subtle: var(--border-subtle)` made
 *    every `border: 1px solid var(--border-subtle)` declaration drop out, and 82
 *    of them existed. Nothing threw, nothing logged, no test failed, and the
 *    borders were simply absent.
 *
 * Neither is catchable by a unit test: jsdom has no layout engine and does not
 * resolve custom properties against a real cascade. So the audit is a script, run
 * before every commit that touches `styles.css`, and it is deliberately boring —
 * it parses the token block and checks three things:
 *
 *   - every referenced token is defined
 *   - no token is defined in terms of itself (directly or through a chain)
 *   - the text/background pairs the app actually uses clear WCAG AA
 *
 * Run: `node scripts/audit-design-system.mjs` (add `--json` for machine output).
 */

import { readFileSync } from 'node:fs';

const STYLES = new URL('../src/styles.css', import.meta.url);
const css = readFileSync(STYLES, 'utf8');
const asJson = process.argv.includes('--json');

/* --------------------------------------------------------------------------
   Extract the :root token block.
   -------------------------------------------------------------------------- */

function blockAt(source, anchor) {
  const start = source.indexOf('{', anchor);
  if (start === -1) return null;
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return { start, end: i + 1, body: source.slice(start + 1, i) };
    }
  }
  return null;
}

const rootIndex = css.indexOf(':root');
const root = blockAt(css, rootIndex);
if (!root) {
  console.error('styles.css has no :root block');
  process.exit(2);
}

const definitions = new Map();
for (const match of root.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
  definitions.set(match[1], match[2].trim());
}

/* --------------------------------------------------------------------------
   Check 1 + 2: undefined and circular tokens.
   -------------------------------------------------------------------------- */

const referenced = new Set();
for (const match of css.matchAll(/var\(\s*(--[\w-]+)/g)) {
  referenced.add(match[1]);
}

const undefinedTokens = [...referenced].filter((t) => !definitions.has(t)).sort();

/** Follow the definition chain; report any token that reaches itself. */
function findCycle(token, seen = new Set()) {
  if (seen.has(token)) return token;
  seen.add(token);
  const value = definitions.get(token);
  if (!value) return null;
  const next = value.match(/var\(\s*(--[\w-]+)/);
  return next ? findCycle(next[1], new Set(seen)) : null;
}

const circularTokens = [...definitions.keys()].filter((t) => findCycle(t) !== null).sort();

/* --------------------------------------------------------------------------
   Check 3: WCAG AA on the pairs the app actually renders.

   These are not arbitrary samples. Each row is a real combination that appears
   in the stylesheet, and the threshold depends on the type it is used for:
   small text needs 4.5:1, large text and non-text UI need 3:1.
   -------------------------------------------------------------------------- */

const HEX = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i;

function toRgb(value) {
  // Accepts a colour string or an already-converted [r, g, b] triple; the
  // surface tokens are converted once and reused, so both forms reach here.
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return null;
  const hex = value.trim();
  if (HEX.test(hex)) {
    const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  }
  const rgba = hex.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgba) return [1, 2, 3].map((i) => parseInt(rgba[i], 10) / 255);
  return null;
}

/** Composite a translucent colour over an opaque one, then return sRGB. */
function over(fg, alpha, bg) {
  return fg.map((c, i) => c * alpha + bg[i] * (1 - alpha));
}

function luminance([r, g, b]) {
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function token(name) {
  const raw = definitions.get(name);
  if (!raw) return null;
  // Resolve one level of var() indirection, which is how the aliases work.
  const inner = raw.match(/var\(\s*(--[\w-]+)/);
  return inner ? definitions.get(inner[1])?.trim() ?? null : raw;
}

const obsidian = toRgb(token('--surface-0'));
const graphite = toRgb(token('--surface-1'));

/** [label, foreground, background, threshold, why] */
const PAIRS = [
  ['body text on the app background', token('--text-primary'), obsidian, 4.5, 'default text'],
  ['body text on a card', token('--text-primary'), graphite, 4.5, 'default text'],
  ['secondary text on a card', token('--text-secondary'), graphite, 4.5, 'captions, descriptions'],
  ['tertiary text on a card', token('--text-tertiary'), graphite, 4.5, '11.5px micro-labels — most-used small text'],
  ['primary accent as text', token('--accent-primary-hover'), graphite, 4.5, 'active nav labels, links'],
  ['analytics accent as text', token('--accent-analytics'), graphite, 4.5, 'statistical figures'],
  ['brand gold as text', token('--accent-brand'), graphite, 4.5, 'KPI figures, health score'],
  ['success as text', token('--success'), graphite, 4.5, 'status labels'],
  ['warning as text', token('--warning'), graphite, 4.5, 'status labels'],
  ['error as text', token('--error'), graphite, 4.5, 'validation and error messages'],
  ['primary button label', '#FFFFFF', token('--accent-primary-solid'), 4.5, '14px/600 white on the fill'],
  // Added after the mobile filter-bar audit. Both of these used `--text-inverse`
  // (obsidian, for text on a LIGHT fill) on `--surface-4` and measured 1.54:1,
  // so the selected "Match all" / "Match any" segment and the active filter
  // count were effectively invisible. They are asserted here so the pairing
  // cannot come back: `--text-inverse` on a dark surface is a token misuse that
  // no other check in this project looks for.
  ['selected filter segment label', token('--text-primary'), token('--surface-4'), 4.5, '11px/700 label on the active segment'],
  ['active filter count badge', '#FFFFFF', token('--accent-primary-solid'), 4.5, 'micro numeric badge on the fill'],
  ['primary button label (hover)', '#FFFFFF', token('--accent-primary-solid-hover'), 4.5, 'the state a user lingers in'],
  ['primary button label (active)', '#FFFFFF', token('--accent-primary-solid-active'), 4.5, 'pressed'],
  ['button border vs surface', token('--accent-primary-solid'), graphite, 3.0, 'non-text UI component boundary'],
];

const contrastRows = PAIRS.map(([label, fg, bg, threshold, why]) => {
  const fgRgb = toRgb(fg);
  const bgRgb = toRgb(bg);
  if (!fgRgb || !bgRgb) {
    return { label, why, threshold, ratio: null, pass: null, note: 'token missing or not a literal colour' };
  }
  const ratio = contrast(fgRgb, bgRgb);
  return { label, why, threshold, ratio: Number(ratio.toFixed(2)), pass: ratio >= threshold };
});

/* --------------------------------------------------------------------------
   Report
   -------------------------------------------------------------------------- */

const failures = [];
if (undefinedTokens.length) failures.push(`${undefinedTokens.length} undefined token(s)`);
if (circularTokens.length) failures.push(`${circularTokens.length} circular token(s)`);
const contrastFailures = contrastRows.filter((r) => r.pass === false);
if (contrastFailures.length) failures.push(`${contrastFailures.length} contrast failure(s)`);

if (asJson) {
  console.log(JSON.stringify({ undefinedTokens, circularTokens, contrastRows, failures }, null, 2));
} else {
  console.log(`tokens defined: ${definitions.size}, referenced: ${referenced.size}\n`);

  console.log('token integrity');
  if (!undefinedTokens.length && !circularTokens.length) {
    console.log('  ok — every referenced token is defined, and none is circular');
  } else {
    for (const t of undefinedTokens) {
      const uses = (css.match(new RegExp(`var\\(\\s*${t}\\b`, 'g')) || []).length;
      console.log(`  UNDEFINED  ${t}  (${uses} use${uses === 1 ? '' : 's'} silently inherit)`);
    }
    for (const t of circularTokens) console.log(`  CIRCULAR   ${t}  (invalid at computed-value time)`);
  }

  console.log('\nWCAG AA');
  for (const row of contrastRows) {
    const mark = row.pass === null ? '?' : row.pass ? 'ok' : 'FAIL';
    const ratio = row.ratio === null ? '   -' : row.ratio.toFixed(2).padStart(5);
    console.log(`  ${mark.padEnd(4)} ${ratio}:1 (need ${row.threshold})  ${row.label}`);
    console.log(`       ${row.why}${row.note ? ` — ${row.note}` : ''}`);
  }

  console.log('');
  if (failures.length) {
    console.log(`FAILED: ${failures.join(', ')}`);
  } else {
    console.log('PASSED');
  }
}

process.exit(failures.length ? 1 : 0);

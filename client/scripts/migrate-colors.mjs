/**
 * One-shot migration: hardcoded colour literals -> design tokens.
 *
 * The stylesheet had 599 hex literals across 270 distinct values, with at least
 * three overlapping palettes (navy, warm charcoal, and ~20 near-duplicate greys)
 * and no consistent rule for which one a given page used. That is what makes an
 * app look assembled rather than designed, and it is why the palette could not be
 * changed by editing a few variables.
 *
 * The migration classifies each literal by the PROPERTY it is used with, because
 * the same hex means different things in different positions:
 *
 *   background / background-color  -> a surface ramp step
 *   color                          -> text ramp, or an accent if saturated
 *   border* / outline*             -> a border step
 *
 * Classifying by property rather than by value is what keeps this safe: `#8e8793`
 * as a `color` is secondary text, but the same value as a `background` would be a
 * surface. A value-only map could not tell those apart.
 *
 * Run with --dry to print the decisions without writing.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const DRY = process.argv.includes('--dry');
const FILES = ['src/styles.css', 'src/pages/About.css'];

const SURFACES = {
  'surface-0': '#0B0D12',
  'surface-1': '#151923',
  'surface-2': '#1B2030',
  'surface-3': '#232838',
  'surface-4': '#2C3243',
};
const TEXT = {
  'text-primary': '#F4F5F8',
  'text-secondary': '#A7ADBC',
  'text-tertiary': '#767E90',
};

/** Accent family -> its border token, so a saturated border stays an accent. */
const ACCENT_BORDER = {
  'accent-primary': 'accent-primary-border',
  'accent-brand': 'accent-brand-border',
  'accent-analytics': 'accent-analytics-border',
  'success': 'success-border',
  'warning': 'warning-border',
  'error': 'error-border',
};
const ACCENTS = {
  'accent-primary': '#8B5CF6',
  'accent-brand': '#D4AF37',
  'accent-analytics': '#22D3EE',
  'success': '#34D399',
  'warning': '#FBBF24',
  'error': '#F87171',
};

/* ---------- colour maths ---------- */

function parseHex(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 4) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  if (h.length !== 6) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const srgbToLinear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

function toLab([r, g, b]) {
  const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = (R * 0.2126 + G * 0.7152 + B * 0.0722) / 1.00000;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const dist = (a, b) => {
  const A = toLab(a), B = toLab(b);
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
};

function nearest(rgb, palette) {
  let best = null, bestD = Infinity;
  for (const [name, hex] of Object.entries(palette)) {
    const d = dist(rgb, parseHex(hex));
    if (d < bestD) { bestD = d; best = name; }
  }
  return best;
}

/** Relative luminance, 0..1. */
function luminance([r, g, b]) {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

/** HSV hue in degrees, plus saturation 0..1. */
function hueSat([r, g, b]) {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max];
}

/** Which accent family a saturated colour belongs to. */
function accentFor(rgb) {
  const [h, s] = hueSat(rgb);
  const L = luminance(rgb);
  // An accent has to be *visible*. Saturation alone is not enough: #51483a is a
  // warm-tinted divider and #2f4a6b a navy panel edge, and promoting either to a
  // bright gold or violet border would repaint every edge in the app. Requiring
  // lightness as well as saturation keeps dark muted tints neutral while still
  // catching genuine highlights like #39c9f0 (s .76) and #9c8750 (s .49, L .24).
  const isAccent = s >= 0.60 || (s >= 0.35 && L >= 0.12);
  if (!isAccent) return null;
  if (h >= 240 && h <= 300) return 'accent-primary';   // violet / purple
  if (h >= 200 && h < 240) return 'accent-primary';    // blue-violet leans primary
  if (h >= 170 && h < 200) return 'accent-analytics';  // cyan / teal
  if (h >= 120 && h < 170) return 'success';           // green
  if (h >= 35 && h < 70) return 'accent-brand';        // gold / amber
  if (h >= 20 && h < 35) return 'warning';             // orange
  if (h >= 70 && h < 120) return 'success';            // yellow-green
  return 'error';                                       // reds and magentas
}

/* ---------- classification ---------- */

const BG_PROPS = /^(background|background-color)$/;
const COLOR_PROPS = /^(color|-webkit-text-fill-color)$/;
const BORDER_PROPS = /^(border|border-top|border-right|border-bottom|border-left|border-color|border-top-color|border-right-color|border-bottom-color|border-left-color|outline|outline-color)$/;
const ACCENT_PROPS = /^(accent-color|caret-color)$/;
const SKIP_PROPS = /^(box-shadow|text-shadow|filter|background-image|background-clip|background-position|background-size|background-repeat|background-origin|background-attachment|background-blend-mode|mask|clip-path|stroke-dasharray|transition|animation|content|src|url)$/;

function borderFor(rgb) {
  const L = luminance(rgb);
  if (L < 0.030) return 'border-subtle';
  if (L < 0.085) return 'border-default';
  return 'border-strong';
}

function classify(prop, hex) {
  const rgb = parseHex(hex);
  if (!rgb) return null;

  if (BG_PROPS.test(prop)) {
    return { token: nearest(rgb, SURFACES), why: 'background -> surface ramp' };
  }
  if (COLOR_PROPS.test(prop)) {
    // Near-black used as a *foreground* is the label on a filled accent button
    // (`.auth-submit` is gold with #19160e text), not a dark accent.
    if (luminance(rgb) < 0.03) return { token: 'text-inverse', why: 'near-black foreground -> inverse text' };
    const accent = accentFor(rgb);
    if (accent) return { token: accent, why: `saturated -> ${accent}` };
    return { token: nearest(rgb, TEXT), why: 'unsaturated -> text ramp' };
  }
  if (ACCENT_PROPS.test(prop)) {
    const accent = accentFor(rgb) || 'accent-primary';
    return { token: accent, why: `form accent -> ${accent}` };
  }
  if (BORDER_PROPS.test(prop)) {
    // A saturated border is an accent border (focus rings, active states), not a
    // neutral edge. An unsaturated one is a real divider.
    const accent = accentFor(rgb);
    if (accent) return { token: ACCENT_BORDER[accent], why: `saturated border -> ${ACCENT_BORDER[accent]}` };
    return { token: borderFor(rgb), why: 'border -> border ramp' };
  }
  return null;
}

/* ---------- driver ---------- */

const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const DECL = /([a-z-]+)\s*:\s*([^;{}]+);/g;

const report = [];
let changed = 0, skipped = 0;

/**
 * Byte range of the `@media print` block, which must be left alone.
 *
 * Printing is a genuine light theme: white paper, near-black ink, grey rules.
 * Migrating it would map `background: #fff` onto the lightest *surface* step and
 * `color: #111` onto inverse text, turning a printed report into a dark page.
 * The print palette is intentional and stays literal.
 */
function printRange(src) {
  const start = src.indexOf('@media print');
  if (start === -1) return null;
  let depth = 0, i = src.indexOf('{', start);
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return [start, i + 1]; }
  }
  return [start, src.length];
}

for (const file of FILES) {
  const src = readFileSync(file, 'utf8');
  const print = printRange(src);
  let out = '';
  let last = 0;
  let m;

  while ((m = DECL.exec(src)) !== null) {
    const [full, prop, value] = m;
    if (print && m.index >= print[0] && m.index < print[1]) { HEX.lastIndex = 0; continue; }
    if (SKIP_PROPS.test(prop) || !HEX.test(value)) { HEX.lastIndex = 0; continue; }
    if (prop === 'background' && /gradient|url\(|,/.test(value)) { HEX.lastIndex = 0; continue; }
    HEX.lastIndex = 0;

    let newValue = value;
    let any = false;
    newValue = newValue.replace(HEX, (hex) => {
      const digits = hex.length - 1;
      if (digits === 4 || digits === 8) { skipped++; return hex; }  // alpha hex: handled by hand
      const decision = classify(prop, hex);
      if (!decision) { skipped++; return hex; }
      any = true;
      report.push({ file, prop, hex: hex.toLowerCase(), token: decision.token, why: decision.why });
      return `var(--${decision.token})`;
    });

    if (any) {
      changed++;
      out += src.slice(last, m.index) + `${prop}: ${newValue};`;
      last = m.index + full.length;
    }
  }
  out += src.slice(last);

  if (!DRY) writeFileSync(file, out);
}

/* ---------- report ---------- */

const byToken = {};
for (const r of report) byToken[r.token] = (byToken[r.token] || 0) + 1;

console.log(`declarations changed: ${changed}`);
console.log(`literals replaced:    ${report.length}`);
console.log(`literals left alone:  ${skipped} (alpha hex / unsupported property)`);
console.log('\n--- replacements by token ---');
for (const [t, n] of Object.entries(byToken).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(4)}  var(--${t})`);
}

if (DRY) {
  console.log('\n--- sample decisions (first 40) ---');
  for (const r of report.slice(0, 40)) {
    console.log(`  ${r.file.replace('src/', '')}  ${r.prop.padEnd(14)} ${r.hex.padEnd(9)} -> var(--${r.token})   [${r.why}]`);
  }
}

/**
 * The shared number-format engine: one implementation, three import paths.
 *
 * This suite exists because of a production failure, not a hypothetical one. The
 * engine used to live at `server/src/services/numberFormat.js` and the browser
 * imported it through the npm workspace symlink. That link is created by
 * `npm install` at the repo root — and Vercel's project root directory is
 * `client/`, so its install ran inside `client/`, never created the link, and the
 * production build died with "Rollup failed to resolve import
 * @vozinsight/server/src/services/numberFormat.js". Every local build passed,
 * because every local install ran at the root.
 *
 * The engine now lives in `shared/` and the client resolves it through a Vite alias
 * that points at the file on disk, so resolution no longer depends on how the
 * install was run.
 *
 * These tests pin the two properties that matter and that a future refactor could
 * silently destroy:
 *
 * 1. **There is still exactly one implementation.** Not "the two behave the same
 *    today" — the same function object, reachable from the client, the server and
 *    the shared package. Two copies that agree today drift the first time someone
 *    fixes an edge case in one of them, and the symptom is a grid showing
 *    ₹1,23,456.78 while the exported XLSX opens as ₹123456.78.
 * 2. **The shared package stays browser-safe.** It must never grow a Node built-in
 *    or a server dependency, because the browser bundles it.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as shared from '@vozinsight/shared';
import * as serverShim from '../src/services/numberFormat.js';
import * as clientSurface from '../../client/src/components/spreadsheet/numberFormat.js';

const CATEGORIES = [
  'general',
  'number',
  'currency',
  'accounting',
  'percentage',
  'date',
  'time',
  'scientific',
  'fraction',
  'custom',
];

/**
 * The stored format each category needs to be rendered at all.
 *
 * A category name alone is not enough to draw anything: `currency` needs a currency
 * code and `custom` needs a pattern. These are the shapes a user actually saves, so
 * each one exercises a real rendering path rather than a default.
 */
const STORED_FORMATS = {
  general: { category: 'general' },
  number: { category: 'number', decimals: 0 },
  currency: { category: 'currency', currency: 'INR', decimals: 2 },
  accounting: { category: 'accounting', currency: 'INR', decimals: 2 },
  percentage: { category: 'percentage', decimals: 2 },
  date: { category: 'date', pattern: 'dd/mm/yyyy' },
  time: { category: 'time', pattern: 'hh:mm' },
  scientific: { category: 'scientific' },
  fraction: { category: 'fraction' },
  custom: { category: 'custom', pattern: '#,##0.00;[Red](#,##0.00)' },
};

/** A representative value for each category, chosen to exercise a real code path. */
const SAMPLE = {
  general: 1234567.89,
  number: 1234567.89,
  currency: 1234567.89,
  accounting: -1234567.89,
  percentage: 0.1875,
  date: '2024-03-15',
  time: '2024-03-15T09:30:00.000Z',
  scientific: 1234567.89,
  fraction: 3.75,
  custom: 1234567.89,
};

test('the ten number-format categories are all present', () => {
  assert.deepEqual([...shared.NUMBER_CATEGORIES].sort(), [...CATEGORIES].sort());
  assert.equal(shared.NUMBER_CATEGORIES.length, 10);
});

test('the client, the server and the shared package are the same implementation', () => {
  // Object identity, not behavioural equivalence. This is the assertion that makes
  // "one implementation" a fact rather than a hope.
  assert.equal(clientSurface.formatValue, shared.formatValue);
  assert.equal(serverShim.formatValue, shared.formatValue);
  assert.equal(clientSurface.parseNumberFormat, shared.parseNumberFormat);
  assert.equal(serverShim.parseNumberFormat, shared.parseNumberFormat);
  assert.equal(clientSurface.numberFormatToXlsx, shared.numberFormatToXlsx);
  assert.equal(serverShim.numberFormatToXlsx, shared.numberFormatToXlsx);
  assert.equal(clientSurface.NUMBER_CATEGORIES, shared.NUMBER_CATEGORIES);
});

test('the server shim re-exports exactly the shared surface', () => {
  const a = Object.keys(serverShim).sort();
  const b = Object.keys(shared).sort();
  assert.deepEqual(a, b, 'the shim must not add or drop an export');
  assert.equal(a.length, 37);
});

test('every category renders identically through the client and the server', () => {
  for (const category of CATEGORIES) {
    // The grid renders through `formatValue(value, columnType, numberFormat, options)`.
    // `columnType` is accepted for API compatibility and unused by the engine, so it
    // is passed as `'auto'` exactly as the grid does — passing the format itself here
    // would leave `numberFormat` undefined and make every category fall through to
    // `general`, which returns the value unchanged and would let this test pass while
    // proving nothing.
    const format = shared.sanitizeStoredNumberFormat(STORED_FORMATS[category]);
    // `general` is the "no format" category, so the sanitizer returns null for it and
    // the engine falls through to the plain string. That is the documented behaviour,
    // not a failure, so a null is acceptable only there.
    if (category === 'general') {
      assert.equal(format, null, 'general sanitizes to no format');
    } else {
      assert.ok(format, `${category} produced no usable format`);
    }
    const value = SAMPLE[category];
    const fromClient = clientSurface.formatValue(value, 'auto', format);
    const fromServer = serverShim.formatValue(value, 'auto', format);
    assert.equal(
      fromClient,
      fromServer,
      `${category} renders differently on the client and the server`,
    );
    // A category that rendered nothing at all would pass the equality above while
    // being broken, so the result must be a real string.
    assert.equal(typeof fromClient, 'string');
  }
});

test('the parity test is not vacuous: nine of the ten categories really transform the value', () => {
  // The assertion above compares three paths, so if all three returned the raw input
  // it would still pass. This test is the guard against that: it pins that the
  // categories that are supposed to format actually change the text.
  let formatted = 0;
  for (const category of CATEGORIES) {
    const format = shared.sanitizeStoredNumberFormat(STORED_FORMATS[category]);
    const value = SAMPLE[category];
    const rendered = shared.formatValue(value, 'auto', format);
    const raw = String(value);
    if (category === 'general') {
      // `general` is identity by design — it is the "no format" category, and the
      // sanitizer returns null for it, so the engine has nothing to apply.
      assert.equal(rendered, raw, 'general must leave the value unchanged');
    } else {
      assert.notEqual(
        rendered,
        raw,
        `${category} must transform the value; rendering it as the raw string means the format was never applied`,
      );
      formatted += 1;
    }
  }
  assert.equal(formatted, 9, 'nine of the ten categories must actually format');
});

test('the client adds its own surface on top of the shared engine', () => {
  // The client file is not a second engine; it is the engine plus the client's own
  // presets, descriptions and display helper.
  assert.equal(typeof clientSurface.displayFormatted, 'function');
  assert.equal(typeof shared.displayFormatted, 'undefined');
  assert.ok(Array.isArray(clientSurface.NUMBER_FORMAT_PRESETS), 'the client owns the preset list');
  assert.equal(
    clientSurface.NUMBER_FORMAT_PRESETS.some((preset) => preset.category === 'custom'),
    true,
    'the custom preset must be offered, since custom is one of the ten categories',
  );
});

test('the shared engine has no imports at all', () => {
  // Zero imports is what makes it safe to bundle into a browser: there is nothing
  // it could pull in. If this ever becomes non-zero, the browser build starts
  // depending on whatever it imports.
  const source = readFileSync(
    new URL('../../shared/src/numberFormat.js', import.meta.url),
    'utf8',
  );
  const imports = source.match(/^\s*(?:import|export)\s+[^;]*?from\s+['"][^'"]+['"]/gm) || [];
  assert.deepEqual(imports, [], `the shared engine must not import anything, found: ${imports.join(' | ')}`);
  assert.equal(/require\s*\(/.test(source), false, 'the shared engine must not call require');
});

test('the shared engine references no Node built-in, Mongoose or secret', () => {
  const source = readFileSync(
    new URL('../../shared/src/numberFormat.js', import.meta.url),
    'utf8',
  );
  for (const forbidden of ['mongoose', 'process.env', 'node:fs', 'node:path', 'node:child_process', 'MONGODB_URI']) {
    assert.equal(
      source.includes(forbidden),
      false,
      `the shared engine must not reference ${forbidden}; it is bundled into the browser`,
    );
  }
});

test('the shared package declares a browser-safe exports map', async () => {
  const { readFileSync: read } = await import('node:fs');
  const manifest = JSON.parse(read(new URL('../../shared/package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.name, '@vozinsight/shared');
  assert.equal(manifest.type, 'module');
  assert.ok(manifest.exports['.'], 'the package must expose a root entry');
  assert.equal(
    manifest.dependencies,
    undefined,
    'a shared package with dependencies is a shared package that can drag a server dependency into the browser',
  );
});

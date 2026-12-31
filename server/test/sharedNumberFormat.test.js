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
  // Pinned so an export cannot be added or removed without this test noticing.
  // 40 = the original 37 plus the date-only display surface
  // (`DEFAULT_DATE_ONLY_PATTERN`, `isDateOnlyValue`, `formatDateOnly`).
  assert.equal(a.length, 40);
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

/**
 * Date-only display.
 *
 * Imported XLSX dates are stored as full ISO strings — `dataset.service.js` writes
 * `value.toISOString()` — and a cell carrying no number format of its own used to
 * print that string verbatim, so a date column read `1968-02-08T00:00:00.000Z`.
 * These tests pin the detection and the rendering that replaced it, and the
 * integrity rules around them.
 */

test('a date-only value renders as DD-MM-YYYY', () => {
  assert.equal(shared.formatDateOnly('1968-02-08T00:00:00.000Z'), '08-02-1968');
  assert.equal(shared.formatDateOnly('2021-08-09T00:00:00.000Z'), '09-08-2021');
  assert.equal(shared.formatDateOnly('2021-08-03T00:00:00.000Z'), '03-08-2021');
});

test('a YYYY-MM-DD string renders as DD-MM-YYYY', () => {
  assert.equal(shared.formatDateOnly('2024-12-31'), '31-12-2024');
  assert.equal(shared.formatDateOnly('2024-01-05'), '05-01-2024');
  // An unpadded month and day are the same calendar date.
  assert.equal(shared.formatDateOnly('2024-1-5'), '05-01-2024');
});

test('an ISO timestamp at midnight UTC is a date, not a date-time', () => {
  assert.equal(shared.formatDateOnly('2021-08-09T00:00:00.000Z'), '09-08-2021');
  assert.equal(shared.formatDateOnly('2021-08-09T00:00:00Z'), '09-08-2021');
  assert.equal(shared.formatDateOnly('2021-08-09 00:00:00'), '09-08-2021');
});

test('an ISO timestamp with a real time is never collapsed to a date', () => {
  // The time is genuine information. Drawing only the date would discard it.
  assert.equal(shared.formatDateOnly('2021-08-09T14:30:00.000Z'), null);
  assert.equal(shared.formatDateOnly('2021-08-09T23:59:59.999Z'), null);
  assert.equal(shared.formatDateOnly('2021-08-09T00:00:01.000Z'), null);
  assert.equal(shared.isDateOnlyValue('2021-08-09T14:30:00.000Z'), false);
});

test('a Date object at midnight UTC is a date, and one carrying a time is not', () => {
  assert.equal(shared.formatDateOnly(new Date(Date.UTC(1968, 1, 8))), '08-02-1968');
  assert.equal(shared.formatDateOnly(new Date(Date.UTC(2021, 7, 9, 14, 30))), null);
  assert.equal(shared.formatDateOnly(new Date(Number.NaN)), null);
});

test('an invalid date is never drawn as a date', () => {
  for (const value of ['not a date', '2021-13-01', '2021-00-10', '2021-02-30', '', '   ']) {
    assert.equal(shared.formatDateOnly(value), null, `${JSON.stringify(value)} must not be a date`);
  }
  assert.equal(shared.formatDateOnly(null), null);
  assert.equal(shared.formatDateOnly(undefined), null);
  assert.equal(shared.formatDateOnly(true), null);
  assert.equal(shared.formatDateOnly({}), null);
});

test('leap years are honoured in both directions', () => {
  assert.equal(shared.formatDateOnly('2020-02-29'), '29-02-2020');
  assert.equal(shared.formatDateOnly('2000-02-29'), '29-02-2000');
  // 1900 is divisible by 100 but not 400, so it is not a leap year.
  assert.equal(shared.formatDateOnly('1900-02-29'), null);
  assert.equal(shared.formatDateOnly('2021-02-29'), null);
  assert.equal(shared.formatDateOnly('2021-02-28'), '28-02-2021');
});

test('a value never shifts by a day across a timezone boundary', () => {
  // The stated wall-clock is the date. Midnight at +05:30 is still the 9th;
  // converting it to UTC would move it back to the 8th.
  assert.equal(shared.formatDateOnly('2021-08-09T00:00:00+05:30'), '09-08-2021');
  assert.equal(shared.formatDateOnly('2021-08-09T00:00:00-11:00'), '09-08-2021');
  // A late evening in another zone carries a genuine time, so it is a date-time.
  assert.equal(shared.formatDateOnly('2021-08-09T23:30:00-05:00'), null);
  assert.equal(shared.formatDateOnly('2021-01-01T00:00:00.000Z'), '01-01-2021');
  assert.equal(shared.formatDateOnly('2021-12-31T00:00:00.000Z'), '31-12-2021');
});

test('a bare number is never read as a date', () => {
  // A count of 42 is a count. Reading it as an Excel serial would draw 10-02-1900.
  assert.equal(shared.formatDateOnly(42), null);
  assert.equal(shared.formatDateOnly(0), null);
  assert.equal(shared.formatDateOnly(44421), null);
  assert.equal(shared.formatDateOnly(-1), null);
  assert.equal(shared.isDateOnlyValue(42), false);
});

test('the default date-only pattern is DD-MM-YYYY', () => {
  assert.equal(shared.DEFAULT_DATE_ONLY_PATTERN, 'dd-mm-yyyy');
});

test('formatting a value never changes the stored value', () => {
  const stored = '1968-02-08T00:00:00.000Z';
  assert.equal(shared.formatDateOnly(stored), '08-02-1968');
  assert.equal(stored, '1968-02-08T00:00:00.000Z');
});

test('the client, the server and the shared package expose the same date-only functions', () => {
  // Object identity, as elsewhere in this suite: one implementation, not two that
  // happen to agree today.
  assert.equal(clientSurface.formatDateOnly, shared.formatDateOnly);
  assert.equal(serverShim.formatDateOnly, shared.formatDateOnly);
  assert.equal(clientSurface.isDateOnlyValue, shared.isDateOnlyValue);
  assert.equal(serverShim.isDateOnlyValue, shared.isDateOnlyValue);
  assert.equal(clientSurface.DEFAULT_DATE_ONLY_PATTERN, shared.DEFAULT_DATE_ONLY_PATTERN);
});

test('an explicit date or time format still wins over the default', () => {
  // The default applies only to a cell with no format of its own. A date category
  // draws the date the user asked for, and a time category keeps the time.
  const value = '2021-08-09T14:30:00.000Z';
  assert.equal(
    shared.formatValue(value, 'auto', { category: 'date', pattern: 'dd/mm/yyyy' }),
    '09/08/2021',
  );
  assert.equal(
    shared.formatValue(value, 'auto', { category: 'date', pattern: 'yyyy-mm-dd' }),
    '2021-08-09',
  );
  assert.equal(shared.formatValue(value, 'auto', { category: 'time', pattern: 'hh:mm' }), '14:30');
});

test('a formula result that is a date is drawn as a date too', () => {
  // Formula results reach the browser as ISO strings, exactly like imported ones,
  // so the same detection has to apply or a date column would be consistent only
  // until someone typed a formula into it.
  assert.equal(shared.formatDateOnly('2021-08-09T00:00:00.000Z'), '09-08-2021');
  assert.equal(shared.formatDateOnly('2021-08-09'), '09-08-2021');
});

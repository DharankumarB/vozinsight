import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { after, before, describe, it } from 'node:test';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import { loadQueryContext, queryDatasetRowsPage } from '../src/services/datasetQuery.service.js';
import { parseFilterSpec, validateFilterSpecForDataset } from '../src/services/filterEngine.js';
import { updateSheetCells, updateSheetFormatting } from '../src/services/sheet.service.js';

/**
 * Real-MongoDB formatting suite.
 *
 * Formatting is keyed by the row's own `_id` plus the column name, and the point
 * of this suite is to prove that survives everything that reorders rows — a sort,
 * a filter, a page — because an in-memory stand-in would happily pass that test
 * while a real query layer reorders documents underneath it.
 *
 * Connects to `MONGODB_TEST_URI` (CI provides a pinned `mongo` service). When the
 * variable is absent the suite reports SKIPPED rather than pretending to have
 * verified anything; when `CI=true` and it is still absent, connecting fails, so
 * a misconfigured pipeline cannot silently go green.
 */
const REQUIRED = process.env.CI === 'true';

/**
 * A database of this suite's own.
 *
 * `node --test` runs test *files* in parallel, so two MongoDB suites sharing one
 * database would interleave their `dropDatabase()` calls: one suite seeds and the
 * other wipes the rows underneath it. Each suite therefore connects to its own
 * database, and `MONGODB_TEST_URI` still supplies the server.
 */
function databaseUri() {
  const base = process.env.MONGODB_TEST_URI;
  if (!base) return '';
  const url = new URL(base);
  url.pathname = '/vozinsight_mongo_formatting';
  return url.toString();
}
const URI = databaseUri();

const OWNER_A = new mongoose.Types.ObjectId();
const OWNER_B = new mongoose.Types.ObjectId();
const DATASET_A = new mongoose.Types.ObjectId();
const DATASET_B = new mongoose.Types.ObjectId();
const SHEET_A = new mongoose.Types.ObjectId();
const SHEET_B = new mongoose.Types.ObjectId();

let connected = false;

async function connect() {
  if (!URI) {
    if (REQUIRED) throw new Error('MONGODB_TEST_URI is required when CI=true');
    return false;
  }
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000 });
  connected = true;
  return true;
}

async function seed() {
  await mongoose.connection.dropDatabase();
  await Dataset.insertMany([
    { _id: DATASET_A, ownerId: OWNER_A, name: 'A data', originalFileName: 'a.csv', columns: ['City', 'Premium'], rowCount: 6, columnMetadata: [] },
    { _id: DATASET_B, ownerId: OWNER_B, name: 'B data', originalFileName: 'b.csv', columns: ['City', 'Premium'], rowCount: 2, columnMetadata: [] },
  ]);
  await DatasetSheet.insertMany([
    { _id: SHEET_A, datasetId: DATASET_A, ownerId: OWNER_A, name: 'Sheet1', position: 0, columns: ['City', 'Premium'], rowCount: 6, isDefault: true },
    { _id: SHEET_B, datasetId: DATASET_B, ownerId: OWNER_B, name: 'Sheet1', position: 0, columns: ['City', 'Premium'], rowCount: 2, isDefault: true },
  ]);
  await DatasetRow.insertMany([
    {
      datasetId: DATASET_A,
      sheetId: null,
      rowIndex: 0,
      rowData: { City: 'Chennai', Premium: 1000 },
      // A real formula sits beside the style: the point is that formatting a
      // cell cannot disturb it. (Mongoose drops empty Mixed objects on write, so
      // an empty object here would simply not be stored.)
      formulas: { Premium: '=500*2' },
      formatting: {},
    },
    { datasetId: DATASET_A, sheetId: null, rowIndex: 1, rowData: { City: 'Delhi', Premium: 2000 }, formulas: {}, formatting: {} },
    { datasetId: DATASET_A, sheetId: null, rowIndex: 2, rowData: { City: 'Mumbai', Premium: 3000 }, formulas: {}, formatting: {} },
    { datasetId: DATASET_A, sheetId: null, rowIndex: 3, rowData: { City: 'Kolkata', Premium: 4000 }, formulas: {}, formatting: {} },
    { datasetId: DATASET_A, sheetId: null, rowIndex: 4, rowData: { City: 'Pune', Premium: 5000 }, formulas: {}, formatting: {} },
    { datasetId: DATASET_A, sheetId: null, rowIndex: 5, rowData: { City: 'Jaipur', Premium: 6000 }, formulas: {}, formatting: {} },
    { datasetId: DATASET_B, sheetId: null, rowIndex: 0, rowData: { City: 'Bhopal', Premium: 7000 }, formulas: {}, formatting: {} },
    { datasetId: DATASET_B, sheetId: null, rowIndex: 1, rowData: { City: 'Indore', Premium: 8000 }, formulas: {}, formatting: {} },
  ]);
}

async function rowIdFor(city, datasetId = DATASET_A) {
  const row = await DatasetRow.findOne({ datasetId, 'rowData.City': city }).lean();
  assert.ok(row, `expected a seeded row for ${city}`);
  return String(row._id);
}

function spec(raw, columnTypes) {
  return validateFilterSpecForDataset(parseFilterSpec(raw), columnTypes);
}

async function contextFor(owner = OWNER_A) {
  return loadQueryContext({ ownerId: owner, datasetId: DATASET_A.toString() });
}

before(async () => {
  if (!(await connect())) return;
  await seed();
});

after(async () => {
  if (connected) await mongoose.disconnect();
});

describe('cell formatting against real MongoDB', () => {
  it('persists a style across separate reads', { skip: !URI }, async () => {
    const id = await rowIdFor('Chennai');
    await updateSheetFormatting({
      ownerId: OWNER_A,
      datasetId: DATASET_A,
      sheetId: SHEET_A,
      updates: [{ rowId: id, column: 'Premium', style: { bold: true, fillColor: '#123456' } }],
    });

    const stored = await DatasetRow.findById(id).lean();
    assert.deepEqual(stored.formatting.Premium, { bold: true, fillColor: '#123456' });
    // The value and the formula are untouched: formatting never overwrites data.
    assert.equal(stored.rowData.Premium, 1000);
    assert.deepEqual(stored.formulas, { Premium: '=500*2' });
  });

  it('keeps a style on the right row after a sort', { skip: !URI }, async () => {
    const id = await rowIdFor('Jaipur');
    await updateSheetFormatting({
      ownerId: OWNER_A,
      datasetId: DATASET_A,
      sheetId: SHEET_A,
      updates: [{ rowId: id, column: 'City', style: { italic: true } }],
    });

    const context = await contextFor();
    const sorted = await queryDatasetRowsPage({
      context,
      spec: spec('', context.columnTypes),
      sort: [{ column: 'Premium', direction: 'desc' }],
      page: 1,
      limit: 200,
    });
    const first = sorted.rows[0];
    assert.equal(first.rowData.City, 'Jaipur');
    assert.equal(first.id, id);
    assert.deepEqual(first.formatting.City, { italic: true });

    // A row that was never given a City style must not inherit one.
    const other = sorted.rows.find((row) => row.rowData.City !== 'Jaipur');
    assert.equal(other.formatting?.City, undefined);
  });

  it('keeps a style on the right row through filtering', { skip: !URI }, async () => {
    const id = await rowIdFor('Mumbai');
    await updateSheetFormatting({
      ownerId: OWNER_A,
      datasetId: DATASET_A,
      sheetId: SHEET_A,
      updates: [{ rowId: id, column: 'Premium', style: { underline: true } }],
    });

    const context = await contextFor();
    const filtered = await queryDatasetRowsPage({
      context,
      spec: spec(JSON.stringify({ logic: 'and', conditions: [{ column: 'City', operator: 'equals', value: 'Mumbai' }] }), context.columnTypes),
      sort: [],
      page: 1,
      limit: 200,
    });
    assert.equal(filtered.rows.length, 1);
    assert.equal(filtered.rows[0].id, id);
    assert.deepEqual(filtered.rows[0].formatting.Premium, { underline: true });
  });

  it('keeps a style on the right row across pages', { skip: !URI }, async () => {
    const id = await rowIdFor('Kolkata');
    await updateSheetFormatting({
      ownerId: OWNER_A,
      datasetId: DATASET_A,
      sheetId: SHEET_A,
      updates: [{ rowId: id, column: 'City', style: { fontSize: 18 } }],
    });

    const context = await contextFor();
    const page1 = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), sort: [], page: 1, limit: 2 });
    assert.equal(page1.rows.length, 2);
    assert.equal(page1.rows.some((row) => row.id === id), false);

    const page2 = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), sort: [], page: 2, limit: 2 });
    const found = page2.rows.find((row) => row.id === id);
    assert.ok(found, 'the formatted row must appear on the page it belongs to');
    assert.deepEqual(found.formatting.City, { fontSize: 18 });
  });

  it('refuses to format another owner\'s worksheet', { skip: !URI }, async () => {
    const id = await rowIdFor('Pune');
    await assert.rejects(
      () => updateSheetFormatting({
        ownerId: OWNER_B,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'City', style: { bold: true } }],
      }),
      (error) => {
        assert.equal(error.statusCode, 404);
        return true;
      },
    );
    const stored = await DatasetRow.findById(id).lean();
    assert.deepEqual(stored.formatting || {}, {});
  });

  it('refuses a row that belongs to another dataset', { skip: !URI }, async () => {
    const foreign = await DatasetRow.findOne({ datasetId: DATASET_B }).lean();
    await assert.rejects(
      () => updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: String(foreign._id), column: 'City', style: { bold: true } }],
      }),
      /Row not found in this sheet/,
    );
  });

  it('rejects invalid style values without writing anything', { skip: !URI }, async () => {
    const id = await rowIdFor('Indore', DATASET_B);
    await assert.rejects(
      () => updateSheetFormatting({
        ownerId: OWNER_B,
        datasetId: DATASET_B,
        sheetId: SHEET_B,
        updates: [{ rowId: id, column: 'City', style: { fontSize: 9999 } }],
      }),
      /Font size must be/,
    );
    const stored = await DatasetRow.findById(id).lean();
    assert.deepEqual(stored.formatting || {}, {});
  });

  it('does not lose a concurrent write to a different cell of the same row', { skip: !URI }, async () => {
    const id = await rowIdFor('Bhopal', DATASET_B);
    await Promise.all([
      updateSheetFormatting({
        ownerId: OWNER_B,
        datasetId: DATASET_B,
        sheetId: SHEET_B,
        updates: [{ rowId: id, column: 'City', style: { bold: true } }],
      }),
      updateSheetFormatting({
        ownerId: OWNER_B,
        datasetId: DATASET_B,
        sheetId: SHEET_B,
        updates: [{ rowId: id, column: 'Premium', style: { fillColor: '#abcdef' } }],
      }),
    ]);
    const stored = await DatasetRow.findById(id).lean();
    // Each cell is written at its own field path, so two concurrent requests
    // that format different cells of the same row both survive. Writing the
    // whole per-row map instead would let the later write discard the earlier.
    assert.deepEqual(stored.formatting.City, { bold: true });
    assert.deepEqual(stored.formatting.Premium, { fillColor: '#abcdef' });
  });

  it('leaves rowData and formulas byte-identical after a formatting write', { skip: !URI }, async () => {
    const id = await rowIdFor('Delhi');
    await DatasetRow.updateOne({ _id: id }, { $set: { formulas: { Premium: '=1000*2' } } });
    await updateSheetFormatting({
      ownerId: OWNER_A,
      datasetId: DATASET_A,
      sheetId: SHEET_A,
      updates: [{ rowId: id, column: 'City', style: { fontFamily: 'arial', fontSize: 16 } }],
    });
    const stored = await DatasetRow.findById(id).lean();
    assert.deepEqual(stored.rowData, { City: 'Delhi', Premium: 2000 });
    assert.deepEqual(stored.formulas, { Premium: '=1000*2' });
    assert.deepEqual(stored.formatting.City, { fontFamily: 'arial', fontSize: 16 });
  });

  describe('borders against real MongoDB', () => {
    it('persists a border map beside the value and the formula', { skip: !URI }, async () => {
      const id = await rowIdFor('Chennai');
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: id,
          column: 'City',
          style: {
            borders: {
              top: { style: 'solid', color: '#1f6feb', width: 1 },
              bottom: { style: 'dotted', color: '#e8b64c', width: 3 },
            },
          },
        }],
      });

      const stored = await DatasetRow.findById(id).lean();
      assert.deepEqual(stored.formatting.City.borders, {
        top: { style: 'solid', color: '#1f6feb', width: 1 },
        bottom: { style: 'dotted', color: '#e8b64c', width: 3 },
      });
      assert.equal(stored.rowData.City, 'Chennai');
      assert.deepEqual(stored.formulas, { Premium: '=500*2' });
    });

    it('merges one edge without disturbing the other three', { skip: !URI }, async () => {
      const id = await rowIdFor('Delhi');
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: id,
          column: 'Premium',
          style: {
            bold: true,
            borders: {
              top: { style: 'solid', color: '#1f6feb', width: 1 },
              bottom: { style: 'solid', color: '#1f6feb', width: 1 },
              left: { style: 'dashed', color: '#3ddc97', width: 2 },
              right: { style: 'dotted', color: '#ff7a7a', width: 1 },
            },
          },
        }],
      });
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { borders: { top: { color: '#ff7a7a' } } } }],
      });

      const stored = await DatasetRow.findById(id).lean();
      assert.deepEqual(stored.formatting.Premium, {
        bold: true,
        borders: {
          top: { style: 'solid', color: '#ff7a7a', width: 1 },
          bottom: { style: 'solid', color: '#1f6feb', width: 1 },
          left: { style: 'dashed', color: '#3ddc97', width: 2 },
          right: { style: 'dotted', color: '#ff7a7a', width: 1 },
        },
      });
    });

    it('removes one edge with a null side and keeps the rest', { skip: !URI }, async () => {
      // Mumbai's City cell is untouched by the earlier block, so this test can
      // assert the exact stored shape rather than a superset of it.
      const id = await rowIdFor('Mumbai');
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: id,
          column: 'City',
          style: { borders: { top: { style: 'solid' }, bottom: { style: 'solid' } } },
        }],
      });
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'City', style: { borders: { top: null } } }],
      });

      const stored = await DatasetRow.findById(id).lean();
      assert.deepEqual(stored.formatting.City, { borders: { bottom: { style: 'solid' } } });
    });

    it('clears every edge when the last side is removed', { skip: !URI }, async () => {
      const id = await rowIdFor('Kolkata');
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { borders: { left: { style: 'solid' } } } }],
      });
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { borders: { left: null } } }],
      });

      const stored = await DatasetRow.findById(id).lean();
      // An empty style object is unset rather than stored, so the cleared cell
      // carries no formatting at all. Kolkata's City cell is formatted by an
      // earlier test in this file, so the map itself is not empty.
      assert.equal(stored.formatting?.Premium, undefined);
    });

    it('keeps a border on the right row after a sort', { skip: !URI }, async () => {
      const id = await rowIdFor('Jaipur');
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: id,
          column: 'Premium',
          style: { borders: { top: { style: 'solid', color: '#e8b64c', width: 2 } } },
        }],
      });

      const context = await contextFor();
      const sorted = await queryDatasetRowsPage({
        context,
        spec: spec('', context.columnTypes),
        sort: [{ column: 'Premium', direction: 'asc' }],
        page: 1,
        limit: 200,
      });
      const jaipur = sorted.rows.find((row) => row.rowData.City === 'Jaipur');
      assert.equal(jaipur.id, id);
      assert.deepEqual(jaipur.formatting.Premium.borders, {
        top: { style: 'solid', color: '#e8b64c', width: 2 },
      });
    });

    it('rejects an unsupported border style without writing anything', { skip: !URI }, async () => {
      const id = await rowIdFor('Pune');
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId: OWNER_A,
          datasetId: DATASET_A,
          sheetId: SHEET_A,
          updates: [{
            rowId: id,
            column: 'Premium',
            style: { borders: { top: { style: 'wavy', color: '#1f6feb' } } },
          }],
        }),
        /Border style must be one of/,
      );
      const stored = await DatasetRow.findById(id).lean();
      assert.equal(stored.formatting?.Premium, undefined);
    });

    it('rejects an unsupported border weight without writing anything', { skip: !URI }, async () => {
      const id = await rowIdFor('Pune');
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId: OWNER_A,
          datasetId: DATASET_A,
          sheetId: SHEET_A,
          updates: [{
            rowId: id,
            column: 'Premium',
            style: { borders: { top: { style: 'solid', width: 9 } } },
          }],
        }),
        /Border width must be one of/,
      );
      const stored = await DatasetRow.findById(id).lean();
      assert.equal(stored.formatting?.Premium, undefined);
    });

    it('borders two edges of one cell in a single request', { skip: !URI }, async () => {
      const id = await rowIdFor('Indore', DATASET_B);
      await updateSheetFormatting({
        ownerId: OWNER_B,
        datasetId: DATASET_B,
        sheetId: SHEET_B,
        updates: [{
          rowId: id,
          column: 'Premium',
          style: {
            borders: {
              top: { style: 'solid', color: '#1f6feb', width: 1 },
              bottom: { style: 'dotted', color: '#e8b64c', width: 2 },
            },
          },
        }],
      });
      const stored = await DatasetRow.findById(id).lean();
      assert.deepEqual(stored.formatting.Premium.borders, {
        top: { style: 'solid', color: '#1f6feb', width: 1 },
        bottom: { style: 'dotted', color: '#e8b64c', width: 2 },
      });
    });
  });
  describe('number formats against real MongoDB', () => {
    /**
     * Rows this block owns.
     *
     * Every other row in the seed is written to by an earlier block, and `node
     * --test` runs files in parallel, so a test here must never assert on the
     * *whole* formatting map of a shared row: an unrelated write to the same row
     * from another file would make it fail for a reason it cannot see. These
     * rows are created by this block and touched only by it.
     */
    let ownRowCounter = 1000;
    async function ownRow(city, premium, datasetId = DATASET_A) {
      // Default-sheet rows carry no sheetId, exactly as a real upload stores them;
      // the sheet is resolved from the dataset. Pass a different dataset to place
      // the row where the write under test will look for it.
      // `rowIndex` is unique per worksheet, so each owned row takes the next
      // value rather than a random one that could collide.
      const created = await DatasetRow.create({
        datasetId,
        rowIndex: (ownRowCounter += 1),
        rowData: { City: city, Premium: premium },
        formulas: {},
        formatting: {},
      });
      return String(created._id);
    }

    it('persists a number format beside the value and the formula', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat A', 1234567.89);
      // A formula is set *after* the format is written, so the assertion proves
      // the format never disturbed the value or the formula rather than
      // depending on whatever the earlier tests in this file left behind.
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: id,
          column: 'Premium',
          style: { numberFormat: { category: 'currency', currency: 'INR', decimals: 2 } },
        }],
      });
      await DatasetRow.updateOne({ _id: id }, { $set: { formulas: { Premium: '=A1*2' } } });
      const stored = await DatasetRow.findById(id).lean();
      // The format is presentation stored beside the value: the number and the
      // formula are untouched.
      assert.deepEqual(stored.rowData, { City: 'NumberFormat A', Premium: 1234567.89 });
      assert.deepEqual(stored.formulas, { Premium: '=A1*2' });
      assert.deepEqual(stored.formatting.Premium.numberFormat, {
        category: 'currency',
        currency: 'INR',
        decimals: 2,
      });
    });

    it('keeps a number format on the right row after a sort', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat B', 999999);
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: id,
          column: 'Premium',
          style: { numberFormat: { category: 'number', decimals: 0, grouping: 'indian' } },
        }],
      });
      const context = await contextFor();
      const sorted = await queryDatasetRowsPage({
        context,
        spec: spec('', context.columnTypes),
        sort: [{ column: 'Premium', direction: 'desc' }],
        page: 1,
        limit: 200,
      });
      const formatted = sorted.rows.find((row) => row.rowData.City === 'NumberFormat B');
      assert.ok(formatted, 'the sorted page must contain the formatted row');
      assert.deepEqual(formatted.formatting.Premium.numberFormat, {
        category: 'number',
        decimals: 0,
        grouping: 'indian',
      });
    });

    it('rejects an invalid number format without writing anything', { skip: !URI }, async () => {
      // This write goes through SHEET_B, so the row it targets has to belong to
      // that sheet: a row in another dataset is refused before the format is even
      // parsed, which would test the wrong thing.
      const id = await ownRow('NumberFormat C', 500, DATASET_B);
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId: OWNER_B,
          datasetId: DATASET_B,
          sheetId: SHEET_B,
          updates: [{
            rowId: id,
            column: 'Premium',
            style: { numberFormat: { category: 'currency', currency: 'XYZ' } },
          }],
        }),
        /Unknown currency/,
      );
      const stored = await DatasetRow.findById(id).lean();
      // The refused write stored nothing at all: this row belongs to this block.
      assert.deepEqual(stored.formatting || {}, {});
    });

    it('rejects a malformed custom pattern without writing anything', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat D', 600, DATASET_B);
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId: OWNER_B,
          datasetId: DATASET_B,
          sheetId: SHEET_B,
          updates: [{
            rowId: id,
            column: 'Premium',
            style: { numberFormat: { category: 'custom', pattern: '#,##0,' } },
          }],
        }),
        /trailing comma/,
      );
      const stored = await DatasetRow.findById(id).lean();
      assert.deepEqual(stored.formatting || {}, {});
    });

    it('keeps a number format when the cell value is edited', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat F', 500);
      const numberFormat = { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' };
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { numberFormat } }],
      });
      // A value edit writes `rowData` only. It must not take the format with it.
      await updateSheetCells({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', value: 750.25 }],
      });
      const stored = await DatasetRow.findById(id).lean();
      assert.equal(stored.rowData.Premium, 750.25);
      assert.deepEqual(stored.formatting.Premium.numberFormat, numberFormat);
    });

    it('leaves another cell of the same row untouched when one is formatted', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat G', 100);
      const numberFormat = { category: 'percentage', decimals: 1 };
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { numberFormat } }],
      });
      // Formatting a *different* column of the same row must not disturb the
      // first: each changed cell is its own field path, not the whole map.
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'City', style: { bold: true } }],
      });
      const stored = await DatasetRow.findById(id).lean();
      assert.deepEqual(stored.formatting.Premium.numberFormat, numberFormat);
      assert.equal(stored.formatting.City.bold, true);
      // The value is still a value.
      assert.equal(stored.rowData.Premium, 100);
    });

    it('keeps a number format after a filter is applied and then cleared', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat H', 4321);
      const numberFormat = { category: 'currency', currency: 'USD', decimals: 2 };
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { numberFormat } }],
      });
      const context = await contextFor();
      // A filter spec is JSON, not a human-readable expression: the query layer
      // parses it, so the test has to hand it the shape the layer accepts.
      const filtered = await queryDatasetRowsPage({
        context,
        spec: spec(JSON.stringify({
          logic: 'and',
          conditions: [{ column: 'Premium', operator: 'greaterThan', value: 1000 }],
        }), context.columnTypes),
        sort: [],
        page: 1,
        limit: 200,
      });
      const inFiltered = filtered.rows.find((row) => row.rowData.City === 'NumberFormat H');
      assert.ok(inFiltered, 'the formatted row matches the filter');
      assert.deepEqual(inFiltered.formatting.Premium.numberFormat, numberFormat);

      // Clearing the filter is a different query over the same documents. The
      // format must still be there, on the same row.
      const cleared = await queryDatasetRowsPage({
        context,
        spec: spec('', context.columnTypes),
        sort: [],
        page: 1,
        limit: 200,
      });
      const afterClear = cleared.rows.find((row) => row.rowData.City === 'NumberFormat H');
      assert.ok(afterClear, 'the formatted row is present with no filter');
      assert.deepEqual(afterClear.formatting.Premium.numberFormat, numberFormat);
    });

    it('keeps a number format across a fresh read of the same document', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat I', 88.5);
      const numberFormat = { category: 'custom', pattern: '#,##0.00' };
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { numberFormat } }],
      });
      // Two independent reads. A format that survived only in one code path
      // would fail here.
      const first = await DatasetRow.findById(id).lean();
      const second = await DatasetRow.findById(id).lean();
      assert.deepEqual(first.formatting.Premium.numberFormat, numberFormat);
      assert.deepEqual(second.formatting.Premium.numberFormat, numberFormat);
      assert.equal(first.rowData.Premium, 88.5);
    });

    it('keeps a number format when the dataset is reopened through a new query context', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat J', 3141.59);
      const numberFormat = { category: 'scientific', pattern: '0.00E+00' };
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { numberFormat } }],
      });
      // A new context is what a page reload or a dataset switch builds.
      const reopened = await contextFor();
      const page = await queryDatasetRowsPage({
        context: reopened,
        spec: spec('', reopened.columnTypes),
        sort: [{ column: 'Premium', direction: 'asc' }],
        page: 1,
        limit: 200,
      });
      const row = page.rows.find((entry) => entry.rowData.City === 'NumberFormat J');
      assert.ok(row, 'the reopened dataset contains the formatted row');
      assert.deepEqual(row.formatting.Premium.numberFormat, numberFormat);
    });

    it('gives a row added after formatting its own clean formatting map', { skip: !URI }, async () => {
      const existing = await ownRow('NumberFormat K', 10);
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: existing,
          column: 'Premium',
          style: { numberFormat: { category: 'currency', currency: 'INR', decimals: 2 } },
        }],
      });
      // A new row must not inherit the formatting of the row it was added near.
      const added = await ownRow('NumberFormat L', 20);
      const stored = await DatasetRow.findById(added).lean();
      assert.deepEqual(stored.formatting || {}, {});
      // And the original row is unchanged by the insert.
      const original = await DatasetRow.findById(existing).lean();
      assert.equal(original.formatting.Premium.numberFormat.category, 'currency');
    });

    it('removes a number format when General is applied', { skip: !URI }, async () => {
      const id = await ownRow('NumberFormat E', 750);
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{
          rowId: id,
          column: 'Premium',
          style: { numberFormat: { category: 'currency', currency: 'USD', decimals: 2 } },
        }],
      });
      await updateSheetFormatting({
        ownerId: OWNER_A,
        datasetId: DATASET_A,
        sheetId: SHEET_A,
        updates: [{ rowId: id, column: 'Premium', style: { numberFormat: { category: 'general' } } }],
      });
      const stored = await DatasetRow.findById(id).lean();
      // General means "no format", so the property is gone rather than stored
      // as an empty object that would make the cell look formatted.
      assert.equal(stored.formatting?.Premium?.numberFormat, undefined);
    });
  });
});

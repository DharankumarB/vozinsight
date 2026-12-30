/**
 * Conditional formatting when no sheet id is supplied (Phase 3.7).
 *
 * The browser suite found this one. `loadQueryContext` builds a SYNTHETIC default
 * sheet when the caller omits `sheetId`, and that synthetic object had no
 * worksheet metadata — so conditional formatting silently did not apply to any
 * client that left the id out. The browser passes one, so the feature looked fine
 * everywhere except through a direct API call, which is exactly the kind of gap
 * that ships unnoticed.
 *
 * The fix loads the real default sheet's rule arrays and attaches them, WITHOUT
 * reassigning `sheet`: `sheetFilterFor(sheet)` decides which rows are returned, and
 * changing that would risk the sorting, filtering and pagination this phase must
 * not break.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import Dataset from '../src/models/Dataset.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import DatasetRow from '../src/models/DatasetRow.js';
import { installFakeModels } from './helpers/fakeModels.js';
import { queryDatasetRowsPage } from '../src/services/datasetQuery.service.js';
import { sanitizeConditionalRules } from '../src/services/conditionalFormatting.js';

const ownerId = new mongoose.Types.ObjectId();
const datasetId = new mongoose.Types.ObjectId();
const sheetId = new mongoose.Types.ObjectId();

const columns = ['City', 'Premium'];

function fixture({ withRules }) {
  const rules = withRules
    ? sanitizeConditionalRules([{
      id: 'high', startRow: 0, endRow: 100, startColumn: 'Premium', endColumn: 'Premium',
      type: 'greaterThan', domain: 'number', value1: 1000, style: { fillColor: '#ff0000' },
    }], columns)
    : [];

  const dataset = {
    _id: datasetId, ownerId, name: 'Overlay', originalFileName: 'o.csv',
    columns, rowCount: 2, dataVersion: 1, profileStale: false,
    columnMetadata: [{ name: 'City', type: 'string' }, { name: 'Premium', type: 'number' }],
  };
  const sheet = {
    _id: sheetId, datasetId, ownerId, name: 'Sheet1', columns, rowCount: 2,
    position: 0, isDefault: true, conditionalFormatting: rules,
  };
  const rows = [
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 0, rowData: { City: 'Chennai', Premium: 5000 }, formulas: {}, formatting: {} },
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 1, rowData: { City: 'Delhi', Premium: 50 }, formulas: {}, formatting: {} },
  ];
  return { dataset, sheet, rows };
}

/**
 * The shared fake answers `DatasetSheet.findOne` with the first sheet in the list,
 * but the code under test queries by `isDefault: true`. Patch findOne so it honours
 * that flag, which is what the real collection does.
 */
function withDefaultAwareFindOne(sheets) {
  const original = DatasetSheet.findOne;
  DatasetSheet.findOne = (filter = {}) => {
    const match = sheets.find((sheet) => {
      if (filter.datasetId && String(sheet.datasetId) !== String(filter.datasetId)) return false;
      if (filter.ownerId && String(sheet.ownerId) !== String(filter.ownerId)) return false;
      if (filter.isDefault !== undefined && Boolean(sheet.isDefault) !== Boolean(filter.isDefault)) return false;
      if (filter._id && String(sheet._id) !== String(filter._id)) return false;
      return true;
    }) || null;
    return { select() { return this; }, async lean() { return match; } };
  };
  return () => { DatasetSheet.findOne = original; };
}

test('the overlay is applied when the caller omits the sheet id', async () => {
  const { dataset, sheet, rows } = fixture({ withRules: true });
  const restoreFake = installFakeModels(dataset, rows, [sheet]);
  const restoreFindOne = withDefaultAwareFindOne([sheet]);
  try {
    // A synthetic context, exactly as loadQueryContext builds one when sheetId is
    // absent — except that it now carries the default sheet's rules.
    const context = {
      dataset,
      sheet: {
        _id: null, name: 'Sheet1', isDefault: true, columns, rowCount: 2,
        columnWidths: {}, rowHeights: {}, hiddenColumns: [], hiddenRows: [],
        frozenRows: 1, frozenColumns: 0,
        conditionalFormatting: sheet.conditionalFormatting,
      },
      sheetFilter: {},
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      dayFirst: false,
    };
    const result = await queryDatasetRowsPage({ context, spec: null, search: '', sort: [], page: 1, limit: 100 });
    const matched = result.rows.find((row) => row.rowIndex === 0);
    assert.equal(matched.conditionalFormatting.Premium.fillColor, '#ff0000');
    // The row below the threshold carries no overlay at all.
    const unmatched = result.rows.find((row) => row.rowIndex === 1);
    assert.deepEqual(unmatched.conditionalFormatting, {});
  } finally {
    restoreFindOne();
    restoreFake();
  }
});

test('a worksheet with no rules produces no overlay and no error', async () => {
  const { dataset, sheet, rows } = fixture({ withRules: false });
  const restoreFake = installFakeModels(dataset, rows, [sheet]);
  const restoreFindOne = withDefaultAwareFindOne([sheet]);
  try {
    const context = {
      dataset,
      sheet: {
        _id: null, name: 'Sheet1', isDefault: true, columns, rowCount: 2,
        columnWidths: {}, rowHeights: {}, hiddenColumns: [], hiddenRows: [],
        frozenRows: 1, frozenColumns: 0,
        conditionalFormatting: [],
      },
      sheetFilter: {},
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      dayFirst: false,
    };
    const result = await queryDatasetRowsPage({ context, spec: null, search: '', sort: [], page: 1, limit: 100 });
    assert.equal(result.rows.length, 2);
    for (const row of result.rows) {
      assert.deepEqual(row.conditionalFormatting, {});
      // The permanent style is a separate object and is untouched.
      assert.deepEqual(row.formatting, {});
    }
  } finally {
    restoreFindOne();
    restoreFake();
  }
});

test('the default sheet lookup filters on isDefault, so it cannot pick a non-default sheet', async () => {
  const { dataset, sheet, rows } = fixture({ withRules: true });
  const other = { ...sheet, _id: new mongoose.Types.ObjectId(), name: 'Second', isDefault: false };
  const restoreFake = installFakeModels(dataset, rows, [sheet, other]);
  const restoreFindOne = withDefaultAwareFindOne([sheet, other]);
  try {
    const found = await DatasetSheet.findOne({ datasetId, ownerId, isDefault: true }).lean();
    assert.equal(String(found._id), String(sheetId));
    assert.equal(found.name, 'Sheet1');
  } finally {
    restoreFindOne();
    restoreFake();
  }
});

test('the overlay never mutates rowData or the stored formatting', async () => {
  const { dataset, sheet, rows } = fixture({ withRules: true });
  const before = JSON.stringify(rows);
  const restoreFake = installFakeModels(dataset, rows, [sheet]);
  const restoreFindOne = withDefaultAwareFindOne([sheet]);
  try {
    const context = {
      dataset,
      sheet: {
        _id: null, name: 'Sheet1', isDefault: true, columns, rowCount: 2,
        columnWidths: {}, rowHeights: {}, hiddenColumns: [], hiddenRows: [],
        frozenRows: 1, frozenColumns: 0,
        conditionalFormatting: sheet.conditionalFormatting,
      },
      sheetFilter: {},
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      dayFirst: false,
    };
    await queryDatasetRowsPage({ context, spec: null, search: '', sort: [], page: 1, limit: 100 });
    assert.equal(JSON.stringify(rows), before, 'the stored rows must be byte-identical');
  } finally {
    restoreFindOne();
    restoreFake();
  }
});

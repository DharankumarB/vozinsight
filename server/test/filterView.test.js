import assert from 'node:assert/strict';
import { test } from 'node:test';
import DatasetSheet from '../src/models/DatasetSheet.js';
import FilterView from '../src/models/FilterView.js';
import {
  createFilterView,
  deleteFilterView,
  getFilterView,
  listFilterViews,
  renameFilterView,
  updateFilterView,
} from '../src/services/filterView.service.js';

/**
 * Minimal in-memory stand-ins so saved-view behaviour (isolation, sanitisation,
 * naming rules) can be verified without a MongoDB server.
 */
function installFakes({ sheets = [], views = [] }) {
  const originalSheetFindOne = DatasetSheet.findOne;
  const originalCreate = FilterView.create;
  const originalFind = FilterView.find;
  const originalFindOne = FilterView.findOne;
  const originalCount = FilterView.countDocuments;
  const originalDeleteOne = FilterView.deleteOne;

  DatasetSheet.findOne = (filter = {}) => {
    const match = sheets.find((sheet) => {
      if (filter._id && String(sheet._id) !== String(filter._id)) return false;
      if (filter.datasetId && String(sheet.datasetId) !== String(filter.datasetId)) return false;
      if (filter.ownerId && String(sheet.ownerId) !== String(filter.ownerId)) return false;
      return true;
    }) || null;
    return { select() { return this; }, async lean() { return match; } };
  };

  const matches = (view, filter = {}) => {
    if (filter._id) {
      const wanted = filter._id.$ne ?? filter._id;
      const excluded = Boolean(filter._id.$ne);
      const same = String(view._id) === String(wanted);
      if (excluded ? same : !same) return false;
    }
    for (const key of ['ownerId', 'datasetId', 'sheetId', 'name']) {
      if (filter[key] !== undefined && String(view[key]) !== String(filter[key])) return false;
    }
    return true;
  };

  FilterView.create = async (payload) => {
    const document = {
      ...payload,
      _id: `view-${views.length + 1}`,
      toObject() { return this; },
      async save() {
        const index = views.findIndex((entry) => String(entry._id) === String(this._id));
        if (index >= 0) views[index] = { ...this, toObject: views[index].toObject };
      },
    };
    views.push(document);
    return document;
  };

  FilterView.find = (filter = {}) => {
    const results = views.filter((view) => matches(view, filter));
    const chain = {
      sort() { return chain; },
      limit() { return chain; },
      async lean() { return results; },
      then(resolve, reject) { Promise.resolve(results).then(resolve, reject); },
    };
    return chain;
  };

  FilterView.findOne = (filter = {}) => {
    const match = views.find((view) => matches(view, filter)) || null;
    // `.select('_id')` is awaited directly by the service, so the chain itself
    // must be thenable rather than merely exposing `.lean()`.
    const chain = {
      select() { return chain; },
      sort() { return chain; },
      limit() { return chain; },
      async lean() { return match; },
      then(resolve, reject) { Promise.resolve(match).then(resolve, reject); },
    };
    return chain;
  };

  FilterView.countDocuments = (filter = {}) => Promise.resolve(views.filter((view) => matches(view, filter)).length);

  FilterView.deleteOne = (filter = {}) => {
    const index = views.findIndex((view) => matches(view, filter));
    if (index < 0) return Promise.resolve({ deletedCount: 0 });
    views.splice(index, 1);
    return Promise.resolve({ deletedCount: 1 });
  };

  return () => {
    DatasetSheet.findOne = originalSheetFindOne;
    FilterView.create = originalCreate;
    FilterView.find = originalFind;
    FilterView.findOne = originalFindOne;
    FilterView.countDocuments = originalCount;
    FilterView.deleteOne = originalDeleteOne;
  };
}

const owner = '507f1f77bcf86cd799439011';
const otherOwner = '507f1f77bcf86cd799439022';
const datasetId = '507f1f77bcf86cd799439033';
const otherDatasetId = '507f1f77bcf86cd799439039';
const sheetId = '507f1f77bcf86cd799439044';
const otherSheetId = '507f1f77bcf86cd799439055';
const ownedSheetId = '507f1f77bcf86cd799439066';

function setup() {
  const views = [];
  const sheets = [
    { _id: sheetId, datasetId, ownerId: owner, name: 'Policies' },
    { _id: otherSheetId, datasetId: otherDatasetId, ownerId: otherOwner, name: 'Other' },
    // The same owner's worksheet in a different workbook: needed to prove that a
    // view from workbook A cannot be applied to workbook B by its own owner.
    { _id: ownedSheetId, datasetId: otherDatasetId, ownerId: owner, name: 'Owned elsewhere' },
  ];
  const restore = installFakes({ sheets, views });
  return { views, restore };
}

test('saves, lists and applies a filter view with its sorting', async () => {
  const { views, restore } = setup();
  try {
    const { view } = await createFilterView({
      ownerId: owner, datasetId, sheetId,
      name: 'Active policies',
      filters: { logic: 'and', conditions: [{ column: 'status', operator: 'equals', value: 'Active' }] },
      sort: [{ column: 'premium', direction: 'desc' }],
    });
    assert.equal(view.name, 'Active policies');
    assert.equal(view.filters.conditions[0].operator, 'equals');
    assert.equal(view.sort[0].direction, 'desc');

    const { views: listed } = await listFilterViews({ ownerId: owner, datasetId, sheetId });
    assert.equal(listed.length, 1);

    const applied = await getFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id });
    assert.equal(applied.view.filters.conditions[0].value, 'Active');
    assert.equal(applied.view.sort[0].column, 'premium');
    assert.equal(views.length, 1);
  } finally {
    restore();
  }
});

test('views are isolated by user and by workbook', async () => {
  const { restore } = setup();
  try {
    const { view } = await createFilterView({
      ownerId: owner, datasetId, sheetId, name: 'Mine',
    });

    // Another user cannot reach the owner's worksheet at all.
    await assert.rejects(
      () => listFilterViews({ ownerId: otherOwner, datasetId, sheetId }),
      /Sheet not found/,
    );
    // On the other user's own worksheet the list is empty - the owner's view is
    // never visible there.
    const otherList = await listFilterViews({
      ownerId: otherOwner, datasetId: otherDatasetId, sheetId: otherSheetId,
    });
    assert.equal(otherList.views.length, 0);
    // And the owner's view id resolves to nothing on another user's worksheet.
    await assert.rejects(
      () => getFilterView({ ownerId: otherOwner, datasetId: otherDatasetId, sheetId: otherSheetId, viewId: view.id }),
      /View not found/,
    );

    // The same user cannot apply it to a different workbook they do own.
    await assert.rejects(
      () => getFilterView({ ownerId: owner, datasetId: otherDatasetId, sheetId: ownedSheetId, viewId: view.id }),
      /View not found/,
    );

    // Another user cannot rename or delete it.
    await assert.rejects(
      () => renameFilterView({ ownerId: otherOwner, datasetId, sheetId, viewId: view.id, name: 'Stolen' }),
      /Sheet not found/,
    );
    await assert.rejects(
      () => deleteFilterView({ ownerId: otherOwner, datasetId, sheetId, viewId: view.id }),
      /Sheet not found/,
    );
  } finally {
    restore();
  }
});

test('rejects duplicate names within the same worksheet only', async () => {
  const { restore } = setup();
  try {
    await createFilterView({ ownerId: owner, datasetId, sheetId, name: 'Top customers' });
    await assert.rejects(
      () => createFilterView({ ownerId: owner, datasetId, sheetId, name: 'Top customers' }),
      /already exists/,
    );
    // Same name, different worksheet: allowed.
    await createFilterView({ ownerId: otherOwner, datasetId: otherDatasetId, sheetId: otherSheetId, name: 'Top customers' });
  } finally {
    restore();
  }
});

test('renames, updates and deletes a view', async () => {
  const { views, restore } = setup();
  try {
    const { view } = await createFilterView({ ownerId: owner, datasetId, sheetId, name: 'First' });

    const renamed = await renameFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id, name: 'Renamed' });
    assert.equal(renamed.view.name, 'Renamed');

    const updated = await updateFilterView({
      ownerId: owner, datasetId, sheetId, viewId: view.id,
      filters: { logic: 'or', conditions: [{ column: 'city', operator: 'in', values: ['Chennai', 'Delhi'] }] },
      sort: [{ column: 'city', direction: 'asc' }],
    });
    assert.equal(updated.view.filters.logic, 'or');
    assert.equal(updated.view.filters.conditions[0].values.length, 2);
    assert.equal(updated.view.sort[0].column, 'city');

    const deleted = await deleteFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id });
    assert.equal(deleted.deleted, true);
    assert.equal(views.length, 0);
    await assert.rejects(
      () => getFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id }),
      /View not found/,
    );
  } finally {
    restore();
  }
});

test('rejects invalid names and normalises whitespace', async () => {
  const { restore } = setup();
  try {
    await assert.rejects(() => createFilterView({ ownerId: owner, datasetId, sheetId, name: '   ' }), /name is required/);
    await assert.rejects(
      () => createFilterView({ ownerId: owner, datasetId, sheetId, name: 'x'.repeat(101) }),
      /cannot exceed/,
    );
    const { view } = await createFilterView({ ownerId: owner, datasetId, sheetId, name: '  Spaced   Name  ' });
    assert.equal(view.name, 'Spaced Name');
  } finally {
    restore();
  }
});

test('sanitises the stored spec so unrelated fields cannot be injected', async () => {
  const { restore } = setup();
  try {
    const { view } = await createFilterView({
      ownerId: owner, datasetId, sheetId,
      name: 'Sanitised',
      filters: {
        logic: 'and',
        conditions: [
          { column: 'premium', operator: 'topN', value: '10', _threshold: 999, _inclusive: true, _direction: 'above' },
          { column: 'notes', operator: 'contains', value: 'x', unexpected: 'drop me' },
        ],
      },
      sort: [{ column: 'premium', direction: 'sideways' }, { column: 'city', direction: 'asc' }],
    });
    // Resolved threshold internals must not be persisted: they are recomputed
    // from the live data when the view is applied.
    assert.equal(view.filters.conditions[0]._threshold, undefined);
    assert.equal(view.filters.conditions[0]._inclusive, undefined);
    assert.equal(view.filters.conditions[1].unexpected, undefined);
    // An invalid direction is coerced, never stored.
    assert.equal(view.sort[0].direction, 'asc');
    assert.equal(view.sort[1].direction, 'asc');
  } finally {
    restore();
  }
});

test('caps the number of conditions and sort levels stored in a view', async () => {
  const { restore } = setup();
  try {
    const conditions = Array.from({ length: 60 }, (_, index) => ({
      column: `column-${index}`, operator: 'equals', value: String(index),
    }));
    const sort = Array.from({ length: 15 }, (_, index) => ({ column: `column-${index}`, direction: 'asc' }));
    const { view } = await createFilterView({
      ownerId: owner, datasetId, sheetId, name: 'Large', filters: { logic: 'and', conditions }, sort,
    });
    assert.equal(view.filters.conditions.length, 50);
    assert.equal(view.sort.length, 10);
  } finally {
    restore();
  }
});

test('a saved Top N view carries no stale threshold and is recalculated on apply', async () => {
  const { restore } = setup();
  try {
    const { view } = await createFilterView({
      ownerId: owner, datasetId, sheetId,
      name: 'Top premium',
      filters: {
        logic: 'and',
        conditions: [{ column: 'premium', operator: 'topN', value: '10', _threshold: 17250, _inclusive: true, _direction: 'above' }],
      },
    });
    // Nothing about the resolved boundary may be persisted.
    assert.equal(view.filters.conditions[0]._threshold, undefined);
    assert.equal(view.filters.conditions[0]._inclusive, undefined);
    assert.equal(view.filters.conditions[0]._direction, undefined);
    assert.equal(view.filters.conditions[0].operator, 'topN', 'the user intent is kept');

    // Applying the view returns only the intent; the query pipeline re-resolves
    // the boundary against the CURRENT data.
    const applied = await getFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id });
    assert.equal(applied.view.filters.conditions[0].operator, 'topN');
    assert.equal(applied.view.filters.conditions[0]._threshold, undefined);
  } finally {
    restore();
  }
});

test('case-sensitive text filters survive a save/apply round trip', async () => {
  const { restore } = setup();
  try {
    const { view } = await createFilterView({
      ownerId: owner, datasetId, sheetId,
      name: 'Exact case',
      filters: {
        logic: 'and',
        conditions: [{ column: 'city', operator: 'equals', value: 'Chennai', caseSensitive: true }],
      },
    });
    assert.equal(view.filters.conditions[0].caseSensitive, true);
    const applied = await getFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id });
    assert.equal(applied.view.filters.conditions[0].caseSensitive, true);
  } finally {
    restore();
  }
});

test('a view cannot be applied after its worksheet is deleted', async () => {
  const { views, restore } = setup();
  try {
    const { view } = await createFilterView({ ownerId: owner, datasetId, sheetId, name: 'Doomed' });
    assert.equal(views.length, 1);

    // Deleting the worksheet makes every call fail the ownership gate, so no
    // stale view can be served through a dangling id.
    DatasetSheet.findOne = () => ({ select() { return this; }, async lean() { return null; } });

    await assert.rejects(
      () => getFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id }),
      /Sheet not found/,
    );
    await assert.rejects(
      () => listFilterViews({ ownerId: owner, datasetId, sheetId }),
      /Sheet not found/,
    );
    await assert.rejects(
      () => updateFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id, name: 'Nope' }),
      /Sheet not found/,
    );
    await assert.rejects(
      () => deleteFilterView({ ownerId: owner, datasetId, sheetId, viewId: view.id }),
      /Sheet not found/,
    );
  } finally {
    restore();
  }
});

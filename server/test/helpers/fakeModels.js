import Dataset from '../../src/models/Dataset.js';
import DatasetRow from '../../src/models/DatasetRow.js';
import DatasetSheet from '../../src/models/DatasetSheet.js';

/**
 * Installs an in-memory stand-in for the Mongoose models so filter, sort,
 * pagination, and export behaviour can be tested without a MongoDB server.
 */
export function installFakeModels(dataset, rows, sheets = []) {
  const originalFindOne = Dataset.findOne;
  const originalDatasetUpdateOne = Dataset.updateOne;
  const originalFind = DatasetRow.find;
  const originalCount = DatasetRow.countDocuments;
  const originalExists = DatasetRow.exists;
  const originalSheetFindOne = DatasetSheet.findOne;
  const originalSheetFind = DatasetSheet.find;
  const originalSheetUpdateOne = DatasetSheet.updateOne;

  Dataset.findOne = (filter = {}) => {
    const matches = String(filter._id) === String(dataset._id)
      && String(filter.ownerId) === String(dataset.ownerId);
    return {
      select() { return this; },
      async lean() { return matches ? dataset : null; },
    };
  };

  const matchesFilter = (row, filter = {}) => {
    if (filter.datasetId && String(row.datasetId) !== String(filter.datasetId)) return false;
    if (filter._id?.$in && !filter._id.$in.map(String).includes(String(row._id))) return false;
    // A single-document filter on `_id` must match that document, not the first
    // one that satisfies everything else.
    if (filter._id !== undefined && !filter._id?.$in && String(row._id) !== String(filter._id)) return false;
    const sheetClause = filter.sheetId;
    if (sheetClause && typeof sheetClause === 'object' && '$exists' in sheetClause) {
      if (sheetClause.$exists && row.sheetId === undefined) return false;
      if (!sheetClause.$exists && row.sheetId !== undefined) return false;
    } else if (sheetClause !== undefined && String(row.sheetId ?? null) !== String(sheetClause)) {
      return false;
    }
    if (filter.$or && !filter.$or.some((clause) => matchesFilter(row, clause))) return false;
    const formulaClause = filter.formulas;
    if (formulaClause && typeof formulaClause === 'object' && '$exists' in formulaClause) {
      const hasFormulas = Boolean(row.formulas) && Object.keys(row.formulas).length > 0;
      if (formulaClause.$exists && !hasFormulas) return false;
      if (!formulaClause.$exists && hasFormulas) return false;
    }
    return true;
  };

  DatasetRow.exists = async (filter = {}) => {
    const match = rows.find((row) => matchesFilter(row, filter));
    return match ? { _id: match._id } : null;
  };

  DatasetSheet.findOne = (filter = {}) => {
    const matches = sheets.find((sheet) => {
      if (filter._id && String(sheet._id) !== String(filter._id)) return false;
      if (filter.datasetId && String(sheet.datasetId) !== String(filter.datasetId)) return false;
      if (filter.ownerId && String(sheet.ownerId) !== String(filter.ownerId)) return false;
      return true;
    }) || null;
    return {
      select() { return this; },
      async lean() { return matches; },
    };
  };

  DatasetRow.find = (filter = {}) => {
    let documents = rows.filter((row) => matchesFilter(row, filter));
    const chain = {
      select() { return chain; },
      sort() { return chain; },
      skip(value) { documents = documents.slice(value); return chain; },
      limit(value) { documents = documents.slice(0, value); return chain; },
      lean() { return chain; },
      cursor() {
        const iterator = (async function* () {
          for (const document of documents) yield document;
        })();
        return {
          [Symbol.asyncIterator]: () => iterator,
          async close() { if (iterator.return) await iterator.return(); },
        };
      },
      then(resolve, reject) { Promise.resolve(documents).then(resolve, reject); },
    };
    return chain;
  };

  DatasetRow.countDocuments = (filter = {}) => Promise.resolve(rows.filter((row) => matchesFilter(row, filter)).length);

  // A cell write invalidates the cached profile. Without this the service hangs
  // on a real Mongoose buffer timeout, which looks like a validation bug and is
  // not one.
  Dataset.updateOne = async (filter = {}, update = {}) => {
    if (String(filter._id) !== String(dataset._id)) return { modifiedCount: 0, matchedCount: 0 };
    applyUpdate(dataset, update);
    return { modifiedCount: 1, matchedCount: 1 };
  };

  // Writes are applied to the in-memory rows so a service can be exercised end
  // to end without a MongoDB server. Only the operators the services actually
  // use are implemented: $set and $unset, on top-level or dotted paths.
  const setPath = (target, path, value) => {
    const parts = String(path).split('.');
    let cursor = target;
    for (const part of parts.slice(0, -1)) {
      if (cursor[part] === null || typeof cursor[part] !== 'object') cursor[part] = {};
      cursor = cursor[part];
    }
    cursor[parts[parts.length - 1]] = value;
  };

  const deletePath = (target, path) => {
    const parts = String(path).split('.');
    let cursor = target;
    for (const part of parts.slice(0, -1)) {
      if (cursor[part] === null || typeof cursor[part] !== 'object') return;
      cursor = cursor[part];
    }
    delete cursor[parts[parts.length - 1]];
  };

  const applyUpdate = (row, update = {}) => {
    for (const [path, value] of Object.entries(update.$set || {})) setPath(row, path, value);
    for (const path of Object.keys(update.$unset || {})) deletePath(row, path);
  };

  DatasetRow.bulkWrite = async (operations = []) => {
    let modified = 0;
    for (const operation of operations) {
      const target = operation.updateOne;
      if (!target) continue;
      const row = rows.find((candidate) => matchesFilter(candidate, target.filter));
      if (!row) continue;
      applyUpdate(row, target.update);
      modified += 1;
    }
    return { modifiedCount: modified, matchedCount: modified };
  };

  DatasetRow.updateOne = async (filter = {}, update = {}) => {
    const row = rows.find((candidate) => matchesFilter(candidate, filter));
    if (!row) return { modifiedCount: 0, matchedCount: 0 };
    applyUpdate(row, update);
    return { modifiedCount: 1, matchedCount: 1 };
  };

  // Worksheet lists: the service sorts by position and reads them back after a
  // write, so a fake that only answered findOne would hang on a buffer timeout.
  DatasetSheet.find = (filter = {}) => {
    let documents = sheets.filter((sheet) => {
      if (filter.datasetId && String(sheet.datasetId) !== String(filter.datasetId)) return false;
      if (filter.ownerId && String(sheet.ownerId) !== String(filter.ownerId)) return false;
      if (filter._id && String(sheet._id) !== String(filter._id)) return false;
      return true;
    });
    const chain = {
      select() { return chain; },
      sort(spec = {}) {
        const keys = Object.entries(spec);
        documents = [...documents].sort((left, right) => {
          for (const [key, direction] of keys) {
            const a = left[key];
            const b = right[key];
            if (a === b) continue;
            if (a === undefined) return 1;
            if (b === undefined) return -1;
            const comparison = a < b ? -1 : 1;
            return direction === -1 ? -comparison : comparison;
          }
          return 0;
        });
        return chain;
      },
      limit(value) { documents = documents.slice(0, value); return chain; },
      lean() { return Promise.resolve(documents); },
      then(resolve, reject) { Promise.resolve(documents).then(resolve, reject); },
    };
    return chain;
  };

  DatasetSheet.updateOne = async (filter = {}, update = {}) => {
    const sheet = sheets.find((candidate) => {
      if (filter._id && String(candidate._id) !== String(filter._id)) return false;
      if (filter.datasetId && String(candidate.datasetId) !== String(filter.datasetId)) return false;
      if (filter.ownerId && String(candidate.ownerId) !== String(filter.ownerId)) return false;
      return true;
    });
    if (!sheet) return { modifiedCount: 0, matchedCount: 0 };
    applyUpdate(sheet, update);
    return { modifiedCount: 1, matchedCount: 1 };
  };

  const originalBulkWrite = DatasetRow.bulkWrite;
  const originalUpdateOne = DatasetRow.updateOne;

  return () => {
    Dataset.findOne = originalFindOne;
    Dataset.updateOne = originalDatasetUpdateOne;
    DatasetRow.find = originalFind;
    DatasetRow.countDocuments = originalCount;
    DatasetRow.exists = originalExists;
    DatasetSheet.findOne = originalSheetFindOne;
    DatasetSheet.find = originalSheetFind;
    DatasetRow.bulkWrite = originalBulkWrite;
    DatasetRow.updateOne = originalUpdateOne;
    DatasetSheet.updateOne = originalSheetUpdateOne;
  };
}

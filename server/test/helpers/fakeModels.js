import Dataset from '../../src/models/Dataset.js';
import DatasetRow from '../../src/models/DatasetRow.js';
import DatasetSheet from '../../src/models/DatasetSheet.js';

/**
 * Installs an in-memory stand-in for the Mongoose models so filter, sort,
 * pagination, and export behaviour can be tested without a MongoDB server.
 */
export function installFakeModels(dataset, rows, sheets = []) {
  const originalFindOne = Dataset.findOne;
  const originalFind = DatasetRow.find;
  const originalCount = DatasetRow.countDocuments;
  const originalExists = DatasetRow.exists;
  const originalSheetFindOne = DatasetSheet.findOne;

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

  return () => {
    Dataset.findOne = originalFindOne;
    DatasetRow.find = originalFind;
    DatasetRow.countDocuments = originalCount;
    DatasetRow.exists = originalExists;
    DatasetSheet.findOne = originalSheetFindOne;
  };
}

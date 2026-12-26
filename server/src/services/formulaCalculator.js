import { calculateWorkbook, isFormulaError } from './formulaEngine.js';

/**
 * Worksheet formula evaluation.
 *
 * A cell that holds a formula stores the expression in `formulas[column]` and
 * keeps its raw value in `rowData[column]`. The two are deliberately separate:
 * `rowData` is always what the user or the import wrote, and a formula result is
 * never written back into it, so a stale or fabricated number can never be
 * mistaken for real uploaded data.
 *
 * Results are computed from the worksheet's own stored values on read. Nothing
 * here invents a value: if the engine returns an error the error code is passed
 * through, and if the worksheet is too large to evaluate the call says so
 * instead of returning a partial answer.
 */

/** Rows above this count are not evaluated on read; the caller must surface it. */
export const MAX_FORMULA_ROWS = 20000;

/**
 * Evaluates every formula cell in a worksheet.
 *
 * @param {object} input
 * @param {string[]} input.columns  Worksheet column order; index n is column n.
 * @param {Array<{rowIndex:number,rowData:object,formulas:object}>} input.rows
 * @param {Date} [input.today]
 * @returns {{results: Map<number, Map<string, *>>, errors: Map<string,string>,
 *            skipped: boolean, reason: string|null, formulaCells: number}}
 */
export function calculateWorksheetFormulas({ columns = [], rows = [], today = new Date() }) {
  const results = new Map();
  const errors = new Map();
  const ordered = [...rows].sort((left, right) => left.rowIndex - right.rowIndex);

  if (ordered.length > MAX_FORMULA_ROWS) {
    return {
      results,
      errors,
      skipped: true,
      reason: `This worksheet has ${ordered.length.toLocaleString()} rows; formulas are evaluated on read only up to ${MAX_FORMULA_ROWS.toLocaleString()} rows.`,
      formulaCells: 0,
    };
  }

  const cells = new Map();
  let formulaCells = 0;

  for (const row of ordered) {
    const rowData = row.rowData || {};
    const formulas = row.formulas || {};
    columns.forEach((column, colIndex) => {
      const key = `${row.rowIndex},${colIndex}`;
      const formula = formulas[column];
      if (typeof formula === 'string' && formula.trim() !== '') {
        formulaCells += 1;
        cells.set(key, { formula, value: '' });
      } else {
        cells.set(key, { value: rowData[column] ?? '' });
      }
    });
  }

  if (formulaCells === 0) {
    return { results, errors, skipped: false, reason: null, formulaCells: 0 };
  }

  const { values, errors: engineErrors } = calculateWorkbook({ cells, today });

  for (const [key, code] of engineErrors) {
    errors.set(key, code);
  }

  for (const row of ordered) {
    const formulas = row.formulas || {};
    const rowResult = new Map();
    columns.forEach((column, colIndex) => {
      const formula = formulas[column];
      if (typeof formula !== 'string' || formula.trim() === '') return;
      const key = `${row.rowIndex},${colIndex}`;
      // A formula that failed to parse never reaches the evaluator, so it would
      // otherwise surface as an empty cell. Show the error code instead.
      if (engineErrors.has(key)) {
        rowResult.set(column, engineErrors.get(key));
      } else {
        const value = values.get(key);
        rowResult.set(column, isFormulaError(value) ? value.code : value);
      }
    });
    if (rowResult.size > 0) results.set(row.rowIndex, rowResult);
  }

  return { results, errors, skipped: false, reason: null, formulaCells };
}

/**
 * Flattens calculator results into the `{ rowId: { column: value } }` shape the
 * rows API returns to the browser. Rows are matched by rowIndex, so the caller
 * must supply the id for each row.
 */
export function toFormulaValuePayload(results, rowsById) {
  const payload = {};
  for (const [rowIndex, values] of results) {
    const rowId = rowsById?.get?.(rowIndex) ?? rowsById?.[rowIndex];
    if (!rowId) continue;
    payload[rowId] = Object.fromEntries(values);
  }
  return payload;
}

/**
 * True when a stored cell expression should be treated as a formula rather than
 * a literal. Only a leading `=` marks a formula, exactly as in a spreadsheet.
 */
export function isFormulaExpression(value) {
  return typeof value === 'string' && value.startsWith('=');
}

/**
 * Extracts the formula map for a single row, dropping empty entries so that
 * clearing a cell removes the stored formula instead of leaving `=` behind.
 */
export function normalizeFormulaMap(input) {
  if (!input || typeof input !== 'object') return {};
  const output = {};
  for (const [column, formula] of Object.entries(input)) {
    if (typeof formula !== 'string') continue;
    const trimmed = formula.trim();
    if (trimmed === '' || trimmed === '=') continue;
    output[column] = trimmed.startsWith('=') ? trimmed : `=${trimmed}`;
  }
  return output;
}

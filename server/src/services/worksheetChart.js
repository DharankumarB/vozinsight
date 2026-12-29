/**
 * Worksheet charts (Phase 3.7, Feature E).
 *
 * A chart definition says which range of the worksheet it reads, which column is
 * the category axis, which columns are the series, and how it is titled and
 * sized. It stores **no data**. The values are read from the worksheet's own rows
 * every time the chart is drawn, which is what makes "update charts when source
 * data changes" automatic rather than a synchronisation problem, and what makes
 * it impossible for a chart to disagree with the cells it was built from.
 *
 * Deleting a chart deletes the definition and touches no cell, for the same
 * reason deleting a table does not.
 *
 * The rendering half lives in the client and uses recharts, which is already a
 * VozInsight dependency and already used by the VisualIQ dashboard. Reusing the
 * library keeps this module free of a second charting stack; the worksheet chart
 * does not import anything from the dashboard, so the two stay decoupled and
 * neither can break the other.
 */

import { ruleError } from './ruleError.js';

export const CHART_TYPES = Object.freeze(['column', 'bar', 'line', 'pie', 'area', 'scatter']);

export const MAX_CHARTS_PER_SHEET = 30;
export const MAX_CHART_TITLE_LENGTH = 120;
export const MAX_CHART_SERIES = 10;

export const CHART_MIN_WIDTH = 160;
export const CHART_MAX_WIDTH = 4000;
export const CHART_MIN_HEIGHT = 120;
export const CHART_MAX_HEIGHT = 3000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clampNumber(value, minimum, maximum, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(number)));
}

/**
 * Sanitises one chart definition.
 *
 * Every field is validated against the worksheet's own columns, so a chart can
 * never point at a column that does not exist — which is what would make it
 * silently render an empty series rather than say it cannot.
 *
 * @param {object} chart
 * @param {string[]} columns
 * @returns {object}
 */
export function sanitizeChart(chart, columns = []) {
  if (!isPlainObject(chart)) throw ruleError('A chart must be an object.');

  const id = typeof chart.id === 'string' && chart.id.trim() !== '' ? chart.id.trim() : null;
  if (!id) throw ruleError('A chart needs an id.');
  if (id.length > 64) throw ruleError('A chart id may be at most 64 characters.');

  if (!CHART_TYPES.includes(chart.type)) {
    throw ruleError(`A chart type must be one of: ${CHART_TYPES.join(', ')}.`);
  }

  const startRow = Number(chart.startRow);
  const endRow = Number(chart.endRow);
  if (!Number.isInteger(startRow) || !Number.isInteger(endRow) || startRow < 0 || endRow < startRow) {
    throw ruleError('A chart needs a valid row range.');
  }
  if (typeof chart.startColumn !== 'string' || typeof chart.endColumn !== 'string') {
    throw ruleError('A chart needs a column range.');
  }
  const from = columns.indexOf(chart.startColumn);
  const to = columns.indexOf(chart.endColumn);
  if (from === -1 || to === -1) throw ruleError('A chart refers to a column that is not in this sheet.');
  if (from > to) throw ruleError('A chart start column must not come after its end column.');

  const title = typeof chart.title === 'string' ? chart.title.trim() : '';
  if (title.length > MAX_CHART_TITLE_LENGTH) {
    throw ruleError(`A chart title may be at most ${MAX_CHART_TITLE_LENGTH} characters.`);
  }

  // The category column is what goes on the x axis (or the pie labels). It must
  // be one of the columns in the chart's own range: a chart reading one column
  // while categorising by another outside its range would be a confusing object.
  const categoryColumn = typeof chart.categoryColumn === 'string' ? chart.categoryColumn : '';
  if (categoryColumn === '') throw ruleError('A chart needs a category column.');
  if (columns.indexOf(categoryColumn) < from || columns.indexOf(categoryColumn) > to) {
    throw ruleError('A chart category column must be inside its own range.');
  }

  const valueColumns = Array.isArray(chart.valueColumns)
    ? chart.valueColumns.filter((column) => typeof column === 'string' && column !== '')
    : [];
  if (valueColumns.length === 0) throw ruleError('A chart needs at least one value column.');
  if (valueColumns.length > MAX_CHART_SERIES) {
    throw ruleError(`A chart may have at most ${MAX_CHART_SERIES} series.`);
  }
  for (const column of valueColumns) {
    if (columns.indexOf(column) < from || columns.indexOf(column) > to) {
      throw ruleError(`A chart series column "${column}" must be inside its own range.`);
    }
    if (column === categoryColumn) {
      throw ruleError(`A chart series cannot be its own category column "${column}".`);
    }
  }
  // Duplicate series would draw the same line twice and make the legend lie.
  const uniqueSeries = [...new Set(valueColumns)];

  return {
    id,
    type: chart.type,
    title,
    startRow,
    endRow,
    startColumn: chart.startColumn,
    endColumn: chart.endColumn,
    categoryColumn,
    valueColumns: uniqueSeries,
    showLegend: chart.showLegend !== false,
    width: clampNumber(chart.width, CHART_MIN_WIDTH, CHART_MAX_WIDTH, 640),
    height: clampNumber(chart.height, CHART_MIN_HEIGHT, CHART_MAX_HEIGHT, 360),
    anchorRow: clampNumber(chart.anchorRow, 0, 100000, 0),
    anchorColumn: clampNumber(chart.anchorColumn, 0, 10000, 0),
  };
}

/**
 * Sanitises a whole chart list.
 */
export function sanitizeCharts(charts, columns = []) {
  if (charts === null || charts === undefined) return [];
  if (!Array.isArray(charts)) throw ruleError('Charts must be a list.');
  if (charts.length > MAX_CHARTS_PER_SHEET) {
    throw ruleError(`At most ${MAX_CHARTS_PER_SHEET} charts may be defined on one worksheet.`);
  }
  const seen = new Set();
  const clean = [];
  for (const chart of charts) {
    const rawId = typeof chart?.id === 'string' ? chart.id.trim() : '';
    if (rawId !== '' && seen.has(rawId)) throw ruleError(`A chart with the id "${rawId}" already exists.`);
    const normalised = sanitizeChart(chart, columns);
    seen.add(normalised.id);
    clean.push(normalised);
  }
  return clean;
}

/**
 * Extracts the rows a chart would draw from a set of worksheet rows.
 *
 * Pure, and shared by the server and the client so the two cannot disagree about
 * what a chart shows. It returns **only** real values: a cell that is blank or
 * not a number is skipped rather than drawn as zero, because a zero the user
 * never typed is invented data.
 *
 * @param {object} input
 * @param {object} input.chart A sanitised chart.
 * @param {Array<{rowIndex:number,rowData:object}>} input.rows
 * @returns {{points: Array<{category:string, values:object, rowIndex:number}>, skipped: number, total: number}}
 */
export function extractChartPoints({ chart, rows = [] }) {
  const points = [];
  let skipped = 0;
  let total = 0;
  for (const row of rows) {
    if (row.rowIndex < chart.startRow || row.rowIndex > chart.endRow) continue;
    total += 1;
    const data = row.rowData || {};
    const categoryRaw = data[chart.categoryColumn];
    const category = categoryRaw === null || categoryRaw === undefined || categoryRaw === ''
      ? ''
      : String(categoryRaw);
    const values = {};
    let anyValue = false;
    for (const column of chart.valueColumns) {
      const raw = data[column];
      // Accept a real number, or a numeric string that parses completely. Never
      // coerce a non-numeric value into 0.
      let number = null;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        number = raw;
      } else if (typeof raw === 'string' && raw.trim() !== '') {
        const parsed = Number(raw.trim());
        if (Number.isFinite(parsed)) number = parsed;
      }
      values[column] = number;
      if (number !== null) anyValue = true;
    }
    if (!anyValue) {
      // A row with no plottable value at all is not a point. It is counted so
      // the caller can say "3 rows were skipped" instead of silently drawing
      // fewer points than the range contains.
      skipped += 1;
      continue;
    }
    points.push({ category, values, rowIndex: row.rowIndex });
  }
  return { points, skipped, total };
}

/**
 * Documented limitations of the chart feature.
 */
export const CHART_LIMITATIONS = Object.freeze({
  staticDefinitionsOnly: true,
  reason: 'A chart stores which range and which series it reads, and reads the worksheet\'s own rows on every draw. '
    + 'It does not store a snapshot of the values, so a chart cannot disagree with its source cells. '
    + 'Charting is rendered with recharts, the library VozInsight already uses for the VisualIQ dashboard; '
    + 'worksheet charts and the dashboard share no code, so a change to either cannot break the other.',
});

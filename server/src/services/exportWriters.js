import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { readFile } from 'node:fs/promises';
import {
  isMissingValue,
  normalizeColumnType,
  normalizeDateValue,
  parseBooleanValue,
  parseNumericValue,
} from './filterEngine.js';
import { styleToXlsx } from './cellFormat.js';
import { sanitizeCsvCell, serializeCsvRow } from './csvExport.service.js';

const BRAND_NAVY = '#0b1730';
const BRAND_BLUE = '#173b78';
const BRAND_GOLD = '#d6bd67';
const BRAND_TEXT = '#1f2937';

function requestError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function formatCsvDate(value) {
  const day = normalizeDateValue(value);
  if (day === null) return value === null || value === undefined ? '' : String(value);
  const date = new Date(day);
  return `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;
}

function csvCellValue(value, type) {
  if (normalizeColumnType(type) === 'date') return formatCsvDate(value);
  return sanitizeCsvCell(value);
}

/**
 * The value a cell must contribute to an export.
 *
 * A cell holding a formula contributes its calculated result; the raw stored
 * value is never exported in its place, because that would silently publish a
 * stale number. A formula whose result is unknown is reported rather than
 * exported as something else.
 */
export function exportCellValue(row, column, formulaValues = {}) {
  const formula = row?.formulas?.[column];
  if (typeof formula !== 'string' || formula.trim() === '') {
    return { value: row?.rowData?.[column], isFormula: false };
  }
  const computed = formulaValues?.[row?.id]?.[column];
  if (computed === undefined || computed === null) {
    return { value: undefined, isFormula: true, missing: true, formula };
  }
  return { value: computed, isFormula: true, formula };
}

export async function writeCsvExport({ filePath, columns, columnTypes, rows, onProgress, formulaValues = {} }) {
  const stream = createWriteStream(filePath);
  let processed = 0;
  const write = async (chunk) => {
    if (!stream.write(chunk)) await once(stream, 'drain');
  };
  try {
    await write(`${serializeCsvRow(columns)}\r\n`);
    for await (const row of rows) {
      const cells = columns.map((column) => {
        const resolved = exportCellValue(row, column, formulaValues);
        if (resolved.missing) {
          throw requestError(
            `Cannot export column "${column}" for row ${row.rowIndex + 1}: the formula result is not available. Export XLSX instead.`,
          );
        }
        return csvCellValue(resolved.value, columnTypes.get(column));
      });
      await write(`${serializeCsvRow(cells)}\r\n`);
      processed += 1;
      if (onProgress && processed % 100 === 0) onProgress(processed);
    }
  } finally {
    stream.end();
    await once(stream, 'finish');
  }
  if (onProgress) onProgress(processed);
  return processed;
}

function excelCellValue(value, type) {
  const normalized = normalizeColumnType(type);
  if (isMissingValue(value)) return { value: null, numFmt: null };
  if (normalized === 'number') {
    const numeric = parseNumericValue(value);
    if (numeric !== null) return { value: numeric, numFmt: 'General' };
    return { value: String(value), numFmt: '@' };
  }
  if (normalized === 'date') {
    const day = normalizeDateValue(value);
    if (day !== null) return { value: new Date(day), numFmt: 'yyyy-mm-dd' };
    return { value: String(value), numFmt: '@' };
  }
  if (normalized === 'boolean') {
    const parsed = parseBooleanValue(value);
    if (parsed !== null) return { value: parsed, numFmt: 'General' };
  }
  return { value: String(value), numFmt: '@' };
}

/**
 * Excel's column letter for a zero-based position (0 -> A, 26 -> AA).
 *
 * The XLSX writer addresses merged rectangles by A1-style reference, so the
 * column index the export works with has to become a letter.
 */
export function columnLetter(position) {
  let index = Number(position);
  if (!Number.isInteger(index) || index < 0) return 'A';
  let label = '';
  for (index += 1; index > 0; index = Math.floor((index - 1) / 26)) {
    label = String.fromCharCode(65 + ((index - 1) % 26)) + label;
  }
  return label;
}

/** Pixel width to Excel's character-width unit, clamped to what Excel accepts. */
function excelColumnWidth(pixels) {
  const numeric = Number(pixels);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.min(60, Math.max(8, Math.round(numeric / 7)));
}

/** Pixel height to Excel's point unit. */
function excelRowHeight(pixels) {
  const numeric = Number(pixels);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.min(409, Math.max(15, Math.round(numeric * 0.75)));
}

/**
 * How many rows of a merged rectangle the streaming writer may hold open.
 *
 * ExcelJS's streaming writer can only merge rows that have not been committed
 * yet, so rows belonging to a merge have to stay in memory until the merge's
 * last row arrives. The window is the tallest merge, capped so a merge spanning
 * a huge rectangle cannot turn a streaming export into a full in-memory one.
 * Merges taller than the cap are skipped in the file and reported in the docs.
 */
const MERGE_WINDOW_CAP = 100;

export async function writeXlsxExport({ filePath, columns, columnTypes, rows, onProgress, meta, formulaValues = {} }) {
  const stream = createWriteStream(filePath);
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream,
    useStyles: true,
    useSharedStrings: true,
  });
  workbook.creator = 'VOZINSIGHT';
  workbook.created = meta?.generatedAt ? new Date(meta.generatedAt) : new Date();
  workbook.subject = meta?.subject || 'VozInsight data export';
  const sheet = workbook.addWorksheet('Data', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const layout = meta?.sheetLayout || {};
  const columnWidths = layout.columnWidths && typeof layout.columnWidths === 'object' ? layout.columnWidths : {};
  const rowHeights = layout.rowHeights && typeof layout.rowHeights === 'object' ? layout.rowHeights : {};
  const requestedMerges = Array.isArray(layout.merges) ? layout.merges : [];

  sheet.columns = columns.map((column) => {
    const persisted = excelColumnWidth(columnWidths[column]);
    return {
      header: column,
      width: persisted ?? Math.min(48, Math.max(14, String(column).length + 4)),
    };
  });

  // A merge can only be written when every column it spans is in this export
  // and its rectangle is small enough for the streaming window.
  const columnIndex = new Map(columns.map((column, position) => [String(column), position]));
  const merges = requestedMerges.filter((range) => {
    const start = columnIndex.get(String(range.startColumn));
    const end = columnIndex.get(String(range.endColumn));
    if (start === undefined || end === undefined) return false;
    return range.endRow - range.startRow + 1 <= MERGE_WINDOW_CAP;
  });
  const mergeWindow = merges.reduce((max, range) => Math.max(max, range.endRow - range.startRow + 1), 1);
  // Merges waiting for their last row, keyed by the dataset rowIndex that ends them.
  const mergesByEndRow = new Map();
  for (const range of merges) {
    const list = mergesByEndRow.get(range.endRow) || [];
    list.push(range);
    mergesByEndRow.set(range.endRow, list);
  }
  const exportedRowByIndex = new Map();
  const openRows = [];
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF173B78' } };
  header.alignment = { vertical: 'middle' };
  header.commit();
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };

  let processed = 0;
  try {
    for await (const row of rows) {
      const cells = columns.map((column) => excelCellValue(row.rowData?.[column], columnTypes.get(column)));
      const formulaCells = columns.map((column) => row.formulas?.[column] || null);
      const added = sheet.addRow(cells.map((cell) => cell.value));
      const exportRow = added.number;
      if (Number.isInteger(row.rowIndex)) exportedRowByIndex.set(Number(row.rowIndex), exportRow);
      const persistedHeight = excelRowHeight(rowHeights?.[row.rowIndex]);
      if (persistedHeight) added.height = persistedHeight;
      cells.forEach((cell, index) => {
        if (cell.numFmt) added.getCell(index + 1).numFmt = cell.numFmt;
      });
      // A formula cell is written as a real formula with its calculated result
      // cached, so the workbook keeps the expression AND shows the value
      // immediately. When no result is known the formula is written alone and the
      // spreadsheet application calculates it on open — never a fabricated value.
      formulaCells.forEach((formula, index) => {
        if (!formula) return;
        const resolved = exportCellValue(row, columns[index], formulaValues);
        const target = added.getCell(index + 1);
        const expression = String(formula).replace(/^=/, '');
        if (resolved.missing || (typeof resolved.value === 'string' && resolved.value.startsWith('#'))) {
          target.value = { formula: expression };
          return;
        }
        target.value = { formula: expression, result: resolved.value };
      });
      // Cell formatting is applied last so assigning a formula result cannot
      // reset it. Only the properties ExcelJS supports are mapped — see
      // styleToXlsx for the exact list.
      columns.forEach((column, index) => {
        const style = row.formatting?.[column];
        if (!style) return;
        const mapped = styleToXlsx(style);
        if (!mapped.font && !mapped.fill && !mapped.border && !mapped.alignment && !mapped.numFmt) return;
        const target = added.getCell(index + 1);
        if (mapped.font) target.font = mapped.font;
        if (mapped.fill) target.fill = mapped.fill;
        if (mapped.border) target.border = mapped.border;
        if (mapped.alignment) target.alignment = mapped.alignment;
        // A user's number format wins over the type default ExcelJS derived
        // from the value, so the workbook shows what the grid showed. The
        // number written is still the stored number — a format never changes
        // the value, only how it is drawn.
        if (mapped.numFmt) target.numFmt = mapped.numFmt;
      });

      // A merge can only be written while every row it covers is still open, so
      // it is applied as soon as its last row arrives and rows are held back by
      // the tallest merge's height.
      const ending = mergesByEndRow.get(Number(row.rowIndex));
      if (ending) {
        for (const range of ending) {
          const start = exportedRowByIndex.get(range.startRow);
          const end = exportedRowByIndex.get(range.endRow);
          const missing = [];
          for (let index = range.startRow; index <= range.endRow; index += 1) {
            if (!exportedRowByIndex.has(index)) missing.push(index);
          }
          // A filtered or sorted export may not contain every row a merge
          // covers; such a merge is skipped rather than written in the wrong
          // place. See docs/phase3.4-alignment-merging.md.
          if (missing.length > 0 || !start || !end) continue;
          const from = `${columnLetter(columnIndex.get(range.startColumn))}${start}`;
          const to = `${columnLetter(columnIndex.get(range.endColumn))}${end}`;
          try {
            sheet.mergeCells(`${from}:${to}`);
          } catch {
            /* a rectangle the writer already holds is left as it is */
          }
        }
      }

      openRows.push(added);
      while (openRows.length > mergeWindow) {
        const release = openRows.shift();
        release.commit();
      }
      processed += 1;
      if (onProgress && processed % 100 === 0) onProgress(processed);
    }
    // Anything still open is committed by the sheet itself.
    if (processed === 0) sheet.getRow(1).commit();
    await sheet.commit();
    // ExcelJS streaming writer closes the destination stream when it commits.
    await workbook.commit();
  } catch (error) {
    stream.destroy();
    throw error;
  }
  if (onProgress) onProgress(processed);
  return processed;
}

function truncateText(doc, text, width, height) {
  const value = String(text ?? '');
  if (!value) return '';
  if (doc.heightOfString(value, { width, lineBreak: false }) <= height) return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (doc.heightOfString(`${value.slice(0, middle)}…`, { width, lineBreak: false }) <= height) low = middle;
    else high = middle - 1;
  }
  return `${value.slice(0, Math.max(0, low))}…`;
}

function drawFooter(doc, pageIndex, pageCount) {
  const bottom = doc.page.height - 28;
  doc.save();
  doc.fontSize(8).fillColor('#7a8494')
    .text('VOZINSIGHT · Turn Data Into Decisions.', 40, bottom, { lineBreak: false });
  doc.text(`Page ${pageIndex} of ${pageCount}`, 40, bottom, {
    width: doc.page.width - 80,
    align: 'right',
    lineBreak: false,
  });
  doc.restore();
}

export async function writePdfExport({ filePath, columns, columnTypes, rows, onProgress, meta }) {
  const stream = createWriteStream(filePath);
  const doc = new PDFDocument({
    size: 'A4',
    layout: columns.length > 6 ? 'landscape' : 'portrait',
    margins: { top: 40, bottom: 46, left: 40, right: 40 },
    bufferPages: true,
    info: {
      Title: meta?.title || 'VozInsight export',
      Author: 'VOZINSIGHT',
      Subject: meta?.subject || 'Filtered dataset export',
    },
  });
  doc.pipe(stream);
  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const contentTop = doc.page.margins.top;

  doc.rect(0, 0, doc.page.width, 96).fill(BRAND_NAVY);
  try {
    const logo = await readFile(new URL('../assets/vozinsight-logo.png', import.meta.url));
    doc.image(logo, 40, 22, { fit: [54, 54] });
  } catch {
    // A missing brand asset must never block a data export.
  }
  doc.fillColor('#ffffff').fontSize(18).text('VOZINSIGHT', 106, 26, { lineBreak: false });
  doc.fontSize(10).fillColor('#9fb4d8').text('TURN DATA INTO DECISIONS', 106, 50, { lineBreak: false });
  doc.fontSize(15).fillColor('#ffffff').text(meta?.datasetName || 'Dataset export', 40, 104, {
    width: pageWidth,
    lineBreak: false,
  });
  doc.fontSize(9).fillColor(BRAND_TEXT).text(
    `${meta?.scopeLabel || 'Export'} · Generated ${new Date(meta?.generatedAt || Date.now()).toUTCString()}`,
    40,
    124,
    { width: pageWidth },
  );
  doc.y = 144;

  const facts = [
    ['Rows exported', Number(meta?.exportedRows || 0).toLocaleString('en-US')],
    ['Complete dataset rows', Number(meta?.totalRows || 0).toLocaleString('en-US')],
    ['Columns', String(columns.length)],
    ['Scope', meta?.scopeLabel || 'Export'],
  ];
  const factWidth = pageWidth / facts.length;
  facts.forEach(([label, value], index) => {
    const x = 40 + index * factWidth;
    doc.roundedRect(x, doc.y, factWidth - 8, 44, 5).fillAndStroke('#eef2f9', '#d5deea');
    doc.fillColor('#5b6b82').fontSize(7.5).text(label.toUpperCase(), x + 8, doc.y + 8, {
      width: factWidth - 24,
      lineBreak: false,
    });
    doc.fillColor(BRAND_NAVY).fontSize(13).text(value, x + 8, doc.y + 20, {
      width: factWidth - 24,
      lineBreak: false,
    });
  });
  doc.y += 56;

  if (meta?.filterSummary?.length) {
    doc.fillColor(BRAND_NAVY).fontSize(10).text('Active filters', 40, doc.y, { lineBreak: false });
    doc.y += 14;
    doc.fontSize(8).fillColor('#4b5563').text(meta.filterSummary.join('  ·  '), 40, doc.y, {
      width: pageWidth,
    });
    doc.y += 6;
  } else {
    doc.fillColor('#4b5563').fontSize(8).text('No filters applied — complete dataset scope.', 40, doc.y, {
      width: pageWidth,
    });
    doc.y += 6;
  }

  const numericStats = new Map();
  for (const column of columns) {
    if (normalizeColumnType(columnTypes.get(column)) === 'number') {
      numericStats.set(column, { count: 0, min: Infinity, max: -Infinity, sum: 0 });
    }
  }

  const rowHeight = 18;
  const cellPadding = 4;
  const columnWidth = pageWidth / columns.length;
  const tableTop = () => {
    doc.fillColor(BRAND_BLUE).rect(40, doc.y, pageWidth, rowHeight).fill();
    doc.fillColor('#ffffff').fontSize(8);
    columns.forEach((column, index) => {
      doc.text(truncateText(doc, column, columnWidth - cellPadding * 2, rowHeight - 4),
        40 + index * columnWidth + cellPadding, doc.y + 5,
        { width: columnWidth - cellPadding * 2, lineBreak: false });
    });
    doc.y += rowHeight;
  };
  const newPage = () => {
    doc.addPage();
    doc.y = contentTop;
    tableTop();
  };

  doc.moveDown();
  doc.fillColor(BRAND_NAVY).fontSize(11).text('Exported records', 40, doc.y, { lineBreak: false });
  doc.y += 18;
  tableTop();

  let processed = 0;
  for await (const row of rows) {
    if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom) newPage();
    const values = columns.map((column) => {
      const value = row.rowData?.[column];
      const type = normalizeColumnType(columnTypes.get(column));
      if (type === 'number') {
        const numeric = parseNumericValue(value);
        const stats = numericStats.get(column);
        if (numeric !== null && stats) {
          stats.count += 1;
          stats.min = Math.min(stats.min, numeric);
          stats.max = Math.max(stats.max, numeric);
          stats.sum += numeric;
        }
        return numeric === null ? (isMissingValue(value) ? '' : String(value)) : String(numeric);
      }
      if (type === 'date') {
        const day = normalizeDateValue(value);
        return day === null ? String(value ?? '') : new Date(day).toISOString().slice(0, 10);
      }
      if (type === 'boolean') {
        const parsed = parseBooleanValue(value);
        return parsed === null ? String(value ?? '') : String(parsed);
      }
      return value === null || value === undefined ? '' : String(value);
    });
    if (processed % 2 === 1) {
      doc.fillColor('#f6f8fc').rect(40, doc.y, pageWidth, rowHeight).fill();
    }
    doc.fillColor(BRAND_TEXT).fontSize(8);
    values.forEach((value, index) => {
      const align = normalizeColumnType(columnTypes.get(columns[index])) === 'number' ? 'right' : 'left';
      doc.text(truncateText(doc, value, columnWidth - cellPadding * 2, rowHeight - 4),
        40 + index * columnWidth + cellPadding, doc.y + 5,
        { width: columnWidth - cellPadding * 2, align, lineBreak: false });
    });
    doc.strokeColor('#e2e8f0').lineWidth(0.5)
      .moveTo(40, doc.y + rowHeight).lineTo(40 + pageWidth, doc.y + rowHeight).stroke();
    doc.y += rowHeight;
    processed += 1;
    if (onProgress && processed % 100 === 0) onProgress(processed);
  }
  if (processed === 0) {
    doc.fillColor('#6b7280').fontSize(9).text('No records matched the selected scope.', 40, doc.y + 8);
    doc.y += 22;
  }

  if (numericStats.size > 0) {
    if (doc.y + 80 > doc.page.height - doc.page.margins.bottom) newPage();
    doc.moveDown();
    doc.fillColor(BRAND_NAVY).fontSize(11).text('Filtered numeric statistics', 40, doc.y, { lineBreak: false });
    doc.y += 18;
    doc.fontSize(8).fillColor('#4b5563');
    for (const [column, stats] of numericStats.entries()) {
      if (doc.y + 16 > doc.page.height - doc.page.margins.bottom) newPage();
      const summary = stats.count === 0
        ? `${column}: no valid numeric values`
        : `${column}: count ${stats.count.toLocaleString('en-US')} · min ${stats.min} · max ${stats.max} · sum ${stats.sum} · average ${(stats.sum / stats.count).toFixed(6)}`;
      doc.text(summary, 40, doc.y, { width: pageWidth });
      doc.y += 14;
    }
  }

  const pageCount = doc.bufferedPageRange().count;
  for (let index = 0; index < pageCount; index += 1) {
    doc.switchToPage(index);
    drawFooter(doc, index + 1, pageCount);
  }
  doc.end();
  await once(stream, 'finish');
  if (onProgress) onProgress(processed);
  return processed;
}

export { requestError };

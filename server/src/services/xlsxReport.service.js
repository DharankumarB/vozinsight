import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import { answerDatasetQuestion } from './analysisService.js';
import { buildVisualIqDashboard } from './visualiq.service.js';

const brandBlue = '173B78';

function styleHeader(row) {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: brandBlue } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
}

function configureSheet(sheet, headers, headerRow = 1) {
  sheet.addRow(headers);
  styleHeader(sheet.getRow(headerRow));
  sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: headers.length } };
  sheet.columns = headers.map((header) => ({ header, width: Math.min(48, Math.max(16, header.length + 4)) }));
}

function addReportSheet(workbook, name, freezeRows = 1) {
  return workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: freezeRows }] });
}

function valueOrUnavailable(value) {
  return value === null || value === undefined ? 'Unavailable' : value;
}

function insightQuestions(dashboard) {
  const metric = dashboard.selectedColumns.metric;
  if (!metric) return [];
  const questions = [`What is the total ${metric}?`, `What is the average ${metric}?`];
  const category = dashboard.selectedColumns.category;
  if (category) questions.push(`Which ${category} has the highest ${metric}?`, `Which ${category} has the lowest ${metric}?`);
  return questions;
}

export async function streamXlsxAnalysisReport({ ownerId, datasetId, query, output }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns rowCount profilingSummary healthScore scoreBreakdown columnMetadata profiledAt createdAt')
    .lean();
  if (!dataset) return false;
  if (!dataset.profiledAt || !dataset.profilingSummary) {
    const error = new Error('Dataset profile is unavailable. Run profiling first.');
    error.statusCode = 409;
    throw error;
  }
  const dashboard = await buildVisualIqDashboard({ ownerId, datasetId, query });
  const insights = await Promise.all(insightQuestions(dashboard).map(async (question) => {
    try {
      return await answerDatasetQuestion({ ownerId, datasetId, question });
    } catch {
      return null;
    }
  }));
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'VOZINSIGHT';
  workbook.created = new Date();
  workbook.subject = `Analysis report for ${dataset.name}`;
  workbook.title = `${dataset.name} analysis report`;

  const summary = dataset.profilingSummary;
  const period = dashboard.selectedColumns.startDate || dashboard.selectedColumns.endDate
    ? `${dashboard.selectedColumns.startDate || 'earliest'} to ${dashboard.selectedColumns.endDate || 'latest'} (${dashboard.selectedColumns.dateColumn})`
    : 'Full dataset';

  const executive = addReportSheet(workbook, 'Executive Summary', 6);
  executive.addRow(['VOZINSIGHT ANALYSIS REPORT', dataset.name]);
  executive.addRow(['A VozLook Studios Product', 'Imagine. Design. Build. Impact.']);
  executive.addRow(['Generated at', new Date().toISOString()]);
  executive.addRow(['Reporting period', period]);
  executive.addRow(['Profile and data quality scope', 'Full dataset']);
  configureSheet(executive, ['Measure', 'Result'], 6);
  executive.getColumn(1).width = 32;
  executive.getColumn(2).width = 44;
  executive.getColumn(3).width = 3;
  executive.getColumn(4).width = 12;
  executive.getColumn(5).width = 12;
  executive.getColumn(6).width = 7;
  executive.getColumn(7).width = 7;
  const logo = await readFile(new URL('../assets/vozinsight-logo.png', import.meta.url));
  const logoId = workbook.addImage({
    base64: `data:image/png;base64,${logo.toString('base64')}`,
    extension: 'png',
  });
  executive.addImage(logoId, { tl: { col: 3.1, row: 0.1 }, ext: { width: 72, height: 72 } });
  const parentLogo = await readFile(new URL('../assets/vozlook-studios-logo.png', import.meta.url));
  const parentLogoId = workbook.addImage({
    base64: `data:image/png;base64,${parentLogo.toString('base64')}`,
    extension: 'png',
  });
  executive.addImage(parentLogoId, { tl: { col: 5.15, row: 1 }, ext: { width: 38, height: 42 } });
  executive.addRow(['Rows in dataset', summary.totalRows]);
  executive.addRow(['Columns', summary.totalColumns]);
  executive.addRow(['Data health score', valueOrUnavailable(dataset.healthScore)]);
  executive.addRow([`Total ${dashboard.kpis.metricName || 'metric'}`, valueOrUnavailable(dashboard.kpis.total)]);
  executive.addRow([`Average ${dashboard.kpis.metricName || 'metric'}`, valueOrUnavailable(dashboard.kpis.average)]);
  executive.addRow(['Dashboard records included', dashboard.kpis.recordCount]);
  executive.addRow(['Rows excluded by date filter', dashboard.selectedColumns.dateRangeExcludedCount]);

  const kpis = addReportSheet(workbook, 'KPI Analysis');
  configureSheet(kpis, ['KPI', 'Value', 'Metric', 'Reporting period']);
  kpis.addRow(['Total', valueOrUnavailable(dashboard.kpis.total), dashboard.kpis.metricName || 'Unavailable', period]);
  kpis.addRow(['Average', valueOrUnavailable(dashboard.kpis.average), dashboard.kpis.metricName || 'Unavailable', period]);
  kpis.addRow(['Metric values', dashboard.kpis.metricValueCount, dashboard.kpis.metricName || 'Unavailable', period]);
  kpis.addRow(['Top category', dashboard.kpis.topCategory?.value || 'Unavailable', dashboard.selectedColumns.category || 'Unavailable', period]);

  const quality = addReportSheet(workbook, 'Data Quality');
  configureSheet(quality, ['Quality measure', 'Value', 'Details']);
  quality.addRow(['Health score', valueOrUnavailable(dataset.healthScore), 'Calculated by the saved profile']);
  quality.addRow(['Missing cells', summary.totalMissingCells, `${summary.overallMissingPercentage}% of ${summary.totalCells} total cells`]);
  quality.addRow(['Duplicate rows', summary.duplicateRowCount, '']);
  quality.addRow(['Mixed-type columns', summary.mixedTypeColumnCount, '']);

  const statistics = addReportSheet(workbook, 'Statistical Analysis');
  configureSheet(statistics, ['Column', 'Type', 'Count', 'Minimum', 'Maximum', 'Sum', 'Mean', 'Missing', 'Unique']);
  for (const column of dataset.columnMetadata || []) {
    const stats = column.numericStatistics || {};
    statistics.addRow([column.name, column.type, stats.count ?? '', stats.minimum ?? '', stats.maximum ?? '', stats.sum ?? '', stats.mean ?? '', column.missingCount, column.uniqueCount]);
  }

  const categories = addReportSheet(workbook, 'Category Analysis');
  configureSheet(categories, ['Category column', 'Value', 'Records']);
  for (const item of dashboard.categoryBreakdown) categories.addRow([dashboard.selectedColumns.category, item.value, item.count]);
  for (const column of dataset.columnMetadata || []) {
    for (const item of column.categoricalSummary?.topValues || []) categories.addRow([column.name, item.value, item.count]);
  }

  const trends = addReportSheet(workbook, 'Trends and Insights');
  configureSheet(trends, ['Kind', 'Period or question', 'Value or answer', 'Method']);
  for (const item of dashboard.timeTrend) trends.addRow(['Trend', item.period, valueOrUnavailable(item.sum), dashboard.timeTrendTitle || '']);
  for (const insight of insights.filter(Boolean)) {
    trends.addRow(['InsightAI', insight.question, insight.answer, `${insight.calculation.description} (full dataset)`]);
  }
  if (!insights.some(Boolean)) trends.addRow(['InsightAI', 'Key insights', 'Unavailable', 'No supported deterministic questions can be formed from the selected profile.']);

  const recommendations = addReportSheet(workbook, 'Recommendations');
  configureSheet(recommendations, ['Status', 'Details']);
  recommendations.addRow(['Unavailable', 'The current deterministic analysis does not generate recommendations.']);

  const original = addReportSheet(workbook, 'Original Dataset');
  configureSheet(original, dataset.columns);
  const cursor = DatasetRow.find({ datasetId: dataset._id })
    .select('rowData')
    .sort({ rowIndex: 1 })
    .lean()
    .cursor({ batchSize: 500 });
  try {
    for await (const document of cursor) {
      const row = document.rowData || {};
      original.addRow(dataset.columns.map((column) => {
        const value = row[column];
        return value === null || value === undefined ? '' : String(value);
      }));
    }
  } finally {
    await cursor.close();
  }
  const buffer = await workbook.xlsx.writeBuffer({ useStyles: true, useSharedStrings: true });
  output.end(buffer);
  return true;
}

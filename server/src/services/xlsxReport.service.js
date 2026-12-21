import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import { answerDatasetQuestion } from './analysisService.js';
import { profileStoredDataset } from './profiling.persistence.service.js';
import { buildVisualIqDashboard, dateValue } from './visualiq.service.js';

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

function buildQualityFollowUps(summary, columns) {
  const followUps = [];
  for (const column of columns || []) {
    if (column.missingCount > 0) {
      followUps.push([
        `Review missing values in ${column.name}`,
        `${column.missingCount} of ${summary.totalRows} rows (${column.missingPercentage}%) are missing a value. Decide how to handle these values for analyses that require complete observations.`,
        column.name,
      ]);
    }
    if (column.invalidValueCount > 0) {
      followUps.push([
        `Review inconsistent values in ${column.name}`,
        `${column.invalidValueCount} values differ from the predominant inferred type (${column.type}); compare them with the intended format. No external schema was supplied.`,
        column.name,
      ]);
    }
    if (column.numericStatistics?.outlierCount > 0) {
      followUps.push([
        `Review potential outliers in ${column.name}`,
        `${column.numericStatistics.outlierCount} values fall outside the 1.5×IQR bounds; review them in context before treating them as errors.`,
        column.name,
      ]);
    }
  }
  if (summary.duplicateRowCount > 0) {
    followUps.push([
      'Review duplicate records',
      `${summary.duplicateRowCount} rows repeat a previous complete record. Confirm repeated records are unexpected before removing any.`,
      'Dataset',
    ]);
  }
  return followUps;
}

export async function streamXlsxAnalysisReport({ ownerId, datasetId, query, output }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns rowCount profilingSummary healthScore scoreBreakdown columnMetadata insights qualityIssues qualityProfileVersion profiledAt createdAt');
  if (!dataset) return false;
  if (!dataset.profiledAt || !dataset.profilingSummary) {
    const error = new Error('Dataset profile is unavailable. Run profiling first.');
    error.statusCode = 409;
    throw error;
  }
  if (dataset.qualityProfileVersion < 2) {
    await profileStoredDataset({ datasetId: dataset._id, dataset });
  }
  const dashboard = await buildVisualIqDashboard({ ownerId, datasetId, query });
  const insights = await Promise.all(insightQuestions(dashboard)
    .map((question) => answerDatasetQuestion({ ownerId, datasetId, question })));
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

  const overview = addReportSheet(workbook, 'Dataset Overview');
  configureSheet(overview, ['Dataset measure', 'Value']);
  overview.addRow(['Dataset name', dataset.name]);
  overview.addRow(['Source file', dataset.originalFileName]);
  overview.addRow(['Rows', summary.totalRows]);
  overview.addRow(['Columns', summary.totalColumns]);
  overview.addRow(['Created at', dataset.createdAt?.toISOString() || 'Unavailable']);
  overview.addRow(['Profiled at', dataset.profiledAt?.toISOString() || 'Unavailable']);

  const kpis = addReportSheet(workbook, 'KPI Analysis');
  configureSheet(kpis, ['KPI', 'Value', 'Metric', 'Reporting period']);
  kpis.addRow(['Total', valueOrUnavailable(dashboard.kpis.total), dashboard.kpis.metricName || 'Unavailable', period]);
  kpis.addRow(['Average', valueOrUnavailable(dashboard.kpis.average), dashboard.kpis.metricName || 'Unavailable', period]);
  kpis.addRow(['Metric values', dashboard.kpis.metricValueCount, dashboard.kpis.metricName || 'Unavailable', period]);
  kpis.addRow(['Top category', dashboard.kpis.topCategory?.value || 'Unavailable', dashboard.selectedColumns.category || 'Unavailable', period]);

  const quality = addReportSheet(workbook, 'Data Quality');
  configureSheet(quality, ['Quality measure', 'Value', 'Details']);
  quality.addRow(['Health score', valueOrUnavailable(dataset.healthScore), 'Calculated by the saved profile']);
  for (const [name, metric] of Object.entries(dataset.scoreBreakdown?.metrics || {})) {
    quality.addRow([
      name,
      metric.available ? metric.score : 'Unavailable',
      `${metric.affected ?? 'Unavailable'} affected of ${metric.total ?? 'Unavailable'} eligible; weight ${metric.weight}; ${metric.method}`,
    ]);
  }
  quality.addRow(['Missing cells', summary.totalMissingCells, `${summary.overallMissingPercentage}% of ${summary.totalCells} total cells`]);
  quality.addRow(['Duplicate rows', summary.duplicateRowCount, '']);
  quality.addRow(['Duplicate identifiers', summary.duplicateIdentifierCount || 0, `Identifier-like columns: ${(summary.identifierColumns || []).join(', ') || 'None detected'}`]);
  quality.addRow(['Formatting inconsistencies', summary.totalFormatInconsistencies || 0, 'Case or surrounding-whitespace variants within categories']);
  quality.addRow(['Mixed-type columns', summary.mixedTypeColumnCount, '']);
  quality.addRow(['Type-inconsistent values', summary.totalInvalidValues || 0, "Values differing from their column's predominant inferred type; no external schema was provided."]);
  quality.addRow(['Invalid date values', summary.totalInvalidDateValues || 0, 'Non-missing values in inferred date columns that could not be parsed']);
  quality.addRow(['Potential IQR outliers', summary.totalOutlierValues || 0, 'Review flagged values in context; statistical outliers are not necessarily errors.']);
  const issues = addReportSheet(workbook, 'Quality Issues');
  configureSheet(issues, ['Issue', 'Column', 'Affected records', 'Affected record IDs', 'Example values', 'Explanation', 'Recommended action']);
  for (const issue of dataset.qualityIssues || []) {
    issues.addRow([
      issue.type,
      issue.column || 'Dataset',
      issue.affectedRecordCount,
      (issue.affectedRows || []).map((row) => row.recordId || (row.rowIndex === null ? '' : `row-${row.rowIndex + 1}`)).filter(Boolean).join('; '),
      (issue.exampleValues || []).join('; '),
      issue.explanation,
      issue.recommendation,
    ]);
  }

  const statistics = addReportSheet(workbook, 'Statistical Analysis');
  configureSheet(statistics, ['Column', 'Type', 'Count', 'Minimum', 'Maximum', 'Sum', 'Mean', 'Median', 'Standard deviation', 'Outliers (IQR)', 'Missing', 'Unique']);
  for (const column of dataset.columnMetadata || []) {
    const stats = column.numericStatistics || {};
    statistics.addRow([column.name, column.type, stats.count ?? '', stats.minimum ?? '', stats.maximum ?? '', stats.sum ?? '', stats.mean ?? '', stats.median ?? '', stats.standardDeviation ?? '', stats.outlierCount ?? '', column.missingCount, column.uniqueCount]);
    for (const bin of stats.distribution || []) {
      statistics.addRow([`${column.name} distribution`, 'histogram bin', bin.count, bin.from, bin.to]);
    }
  }

  const numericAnalysis = addReportSheet(workbook, 'Numeric Analysis');
  configureSheet(numericAnalysis, ['Column', 'Valid values', 'Sum', 'Mean', 'Median', 'Minimum', 'Maximum', 'Standard deviation', 'IQR outliers']);
  for (const column of dataset.columnMetadata || []) {
    const stats = column.numericStatistics;
    if (!stats) continue;
    numericAnalysis.addRow([
      column.name,
      stats.count ?? '',
      stats.sum ?? '',
      stats.mean ?? '',
      stats.median ?? '',
      stats.minimum ?? '',
      stats.maximum ?? '',
      stats.standardDeviation ?? '',
      stats.outlierCount ?? '',
    ]);
  }

  const categories = addReportSheet(workbook, 'Category Analysis');
  configureSheet(categories, ['Category column', 'Value', 'Records', 'Percentage']);
  for (const item of dashboard.categoryBreakdown) categories.addRow([dashboard.selectedColumns.category, item.value, item.count]);
  for (const column of dataset.columnMetadata || []) {
    for (const item of column.categoricalSummary?.frequencies || column.categoricalSummary?.topValues || []) {
      categories.addRow([column.name, item.value, item.count, item.percentage ?? '']);
    }
  }

  const categoricalAnalysis = addReportSheet(workbook, 'Categorical Analysis');
  configureSheet(categoricalAnalysis, ['Column', 'Value', 'Count', 'Percentage']);
  for (const column of dataset.columnMetadata || []) {
    for (const item of column.categoricalSummary?.frequencies || column.categoricalSummary?.topValues || []) {
      categoricalAnalysis.addRow([column.name, item.value, item.count, item.percentage ?? '']);
    }
  }

  const trends = addReportSheet(workbook, 'Trends and Insights');
  configureSheet(trends, ['Kind', 'Period or question', 'Value or answer', 'Method']);
  for (const item of dashboard.timeTrend) trends.addRow(['Trend', item.period, valueOrUnavailable(item.sum), dashboard.timeTrendTitle || '']);
  for (const column of dataset.columnMetadata || []) {
    for (const period of ['dailyTrend', 'weeklyTrend', 'monthlyTrend']) {
      for (const item of column.dateStatistics?.[period]?.periods || []) {
        trends.addRow([period, item.period, item.count, `${column.name} record count`]);
      }
    }
  }
  for (const insight of dataset.insights || []) {
    trends.addRow(['Automated finding', insight.title, insight.detail, insight.column || 'Calculated from the saved dataset profile']);
  }
  for (const insight of insights.filter(Boolean)) {
    trends.addRow(['InsightAI', insight.question, insight.answer, `${insight.calculation.description} (full dataset)`]);
  }
  if (!insights.some(Boolean)) trends.addRow(['InsightAI', 'Key insights', 'Unavailable', 'No supported deterministic questions can be formed from the selected profile.']);

  const findings = addReportSheet(workbook, 'Insights');
  configureSheet(findings, ['Finding', 'Details', 'Column', 'Severity']);
  for (const insight of dataset.insights || []) {
    findings.addRow([insight.title, insight.detail, insight.column || insight.columns?.join(', ') || '', insight.severity || 'info']);
  }
  for (const insight of insights.filter(Boolean)) {
    findings.addRow([insight.question, insight.answer, insight.columnsUsed.join(', '), 'calculated']);
  }
  findings.addRow([
    'Analysis limitations',
    'Types are inferred from values without an external schema; type inconsistencies and IQR outliers are review flags; correlations do not establish causation; profile statistics and InsightAI use the full dataset.',
    '',
    'scope',
  ]);
  if ((dataset.insights || []).length === 0 && !insights.some(Boolean)) {
    findings.addRow(['Limited analytical signals', 'The dataset profile did not produce supported findings.', '', 'info']);
  }

  const recommendations = addReportSheet(workbook, 'Recommendations');
  configureSheet(recommendations, ['Follow-up', 'Evidence and guidance', 'Column']);
  const qualityFollowUps = buildQualityFollowUps(summary, dataset.columnMetadata);
  if (qualityFollowUps.length) {
    for (const followUp of qualityFollowUps) recommendations.addRow(followUp);
  } else {
    recommendations.addRow(['No data-quality follow-up indicated', 'The measured checks did not flag missing values, duplicate rows, inconsistent value types, or potential IQR outliers.', 'Dataset']);
  }

  const processed = addReportSheet(workbook, 'Processed Data');
  configureSheet(processed, dataset.columns);
  const cursor = DatasetRow.find({ datasetId: dataset._id })
    .select('rowData')
    .sort({ rowIndex: 1 })
    .lean()
    .cursor({ batchSize: 500 });
  const start = query.startDate ? new Date(`${query.startDate}T00:00:00.000Z`) : new Date(-8640000000000000);
  const end = query.endDate ? new Date(`${query.endDate}T23:59:59.999Z`) : new Date(8640000000000000);
  try {
    for await (const document of cursor) {
      const row = document.rowData || {};
      if (query.startDate || query.endDate) {
        const rowDate = dateValue(row[dashboard.selectedColumns.dateColumn]);
        if (!rowDate || rowDate < start || rowDate > end) continue;
      }
      processed.addRow(dataset.columns.map((column) => {
        const value = row[column];
        return value === null || value === undefined ? '' : value;
      }));
    }
  } finally {
    await cursor.close();
  }
  const buffer = await workbook.xlsx.writeBuffer({ useStyles: true, useSharedStrings: true });
  output.end(buffer);
  return true;
}

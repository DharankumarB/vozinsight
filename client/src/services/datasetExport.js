import api from './api.js';

export async function downloadDatasetCsv(datasetId, options = {}) {
  const dateRange = options.dateRange || (options.dateColumn ? options : null);
  const params = dateRange ? {
    ...(dateRange.startDate ? { startDate: dateRange.startDate } : {}),
    ...(dateRange.endDate ? { endDate: dateRange.endDate } : {}),
    dateColumn: dateRange.dateColumn,
  } : { format: 'csv' };
  if (options.search) params.search = options.search;
  const response = await api.get(`/datasets/${datasetId}/export`, {
    params,
    responseType: 'blob',
    timeout: 60000,
  });
  const disposition = response.headers['content-disposition'] || '';
  const filename = /filename="([^"]+)"/i.exec(disposition)?.[1] || 'vozinsight-dataset.csv';
  const downloadUrl = window.URL.createObjectURL(response.data);

  try {
    const anchor = document.createElement('a');
    anchor.href = downloadUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 0);
  }
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[\s\u0000-\u001f\u007f-\u009f\ufeff]*[=+\-@]/u.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function downloadAnalysisCsv(report) {
  const rows = [['Section', 'Name', 'Value', 'Details']];
  const { dataset, profile, dashboard, insights } = report;
  rows.push(['Dataset', 'Name', dataset.name, dataset.originalFileName]);
  rows.push(['Scope', 'Reporting period', dashboard.selectedColumns.startDate || dashboard.selectedColumns.endDate
    ? `${dashboard.selectedColumns.startDate || 'Earliest available'} to ${dashboard.selectedColumns.endDate || 'Latest available'}`
    : 'Full dataset', dashboard.selectedColumns.dateColumn || '']);
  rows.push(['Scope', 'Profile and data quality', 'Full dataset', '']);
  rows.push(['Scope', 'InsightAI answers', 'Full dataset', '']);
  rows.push(['Data quality', 'Health score', profile.healthScore, 'Out of 100']);
  rows.push(['Data quality', 'Rows', profile.summary.totalRows, '']);
  rows.push(['Data quality', 'Columns', profile.summary.totalColumns, '']);
  rows.push(['Data quality', 'Missing cells', profile.summary.totalMissingCells, `${profile.summary.overallMissingPercentage}%`]);
  rows.push(['Data quality', 'Duplicate rows', profile.summary.duplicateRowCount, '']);
  rows.push(['VisualIQ', `Total ${dashboard.kpis.metricName || 'metric'}`, dashboard.kpis.total, '']);
  rows.push(['VisualIQ', `Average ${dashboard.kpis.metricName || 'metric'}`, dashboard.kpis.average, '']);
  rows.push(['VisualIQ', 'Records included', dashboard.kpis.recordCount, `of ${dashboard.kpis.totalDatasetRows}`]);
  for (const column of profile.columns || []) {
    const stats = column.numericStatistics;
    if (stats) {
      rows.push(['Column statistics', column.name, `min ${stats.minimum ?? ''}; max ${stats.maximum ?? ''}; median ${stats.median ?? ''}`, `sum ${stats.sum ?? ''}; mean ${stats.mean ?? ''}; standard deviation ${stats.standardDeviation ?? ''}; outliers ${stats.outlierCount ?? ''}; count ${stats.count}`]);
    }
    for (const category of column.categoricalSummary?.frequencies || column.categoricalSummary?.topValues || []) {
      rows.push(['Category analysis', column.name, category.value, `count ${category.count}; percentage ${category.percentage ?? 'unavailable'}`]);
    }
    if (column.dateStatistics) {
      rows.push(['Date analysis', column.name, `${column.dateStatistics.minimum || ''} to ${column.dateStatistics.maximum || ''}`, `valid dates ${column.dateStatistics.validCount}`]);
    }
  }
  for (const relationship of profile.relationships || []) {
    rows.push(['Numeric relationship', `${relationship.left} vs ${relationship.right}`, relationship.correlation, `Pearson correlation across ${relationship.sampleCount} paired values; association is not causation`]);
  }
  for (const item of profile.insights || []) {
    rows.push(['Automated finding', item.title, item.detail, item.column || item.columns?.join(', ') || item.severity || '']);
  }
  for (const item of dashboard.categoryBreakdown || []) rows.push(['Category analysis', item.value, item.count, dashboard.categoryBreakdownTitle || '']);
  for (const item of dashboard.timeTrend || []) rows.push(['Trends', item.period, item.sum, dashboard.timeTrendTitle || '']);
  for (const insight of insights || []) rows.push(['InsightAI', insight.question, insight.answer, insight.calculation?.description || '']);

  const content = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${String(dataset.name || 'dataset').replace(/[^A-Za-z0-9._-]/g, '_')}-analysis.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
}

export async function downloadAnalysisWorkbook(datasetId, dashboard, filters = null, sheetId = null) {
  const selected = dashboard.selectedColumns;
  const params = {
    ...(sheetId ? { sheetId } : {}),
    ...(selected.startDate ? { startDate: selected.startDate } : {}),
    ...(selected.endDate ? { endDate: selected.endDate } : {}),
    ...(selected.dateRangeApplied && selected.dateColumn ? { dateColumn: selected.dateColumn } : {}),
    period: selected.period || 'month',
    ...(filters && Array.isArray(filters.conditions) && filters.conditions.length > 0
      ? { filters: JSON.stringify(filters) }
      : {}),
  };
  const response = await api.get(`/datasets/${datasetId}/report.xlsx`, {
    params,
    responseType: 'blob',
    timeout: 120000,
  });
  const filename = /filename="([^"]+)"/i.exec(response.headers['content-disposition'] || '')?.[1]
    || 'vozinsight-analysis.xlsx';
  const url = window.URL.createObjectURL(response.data);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
  }
}

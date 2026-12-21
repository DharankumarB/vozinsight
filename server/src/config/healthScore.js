export const QUALITY_WEIGHTS = Object.freeze({
  completeness: 40,
  uniqueness: 25,
  validity: 25,
  consistency: 10,
});

function roundToTwo(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function scoreMetric(affected, total, weight, method) {
  if (!Number.isFinite(total) || total <= 0) {
    return { score: null, affected, total, weight, available: false, method };
  }
  const score = Math.min(100, Math.max(0, 100 * (1 - affected / total)));
  return {
    score: roundToTwo(score),
    affected,
    total,
    weight,
    available: true,
    method,
  };
}

export function calculateHealthScore({
  totalCells,
  totalMissingCells,
  totalRows,
  duplicateRowCount,
  duplicateIdentifierCount,
  hasIdentifierColumns,
  meaningfulCells,
  totalInvalidValues,
  consistencyEligibleCells,
  formatInconsistencyCount,
}) {
  const uniquenessAffected = hasIdentifierColumns ? duplicateIdentifierCount : duplicateRowCount;
  const uniquenessMethod = hasIdentifierColumns
    ? 'Duplicate occurrences in identifier-like columns (highest column count)'
    : 'Duplicate occurrences of complete rows';
  const metrics = {
    completeness: scoreMetric(totalMissingCells, totalCells, QUALITY_WEIGHTS.completeness, 'Non-missing cells / total cells'),
    uniqueness: scoreMetric(uniquenessAffected, totalRows, QUALITY_WEIGHTS.uniqueness, uniquenessMethod),
    validity: scoreMetric(totalInvalidValues, meaningfulCells, QUALITY_WEIGHTS.validity, 'Values matching the predominant inferred type and valid inferred dates / non-missing cells'),
    consistency: scoreMetric(formatInconsistencyCount, consistencyEligibleCells, QUALITY_WEIGHTS.consistency, 'Categorical values in formatting-variant groups / non-missing categorical values'),
  };
  const availableMetrics = Object.values(metrics).filter((metric) => metric.available);
  const availableWeight = availableMetrics.reduce((total, metric) => total + metric.weight, 0);
  const score = availableWeight > 0
    ? roundToTwo(availableMetrics.reduce((total, metric) => total + metric.score * metric.weight, 0) / availableWeight)
    : null;

  return {
    score,
    metrics,
    weights: { ...QUALITY_WEIGHTS },
    availableWeight,
    unavailableMetrics: Object.entries(metrics)
      .filter(([, metric]) => !metric.available)
      .map(([name]) => name),
  };
}

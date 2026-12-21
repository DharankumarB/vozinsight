export const MISSING_WEIGHT = 40;
export const DUPLICATE_WEIGHT = 30;
export const MIXED_TYPE_WEIGHT = 30;

const SCORE_WEIGHTS = Object.freeze({
  missing: MISSING_WEIGHT,
  duplicates: DUPLICATE_WEIGHT,
  mixedTypes: MIXED_TYPE_WEIGHT,
});

function roundToTwo(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateHealthScore({
  totalCells,
  totalMissingCells,
  totalRows,
  duplicateRowCount,
  totalColumns,
  mixedTypeColumnCount,
}) {
  const missingPenalty = totalCells > 0
    ? MISSING_WEIGHT * (totalMissingCells / totalCells)
    : 0;
  const duplicatePenalty = totalRows > 0
    ? DUPLICATE_WEIGHT * (duplicateRowCount / totalRows)
    : 0;
  const mixedTypePenalty = totalColumns > 0
    ? MIXED_TYPE_WEIGHT * (mixedTypeColumnCount / totalColumns)
    : 0;
  const score = Math.min(100, Math.max(0, 100 - missingPenalty - duplicatePenalty - mixedTypePenalty));

  return {
    score: roundToTwo(score),
    penalties: {
      missing: roundToTwo(missingPenalty),
      duplicates: roundToTwo(duplicatePenalty),
      mixedTypes: roundToTwo(mixedTypePenalty),
    },
    weights: { ...SCORE_WEIGHTS },
  };
}

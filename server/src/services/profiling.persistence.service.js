import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import { profileDataset } from './profiling.service.js';

export async function profileStoredDataset({ datasetId, dataset: suppliedDataset }) {
  const dataset = suppliedDataset || await Dataset.findById(datasetId);
  if (!dataset) return null;

  const storedRows = await DatasetRow.find({ datasetId: dataset._id })
    .select('_id rowIndex rowData')
    .sort({ rowIndex: 1 })
    .lean();
  const profile = profileDataset({
    columns: dataset.columns,
    rows: storedRows.map((row) => ({
      __recordId: row._id.toString(),
      __rowIndex: row.rowIndex,
      rowData: row.rowData,
    })),
  });
  const profiledAt = new Date();

  dataset.profilingSummary = profile.summary;
  dataset.healthScore = profile.healthScore;
  dataset.scoreBreakdown = profile.scoreBreakdown;
  dataset.columnMetadata = profile.columns;
  dataset.insights = profile.insights;
  dataset.relationships = profile.relationships;
  dataset.qualityIssues = profile.qualityIssues;
  dataset.qualityProfileVersion = 2;
  dataset.status = 'ready';
  dataset.profiledAt = profiledAt;
  await dataset.save();

  return {
    dataset: {
      id: dataset._id.toString(),
      name: dataset.name,
    },
    profiledAt,
    ...profile,
  };
}

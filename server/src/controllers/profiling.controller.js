import mongoose from 'mongoose';
import Dataset from '../models/Dataset.js';
import { profileStoredDataset } from '../services/profiling.persistence.service.js';

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

function notProfiledError() {
  const error = new Error('Dataset profile is unavailable. Run profiling first.');
  error.statusCode = 409;
  return error;
}

async function findOwnedDataset(request) {
  const { datasetId } = request.params;
  if (!mongoose.isValidObjectId(datasetId)) throw notFoundError();

  const dataset = await Dataset.findOne({
    _id: datasetId,
    ownerId: request.authUserId,
  });
  if (!dataset) throw notFoundError();
  return dataset;
}

/** True when the stored profile was computed against an older data version. */
function isProfileStale(dataset) {
  return (dataset.profileDataVersion ?? -1) !== (dataset.dataVersion ?? 0);
}

function requireSavedProfile(dataset) {
  if (!dataset.profiledAt || !dataset.profilingSummary || dataset.healthScore === null) {
    throw notProfiledError();
  }
}

function profileResponse(dataset) {
  return {
    dataset: {
      id: dataset._id.toString(),
      name: dataset.name,
      originalFileName: dataset.originalFileName,
    },
    profiledAt: dataset.profiledAt,
    summary: dataset.profilingSummary,
    columns: dataset.columnMetadata,
    insights: dataset.insights || [],
    relationships: dataset.relationships || [],
    healthScore: dataset.healthScore,
    scoreBreakdown: dataset.scoreBreakdown,
    // Lets the client show "profile is out of date" without recomputing it.
    stale: isProfileStale(dataset),
    dataVersion: dataset.dataVersion ?? 0,
  };
}

export async function getDatasetProfile(request, response) {
  const dataset = await findOwnedDataset(request);
  requireSavedProfile(dataset);
  response.json({ success: true, profile: profileResponse(dataset) });
}

export async function getDatasetQuality(request, response) {
  const dataset = await findOwnedDataset(request);
  requireSavedProfile(dataset);
  response.json({
    success: true,
    quality: {
      healthScore: dataset.healthScore,
      scoreBreakdown: dataset.scoreBreakdown,
      summary: dataset.profilingSummary,
      profiledAt: dataset.profiledAt,
      stale: isProfileStale(dataset),
      dataVersion: dataset.dataVersion ?? 0,
    },
  });
}

export async function rerunDatasetProfile(request, response) {
  const dataset = await findOwnedDataset(request);
  const profile = await profileStoredDataset({
    datasetId: dataset._id,
    dataset,
  });
  if (!profile) throw notFoundError();
  response.json({ success: true, profile });
}

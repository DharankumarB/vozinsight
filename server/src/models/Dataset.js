import mongoose from 'mongoose';

const datasetSchema = new mongoose.Schema({
  ownerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 100,
  },
  originalFileName: {
    type: String,
    required: true,
    maxlength: 255,
  },
  columns: {
    type: [String],
    required: true,
    validate: {
      validator: (columns) => columns.length > 0,
      message: 'Dataset must have at least one column.',
    },
  },
  rowCount: {
    type: Number,
    required: true,
    min: 0,
  },
  profilingSummary: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  healthScore: {
    type: Number,
    min: 0,
    max: 100,
    default: null,
  },
  scoreBreakdown: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  columnMetadata: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  insights: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  relationships: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  profiledAt: {
    type: Date,
    default: null,
  },
  // Bumped on every data mutation. Profiling records the version it computed,
  // so readers can detect a stale profile without recomputing it synchronously.
  dataVersion: {
    type: Number,
    default: 0,
    min: 0,
  },
  profileDataVersion: {
    type: Number,
    default: -1,
  },
  profileStale: {
    type: Boolean,
    default: false,
  },
  // Explicit date interpretation for ambiguous values such as `03/04/2024`.
  // `auto` leaves them unparsed instead of guessing.
  dateFormat: {
    type: String,
    enum: ['auto', 'day-first', 'month-first'],
    default: 'auto',
  },
  status: {
    type: String,
    required: true,
    enum: ['processing', 'ready'],
    default: 'processing',
  },
}, {
  timestamps: true,
});

datasetSchema.index({ ownerId: 1, createdAt: -1, _id: -1 });
datasetSchema.index(
  { ownerId: 1, name: 1, _id: 1 },
  { collation: { locale: 'en', strength: 2 } },
);

const Dataset = mongoose.models.Dataset || mongoose.model('Dataset', datasetSchema);

export default Dataset;

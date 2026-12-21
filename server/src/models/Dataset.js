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
  qualityIssues: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  qualityProfileVersion: {
    type: Number,
    default: 0,
  },
  profiledAt: {
    type: Date,
    default: null,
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

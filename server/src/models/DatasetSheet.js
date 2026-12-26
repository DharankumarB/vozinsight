import mongoose from 'mongoose';

const datasetSheetSchema = new mongoose.Schema({
  datasetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Dataset',
    required: true,
    index: true,
  },
  ownerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 31,
  },
  position: {
    type: Number,
    required: true,
    default: 0,
    min: 0,
  },
  columns: {
    type: [String],
    default: [],
  },
  rowCount: {
    type: Number,
    required: true,
    default: 0,
    min: 0,
  },
  isDefault: {
    type: Boolean,
    default: false,
  },
  columnWidths: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  rowHeights: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  hiddenColumns: {
    type: [String],
    default: [],
  },
  hiddenRows: {
    type: [Number],
    default: [],
  },
  frozenRows: {
    type: Number,
    default: 1,
    min: 0,
    max: 1000,
  },
  frozenColumns: {
    type: Number,
    default: 0,
    min: 0,
    max: 200,
  },
}, {
  timestamps: true,
});

datasetSheetSchema.index({ datasetId: 1, position: 1 });
datasetSheetSchema.index(
  { datasetId: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } },
);

const DatasetSheet = mongoose.models.DatasetSheet
  || mongoose.model('DatasetSheet', datasetSheetSchema);

export default DatasetSheet;

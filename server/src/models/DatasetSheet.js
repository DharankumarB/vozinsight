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
  /**
   * Merged rectangles, addressed by the row's immutable `rowIndex` and by
   * column name — the same two identifiers `rowHeights`, `hiddenRows`,
   * `hiddenColumns` and `formatting` already use.
   *
   * Kept on the worksheet and never on a row, because a merge spans several
   * rows: storing it on one of them would make it move with that row's data
   * while the others stayed behind. Presentation, not data — no value and no
   * formula is ever written here.
   */
  mergedRanges: {
    type: [{
      startRow: { type: Number, required: true, min: 0 },
      endRow: { type: Number, required: true, min: 0 },
      startColumn: { type: String, required: true },
      endColumn: { type: String, required: true },
    }],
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

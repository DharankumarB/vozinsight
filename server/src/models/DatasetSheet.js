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
  /**
   * Data validation rules (Phase 3.7, Feature C).
   *
   * Each entry constrains what may be *entered* into a range. Held here and
   * never on a row, because a rule spans rows: storing it on one row would make
   * it move with that row's data. A rule never changes a stored value — it only
   * decides whether a new one is acceptable.
   */
  dataValidations: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  /**
   * Conditional formatting rules (Phase 3.7, Feature B).
   *
   * Presentation only. A rule says how a cell *looks* when its value matches,
   * and is applied on top of the permanent style in `DatasetRow.formatting`.
   * It never writes a value and never edits a formula.
   */
  conditionalFormatting: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  /**
   * Worksheet table definitions (Phase 3.7, Feature A).
   *
   * A named rectangle over the worksheet's own cells. The cells keep their
   * values and their permanent formatting; a table adds identity, a header row
   * and a style preset to the range.
   */
  tables: {
    type: [mongoose.Schema.Types.Mixed],
    default: [],
  },
  /**
   * Chart definitions (Phase 3.7, Feature E).
   *
   * A chart reads a range of the worksheet. It stores only the definition —
   * which range, which series, what title — never a copy of the values, so a
   * chart can never disagree with the cells it was built from.
   */
  charts: {
    type: [mongoose.Schema.Types.Mixed],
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

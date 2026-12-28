import mongoose from 'mongoose';

const datasetRowSchema = new mongoose.Schema({
  datasetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Dataset',
    required: true,
  },
  rowIndex: {
    type: Number,
    required: true,
    min: 0,
  },
  rowData: {
    type: mongoose.Schema.Types.Mixed,
    required: true,
  },
  // Formula expressions keyed by column name, e.g. { total: "=B1*C1" }.
  // Kept separate from rowData so the uploaded raw value is never overwritten
  // by a calculated result, and so a result can never be mistaken for source data.
  formulas: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  // Cell formatting keyed by column name, e.g.
  // { Premium: { bold: true, fillColor: "#1f6feb" } }.
  //
  // A cell's borders nest one level deeper, one entry per edge:
  // { Premium: { borders: { top: { style: "solid", color: "#1f6feb", width: 1 } } } }.
  //
  // Presentation, not data: it is kept beside `formulas` rather than inside
  // `rowData` so a style can never overwrite or be mistaken for an imported
  // value. Keyed by the row's own `_id` plus the column name, both of which are
  // stable, so sorting, filtering and pagination — which only change which rows
  // are returned — cannot detach a style from its cell. See cellFormat.js.
  formatting: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  sheetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DatasetSheet',
    required: false,
    index: true,
  },
}, {
  timestamps: true,
});

// Row order is unique *within a worksheet*, not within a dataset: a duplicated
// worksheet restarts rowIndex at 0 and must not collide with its source.
// Default-sheet rows carry no sheetId, which MongoDB treats as null, so their
// rowIndex stays unique across the default worksheet.
datasetRowSchema.index({ datasetId: 1, sheetId: 1, rowIndex: 1 }, { unique: true });

const DatasetRow = mongoose.models.DatasetRow || mongoose.model('DatasetRow', datasetRowSchema);

export default DatasetRow;

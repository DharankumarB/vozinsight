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

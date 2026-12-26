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

datasetRowSchema.index({ datasetId: 1, rowIndex: 1 }, { unique: true });
datasetRowSchema.index({ datasetId: 1, sheetId: 1, rowIndex: 1 });

const DatasetRow = mongoose.models.DatasetRow || mongoose.model('DatasetRow', datasetRowSchema);

export default DatasetRow;

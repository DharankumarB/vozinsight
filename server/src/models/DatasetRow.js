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
}, {
  timestamps: true,
});

datasetRowSchema.index({ datasetId: 1, rowIndex: 1 }, { unique: true });

const DatasetRow = mongoose.models.DatasetRow || mongoose.model('DatasetRow', datasetRowSchema);

export default DatasetRow;

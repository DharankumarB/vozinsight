import mongoose from 'mongoose';

/**
 * A saved filter/sort view.
 *
 * Isolation is enforced on two independent keys:
 *  - `ownerId` — a user can never read or write another user's views.
 *  - `datasetId` (+ optional `sheetId`) — a view belongs to exactly one workbook
 *    worksheet, so a view from workbook A can never be applied to workbook B.
 *
 * Both keys are part of every unique index, so duplicate names are only rejected
 * within the same owner + workbook + worksheet.
 */
const filterViewSchema = new mongoose.Schema({
  ownerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  datasetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Dataset',
    required: true,
    index: true,
  },
  sheetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DatasetSheet',
    required: true,
    index: true,
  },
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 100,
  },
  /** Filter conditions, stored exactly as the client sent them. */
  filters: {
    type: mongoose.Schema.Types.Mixed,
    default: { logic: 'and', conditions: [] },
  },
  /** Multi-level sort configuration. */
  sort: {
    type: mongoose.Schema.Types.Mixed,
    default: [],
  },
  /** The column order the view was saved with, so a view restores column selection. */
  columns: {
    type: [String],
    default: [],
  },
}, {
  timestamps: true,
});

// A user cannot save two views with the same name for the same worksheet.
filterViewSchema.index(
  { ownerId: 1, datasetId: 1, sheetId: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } },
);

const FilterView = mongoose.models.FilterView
  || mongoose.model('FilterView', filterViewSchema);

export default FilterView;

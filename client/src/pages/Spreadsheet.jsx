import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Move,
  Redo2,
  Search,
  Snowflake,
  Trash,
  Undo2,
} from 'lucide-react';
import api from '../services/api.js';
import {
  createFilterView,
  createSheet,
  deleteFilterView,
  deleteSheet,
  listFilterViews,
  renameFilterView,
  duplicateSheet,
  fetchSheets,
  fetchSheetRows,
  renameSheet,
  updateSheetCells,
  updateSheetCharts,
  updateSheetConditionalFormatting,
  updateSheetFormatting,
  updateSheetLayout,
  updateSheetMerges,
  updateSheetTables,
  updateSheetValidations,
  reorderSheets,
} from '../services/spreadsheetApi.js';
import { buildFindMatches, buildSafeReplaceUpdates, FIND_SEARCH_MODES, inferColumnType, previousMatchIndex } from '../components/spreadsheet/spreadsheetEngine.js';
import SpreadsheetGrid from '../components/spreadsheet/SpreadsheetGrid.jsx';
import ChartDialog from '../components/spreadsheet/ChartDialog.jsx';
import ConditionalFormattingDialog from '../components/spreadsheet/ConditionalFormattingDialog.jsx';
import DataValidationDialog from '../components/spreadsheet/DataValidationDialog.jsx';
import SheetReorderDialog from '../components/spreadsheet/SheetReorderDialog.jsx';
import TableDialog from '../components/spreadsheet/TableDialog.jsx';
import WorksheetCharts from '../components/spreadsheet/WorksheetCharts.jsx';
import { describeChartCoverage, extractChartPoints } from '../components/spreadsheet/worksheetMetadata.js';
import SpreadsheetRibbon from '../components/spreadsheet/ribbon/SpreadsheetRibbon.jsx';
import useRibbonCommands from '../components/spreadsheet/ribbon/useRibbonCommands.js';
import { BORDER_COMMANDS, FILL_PRESETS } from '../components/spreadsheet/ribbon/ribbonConfig.js';
import {
  buildMergeLookup,
  isSingleCellRange,
  overlappingRanges,
  sameMergeRange,
  selectionMergeRange,
} from '../components/spreadsheet/cellMerge.js';
import {
  autoFitColumnWidth,
  buildRowHeightUpdates,
} from '../components/spreadsheet/autoFit.js';
import NumberFormatDialog from '../components/spreadsheet/NumberFormatDialog.jsx';
import {
  NUMBER_FORMAT_PRESETS,
  currencyFormat,
  numberFormatOf,
  numberFormatPatch,
  sameNumberFormat,
  stepDecimals,
} from '../components/spreadsheet/numberFormat.js';
import { formulaInsertText, pushRecentFunction } from '../components/spreadsheet/ribbon/formulaFunctions.js';
import {
  INDENT_MAX,
  RESET_BORDERS_PATCH,
  RESET_STYLE_PATCH,
  allCellsHave,
  buildBorderUpdates,
  buildFormattingUpdates,
  previewBorder,
  replaceStylePatch,
  selectionBorders as selectionBordersOf,
  selectionStyle as selectionStyleOf,
} from '../components/spreadsheet/cellStyle.js';
import ColumnFilterMenu from '../components/ColumnFilterMenu.jsx';
import ExportMenu from '../components/ExportMenu.jsx';
import {
  createEmptyFilterSpec,
  describeCondition,
  isFilterSpecActive,
  specWithoutColumn,
} from '../components/filterEngine.js';

const PAGE_SIZE = 200;

function mergeRows(current, incoming) {
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const row of incoming) byId.set(row.id, row);
  return [...byId.values()].sort((left, right) => left.rowIndex - right.rowIndex);
}

function applyUpdatesLocally(rows, updates) {
  const byId = new Map(updates.map((update) => [update.rowId, update]));
  return rows.map((row) => {
    const update = byId.get(row.id);
    if (!update) return row;
    return { ...row, rowData: { ...row.rowData, [update.column]: update.value } };
  });
}

function SheetDialog({ dialog, onClose, onSubmit, busy }) {
  const [value, setValue] = useState(dialog.value || '');
  const [error, setError] = useState('');
  return (
    <div className="sheet-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <form
        className="sheet-modal"
        role="dialog"
        aria-modal="true"
        aria-label={dialog.kind === 'view' ? (dialog.mode === 'save' ? 'Save filter view' : 'Rename view') : (dialog.mode === 'create' ? 'New worksheet' : 'Rename worksheet')}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          const name = value.trim();
          if (!name) { setError(dialog.kind === 'view' ? 'Enter a view name.' : 'Enter a sheet name.'); return; }
          if (dialog.kind === 'view') {
            if (name.length > 100) { setError('View names may contain at most 100 characters.'); return; }
          } else {
            if (name.length > 31) { setError('Sheet names may contain at most 31 characters.'); return; }
            if (/[\\/?*[\]:]/.test(name)) { setError('Sheet names cannot contain \\ / ? * [ ] : characters.'); return; }
          }
          setError('');
          onSubmit(name).catch((requestError) => setError(requestError.response?.data?.message || 'Could not save the sheet.'));
        }}
      >
        <h2>
          {dialog.kind === 'view'
            ? (dialog.mode === 'save' ? 'Save filter view' : 'Rename view')
            : (dialog.mode === 'create' ? 'New worksheet' : 'Rename worksheet')}
        </h2>
        <label>
          <span>{dialog.kind === 'view' ? 'View name' : 'Sheet name'}</span>
          <input
            autoFocus
            value={value}
            maxLength={dialog.kind === 'view' ? 100 : 31}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {error && <p className="sheet-modal-error" role="alert">{error}</p>}
        <div className="sheet-modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
}

function FindReplaceModal({
  query,
  setQuery,
  replacement,
  setReplacement,
  caseSensitive,
  setCaseSensitive,
  wholeCell,
  setWholeCell,
  searchIn,
  setSearchIn,
  matchCount,
  matchIndex,
  skipped,
  onFind,
  onFindNext,
  onFindPrevious,
  onReplace,
  onReplaceAll,
  onClose,
}) {
  return (
    <div className="sheet-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div className="sheet-modal" role="dialog" aria-modal="true" aria-label="Find and replace" onMouseDown={(event) => event.stopPropagation()}>
        <h2>Find and replace</h2>
        <label>
          <span>Find</span>
          <input value={query} autoFocus onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') onFind(); }} />
        </label>
        <label>
          <span>Replace with</span>
          <input value={replacement} onChange={(event) => setReplacement(event.target.value)} />
        </label>
        <label>
          <span>Search in</span>
          <select value={searchIn} onChange={(event) => setSearchIn(event.target.value)}>
            {FIND_SEARCH_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode === 'value' ? 'Cell values' : mode === 'formula' ? 'Formulas' : 'Displayed values'}
              </option>
            ))}
          </select>
        </label>
        <div className="sheet-modal-options">
          <label><input type="checkbox" checked={caseSensitive} onChange={(event) => setCaseSensitive(event.target.checked)} /> Match case</label>
          <label><input type="checkbox" checked={wholeCell} onChange={(event) => setWholeCell(event.target.checked)} /> Whole cell</label>
        </div>
        <p className="sheet-modal-status" role="status">
          {query
            ? `${matchCount} match${matchCount === 1 ? '' : 'es'}${matchCount ? ` · ${matchIndex + 1} of ${matchCount}` : ''}`
            : 'Enter a value to search this worksheet.'}
        </p>
        {skipped && skipped.length > 0 ? (
          <p className="sheet-modal-status sheet-modal-warning" role="status">
            {`${skipped.length} cell${skipped.length === 1 ? '' : 's'} left unchanged because ${skipped.length === 1 ? 'it holds' : 'they hold'} a formula. `}
            {skipped.slice(0, 5).map((entry) => `${entry.column} (row ${entry.rowIndex + 1})`).join(', ')}
            {skipped.length > 5 ? `, and ${skipped.length - 5} more` : ''}
          </p>
        ) : null}
        <div className="sheet-modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Close</button>
          <button type="button" className="secondary-button" onClick={onFindPrevious} disabled={!matchCount}>Find previous</button>
          <button type="button" className="secondary-button" onClick={onFindNext} disabled={!matchCount}>Find next</button>
          <button type="button" className="secondary-button" onClick={onReplace} disabled={!matchCount}>Replace</button>
          <button type="button" className="primary-button" onClick={onReplaceAll} disabled={!matchCount}>Replace all</button>
        </div>
      </div>
    </div>
  );
}

export default function Spreadsheet() {
  const { datasetId } = useParams();
  const [dataset, setDataset] = useState(null);
  const [sheets, setSheets] = useState([]);
  const [activeSheetId, setActiveSheetId] = useState('');
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingRows, setLoadingRows] = useState(true);
  // Formula results are computed by the server from the worksheet's stored
  // values; the browser never invents a result for a formula cell.
  const [formulaValues, setFormulaValues] = useState({});
  const [formulaNote, setFormulaNote] = useState('');
  // Guards against a slow response from an earlier edit overwriting a newer one.
  const formulaRefreshRef = useRef(0);
  const formulaRefreshTimerRef = useRef(null);
  const [loadingSheets, setLoadingSheets] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState({ past: [], future: [] });
  const [gridSelection, setGridSelection] = useState({ startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 });
  const [focusCell, setFocusCell] = useState(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceValue, setReplaceValue] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeCell, setWholeCell] = useState(false);
  /** Where a find looks: the stored value, the formula, or the displayed text. */
  const [searchIn, setSearchIn] = useState('value');
  /**
   * Cells a replace deliberately left alone because they hold a formula.
   *
   * Reporting these is the whole point of the fix: silently skipping them would
   * hide the fact that the replacement was partial.
   */
  const [skippedReplacements, setSkippedReplacements] = useState([]);
  const [matches, setMatches] = useState([]);
  const [matchIndex, setMatchIndex] = useState(0);
  const [sheetDialog, setSheetDialog] = useState(null);
  /**
   * Which Phase 3.7 manager is open.
   *
   * One value rather than five booleans: at most one of these dialogs can be open,
   * and a single value makes that impossible to violate.
   */
  const [metadataDialog, setMetadataDialog] = useState('');
  /** A metadata write in flight, so the open dialog can disable its buttons. */
  const [metadataBusy, setMetadataBusy] = useState(false);
  /**
   * A server refusal for the open dialog.
   *
   * Kept apart from the page's `error` because it belongs next to the form that
   * caused it, not in a banner at the top of the worksheet.
   */
  const [metadataError, setMetadataError] = useState('');
  /**
   * A merge the server refused because it would hide cells that hold data.
   *
   * The dialog lists exactly which values the merge stops displaying, and says
   * plainly that they are kept — a merge hides cells, it never deletes them.
   */
  const [mergeConflict, setMergeConflict] = useState(null);
  /**
   * The custom number format dialog.
   *
   * A custom format is the one place a user can type something the grid has to
   * reject, so the dialog validates as they type and shows what each sample
   * value would look like before anything is written.
   */
  const [numberDialog, setNumberDialog] = useState(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [rowsVersion, setRowsVersion] = useState(0);
  // Filtering and sorting run on the server over every matching record, never
  // over the page currently loaded in the browser.
  const [filterSpec, setFilterSpec] = useState(() => createEmptyFilterSpec());
  const [sort, setSort] = useState([]);
  const [filteredTotal, setFilteredTotal] = useState(null);
  const [filterColumn, setFilterColumn] = useState('');
  const [views, setViews] = useState([]);
  const [activeViewId, setActiveViewId] = useState('');
  const [viewDialog, setViewDialog] = useState(null);
  const [viewBusy, setViewBusy] = useState(false);
  // Ribbon presentation state. These are display-only: toggling them changes
  // what the user sees, never what is stored, so they cannot alter worksheet
  // data. The worksheet itself stays mounted across tab switches.
  const [showGridlines, setShowGridlines] = useState(true);
  const [showFormulaBar, setShowFormulaBar] = useState(true);
  const [viewMode, setViewMode] = useState('normal');
  const [recentFunctions, setRecentFunctions] = useState([]);
  const gridRef = useRef(null);

  // Browser tab title carries the VozGrid product identity.
  useEffect(() => {
    const previous = document.title;
    document.title = dataset?.name ? `VozGrid — ${dataset.name}` : 'VozGrid';
    return () => { document.title = previous; };
  }, [dataset?.name]);
  const rowsRef = useRef(rows);
  const loadingMoreRef = useRef(false);
  const activeSheetRef = useRef(activeSheetId);

  useEffect(() => { rowsRef.current = rows; }, [rows]);
  useEffect(() => { activeSheetRef.current = activeSheetId; }, [activeSheetId]);

  const activeSheet = useMemo(() => sheets.find((sheet) => sheet.id === activeSheetId) || null, [sheets, activeSheetId]);
  const columns = activeSheet?.columns?.length ? activeSheet.columns : (dataset?.columns || []);
  const visibleColumns = useMemo(() => columns.filter((column) => !(activeSheet?.hiddenColumns || []).includes(column)), [columns, activeSheet]);
  const columnDefinitions = useMemo(
    () => columns.map((name) => ({ name, type: inferColumnType(rows, name) })),
    [columns, rows],
  );
  const filtersActive = isFilterSpecActive(filterSpec);
  const filterCount = filterSpec.conditions.length;
  const visibleRows = useMemo(() => rows.filter((row) => !(activeSheet?.hiddenRows || []).includes(row.rowIndex)), [rows, activeSheet]);

  useEffect(() => {
    let cancelled = false;
    setLoadingSheets(true);
    setError('');
    api.get(`/datasets/${datasetId}`)
      .then(({ data }) => { if (!cancelled) setDataset(data.dataset); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingSheets(false); });
    return () => { cancelled = true; };
  }, [datasetId]);

  const refreshViews = useCallback(async () => {
    if (!activeSheetId) { setViews([]); return; }
    try {
      const data = await listFilterViews(datasetId, activeSheetId);
      setViews(data.views || []);
    } catch {
      setViews([]);
    }
  }, [datasetId, activeSheetId]);

  const refreshSheets = useCallback(async ({ activate = null } = {}) => {
    const data = await fetchSheets(datasetId);
    setSheets(data.sheets);
    setDataset((current) => current ? { ...current, columns: data.dataset.columns, rowCount: data.dataset.rowCount } : data.dataset);
    setActiveSheetId((current) => {
      if (activate) return activate;
      return data.sheets.some((sheet) => sheet.id === current) ? current : data.sheets[0]?.id || '';
    });
    return data;
  }, [datasetId]);

  useEffect(() => {
    refreshSheets().catch((requestError) => {
      setError(requestError.response?.data?.message || 'Could not load worksheets.');
      setLoadingSheets(false);
    });
  }, [refreshSheets]);

  useEffect(() => {
    if (!activeSheetId) return undefined;
    let cancelled = false;
    setLoadingRows(true);
    setError('');
    fetchSheetRows(datasetId, activeSheetId, { page: 1, limit: PAGE_SIZE, filters: filterSpec, sort })
      .then((data) => {
        if (cancelled) return;
        setRows(data.rows);
        setFormulaValues(data.formulaValues || {});
        setFormulaNote(data.formulaEvaluation?.skipped ? data.formulaEvaluation.reason : '');
        setPage(data.pagination.page);
        setHasMore(data.pagination.page < data.pagination.pages);
        setFilteredTotal(data.pagination.filtered ? data.pagination.total : null);
        setHistory({ past: [], future: [] });
        setMatches([]);
      })
      .catch((requestError) => {
        if (!cancelled) setError(requestError.response?.data?.message || 'Could not load worksheet rows.');
      })
      .finally(() => { if (!cancelled) setLoadingRows(false); });
    return () => { cancelled = true; };
  }, [datasetId, activeSheetId, rowsVersion, filterSpec, sort]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || !activeSheetId) return;
    loadingMoreRef.current = true;
    try {
      const data = await fetchSheetRows(datasetId, activeSheetId, {
        page: page + 1,
        limit: PAGE_SIZE,
        filters: filterSpec,
        sort,
      });
      if (activeSheetRef.current !== activeSheetId) return;
      setRows((current) => mergeRows(current, data.rows));
      setFormulaValues((current) => ({ ...current, ...(data.formulaValues || {}) }));
      setPage(data.pagination.page);
      setHasMore(data.pagination.page < data.pagination.pages);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not load more rows.');
    } finally {
      loadingMoreRef.current = false;
    }
  }, [datasetId, activeSheetId, hasMore, page, filterSpec, sort]);

  const applyUpdates = useCallback(async (updates) => {
    if (!activeSheetId || updates.length === 0) return null;
    const result = await updateSheetCells(datasetId, activeSheetId, updates.map((update) => ({
      rowId: update.rowId,
      column: update.column,
      value: update.value,
      formula: update.formula || '',
    })));
    const updatedRows = new Map(result.rows.map((row) => [row.id, row]));
    setRows((current) => current.map((row) => {
      const updated = updatedRows.get(row.id);
      return updated ? { ...row, rowData: updated.rowData, formulas: updated.formulas || {} } : row;
    }));
    // Any edit can change a dependent formula, so the calculated results are
    // refreshed from the server — in place, without reloading the page.
    scheduleFormulaRefresh();
    return result;
  }, [datasetId, activeSheetId]);

  /**
   * Writes cell formatting.
   *
   * Formatting is presentation: it is stored beside the values and never
   * changes them, so a style write does not invalidate the formula cache or the
   * profile and does not trigger a recalculation.
   */
  const applyFormattingUpdates = useCallback(async (updates) => {
    if (!activeSheetId || updates.length === 0) return null;
    const result = await updateSheetFormatting(datasetId, activeSheetId, updates.map((update) => ({
      rowId: update.rowId,
      column: update.column,
      style: update.style,
    })));
    const updatedRows = new Map(result.rows.map((row) => [row.id, row]));
    setRows((current) => current.map((row) => {
      const updated = updatedRows.get(row.id);
      return updated ? { ...row, formatting: updated.formatting || {} } : row;
    }));
    return result;
  }, [datasetId, activeSheetId]);

  /**
   * Recalculates in place: the visible page is re-read from the server, so the
   * browser never invents a value, but the grid keeps its scroll position and
   * selection instead of reloading.
   */
  const refreshFormulaResults = useCallback(async () => {
    if (!activeSheetId) return;
    const request = formulaRefreshRef.current + 1;
    formulaRefreshRef.current = request;
    try {
      const data = await fetchSheetRows(datasetId, activeSheetId, { page: 1, limit: PAGE_SIZE });
      // A newer edit has already started; its response is the one that counts.
      if (request !== formulaRefreshRef.current) return;
      if (activeSheetRef.current !== activeSheetId) return;
      setFormulaValues(data.formulaValues || {});
      setFormulaNote(data.formulaEvaluation?.skipped ? data.formulaEvaluation.reason : '');
      const fresh = new Map(data.rows.map((row) => [row.id, row]));
      setRows((current) => current.map((row) => {
        const updated = fresh.get(row.id);
        return updated ? { ...row, rowData: updated.rowData, formulas: updated.formulas || {} } : row;
      }));
    } catch {
      // Keep the last known results; the next interaction retries.
    }
  }, [datasetId, activeSheetId]);

  /** Coalesces a burst of edits into a single recalculation. */
  const scheduleFormulaRefresh = useCallback(() => {
    if (formulaRefreshTimerRef.current) clearTimeout(formulaRefreshTimerRef.current);
    formulaRefreshTimerRef.current = setTimeout(() => {
      formulaRefreshTimerRef.current = null;
      refreshFormulaResults();
    }, 250);
  }, [refreshFormulaResults]);

  const commitUpdates = useCallback(async (updates, { recordHistory = true } = {}) => {
    if (updates.length === 0) return;
    const inverse = updates.map((update) => {
      const row = rowsRef.current.find((entry) => entry.id === update.rowId);
      return { ...update, value: row?.rowData?.[update.column] ?? '' };
    });
    try {
      await applyUpdates(updates);
      if (recordHistory) {
        setHistory((current) => ({
          past: [...current.past, { updates, inverse }].slice(-50),
          future: [],
        }));
      }
      // The conditional overlay is computed by the SERVER on the rows request, so
      // a value change must refetch or a highlight stays on a cell that no longer
      // matches. Recomputing it here would mean a second rule engine that could
      // disagree with the first, which is worse than one extra request. It is
      // gated on rules existing, so a worksheet with none pays nothing.
      if ((activeSheet?.conditionalFormatting || []).length > 0) {
        setRowsVersion((current) => current + 1);
      }
      setNotice(`${updates.length} cell${updates.length === 1 ? '' : 's'} updated.`);
      window.setTimeout(() => setNotice(''), 1800);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save the cell changes.');
    }
  }, [applyUpdates, activeSheet]);

  /**
   * Records a formatting change in the same undo/redo stack as cell edits.
   *
   * The inverse is a *replace* patch rather than a copy of the old style, so
   * undoing restores exactly what was there — including removing a property the
   * change had added — and re-applying the change is symmetric.
   */
  const commitFormatting = useCallback(async (updates, { recordHistory = true } = {}) => {
    if (updates.length === 0) return;
    const inverse = updates.map((update) => {
      const row = rowsRef.current.find((entry) => entry.id === update.rowId);
      const existing = row?.formatting?.[update.column] || {};
      return { ...update, style: replaceStylePatch(existing) };
    });
    try {
      await applyFormattingUpdates(updates);
      if (recordHistory) {
        setHistory((current) => ({
          past: [...current.past, { kind: 'formatting', updates, inverse }].slice(-50),
          future: [],
        }));
      }
      setNotice(`${updates.length} cell${updates.length === 1 ? '' : 's'} formatted.`);
      window.setTimeout(() => setNotice(''), 1800);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save the formatting.');
    }
  }, [applyFormattingUpdates]);

  /**
   * Applies one side of a history entry.
   *
   * Entries written before formatting existed have no `kind`; those are cell
   * edits, which is the default.
   */
  const applyHistoryEntry = useCallback(async (entry, direction) => {
    const updates = direction === 'undo' ? entry.inverse : entry.updates;
    if (entry.kind === 'formatting') await applyFormattingUpdates(updates);
    else await applyUpdates(updates);
  }, [applyUpdates, applyFormattingUpdates]);

  const handleUndo = useCallback(async () => {
    const entry = history.past[history.past.length - 1];
    if (!entry) return;
    setHistory((current) => ({ past: current.past.slice(0, -1), future: [...current.future, entry] }));
    await applyHistoryEntry(entry, 'undo').catch((requestError) => setError(requestError.response?.data?.message || 'Could not undo.'));
  }, [history, applyHistoryEntry]);

  const handleRedo = useCallback(async () => {
    const entry = history.future[history.future.length - 1];
    if (!entry) return;
    setHistory((current) => ({ past: [...current.past, entry], future: current.future.slice(0, -1) }));
    await applyHistoryEntry(entry, 'redo').catch((requestError) => setError(requestError.response?.data?.message || 'Could not redo.'));
  }, [history, applyHistoryEntry]);

  const handleLayoutChange = useCallback(async (patch) => {
    if (!activeSheetId) return;
    try {
      const updated = await updateSheetLayout(datasetId, activeSheetId, patch);
      setSheets((current) => current.map((sheet) => (sheet.id === activeSheetId ? updated : sheet)));
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save the worksheet layout.');
    }
  }, [datasetId, activeSheetId]);

  function hideSelectedColumns() {
    const selected = visibleColumns.slice(gridSelection.startColumn, gridSelection.endColumn + 1);
    if (selected.length === 0) return;
    const hiddenColumns = [...new Set([...(activeSheet?.hiddenColumns || []), ...selected])];
    handleLayoutChange({ hiddenColumns });
  }

  function hideSelectedRows() {
    const selected = visibleRows.slice(gridSelection.startRow, gridSelection.endRow + 1).map((row) => row.rowIndex);
    if (selected.length === 0) return;
    const hiddenRows = [...new Set([...(activeSheet?.hiddenRows || []), ...selected])].sort((a, b) => a - b);
    handleLayoutChange({ hiddenRows });
  }

  function findOptions() {
    return {
      caseSensitive,
      wholeCell,
      searchIn,
      // A row the user has hidden is not on screen, so a match in it would jump
      // the view to a cell that is not visible.
      hiddenRows: new Set(activeSheet?.hiddenRows || []),
    };
  }

  function runFind(query = findQuery, index = 0, sourceRows = rowsRef.current) {
    const found = buildFindMatches(sourceRows, columns, query, findOptions());
    setMatches(found);
    setMatchIndex(Math.max(0, Math.min(index, Math.max(0, found.length - 1))));
    if (found[index]) {
      setFocusCell({ rowId: found[index].rowId, column: found[index].column, nonce: Date.now() });
    }
  }

  function findNext() {
    if (matches.length === 0) { runFind(); return; }
    const next = (matchIndex + 1) % matches.length;
    setMatchIndex(next);
    setFocusCell({ rowId: matches[next].rowId, column: matches[next].column, nonce: Date.now() });
  }

  function findPrevious() {
    if (matches.length === 0) { runFind(); return; }
    const previous = previousMatchIndex(matchIndex, matches.length);
    if (previous < 0) return;
    setMatchIndex(previous);
    setFocusCell({ rowId: matches[previous].rowId, column: matches[previous].column, nonce: Date.now() });
  }

  async function replaceCurrent() {
    const match = matches[matchIndex];
    if (!match) return;
    // A cell that holds a formula is not a safe replacement target: writing its
    // value with no formula field makes the server remove the expression. The
    // safe builder reports those cells instead of silently destroying them.
    const { updates, skipped } = buildSafeReplaceUpdates([match], replaceValue, {
      searchIn,
      query: findQuery,
      caseSensitive,
    });
    setSkippedReplacements(skipped);
    if (updates.length === 0) {
      setNotice(skipped.length ? 'That cell holds a formula, so it was left unchanged.' : 'Nothing to replace.');
      window.setTimeout(() => setNotice(''), 2400);
      return;
    }
    await commitUpdates(updates);
    runFind(findQuery, matchIndex, applyUpdatesLocally(rowsRef.current, updates));
  }

  async function replaceAll() {
    if (matches.length === 0) return;
    const { updates, skipped } = buildSafeReplaceUpdates(matches, replaceValue, {
      searchIn,
      query: findQuery,
      caseSensitive,
    });
    setSkippedReplacements(skipped);
    if (updates.length === 0) {
      setNotice(skipped.length
        ? `No cells were replaced. ${skipped.length} matched cell${skipped.length === 1 ? ' holds' : 's hold'} a formula.`
        : 'Nothing to replace.');
      window.setTimeout(() => setNotice(''), 3000);
      return;
    }
    const updatedRows = applyUpdatesLocally(rowsRef.current, updates);
    await commitUpdates(updates);
    const found = buildFindMatches(updatedRows, columns, findQuery, findOptions());
    setMatches(found);
    setMatchIndex(0);
    setNotice(skipped.length
      ? `Replaced ${updates.length} cell${updates.length === 1 ? '' : 's'}. ${skipped.length} left unchanged because ${skipped.length === 1 ? 'it holds' : 'they hold'} a formula.`
      : `Replaced ${updates.length} cells.`);
    window.setTimeout(() => setNotice(''), 3200);
  }

  async function handleSheetDialogSubmit(name) {
    setDialogBusy(true);
    try {
      if (sheetDialog.mode === 'create') {
        const sheet = await createSheet(datasetId, name, columns);
        await refreshSheets({ activate: sheet.id });
      } else {
        await renameSheet(datasetId, activeSheetId, name);
        await refreshSheets();
      }
      setSheetDialog(null);
    } finally {
      setDialogBusy(false);
    }
  }

  async function handleDuplicate() {
    if (!activeSheetId) return;
    try {
      const sheet = await duplicateSheet(datasetId, activeSheetId);
      await refreshSheets({ activate: sheet.id });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not duplicate the worksheet.');
    }
  }

  async function handleDeleteSheet() {
    if (!activeSheetId || activeSheet?.isDefault) return;
    if (!window.confirm(`Delete worksheet "${activeSheet?.name}" and its rows?`)) return;
    try {
      await deleteSheet(datasetId, activeSheetId);
      await refreshSheets();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not delete the worksheet.');
    }
  }

  const applyColumnFilters = useCallback((column, spec) => {
    // Replacing one column's conditions must not discard the others.
    setFilterSpec(spec);
    setFilterColumn('');
    setActiveViewId('');
  }, []);

  const clearColumnFilter = useCallback((column) => {
    setFilterSpec((current) => specWithoutColumn(current, column));
    setFilterColumn('');
  }, []);

  const clearAllFilters = useCallback(() => {
    setFilterSpec(createEmptyFilterSpec());
    setSort([]);
    setActiveViewId('');
  }, []);

  const applySort = useCallback((column, direction) => {
    setSort(direction ? [{ column, direction }] : []);
    setActiveViewId('');
  }, []);

  const openView = useCallback((viewId) => {
    setActiveViewId(viewId);
    const view = views.find((entry) => entry.id === viewId);
    if (!view) {
      setFilterSpec(createEmptyFilterSpec());
      setSort([]);
      return;
    }
    // Conditions are re-evaluated by the server against the current data, so a
    // saved Top-10 view reflects today's dataset rather than a frozen threshold.
    setFilterSpec({ logic: view.filters?.logic === 'or' ? 'or' : 'and', conditions: view.filters?.conditions || [] });
    setSort(Array.isArray(view.sort) ? view.sort : []);
  }, [views]);

  const saveView = useCallback(async (name) => {
    setViewBusy(true);
    try {
      await createFilterView(datasetId, activeSheetId, {
        name,
        filters: filterSpec,
        sort,
        columns,
      });
      await refreshViews();
      setViewDialog(null);
      setNotice(`Saved view "${name}".`);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save the view.');
    } finally {
      setViewBusy(false);
    }
  }, [datasetId, activeSheetId, filterSpec, sort, columns, refreshViews]);

  const renameView = useCallback(async (name) => {
    if (!activeViewId) return;
    setViewBusy(true);
    try {
      await renameFilterView(datasetId, activeSheetId, activeViewId, name);
      await refreshViews();
      setViewDialog(null);
      setNotice(`Renamed view to "${name}".`);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not rename the view.');
    } finally {
      setViewBusy(false);
    }
  }, [datasetId, activeSheetId, activeViewId, refreshViews]);

  const deleteView = useCallback(async () => {
    if (!activeViewId) return;
    setViewBusy(true);
    try {
      await deleteFilterView(datasetId, activeSheetId, activeViewId);
      setActiveViewId('');
      await refreshViews();
      setNotice('View deleted.');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not delete the view.');
    } finally {
      setViewBusy(false);
    }
  }, [datasetId, activeSheetId, activeViewId, refreshViews]);

  useEffect(() => { refreshViews(); }, [refreshViews]);

  // The column under the selection drives the Data tab's sort and filter
  // commands, so they act on the same column the grid is highlighting.
  const activeColumn = visibleColumns[gridSelection.endColumn] || '';

  // The formatting of the active cell drives the Font group's toggle states, so
  // the ribbon reflects what is selected rather than what was last clicked.
  const selectionStyle = useMemo(
    () => selectionStyleOf(gridSelection, visibleRows, visibleColumns),
    [gridSelection, visibleRows, visibleColumns],
  );

  // The borders of the active cell drive the Borders group's state, so the
  // ribbon shows which style, weight and colour the selection already carries.
  const selectionBorders = useMemo(
    () => selectionBordersOf(gridSelection, visibleRows, visibleColumns),
    [gridSelection, visibleRows, visibleColumns],
  );

  const borderPreview = useMemo(() => previewBorder(selectionBorders), [selectionBorders]);

  const ribbonContext = useMemo(() => ({
    hasWorksheet: Boolean(activeSheet),
    hasActiveColumn: Boolean(activeColumn),
    activeColumn,
    hasSelection: visibleRows.length > 0 && visibleColumns.length > 0,
    selectionStyle,
    borderPreview,
    filtersActive,
    sortActive: sort.length > 0,
    gridlines: showGridlines,
    formulaBarVisible: showFormulaBar,
    viewMode,
    recentlyUsedFunctions: recentFunctions,
  }), [activeSheet, activeColumn, visibleRows.length, visibleColumns.length, selectionStyle, borderPreview, filtersActive, sort.length, showGridlines, showFormulaBar, viewMode, recentFunctions]);

  const insertFunction = useCallback((name) => {
    if (!name) return;
    gridRef.current?.insertFormula(formulaInsertText(name));
    setRecentFunctions((current) => pushRecentFunction(current, name));
  }, []);

  const sortByActiveColumn = useCallback((direction) => {
    if (!activeColumn) return;
    applySort(activeColumn, direction);
  }, [activeColumn, applySort]);

  /** Applies a formatting patch to every cell in the current selection. */
  const setSelectionFormat = useCallback((patch) => {
    const updates = buildFormattingUpdates(gridSelection, visibleRows, visibleColumns, patch);
    if (updates.length > 0) commitFormatting(updates);
  }, [gridSelection, visibleRows, visibleColumns, commitFormatting]);

  /**
   * Toggles a boolean style property across the selection.
   *
   * The property turns off only when every selected cell already has it, which
   * is how a spreadsheet toggle behaves for a range.
   */
  const toggleSelectionFormat = useCallback((key) => {
    const already = allCellsHave(gridSelection, visibleRows, visibleColumns, key);
    setSelectionFormat({ [key]: !already });
  }, [gridSelection, visibleRows, visibleColumns, setSelectionFormat]);

  /**
   * Applies a border command to the selection.
   *
   * `kind` is one of `all`, `outside`, `inside`, `top`, `bottom`, `left`,
   * `right`, or null to clear every edge. The style, weight and colour come
   * from the ribbon's current border definition, defaulting to a thin solid
   * line in the sheet's ink colour.
   */
  const applyBorderCommand = useCallback((kind, definition) => {
    const updates = buildBorderUpdates(
      gridSelection,
      visibleRows,
      visibleColumns,
      kind,
      definition || { style: 'solid', width: 1, color: '#4a4455' },
    );
    if (updates.length > 0) commitFormatting(updates);
  }, [gridSelection, visibleRows, visibleColumns, commitFormatting]);

  /**
   * Sets one property of every edge the selection already carries.
   *
   * A border property is applied to the edges present, not to all four: making
   * a bottom border thicker must not add three new edges to the cell. The
   * default definition fills in the properties an edge is missing.
   */
  const setBorderProperty = useCallback((property, value) => {
    const style = property === 'style' ? value : borderPreview?.style || 'solid';
    const width = property === 'width' ? Number(value) : borderPreview?.width || 1;
    const color = property === 'color' ? value : borderPreview?.color || '#4a4455';
    const updates = [];
    for (let rowIndex = gridSelection.startRow; rowIndex <= gridSelection.endRow; rowIndex += 1) {
      const row = visibleRows[rowIndex];
      if (!row) continue;
      for (let columnIndex = gridSelection.startColumn; columnIndex <= gridSelection.endColumn; columnIndex += 1) {
        const column = visibleColumns[columnIndex];
        if (!column) continue;
        const borders = row.formatting?.[column]?.borders || {};
        const patch = {};
        for (const side of Object.keys(borders)) {
          if (!['top', 'bottom', 'left', 'right'].includes(side)) continue;
          patch[side] = { style, width, color };
        }
        if (Object.keys(patch).length === 0) continue;
        updates.push({ rowId: row.id, rowIndex: row.rowIndex, column, columnIndex, style: { borders: patch } });
      }
    }
    if (updates.length > 0) commitFormatting(updates);
  }, [gridSelection, visibleRows, visibleColumns, borderPreview, commitFormatting]);

  /**
   * Writes a complete list of merged rectangles to the worksheet.
   *
   * The list is the whole desired state, so merging and unmerging are the same
   * call and an undo is simply the previous list.
   */
  const applyMerges = useCallback(async (ranges, { confirm = false } = {}) => {
    if (!activeSheetId) return;
    try {
      const result = await updateSheetMerges(datasetId, activeSheetId, ranges, { confirm });
      setSheets((current) => current.map((sheet) => (sheet.id === activeSheetId ? result.sheet : sheet)));
      setMergeConflict(null);
      if (result.affected?.length) {
        setNotice(`Merged. ${result.affected.length} ${result.affected.length === 1 ? 'cell' : 'cells'} are hidden by the merge and will reappear when it is removed.`);
      }
    } catch (requestError) {
      const details = requestError.response?.data?.details;
      if (requestError.response?.status === 409 && details?.affected?.length) {
        // Nothing was written. Show the user what the merge would hide.
        setMergeConflict({ ranges, affected: details.affected });
        return;
      }
      setError(requestError.response?.data?.message || 'Could not update the merged cells.');
    }
  }, [datasetId, activeSheetId]);

  /**
   * Merges the current selection.
   *
   * `mode` is `merge`, `merge-centre`, `merge-across` or `unmerge`. A merge never
   * deletes anything: the cells it covers keep their values and formulas and are
   * hidden instead, so unmerging restores them exactly.
   */
  const mergeSelection = useCallback((mode) => {
    const existing = activeSheet?.mergedRanges || [];
    const range = selectionMergeRange(gridSelection, visibleRows, visibleColumns);
    if (mode === 'unmerge') {
      const next = existing.filter((current) => !range || !overlappingRanges([current], range, columns).length);
      if (next.length === existing.length) {
        setNotice('There is no merged range in the selection to remove.');
        return;
      }
      applyMerges(next);
      return;
    }
    if (!range) return;
    if (isSingleCellRange(range)) {
      setNotice('Select at least two cells to merge.');
      return;
    }
    const overlapping = overlappingRanges(existing, range, columns);
    const next = [...existing.filter((current) => !overlapping.includes(current)), range];
    if (mode === 'merge-centre') {
      setSelectionFormat({ horizontalAlign: 'center' });
    }
    applyMerges(next);
  }, [activeSheet, gridSelection, visibleRows, visibleColumns, columns, applyMerges, setSelectionFormat]);

  /**
   * The rectangle the current selection covers, addressed by row index and column
   * name — the form every metadata rule uses.
   */
  const selectionRange = useMemo(
    () => selectionMergeRange(gridSelection, visibleRows, visibleColumns),
    [gridSelection, visibleRows, visibleColumns],
  );

  /**
   * Writes one complete worksheet metadata list and folds the response back into
   * the sheet state.
   *
   * `key` names the list on the sheet object (`tables`, `charts`, and so on), and
   * `update` is the matching API call. Every one of these replaces the WHOLE list,
   * which is what makes the write atomic on the server: a failed request cannot
   * leave the workbook half-updated, and deleting an entry is simply omitting it.
   *
   * Errors are surfaced inside the open dialog rather than as a toast, because the
   * user is looking at the form when the refusal arrives and the reason belongs
   * next to it.
   */
  const applyMetadata = useCallback(async ({ key, update, list, dialog }) => {
    if (!activeSheetId) return;
    setMetadataBusy(true);
    setMetadataError('');
    try {
      const result = await update(datasetId, activeSheetId, list);
      setSheets((current) => current.map((sheet) => (
        sheet.id === activeSheetId ? { ...sheet, [key]: result[key] ?? list } : sheet
      )));
      // The conditional overlay is computed by the SERVER on the rows request, so
      // changing a rule has to refetch the rows or the highlight never appears.
      // Without this a user creates a rule, sees nothing happen, and concludes the
      // feature is broken — which is exactly what the browser suite caught.
      if (key === 'conditionalFormatting') setRowsVersion((current) => current + 1);
      setMetadataDialog('');
      setMetadataError('');
    } catch (requestError) {
      const message = requestError.response?.data?.message || 'The worksheet could not be updated.';
      if (dialog) setMetadataError(message);
      else setError(message);
    } finally {
      setMetadataBusy(false);
    }
  }, [datasetId, activeSheetId]);

  const applyTables = useCallback((tables, { dialog = true } = {}) => applyMetadata({
    key: 'tables', update: updateSheetTables, list: tables, dialog,
  }), [applyMetadata]);

  const applyCharts = useCallback((charts, { dialog = true } = {}) => applyMetadata({
    key: 'charts', update: updateSheetCharts, list: charts, dialog,
  }), [applyMetadata]);

  const applyValidations = useCallback((rules, { dialog = true } = {}) => applyMetadata({
    key: 'dataValidations', update: updateSheetValidations, list: rules, dialog,
  }), [applyMetadata]);

  const applyConditionalFormatting = useCallback((rules, { dialog = true } = {}) => applyMetadata({
    key: 'conditionalFormatting', update: updateSheetConditionalFormatting, list: rules, dialog,
  }), [applyMetadata]);

  /** Replaces a rule by id, or appends it when it is new. */
  const upsertRule = (list, rule) => {
    const exists = list.some((entry) => entry.id === rule.id);
    return exists ? list.map((entry) => (entry.id === rule.id ? rule : entry)) : [...list, rule];
  };

  /**
   * Reorders the worksheets and reloads the list.
   *
   * The reload is deliberate: `listSheets` orders by the persisted `position`, and
   * re-reading it is the only way to prove the tab bar shows what the database
   * stored rather than what this client hoped it stored.
   */
  const applySheetOrder = useCallback(async (sheetIds) => {
    setMetadataBusy(true);
    setMetadataError('');
    try {
      await reorderSheets(datasetId, sheetIds);
      await refreshSheets();
      setMetadataDialog('');
    } catch (requestError) {
      setMetadataError(requestError.response?.data?.message || 'The worksheets could not be reordered.');
    } finally {
      setMetadataBusy(false);
    }
  }, [datasetId, refreshSheets]);

  /** Auto-fits the height of every row in the selection. */
  const autoFitRows = useCallback(() => {
    const targets = visibleRows.slice(gridSelection.startRow, gridSelection.endRow + 1);
    const widths = {};
    for (const column of visibleColumns) widths[column] = Number(activeSheet?.columnWidths?.[column]) || 150;
    const updates = buildRowHeightUpdates(targets, visibleColumns, widths, activeSheet?.rowHeights || {}, formulaValues);
    if (Object.keys(updates).length === 0) {
      setNotice('The selected rows are already tall enough.');
      return;
    }
    handleLayoutChange({ rowHeights: { ...(activeSheet?.rowHeights || {}), ...updates } });
  }, [visibleRows, visibleColumns, gridSelection, activeSheet, formulaValues, handleLayoutChange]);

  /** Auto-fits the width of every column in the selection. */
  const autoFitColumns = useCallback(() => {
    const targets = visibleColumns.slice(gridSelection.startColumn, gridSelection.endColumn + 1);
    const widths = { ...(activeSheet?.columnWidths || {}) };
    for (const column of targets) widths[column] = autoFitColumnWidth(column, visibleRows, formulaValues);
    handleLayoutChange({ columnWidths: widths });
  }, [visibleColumns, visibleRows, gridSelection, activeSheet, formulaValues, handleLayoutChange]);

  const increaseIndent = useCallback(() => {
    const current = selectionStyleOf(gridSelection, visibleRows, visibleColumns)?.indent || 0;
    setSelectionFormat({ indent: Math.min(INDENT_MAX, current + 1) });
  }, [gridSelection, visibleRows, visibleColumns, setSelectionFormat]);

  const decreaseIndent = useCallback(() => {
    const current = selectionStyleOf(gridSelection, visibleRows, visibleColumns)?.indent || 0;
    setSelectionFormat({ indent: Math.max(0, current - 1) });
  }, [gridSelection, visibleRows, visibleColumns, setSelectionFormat]);

  /**
   * The number format the current selection carries.
   *
   * A range is only "formatted" when every cell in it agrees, which is the same
   * rule the ribbon uses for every other toggle.
   */
  const selectionNumberFormat = useCallback(
    () => numberFormatOf(selectionStyleOf(gridSelection, visibleRows, visibleColumns)),
    [gridSelection, visibleRows, visibleColumns],
  );

  /** Applies a complete number format to the selection. */
  const applyNumberFormat = useCallback((numberFormat) => {
    const current = selectionNumberFormat();
    if (sameNumberFormat(current, numberFormat)) return;
    setSelectionFormat(numberFormatPatch(numberFormat));
  }, [selectionNumberFormat, setSelectionFormat]);

  /** Applies a ribbon preset by id. */
  const applyNumberPreset = useCallback((presetId) => {
    const preset = NUMBER_FORMAT_PRESETS.find((entry) => entry.id === presetId);
    if (!preset) return;
    if (preset.category === 'custom') {
      setNumberDialog({ pattern: preset.options.pattern || '#,##0.00', negative: 'minus', zero: 'zero', locale: 'en-IN', position: 'prefix' });
      return;
    }
    applyNumberFormat({ category: preset.category, ...preset.options });
  }, [applyNumberFormat]);

  /**
   * Steps the decimal places of the selection's format.
   *
   * A cell with no format at all gains a Number format, because "increase
   * decimals" on a General cell has to mean something.
   */
  const stepSelectionDecimals = useCallback((delta) => {
    const next = stepDecimals(selectionNumberFormat(), delta);
    if (!next) return;
    applyNumberFormat(next);
  }, [selectionNumberFormat, applyNumberFormat]);

  /** Applies a currency, bringing its symbol, decimals and native grouping. */
  const applyCurrency = useCallback((code) => {
    const format = currencyFormat(code);
    if (format) applyNumberFormat(format);
  }, [applyNumberFormat]);

  /** Applies a grouping mode to the selection's format. */
  const applyGrouping = useCallback((grouping) => {
    const current = selectionNumberFormat() || { category: 'number', decimals: 2 };
    applyNumberFormat({ ...current, grouping });
  }, [selectionNumberFormat, applyNumberFormat]);

  /** Applies a date or time preset. */
  const applyDateTime = useCallback((category, pattern) => {
    applyNumberFormat({ category, pattern });
  }, [applyNumberFormat]);

  // Every ribbon command maps onto an existing capability of the page. Nothing
  // here re-implements filtering, sorting, clipboard or formula logic.
  const ribbonHandlers = {
    'home.clipboard.copy': () => gridRef.current?.copy(),
    'home.clipboard.cut': () => gridRef.current?.cut(),
    'home.clipboard.paste': () => gridRef.current?.paste(),
    // Phase 3.7.1 — worksheet metadata managers. Each opens a dialog bound to the
    // current selection, so the range the user selected is the range the rule
    // covers without them retyping it.
    'home.styles.conditional': () => { setMetadataError(''); setMetadataDialog('conditional'); },
    'insert.tables.table': () => { setMetadataError(''); setMetadataDialog('table'); },
    'insert.charts.chart': () => { setMetadataError(''); setMetadataDialog('chart'); },
    'data.validation': () => { setMetadataError(''); setMetadataDialog('validation'); },
    'home.editing.find': () => setFindOpen(true),
    'home.editing.replace': () => setFindOpen(true),
    'home.editing.clear': () => gridRef.current?.clear(),
    'home.font.bold': () => toggleSelectionFormat('bold'),
    'home.font.italic': () => toggleSelectionFormat('italic'),
    'home.font.underline': () => toggleSelectionFormat('underline'),
    'home.font.strike': () => toggleSelectionFormat('strike'),
    'home.font.family': (value) => setSelectionFormat({ fontFamily: value }),
    'home.font.size': (value) => setSelectionFormat({ fontSize: Number(value) }),
    'home.font.colour': (value) => setSelectionFormat({ fontColor: value }),
    'home.font.fill': (value) => setSelectionFormat({ fillColor: value }),
    'home.font.default': () => setSelectionFormat(RESET_STYLE_PATCH),
    'home.font.borders-colour': (value) => setBorderProperty('color', value),
    'home.borders.preset': (value) => {
      const command = BORDER_COMMANDS.find((entry) => entry.id === value);
      if (!command) return;
      if (command.clears) commitFormatting(
        buildBorderUpdates(gridSelection, visibleRows, visibleColumns, null),
      );
      else applyBorderCommand(command.sides);
    },
    'home.borders.style': (value) => setBorderProperty('style', value),
    'home.borders.width': (value) => setBorderProperty('width', value),
    'home.borders.clear': () => setSelectionFormat(RESET_BORDERS_PATCH),
    'home.alignment.horizontal': (value) => setSelectionFormat({ horizontalAlign: value }),
    'home.alignment.vertical': (value) => setSelectionFormat({ verticalAlign: value }),
    'home.alignment.wrap': (value) => setSelectionFormat({ wrap: value }),
    'home.alignment.indent-increase': () => increaseIndent(),
    'home.alignment.indent-decrease': () => decreaseIndent(),
    'home.alignment.merge': () => mergeSelection('merge'),
    'home.alignment.merge-centre': () => mergeSelection('merge-centre'),
    'home.alignment.merge-across': () => mergeSelection('merge-across'),
    'home.alignment.unmerge': () => mergeSelection('unmerge'),
    'home.alignment.autofit-rows': () => autoFitRows(),
    'home.alignment.autofit-columns': () => autoFitColumns(),
    'home.number.format': (value) => applyNumberPreset(value),
    'home.number.currency': (value) => applyCurrency(value),
    'home.number.percentage': () => applyNumberFormat({ category: 'percentage', decimals: 2 }),
    'home.number.increase-decimals': () => stepSelectionDecimals(1),
    'home.number.decrease-decimals': () => stepSelectionDecimals(-1),
    'home.number.date': (value) => applyDateTime('date', value),
    'home.number.time': (value) => applyDateTime('time', value),
    'home.number.grouping': (value) => applyGrouping(value),
    'home.number.custom': () => {
      const current = selectionNumberFormat();
      setNumberDialog({
        pattern: current?.category === 'custom' ? current.pattern : '#,##0.00',
        negative: current?.negative || 'minus',
        zero: current?.zero || 'zero',
        locale: current?.locale || 'en-IN',
        position: current?.position || 'prefix',
      });
    },
    'home.number.clear': () => applyNumberFormat(null),
    'home.appearance.preset': (value) => {
      const preset = FILL_PRESETS.find((entry) => entry.id === value);
      if (preset) setSelectionFormat({ fillColor: preset.colour });
    },
    'home.appearance.clear-formatting': () => setSelectionFormat(RESET_STYLE_PATCH),
    'home.appearance.clear-borders': () => setSelectionFormat(RESET_BORDERS_PATCH),
    'formulas.insert-function': (name) => insertFunction(name),
    'formulas.function-library': (value) => {
      // Category headers are labels, not functions; only a concrete name inserts.
      if (typeof value === 'string' && !value.startsWith('category:')) insertFunction(value);
    },
    'formulas.recently-used': (name) => insertFunction(name),
    'formulas.calculate-now': () => refreshFormulaResults(),
    'data.sort-asc': () => sortByActiveColumn('asc'),
    'data.sort-desc': () => sortByActiveColumn('desc'),
    'data.filter': () => { if (activeColumn) setFilterColumn(activeColumn); },
    'data.clear-filters': () => clearAllFilters(),
    'data.refresh': () => setRowsVersion((value) => value + 1),
    'view.gridlines': () => setShowGridlines((value) => !value),
    'view.formula-bar': () => setShowFormulaBar((value) => !value),
    'view.normal-view': () => setViewMode('normal'),
    'view.freeze-panes': (option) => {
      if (option === 'freeze-column') handleLayoutChange({ frozenColumns: 1, frozenRows: 0 });
      else if (option === 'unfreeze') handleLayoutChange({ frozenColumns: 0, frozenRows: 0 });
    },
  };

  const runRibbonCommand = useRibbonCommands(ribbonHandlers);

  if (loadingSheets && sheets.length === 0) {
    return <div className="spreadsheet-feedback" role="status">Loading VozGrid worksheets…</div>;
  }

  const sheetQuery = activeSheet && !activeSheet.isDefault && activeSheet.id
    ? `?sheetId=${encodeURIComponent(activeSheet.id)}`
    : '';

  return (
    <section className="spreadsheet-page">
      <div className="spreadsheet-heading">
        <div>
          <Link className="back-link" to={`/datasets/${datasetId}`}><ArrowLeft size={14} aria-hidden="true" /> Dataset profile</Link>
          <div className="eyebrow vozgrid-eyebrow">VOZGRID</div>
          <h1>{dataset?.name || 'Worksheet'}</h1>
          <p className="vozgrid-tagline">Your Data. Your Workspace. Your Intelligence.</p>
          <p>{activeSheet?.rowCount?.toLocaleString() || 0} rows · {columns.length} columns · {sheets.length} worksheet{sheets.length === 1 ? '' : 's'}</p>
        </div>
        <div className="spreadsheet-actions">
          <Link className="secondary-button" to={`/datasets/${datasetId}/dashboard${sheetQuery}`}>VisualIQ</Link>
          <Link className="secondary-button" to={`/datasets/${datasetId}/ask${sheetQuery}`}>Ask InsightAI</Link>
          <Link className="secondary-button" to={`/datasets/${datasetId}/report${sheetQuery}`}>Report</Link>
          <button type="button" className="secondary-button" onClick={() => setFindOpen(true)}><Search size={14} aria-hidden="true" /> Find</button>
          <button type="button" className="secondary-button" onClick={hideSelectedRows}><EyeOff size={14} aria-hidden="true" /> Hide rows</button>
          <button type="button" className="secondary-button" onClick={hideSelectedColumns}><EyeOff size={14} aria-hidden="true" /> Hide columns</button>
          <button type="button" className="secondary-button" onClick={() => handleLayoutChange({ hiddenRows: [], hiddenColumns: [] })}><Eye size={14} aria-hidden="true" /> Unhide all</button>
          <button type="button" className="secondary-button" onClick={() => handleLayoutChange({ frozenColumns: activeSheet?.frozenColumns ? 0 : 1 })}><Snowflake size={14} aria-hidden="true" /> {activeSheet?.frozenColumns ? 'Unfreeze column' : 'Freeze column'}</button>
          <ExportMenu
            datasetId={datasetId}
            sheetId={activeSheetId}
            filters={filterSpec}
            sort={sort}
            columns={visibleColumns}
            disabled={!activeSheet}
          />
          <button type="button" className="primary-button" onClick={() => setSheetDialog({ mode: 'create', value: '' })}><Plus size={14} aria-hidden="true" /> New sheet</button>
        </div>
      </div>

      {error && <div className="spreadsheet-error" role="alert"><span>{error}</span><button type="button" className="text-button" onClick={() => setError('')}>Dismiss</button></div>}
      {notice && <p className="spreadsheet-notice" role="status">{notice}</p>}
      {formulaNote && <p className="spreadsheet-notice" role="status">{formulaNote}</p>}

      <SpreadsheetRibbon onCommand={runRibbonCommand} context={ribbonContext} />

      <div className="sheet-tabs" role="tablist" aria-label="Worksheets">
        {sheets.map((sheet) => (
          <button
            key={sheet.id}
            type="button"
            role="tab"
            aria-selected={sheet.id === activeSheetId}
            className={sheet.id === activeSheetId ? 'active' : ''}
            onClick={() => setActiveSheetId(sheet.id)}
          >
            {sheet.name}
            {sheet.isDefault && <small>default</small>}
          </button>
        ))}
      </div>

      <div className="sheet-toolbar">
        <button type="button" onClick={handleUndo} disabled={history.past.length === 0}><Undo2 size={14} aria-hidden="true" /> Undo</button>
        <button type="button" onClick={handleRedo} disabled={history.future.length === 0}><Redo2 size={14} aria-hidden="true" /> Redo</button>
        <span className="sheet-toolbar-divider" />
        <button type="button" onClick={() => setSheetDialog({ mode: 'rename', value: activeSheet?.name || '' })} disabled={!activeSheet}><Pencil size={14} aria-hidden="true" /> Rename</button>
        {/* Reordering lives with the other worksheet operations rather than in the
            ribbon: it acts on the tab bar, not on cells, and the ribbon is already
            dense. */}
        <button
          type="button"
          onClick={() => { setMetadataError(''); setMetadataDialog('reorder'); }}
          disabled={sheets.length <= 1}
          title={sheets.length <= 1 ? 'A workbook with one worksheet has nothing to reorder' : 'Reorder worksheets'}
        >
          <Move size={14} aria-hidden="true" /> Reorder
        </button>
        <button type="button" onClick={handleDuplicate} disabled={!activeSheet}><Copy size={14} aria-hidden="true" /> Duplicate</button>
        <button type="button" onClick={handleDeleteSheet} disabled={!activeSheet || activeSheet?.isDefault}><Trash size={14} aria-hidden="true" /> Delete</button>
        <span className="sheet-toolbar-hint">Click a cell to edit · Ctrl/Cmd+C to copy · Ctrl/Cmd+V to paste · Ctrl/Cmd+Z to undo</span>
      </div>

      {error && rows.length === 0 && !loadingRows ? (
        <div className="spreadsheet-load-failure" role="alert">
          <strong>Worksheet records could not be loaded.</strong>
          <p>{error}</p>
          {activeSheet?.rowCount > 0 && (
            <p>
              This worksheet reports {activeSheet.rowCount.toLocaleString()} record
              {activeSheet.rowCount === 1 ? '' : 's'}, so the data exists — only the
              request failed. Retrying will not alter your data.
            </p>
          )}
          <button
            type="button"
            className="primary-button"
            onClick={() => { setError(''); setRowsVersion((value) => value + 1); }}
          >
            Retry
          </button>
        </div>
      ) : (
      <>
      <div className="sheet-filter-status" role="status" aria-live="polite">
        <span className="sheet-filter-count">
          {loadingRows ? 'Loading…' : (
            filtersActive || filteredTotal !== null
              ? `Showing ${filteredTotal ?? rows.length} of ${(activeSheet?.rowCount ?? 0).toLocaleString()} records`
              : `${rows.length.toLocaleString()}${(activeSheet?.rowCount ?? 0) > rows.length ? ` of ${(activeSheet?.rowCount ?? 0).toLocaleString()}` : ''} records`
          )}
        </span>
        {filterCount > 0 && (
          <span className="sheet-filter-chips">
            {filterSpec.conditions.map((condition, index) => (
              <button
                type="button"
                className="sheet-filter-chip"
                key={`${condition.column}-${index}`}
                title="Remove this filter"
                onClick={() => setFilterSpec((current) => ({
                  logic: current.logic,
                  conditions: current.conditions.filter((entry, entryIndex) => entryIndex !== index),
                }))}
              >
                {describeCondition(condition, columnDefinitions.find((column) => column.name === condition.column)?.type || 'string')}
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </span>
        )}
        {sort.length > 0 && (
          <span className="sheet-sort-indicator">
            Sorted by {sort.map((entry) => `${entry.column} ${entry.direction === 'desc' ? '↓' : '↑'}`).join(', ')}
          </span>
        )}
        {(filtersActive || sort.length > 0) && (
          <button type="button" className="text-button" onClick={clearAllFilters}>Clear all filters</button>
        )}
        {!filtersActive && sort.length === 0 && <span className="sheet-filter-hint">No filters applied</span>}
      </div>

      <SpreadsheetGrid
        ref={gridRef}
        columns={columns}
        rows={rows}
        totalRows={activeSheet?.rowCount || 0}
        sheet={activeSheet}
        loading={loadingRows}
        showFormulaBar={showFormulaBar}
        showGridlines={showGridlines}
        onCellCommit={commitUpdates}
        onLayoutChange={handleLayoutChange}
        onRequestMore={loadMore}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onFindRequest={() => setFindOpen(true)}
        onReplaceRequest={() => setFindOpen(true)}
        onSelectionChange={setGridSelection}
        focusCell={focusCell}
        formulaValues={formulaValues}
        sort={sort}
        filterColumn={filterColumn}
        filteredColumns={filterSpec.conditions.map((condition) => condition.column)}
        onColumnFilter={(column) => setFilterColumn((current) => (current === column ? '' : column))}
        onFormatToggle={toggleSelectionFormat}
        onFormatCommit={commitFormatting}
        merges={activeSheet?.mergedRanges || []}
        tables={activeSheet?.tables || []}
      />
      </>
      )}

      {/*
        Charts are drawn below the grid from the worksheet's own loaded rows, so
        editing a value updates the chart on the next render. There is no second
        copy of the data to fall out of step.
      */}
      <WorksheetCharts
        charts={activeSheet?.charts || []}
        rows={rows}
        onEdit={() => { setMetadataError(''); setMetadataDialog('chart'); }}
      />

      {filterColumn && (() => {
        const column = columnDefinitions.find((entry) => entry.name === filterColumn);
        if (!column) return null;
        return (
          <ColumnFilterMenu
            datasetId={datasetId}
            sheetId={activeSheetId}
            column={column}
            filters={filterSpec}
            sort={sort}
            onSort={applySort}
            onApply={(spec) => applyColumnFilters(column.name, spec)}
            onClose={() => setFilterColumn('')}
          />
        );
      })()}

      <div className="sheet-views">
        <label htmlFor="sheet-view-select">View</label>
        <select
          id="sheet-view-select"
          value={activeViewId}
          onChange={(event) => openView(event.target.value)}
        >
          <option value="">Original view</option>
          {views.map((view) => (
            <option key={view.id} value={view.id}>{view.name}</option>
          ))}
        </select>
        <button type="button" className="text-button" onClick={() => setViewDialog({ mode: 'save', value: '' })}>Save as view</button>
        <button
          type="button"
          className="text-button"
          disabled={!activeViewId}
          onClick={() => setViewDialog({ mode: 'rename', value: views.find((view) => view.id === activeViewId)?.name || '' })}
        >Rename</button>
        <button type="button" className="text-button" disabled={!activeViewId} onClick={deleteView}>Delete</button>
        <button
          type="button"
          className="text-button"
          onClick={() => { openView(''); clearAllFilters(); }}
        >Reset to original</button>
      </div>

      {viewDialog && (
        <SheetDialog
          dialog={{ ...viewDialog, kind: 'view' }}
          busy={viewBusy}
          onClose={() => setViewDialog(null)}
          onSubmit={viewDialog.mode === 'rename' ? renameView : saveView}
        />
      )}

      {findOpen && (
        <FindReplaceModal
          query={findQuery}
          setQuery={(value) => { setFindQuery(value); runFind(value); }}
          replacement={replaceValue}
          setReplacement={setReplaceValue}
          caseSensitive={caseSensitive}
          setCaseSensitive={(value) => { setCaseSensitive(value); runFind(findQuery, matchIndex); }}
          wholeCell={wholeCell}
          setWholeCell={(value) => { setWholeCell(value); runFind(findQuery, matchIndex); }}
          searchIn={searchIn}
          setSearchIn={(value) => { setSearchIn(value); runFind(findQuery, 0); }}
          matchCount={matches.length}
          matchIndex={matchIndex}
          skipped={skippedReplacements}
          onFind={() => runFind(findQuery, 0)}
          onFindPrevious={findPrevious}
          onFindNext={findNext}
          onReplace={replaceCurrent}
          onReplaceAll={replaceAll}
          onClose={() => setFindOpen(false)}
        />
      )}

      {sheetDialog && (
        <SheetDialog
          dialog={sheetDialog}
          busy={dialogBusy}
          onClose={() => setSheetDialog(null)}
          onSubmit={handleSheetDialogSubmit}
        />
      )}

      {/*
        Phase 3.7.1 — the worksheet metadata managers.
        `metadataDialog` holds at most one of these names, so opening one closes any
        other and the page never shows two overlapping modals.
      */}
      {metadataDialog === 'table' && (
        <TableDialog
          tables={activeSheet?.tables || []}
          columns={columns}
          selectionRange={selectionRange}
          busy={metadataBusy}
          serverError={metadataError}
          onCreate={(table) => applyTables([...(activeSheet?.tables || []), table])}
          onUpdate={(table) => applyTables(upsertRule(activeSheet?.tables || [], table))}
          onDelete={(table) => applyTables((activeSheet?.tables || []).filter((entry) => entry.id !== table.id))}
          onClose={() => setMetadataDialog('')}
        />
      )}

      {metadataDialog === 'chart' && (
        <ChartDialog
          charts={activeSheet?.charts || []}
          columns={columns}
          rows={rows}
          selectionRange={selectionRange}
          busy={metadataBusy}
          serverError={metadataError}
          onCreate={(chart) => applyCharts([...(activeSheet?.charts || []), chart])}
          onUpdate={(chart) => applyCharts(upsertRule(activeSheet?.charts || [], chart))}
          onDelete={(chart) => applyCharts((activeSheet?.charts || []).filter((entry) => entry.id !== chart.id))}
          onClose={() => setMetadataDialog('')}
        />
      )}

      {metadataDialog === 'conditional' && (
        <ConditionalFormattingDialog
          rules={activeSheet?.conditionalFormatting || []}
          columns={columns}
          selectionRange={selectionRange}
          busy={metadataBusy}
          serverError={metadataError}
          onCreate={(rule) => applyConditionalFormatting([...(activeSheet?.conditionalFormatting || []), rule])}
          onUpdate={(rule) => applyConditionalFormatting(upsertRule(activeSheet?.conditionalFormatting || [], rule))}
          onDelete={(rule) => applyConditionalFormatting(
            (activeSheet?.conditionalFormatting || []).filter((entry) => entry.id !== rule.id),
          )}
          onReorder={(ids) => {
            // Priority is the position in this list, so reordering writes new
            // priorities rather than moving objects around.
            const byId = new Map((activeSheet?.conditionalFormatting || []).map((entry) => [entry.id, entry]));
            const next = ids
              .map((id, index) => {
                const rule = byId.get(id);
                return rule ? { ...rule, priority: index } : null;
              })
              .filter(Boolean);
            applyConditionalFormatting(next);
          }}
          onClose={() => setMetadataDialog('')}
        />
      )}

      {metadataDialog === 'validation' && (
        <DataValidationDialog
          rules={activeSheet?.dataValidations || []}
          columns={columns}
          selectionRange={selectionRange}
          busy={metadataBusy}
          serverError={metadataError}
          onCreate={(rule) => applyValidations([...(activeSheet?.dataValidations || []), rule])}
          onUpdate={(rule) => applyValidations(upsertRule(activeSheet?.dataValidations || [], rule))}
          onDelete={(rule) => applyValidations(
            (activeSheet?.dataValidations || []).filter((entry) => entry.id !== rule.id),
          )}
          onClose={() => setMetadataDialog('')}
        />
      )}

      {metadataDialog === 'reorder' && (
        <SheetReorderDialog
          sheets={sheets}
          busy={metadataBusy}
          serverError={metadataError}
          onReorder={applySheetOrder}
          onClose={() => setMetadataDialog('')}
        />
      )}

      {mergeConflict && (
        <MergeConflictDialog
          conflict={mergeConflict}
          onConfirm={() => applyMerges(mergeConflict.ranges, { confirm: true })}
          onCancel={() => setMergeConflict(null)}
        />
      )}

      {numberDialog && (
        <NumberFormatDialog
          dialog={numberDialog}
          onApply={(format) => {
            applyNumberFormat(format);
            setNumberDialog(null);
          }}
          onCancel={() => setNumberDialog(null)}
        />
      )}
    </section>
  );
}


/**
 * Confirms a merge that would hide cells holding data.
 *
 * A merge in VozGrid never deletes anything: the covered cells keep their values
 * and formulas and are hidden by the rectangle. This dialog says so, and lists
 * every cell that will stop being displayed, so the user decides with the facts
 * in front of them rather than after the fact.
 */
function MergeConflictDialog({ conflict, onConfirm, onCancel }) {
  const affected = conflict?.affected || [];
  return (
    <div className="sheet-dialog-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="sheet-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-conflict-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="merge-conflict-title">Merge cells</h2>
        <p>
          This merge covers {affected.length} {affected.length === 1 ? 'cell' : 'cells'} that
          {' '}{affected.length === 1 ? 'holds' : 'hold'} data. The values stay in the worksheet and
          are hidden by the merge — they reappear when the merge is removed. Nothing is deleted.
        </p>
        <ul className="merge-conflict-list">
          {affected.slice(0, 20).map((cell) => (
            <li key={`${cell.rowIndex}:${cell.column}`}>
              <strong>{cell.column} {cell.rowIndex + 1}</strong>
              <span>{cell.formula ? `Formula ${cell.formula}` : String(cell.value ?? '')}</span>
            </li>
          ))}
          {affected.length > 20 && <li className="merge-conflict-more">and {affected.length - 20} more</li>}
        </ul>
        <div className="sheet-dialog-actions">
          <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary-button" onClick={onConfirm}>Merge and hide these cells</button>
        </div>
      </div>
    </div>
  );
}

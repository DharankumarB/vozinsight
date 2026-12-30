import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Filter } from 'lucide-react';
import {
  applyPaste,
  cellDisplayValue,
  clampSelection,
  columnLabel,
  displayValue,
  isFormulaInput,
  isCellSelected,
  nextSelection,
  normalizeSelection,
  parseClipboard,
  rangeAddress,
  selectionMatrix,
  serializeClipboard,
  typedValue,
} from './spreadsheetEngine.js';
import { buildPasteFormattingUpdates, canOverflow, selectionStyleMatrix, styleToCss } from './cellStyle.js';
import { combinedCellCss, tableCssForCell, tableForCell } from './tableStyle.js';
import { buildMergeLookup, mergeAt, visibleColumnSpan } from './cellMerge.js';
import { displayFormatted, numberFormatOf } from './numberFormat.js';

const ROW_HEIGHT = 28;
const ROW_HEADER_WIDTH = 52;
const DEFAULT_COLUMN_WIDTH = 150;
const OVERSCAN = 8;
const VIEWPORT_HEIGHT = 560;

function useDocumentMouseUp(onUp) {
  useEffect(() => {
    const handler = () => onUp();
    document.addEventListener('mouseup', handler);
    return () => document.removeEventListener('mouseup', handler);
  }, [onUp]);
}

const SpreadsheetGrid = forwardRef(function SpreadsheetGrid({
  columns = [],
  rows = [],
  totalRows = 0,
  sheet,
  loading = false,
  readOnly = false,
  /** View-tab presentation options; purely visual, never data. */
  showFormulaBar = true,
  showGridlines = true,
  onCellCommit,
  onLayoutChange,
  onRequestMore,
  onUndo,
  onRedo,
  onFindRequest,
  onReplaceRequest,
  onSelectionChange,
  focusCell,
  formulaValues = {},
  onActiveCellChange,
  filterColumn = '',
  filteredColumns = [],
  sort = [],
  onColumnFilter,
  /**
   * Called for a formatting shortcut or ribbon toggle. The page computes the
   * patch from the current selection and persists it; the grid never writes.
   */
  onFormatToggle,
  /** Persists formatting produced by a paste. */
  onFormatCommit,
  /**
   * Merged rectangles held on the worksheet, addressed by `rowIndex` and column
   * name. Presentation only: a merge never changes what a cell holds.
   */
  merges = [],
  /**
   * Excel-style table definitions on the worksheet.
   *
   * Presentation only: a table names a region and styles it. It stores no values,
   * and its styling is layered UNDER the cell's own permanent formatting so the
   * user's choices always win and deleting the table changes nothing.
   */
  tables = [],
}, ref) {
  const [selection, setSelection] = useState({ startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 });
  const [editing, setEditing] = useState(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(VIEWPORT_HEIGHT);
  const [widthOverrides, setWidthOverrides] = useState({});
  const [heightOverrides, setHeightOverrides] = useState({});
  const [clipboardNote, setClipboardNote] = useState('');
  /**
   * The system clipboard is text only, so formatting has to travel alongside it
   * in memory. A paste uses this buffer only when its text still matches what is
   * on the system clipboard; otherwise the paste is values only, which is the
   * correct answer for content copied from outside the app.
   */
  const clipboardRef = useRef(null);
  const [formulaDraft, setFormulaDraft] = useState('');
  const draggingRef = useRef(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const formulaInputRef = useRef(null);
  const resizeRef = useRef(null);

  const hiddenRows = sheet?.hiddenRows || [];
  const hiddenColumns = sheet?.hiddenColumns || [];
  const frozenColumns = Math.min(columns.length, Number(sheet?.frozenColumns || 0));
  const columnWidths = { ...(sheet?.columnWidths || {}), ...widthOverrides };
  const rowHeights = { ...(sheet?.rowHeights || {}), ...heightOverrides };
  const visibleColumns = columns.filter((column) => !hiddenColumns.includes(column));

  const displayRows = rows.filter((row) => !hiddenRows.includes(row.rowIndex));
  /**
   * Where each row sits in the drawn order, and the merge that owns each cell.
   *
   * Both are keyed by the row's immutable `rowIndex`, so a merge follows its rows
   * through sorting, filtering and pagination instead of being left behind.
   */
  const displayPositionByRowIndex = useMemo(
    () => new Map(displayRows.map((row, position) => [row.rowIndex, position])),
    [displayRows],
  );
  const rowsByRowIndex = useMemo(
    () => new Map(rows.map((row) => [row.rowIndex, row])),
    [rows],
  );
  const mergeLookup = useMemo(() => buildMergeLookup(merges, columns), [merges, columns]);
  const columnWidth = useCallback((column) => Number(columnWidths[column] || DEFAULT_COLUMN_WIDTH), [columnWidths]);
  const rowHeight = useCallback((row) => Number(rowHeights[row?.rowIndex] || ROW_HEIGHT), [rowHeights]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    if (typeof ResizeObserver === 'undefined') {
      setViewportHeight(element.clientHeight || VIEWPORT_HEIGHT);
      return undefined;
    }
    const observer = new ResizeObserver(() => setViewportHeight(element.clientHeight || VIEWPORT_HEIGHT));
    observer.observe(element);
    setViewportHeight(element.clientHeight || VIEWPORT_HEIGHT);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setSelection((current) => clampSelection(current, displayRows.length, visibleColumns.length));
  }, [displayRows.length, visibleColumns.length]);

  useEffect(() => {
    if (!focusCell) return;
    const rowIndex = rows.findIndex((row) => row.id === focusCell.rowId);
    if (rowIndex < 0) return;
    const displayIndex = displayRows.findIndex((row) => row.id === focusCell.rowId);
    const columnIndex = visibleColumns.indexOf(focusCell.column);
    if (displayIndex < 0 || columnIndex < 0) return;
    setSelection({ startRow: displayIndex, startColumn: columnIndex, endRow: displayIndex, endColumn: columnIndex });
    const element = scrollRef.current;
    if (element) {
      const targetTop = Math.max(0, displayIndex * ROW_HEIGHT - viewportHeight / 2);
      element.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
    // Re-centre only when a new find/replace target is requested.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCell]);

  useDocumentMouseUp(() => { draggingRef.current = false; });

  useEffect(() => {
    onSelectionChange?.(selection);
  }, [selection, onSelectionChange]);

  const activeRow = displayRows[selection.endRow] || null;
  const activeColumn = visibleColumns[selection.endColumn] || null;

  const activeStoredFormula = activeRow?.formulas?.[activeColumn] || '';
  const activeCellText = activeStoredFormula || displayValue(activeRow?.rowData?.[activeColumn]);

  useEffect(() => {
    setFormulaDraft(activeCellText);
  }, [activeRow?.id, activeColumn, activeCellText]);

  /** Commits the formula bar's contents into the selected cell. */
  function commitFormulaBar() {
    if (readOnly || !activeRow || !activeColumn) return;
    const typed = typedValue(formulaDraft);
    const formula = isFormulaInput(formulaDraft) ? String(formulaDraft).trim() : '';
    const next = formula || displayValue(typed.value);
    if (next === activeCellText) return;
    onCellCommit?.([{
      rowId: activeRow.id,
      rowIndex: activeRow.rowIndex,
      column: activeColumn,
      columnIndex: selection.endColumn,
      value: typed.value,
      formula,
    }]);
  }

  const visibleRange = useMemo(() => {
    const overscan = OVERSCAN;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - overscan);
    const count = Math.ceil(viewportHeight / ROW_HEIGHT) + overscan * 2;
    return { start, end: Math.min(displayRows.length, start + count) };
  }, [scrollTop, viewportHeight, displayRows.length]);

  const windowRows = displayRows.slice(visibleRange.start, visibleRange.end);
  const topSpacer = visibleRange.start * ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (displayRows.length - visibleRange.end) * ROW_HEIGHT);

  useEffect(() => {
    if (!onRequestMore || loading) return;
    const remaining = totalRows - rows.length;
    if (remaining > 0 && visibleRange.end >= displayRows.length - 20) onRequestMore();
  }, [visibleRange.end, displayRows.length, totalRows, rows.length, loading, onRequestMore]);

  const handleScroll = (event) => {
    setScrollTop(event.currentTarget.scrollTop);
  };

  function selectCell(rowIndex, columnIndex, extend = false) {
    if (extend) {
      setSelection((current) => normalizeSelection({ row: current.startRow, column: current.startColumn }, { row: rowIndex, column: columnIndex }));
    } else {
      setSelection({ startRow: rowIndex, startColumn: columnIndex, endRow: rowIndex, endColumn: columnIndex });
    }
  }

  function startEditing(rowIndex, columnIndex, initialValue = '') {
    if (readOnly) return;
    const row = displayRows[rowIndex];
    const column = visibleColumns[columnIndex];
    if (!row || !column) return;
    setSelection({ startRow: rowIndex, startColumn: columnIndex, endRow: rowIndex, endColumn: columnIndex });
    const storedFormula = row.formulas?.[column];
    const startingValue = initialValue || storedFormula || displayValue(row.rowData?.[column]);
    setEditing({ row: rowIndex, column: columnIndex, value: startingValue });
  }

  function commitEditing(move = null) {
    if (!editing) return;
    const row = displayRows[editing.row];
    const column = visibleColumns[editing.column];
    const storedFormula = row?.formulas?.[column];
    const previous = storedFormula || displayValue(row?.rowData?.[column]);
    const typed = typedValue(editing.value);
    const formula = isFormulaInput(editing.value) ? String(editing.value).trim() : '';
    const next = formula || displayValue(typed.value);
    setEditing(null);
    window.setTimeout(() => scrollRef.current?.focus(), 0);
    if (!readOnly && row && column && next !== previous) {
      onCellCommit?.([{
        rowId: row.id,
        rowIndex: row.rowIndex,
        column,
        columnIndex: editing.column,
        value: typed.value,
        formula,
      }]);
    }
    if (move) {
      setSelection((current) => nextSelection(current, move.row, move.column, displayRows.length, visibleColumns.length));
    }
  }

  async function copySelection() {
    const matrix = selectionMatrix(selection, displayRows, visibleColumns);
    const text = serializeClipboard(matrix);
    clipboardRef.current = {
      text,
      styles: selectionStyleMatrix(selection, displayRows, visibleColumns),
    };
    try {
      await navigator.clipboard.writeText(text);
      setClipboardNote(`Copied ${matrix.length} × ${matrix[0]?.length || 0} cells`);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      try { document.execCommand('copy'); } catch { /* clipboard unavailable */ }
      textarea.remove();
      setClipboardNote(`Copied ${matrix.length} × ${matrix[0]?.length || 0} cells`);
    }
    window.setTimeout(() => setClipboardNote(''), 1800);
  }

  async function pasteSelection() {
    if (readOnly) return;
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setClipboardNote('Clipboard access is blocked by the browser.');
      window.setTimeout(() => setClipboardNote(''), 2200);
      return;
    }
    const matrix = parseClipboard(text);
    if (matrix.length === 0) return;
    // The selection is still the copied range when the paste happens, so it is
    // also the source range used to shift relative formula references.
    const updates = applyPaste(selection, matrix, displayRows, visibleColumns, selection)
      .map((update) => ({
        ...update,
        value: update.formula ? update.formula : typedValue(update.value).value,
      }));
    if (updates.length > 0) onCellCommit?.(updates);
    // Formatting only travels when the clipboard still holds what this app
    // copied; text pasted from elsewhere carries no style, by definition.
    const buffer = clipboardRef.current;
    if (buffer && buffer.text === text) {
      const formatting = buildPasteFormattingUpdates(selection, buffer.styles, displayRows, visibleColumns);
      if (formatting.length > 0) onFormatCommit?.(formatting);
    }
    setClipboardNote(`Pasted ${updates.length} cells`);
    window.setTimeout(() => setClipboardNote(''), 1800);
  }

  /** Cut = copy the selection to the clipboard, then clear the cells. */
  async function cutSelection() {
    if (readOnly) return;
    await copySelection();
    clearSelection();
  }

  function clearSelection() {
    if (readOnly) return;
    const updates = [];
    for (let row = selection.startRow; row <= selection.endRow; row += 1) {
      const rowData = displayRows[row];
      if (!rowData) continue;
      for (let column = selection.startColumn; column <= selection.endColumn; column += 1) {
        const columnName = visibleColumns[column];
        if (!columnName) continue;
        updates.push({ rowId: rowData.id, rowIndex: rowData.rowIndex, column: columnName, columnIndex: column, value: '' });
      }
    }
    if (updates.length > 0) onCellCommit?.(updates);
  }

  function handleKeyDown(event) {
    if (editing) {
      if (event.key === 'Escape') { event.preventDefault(); setEditing(null); return; }
      if (event.key === 'Enter') { event.preventDefault(); commitEditing({ row: 1, column: 0 }); return; }
      if (event.key === 'Tab') { event.preventDefault(); commitEditing({ row: 0, column: event.shiftKey ? -1 : 1 }); return; }
      return;
    }
    const key = event.key;
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && key.toLocaleLowerCase('en-US') === 'c') { event.preventDefault(); copySelection(); return; }
    if (modifier && key.toLocaleLowerCase('en-US') === 'x') { event.preventDefault(); cutSelection(); return; }
    if (modifier && key.toLocaleLowerCase('en-US') === 'v') { event.preventDefault(); pasteSelection(); return; }
    if (modifier && key.toLocaleLowerCase('en-US') === 'z') {
      event.preventDefault();
      if (event.shiftKey) onRedo?.(); else onUndo?.();
      return;
    }
    if (modifier && key.toLocaleLowerCase('en-US') === 'y') { event.preventDefault(); onRedo?.(); return; }
    const lower = key.toLocaleLowerCase('en-US');
    if (modifier && lower === 'b') { event.preventDefault(); onFormatToggle?.('bold'); return; }
    if (modifier && lower === 'i') { event.preventDefault(); onFormatToggle?.('italic'); return; }
    if (modifier && lower === 'u') { event.preventDefault(); onFormatToggle?.('underline'); return; }
    if (modifier && key.toLocaleLowerCase('en-US') === 'f') { event.preventDefault(); onFindRequest?.(); return; }
    if (modifier && key.toLocaleLowerCase('en-US') === 'h') { event.preventDefault(); onReplaceRequest?.(); return; }
    if (key === 'Delete' || key === 'Backspace') { event.preventDefault(); clearSelection(); return; }
    if (key === 'Enter') { event.preventDefault(); startEditing(selection.endRow, selection.endColumn); return; }
    if (key === 'F2') { event.preventDefault(); startEditing(selection.endRow, selection.endColumn); return; }
    if (key === 'Home' && modifier) { event.preventDefault(); setSelection({ startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 }); return; }
    if (key === 'End' && modifier) {
      event.preventDefault();
      setSelection({ startRow: displayRows.length - 1, startColumn: visibleColumns.length - 1, endRow: displayRows.length - 1, endColumn: visibleColumns.length - 1 });
      return;
    }
    const movements = {
      ArrowUp: { row: -1, column: 0 },
      ArrowDown: { row: 1, column: 0 },
      ArrowLeft: { row: 0, column: -1 },
      ArrowRight: { row: 0, column: 1 },
      Tab: { row: 0, column: event.shiftKey ? -1 : 1 },
    };
    const movement = movements[key];
    if (!movement) return;
    event.preventDefault();
    if (event.shiftKey) {
      setSelection((current) => nextSelection(current, movement.row, movement.column, displayRows.length, visibleColumns.length));
    } else {
      const next = nextSelection(
        { startRow: selection.endRow, startColumn: selection.endColumn, endRow: selection.endRow, endColumn: selection.endColumn },
        movement.row,
        movement.column,
        displayRows.length,
        visibleColumns.length,
      );
      setSelection(next);
    }
  }

  /**
   * Imperative surface for the ribbon.
   *
   * The ribbon must not re-implement clipboard or selection logic, so it drives
   * the same functions the grid's own keyboard shortcuts use. The handle is
   * rebuilt on every render (no dependency array) because the handlers close
   * over the current selection, editing state and rows.
   */
  useImperativeHandle(ref, () => ({
    copy: () => copySelection(),
    cut: () => cutSelection(),
    paste: () => pasteSelection(),
    clear: () => clearSelection(),
    /**
     * Inserts a function name into the formula bar for the active cell.
     *
     * A cell holding a plain value starts a fresh formula, so inserting SUM into
     * a text cell yields "=SUM(" rather than gluing the function onto the text.
     * An existing formula is appended to, which is how nested calls are built.
     */
    insertFormula: (text) => {
      if (readOnly || typeof text !== 'string') return;
      const apply = (current) => (String(current).trim().startsWith('=') ? `${current}${text}` : text);
      if (editing && editing.row === selection.endRow && editing.column === selection.endColumn) {
        setEditing((current) => ({ ...current, value: apply(current.value) }));
      } else {
        setFormulaDraft(apply);
      }
      formulaInputRef.current?.focus();
    },
    focus: () => scrollRef.current?.focus(),
  }));

  function startResize(kind, index, event) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const key = kind === 'column' ? visibleColumns[index] : displayRows[index]?.rowIndex;
    const startSize = kind === 'column'
      ? Number(columnWidths[key] || DEFAULT_COLUMN_WIDTH)
      : Number(rowHeights[key] || ROW_HEIGHT);
    resizeRef.current = { kind, index, key, startX, startY, startSize };
    document.body.classList.add('sheet-resizing');
    document.addEventListener('mousemove', handleResizeMove);
    document.addEventListener('mouseup', handleResizeEnd);
  }

  function handleResizeMove(event) {
    const resize = resizeRef.current;
    if (!resize) return;
    if (resize.kind === 'column') {
      const width = Math.min(600, Math.max(48, resize.startSize + event.clientX - resize.startX));
      resize.lastSize = width;
      setWidthOverrides((current) => ({ ...current, [resize.key]: width }));
    } else {
      const height = Math.min(200, Math.max(18, resize.startSize + event.clientY - resize.startY));
      resize.lastSize = height;
      setHeightOverrides((current) => ({ ...current, [resize.key]: height }));
    }
  }

  function handleResizeEnd() {
    const resize = resizeRef.current;
    resizeRef.current = null;
    document.body.classList.remove('sheet-resizing');
    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);
    if (!resize) return;
    if (resize.kind === 'column') {
      const width = resize.lastSize ?? resize.startSize;
      onLayoutChange?.({ columnWidths: { ...(sheet?.columnWidths || {}), [resize.key]: width } });
    } else {
      const height = resize.lastSize ?? resize.startSize;
      onLayoutChange?.({ rowHeights: { ...(sheet?.rowHeights || {}), [resize.key]: height } });
    }
  }

  useEffect(() => () => {
    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);
    document.body.classList.remove('sheet-resizing');
  }, []);

  useEffect(() => {
    if (editing && inputRef.current) inputRef.current.focus();
  }, [editing]);

  const frozenLefts = useMemo(() => {
    const lefts = [];
    let left = ROW_HEADER_WIDTH;
    for (let index = 0; index < frozenColumns; index += 1) {
      lefts.push(left);
      left += columnWidth(visibleColumns[index]);
    }
    return lefts;
  }, [frozenColumns, visibleColumns, columnWidth]);

  return (
    <div className={`sheet-grid-shell${showGridlines ? '' : ' no-gridlines'}`}>
      {showFormulaBar && (
      <div className="sheet-formula-bar">
        <span className="sheet-formula-address">
          {activeColumn ? `${columnLabel(selection.endColumn)}${activeRow ? activeRow.rowIndex + 1 : ''}` : ''}
        </span>
        <input
          ref={formulaInputRef}
          className="sheet-formula-input"
          aria-label="Formula bar"
          value={editing?.row === selection.endRow && editing?.column === selection.endColumn ? editing.value : formulaDraft}
          disabled={readOnly || !activeColumn}
          onChange={(event) => {
            if (editing?.row === selection.endRow && editing?.column === selection.endColumn) {
              setEditing((current) => ({ ...current, value: event.target.value }));
              return;
            }
            setFormulaDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); commitFormulaBar(); }
            else if (event.key === 'Escape') { event.preventDefault(); setFormulaDraft(activeCellText); }
          }}
          onBlur={commitFormulaBar}
        />
        {activeStoredFormula && <span className="sheet-formula-badge" title="This cell contains a formula">fx</span>}
      </div>
      )}
      <div className="sheet-grid-statusbar">
        <span className="sheet-address">{rangeAddress(selection, visibleColumns)}</span>
        <span>{selection.endRow - selection.startRow + 1} row(s) × {selection.endColumn - selection.startColumn + 1} column(s) selected</span>
        <span>{totalRows.toLocaleString()} total rows · {rows.length.toLocaleString()} loaded</span>
        {clipboardNote && <strong className="sheet-clipboard-note">{clipboardNote}</strong>}
        {loading && <span className="sheet-loading">Loading rows…</span>}
      </div>
      <div
        className="sheet-scroll"
        ref={scrollRef}
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        tabIndex={0}
        role="grid"
        aria-label="Spreadsheet grid"
        aria-rowcount={displayRows.length}
        aria-colcount={visibleColumns.length + 1}
      >
        <table className="sheet-table">
          <colgroup>
            <col style={{ width: ROW_HEADER_WIDTH }} />
            {visibleColumns.map((column) => <col key={column} style={{ width: columnWidth(column) }} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="sheet-corner" scope="col">#</th>
              {visibleColumns.map((column, columnIndex) => (
                <th
                  key={column}
                  scope="col"
                  className={`sheet-col-header${columnIndex < frozenColumns ? ' frozen' : ''}`}
                  style={columnIndex < frozenColumns ? { left: frozenLefts[columnIndex] } : undefined}
                >
                  <span className="sheet-col-label">{columnLabel(columnIndex)}</span>
                  <span className="sheet-col-name" title={column}>{column}</span>
                  {onColumnFilter && (
                    <button
                      type="button"
                      className={`sheet-col-filter${filterColumn === column ? ' active' : ''}${filteredColumns.includes(column) ? ' applied' : ''}`}
                      aria-label={`Filter ${column}`}
                      aria-pressed={filterColumn === column}
                      onClick={() => onColumnFilter(column)}
                    >
                      <Filter size={12} aria-hidden="true" />
                    </button>
                  )}
                  {sort.find((entry) => entry.column === column) && (
                    <span
                      className="sheet-col-sort"
                      aria-label={`Sorted ${sort.find((entry) => entry.column === column).direction === 'desc' ? 'descending' : 'ascending'}`}
                    >
                      {sort.find((entry) => entry.column === column).direction === 'desc' ? '↓' : '↑'}
                    </span>
                  )}
                  <span
                    className="sheet-col-resizer"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${column}`}
                    onMouseDown={(event) => startResize('column', columnIndex, event)}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {topSpacer > 0 && <tr className="sheet-spacer" style={{ height: topSpacer }} aria-hidden="true"><td colSpan={visibleColumns.length + 1} /></tr>}
            {windowRows.map((row, offset) => {
              const rowIndex = visibleRange.start + offset;
              const height = rowHeight(row);
              return (
                <tr key={row.id} className="sheet-row" style={{ height }}>
                  <th
                    className="sheet-row-header"
                    scope="row"
                    style={{ height }}
                  >
                    <span>{row.rowIndex + 1}</span>
                    <span
                      className="sheet-row-resizer"
                      role="separator"
                      aria-orientation="horizontal"
                      aria-label={`Resize row ${row.rowIndex + 1}`}
                      onMouseDown={(event) => startResize('row', rowIndex, event)}
                    />
                  </th>
                  {visibleColumns.map((column, columnIndex) => {
                    const merge = mergeAt(mergeLookup, row.rowIndex, column);
                    const anchorPosition = merge ? displayPositionByRowIndex.get(merge.anchor.rowIndex) : undefined;
                    /**
                     * A covered cell is drawn by its anchor. The one exception is
                     * a merge whose anchor sits above the rendered window: there
                     * this row draws the rectangle itself, so the grid never
                     * shows a hole where a merge is merely scrolled away. Only
                     * the first visible column of the rectangle draws it.
                     */
                    if (merge?.covered) {
                      if (anchorPosition !== undefined && anchorPosition >= visibleRange.start) return null;
                      const drawnEarlier = visibleColumns.slice(0, columnIndex).some((candidate) => {
                        const other = mergeAt(mergeLookup, row.rowIndex, candidate);
                        return other && other.range === merge.range;
                      });
                      if (drawnEarlier) return null;
                    }
                    const anchorRow = merge ? rowsByRowIndex.get(merge.anchor.rowIndex) : row;
                    const anchorColumn = merge ? merge.anchor.column : column;
                    const anchorColumnIndex = merge ? visibleColumns.indexOf(anchorColumn) : columnIndex;
                    /**
                     * A merged rectangle is always addressed by its anchor, so
                     * selecting, typing or formatting it acts on the one cell
                     * whose value it draws — never on a covered cell.
                     */
                    const drawRow = anchorPosition ?? rowIndex;
                    const drawColumnIndex = anchorColumnIndex >= 0 ? anchorColumnIndex : columnIndex;
                    const sourceRow = anchorRow || row;
                    const value = sourceRow?.rowData?.[anchorColumn];
                    const cellFormula = sourceRow?.formulas?.[anchorColumn];
                    /**
                     * The number format is presentation stored beside the value,
                     * so it changes the string that is drawn and never the number
                     * that is stored, sorted, filtered or calculated with.
                     */
                    const cellNumberFormat = numberFormatOf(sourceRow?.formatting?.[anchorColumn]);
                    // The raw value is formatted, not the already-stringified
                    // display: a Date stays a Date and a number keeps its exact
                    // double on the way into the formatter.
                    const rawValue = cellFormula
                      ? formulaValues?.[sourceRow?.id]?.[anchorColumn]
                      : sourceRow?.rowData?.[anchorColumn];
                    const displayed = cellNumberFormat
                      ? displayFormatted(rawValue, cellNumberFormat)
                      : cellDisplayValue(sourceRow, anchorColumn, formulaValues);
                    const selected = isCellSelected(selection, drawRow, drawColumnIndex);
                    const isActive = selection.endRow === drawRow && selection.endColumn === drawColumnIndex;
                    const isEditing = editing?.row === drawRow && editing?.column === drawColumnIndex;
                    const kind = typedValue(value).kind;
                    // Formatting is presentation stored beside the value; it is
                    // applied as an inline style and never changes what is stored.
                    // A merged rectangle takes the formatting of its anchor, which
                    // is the cell whose value it draws.
                    const style = sourceRow?.formatting?.[anchorColumn];
                    const permanentCss = styleToCss(style, {
                      // Text may only spill into an empty neighbour, so a cell
                      // that is part of a merge never spills at all.
                      allowOverflow: style?.wrap === 'overflow' && !merge
                        && canOverflow(sourceRow, anchorColumn, visibleColumns),
                    });
                    // Three layers, and the order is the contract:
                    //   table presentation  (fills in what nothing else sets)
                    //   permanent formatting (what the user applied)
                    //   conditional formatting (a matching rule wins over both)
                    // A rule that did not win over the cell's own fill would be
                    // invisible whenever the cell was already coloured, which is
                    // exactly when a highlight matters most.
                    const table = tableForCell(tables, anchorColumn, row.rowIndex, columns);
                    const tableCss = table
                      ? tableCssForCell(table, anchorColumn, row.rowIndex, columns)
                      : null;
                    const conditionalStyle = sourceRow?.conditionalFormatting?.[anchorColumn];
                    const conditionalCss = conditionalStyle ? styleToCss(conditionalStyle) : null;
                    const cellStyle = (tableCss || conditionalCss)
                      ? combinedCellCss(tableCss, permanentCss, conditionalCss)
                      : permanentCss;
                    // The span is clamped to what the window can actually draw:
                    // a merge whose anchor is scrolled above the viewport is
                    // drawn from the first visible row, shortened by the rows
                    // that are no longer on screen.
                    const anchorRowIndex = merge ? merge.range.startRow : row.rowIndex;
                    const visibleRowsBelow = displayRows.length - rowIndex;
                    const rowSpan = merge
                      ? Math.max(1, Math.min(merge.range.endRow - Math.max(anchorRowIndex, row.rowIndex) + 1, visibleRowsBelow))
                      : 1;
                    const colSpan = merge ? visibleColumnSpan(merge.range, columns, visibleColumns) : 1;
                    return (
                      <td
                        key={column}
                        rowSpan={rowSpan}
                        colSpan={colSpan}
                        data-merge={merge ? 'merged' : undefined}
                        className={`sheet-cell${selected ? ' selected' : ''}${isActive ? ' active' : ''}${columnIndex < frozenColumns ? ' frozen' : ''} type-${kind}${merge ? ' merged' : ''}`}
                        style={{
                          height,
                          ...(columnIndex < frozenColumns ? { left: frozenLefts[columnIndex] } : {}),
                          ...(cellStyle || {}),
                        }}
                        role="gridcell"
                        aria-selected={selected}
                        aria-colspan={colSpan > 1 ? colSpan : undefined}
                        aria-rowspan={rowSpan > 1 ? rowSpan : undefined}
                        onMouseDown={(event) => {
                          if (event.button !== 0) return;
                          event.preventDefault();
                          scrollRef.current?.focus();
                          draggingRef.current = true;
                          selectCell(drawRow, drawColumnIndex, event.shiftKey);
                        }}
                        onMouseEnter={() => {
                          if (draggingRef.current) selectCell(drawRow, drawColumnIndex, true);
                        }}
                        onDoubleClick={() => startEditing(drawRow, drawColumnIndex)}
                      >
                        {isEditing ? (
                          <input
                            ref={inputRef}
                            className="sheet-cell-input"
                            value={editing.value}
                            aria-label={`Edit ${columnLabel(columnIndex)}${row.rowIndex + 1}`}
                            onChange={(event) => setEditing((current) => ({ ...current, value: event.target.value }))}
                            onBlur={() => commitEditing()}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); commitEditing({ row: 1, column: 0 }); }
                              else if (event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); commitEditing({ row: 0, column: event.shiftKey ? -1 : 1 }); }
                              else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setEditing(null); }
                            }}
                          />
                        ) : (
                          <span
                            className={`sheet-cell-value${cellFormula ? ' sheet-cell-formula' : ''}`}
                            title={cellFormula || displayValue(value)}
                          >{displayed}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {bottomSpacer > 0 && <tr className="sheet-spacer" style={{ height: bottomSpacer }} aria-hidden="true"><td colSpan={visibleColumns.length + 1} /></tr>}
            {displayRows.length === 0 && (
              <tr>
                <td className="sheet-empty" colSpan={visibleColumns.length + 1}>
                  {loading ? 'Loading worksheet…' : 'No rows are available in this worksheet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
});

export default SpreadsheetGrid;

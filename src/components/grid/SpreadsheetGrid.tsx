/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { AgGridReact } from 'ag-grid-react';
import {
  AllCommunityModule,
  ModuleRegistry,
  themeQuartz,
  colorSchemeDarkBlue,
  colorSchemeLightWarm,
  type ColDef,
  type GridApi,
  type CellValueChangedEvent,
  type CellMouseDownEvent,
  type CellMouseOverEvent,
  type CellKeyDownEvent,
  type CellContextMenuEvent,
  type ICellRendererParams,
  type RowSelectionOptions,
  type SelectionChangedEvent,
  type CellClassParams,
} from 'ag-grid-community';
import { Copy, ClipboardPaste, ArrowDownToLine, Eraser, Plus, Trash2, Edit3 } from 'lucide-react';

ModuleRegistry.registerModules([AllCommunityModule]);

export interface SpreadsheetSelectOption {
  value: string;
  label: string;
}

export interface SpreadsheetColumn {
  key: string;
  label: string;
  width?: number;
  minWidth?: number;
  flex?: number;
  sortable?: boolean;
  editable?: boolean;
  pinned?: 'left' | 'right';
  align?: 'left' | 'center' | 'right';
  inputType: 'text' | 'number' | 'boolean' | 'select' | 'readonly' | 'password_reset';
  placeholder?: string;
  getOptions?: () => SpreadsheetSelectOption[];
  formatDisplay?: (row: Record<string, unknown>) => string;
  customRenderer?: (params: ICellRendererParams<Record<string, unknown>>) => React.ReactNode;
}

interface CellRange {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

export interface SpreadsheetGridProps {
  rows: Record<string, unknown>[];
  columns: SpreadsheetColumn[];
  isAdmin: boolean;
  dirtyCells?: Set<string>;
  newRowIds?: Set<string>;
  cellErrors?: Record<string, string>;
  selectedIds?: Set<string>;
  onSelectionChange?: (ids: Set<string>) => void;
  onCellCommit: (rowId: string, colKey: string, value: unknown) => void;
  onBatchCellUpdates?: (updates: { rowId: string; colKey: string; value: unknown }[]) => void;
  onPromoteBottomNewRow?: (colKey: string, value: unknown) => void;
  onInsertRowRelative?: (rowId: string, position: 'above' | 'below') => void;
  onDeleteRows?: (rowIds: string[]) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  enableBottomNewRow?: boolean;
  bottomNewRowTemplate?: Record<string, unknown>;
  quickFilterText?: string;
  heightPx?: number;
  domLayout?: 'normal' | 'autoHeight';
  allowInsertRow?: boolean;
  allowDeleteRow?: boolean;
  allowRowSelection?: boolean;
  onNotice?: (type: 'success' | 'error', text: string) => void;
}

export const SpreadsheetGrid: React.FC<SpreadsheetGridProps> = ({
  rows,
  columns,
  isAdmin,
  dirtyCells,
  newRowIds,
  cellErrors = {},
  selectedIds,
  onSelectionChange,
  onCellCommit,
  onBatchCellUpdates,
  onPromoteBottomNewRow,
  onInsertRowRelative,
  onDeleteRows,
  onUndo,
  onRedo,
  enableBottomNewRow = false,
  bottomNewRowTemplate,
  quickFilterText = '',
  heightPx = 540,
  domLayout = 'normal',
  allowInsertRow = true,
  allowDeleteRow = true,
  allowRowSelection = true,
  onNotice,
}) => {
  const gridApiRef = useRef<GridApi<Record<string, unknown>> | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const clipboardFallbackRef = useRef<string>('');

  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const obs = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  // Track active rectangular selection in data column coordinates
  const [range, setRange] = useState<CellRange | null>(null);
  const rangeRef = useRef<CellRange | null>(null);
  const isDraggingRangeRef = useRef(false);
  const isDraggingFillRef = useRef(false);
  const [fillTargetEndRow, setFillTargetEndRow] = useState<number | null>(null);
  const fillTargetEndRowRef = useRef<number | null>(null);
  const isSyncingSelectionRef = useRef(false);
  const hasMountedRefreshRef = useRef(false);
  const prevNewRowIdsRef = useRef<Set<string> | undefined>(newRowIds);

  // Refs for volatile props so AG Grid columnDefs & callbacks never churn on focus/edit/render
  const dirtyCellsRef = useRef(dirtyCells);
  dirtyCellsRef.current = dirtyCells;
  const newRowIdsRef = useRef(newRowIds);
  newRowIdsRef.current = newRowIds;
  const cellErrorsRef = useRef(cellErrors);
  cellErrorsRef.current = cellErrors;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  const onCellCommitRef = useRef(onCellCommit);
  onCellCommitRef.current = onCellCommit;
  const onBatchCellUpdatesRef = useRef(onBatchCellUpdates);
  onBatchCellUpdatesRef.current = onBatchCellUpdates;
  const onPromoteBottomNewRowRef = useRef(onPromoteBottomNewRow);
  onPromoteBottomNewRowRef.current = onPromoteBottomNewRow;
  const onInsertRowRelativeRef = useRef(onInsertRowRelative);
  onInsertRowRelativeRef.current = onInsertRowRelative;
  const onDeleteRowsRef = useRef(onDeleteRows);
  onDeleteRowsRef.current = onDeleteRows;
  const onUndoRef = useRef(onUndo);
  onUndoRef.current = onUndo;
  const onRedoRef = useRef(onRedo);
  onRedoRef.current = onRedo;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;

  // Right-click context menu
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    rowIndex: number;
    rowId: string;
    colKey: string;
    isBottomDraft: boolean;
  } | null>(null);

  const orderedDataCols = useMemo(
    () => columns.filter((c) => c.inputType !== 'password_reset'),
    [columns]
  );
  const orderedDataColsRef = useRef(orderedDataCols);
  orderedDataColsRef.current = orderedDataCols;

  const updateRangeState = useCallback((next: CellRange | null) => {
    rangeRef.current = next;
    setRange(next);
  }, []);

  const normalizedRange = useMemo(() => {
    if (!range) return null;
    return {
      minRow: Math.min(range.startRow, range.endRow),
      maxRow: Math.max(range.startRow, range.endRow),
      minCol: Math.min(range.startCol, range.endCol),
      maxCol: Math.max(range.startCol, range.endCol),
    };
  }, [range]);
  const normalizedRangeRef = useRef(normalizedRange);
  normalizedRangeRef.current = normalizedRange;

  const applyBatchUpdates = useCallback(
    (updates: { rowId: string; colKey: string; value: unknown }[]) => {
      if (updates.length === 0) return;
      if (onBatchCellUpdatesRef.current) {
        onBatchCellUpdatesRef.current(updates);
      } else {
        updates.forEach((u) => onCellCommitRef.current(u.rowId, u.colKey, u.value));
      }
    },
    []
  );

  const getDisplayedRowByIndex = useCallback(
    (rowIdx: number): Record<string, unknown> | null => {
      const api = gridApiRef.current;
      if (api) {
        return api.getDisplayedRowAtIndex(rowIdx)?.data || null;
      }
      return rows[rowIdx] || null;
    },
    [rows]
  );

  const getDisplayedRowCount = useCallback((): number => {
    const api = gridApiRef.current;
    return api ? api.getDisplayedRowCount() : rows.length;
  }, [rows.length]);

  const copySelectionToClipboard = useCallback(async () => {
    const r = rangeRef.current;
    if (!r) return;
    const minRow = Math.min(r.startRow, r.endRow);
    const maxRow = Math.max(r.startRow, r.endRow);
    const minCol = Math.min(r.startCol, r.endCol);
    const maxCol = Math.max(r.startCol, r.endCol);

    const lines: string[] = [];
    for (let ri = minRow; ri <= maxRow; ri++) {
      const rowData = getDisplayedRowByIndex(ri);
      if (!rowData) continue;
      const cells: string[] = [];
      for (let ci = minCol; ci <= maxCol; ci++) {
        const col = orderedDataCols[ci];
        if (!col) continue;
        const val = col.formatDisplay ? col.formatDisplay(rowData) : rowData[col.key];
        cells.push(val === null || val === undefined ? '' : String(val));
      }
      lines.push(cells.join('\t'));
    }

    const tsv = lines.join('\n');
    clipboardFallbackRef.current = tsv;
    try {
      await navigator.clipboard.writeText(tsv);
      onNoticeRef.current?.('success', `Copied ${maxRow - minRow + 1} row(s) × ${maxCol - minCol + 1} column(s).`);
    } catch {
      onNoticeRef.current?.('success', 'Copied to spreadsheet clipboard buffer.');
    }
  }, [getDisplayedRowByIndex, orderedDataCols]);

  const pasteTsvAtSelection = useCallback(
    (rawText: string) => {
      if (!isAdmin) return;
      const cleaned = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n$/, '');
      if (!cleaned) return;
      const matrix = cleaned.split('\n').map((line) => line.split('\t'));

      const r = rangeRef.current || { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
      const minRow = Math.min(r.startRow, r.endRow);
      const maxRow = Math.max(r.startRow, r.endRow);
      const minCol = Math.min(r.startCol, r.endCol);
      const maxCol = Math.max(r.startCol, r.endCol);

      const totalRows = getDisplayedRowCount();
      const updates: { rowId: string; colKey: string; value: unknown }[] = [];

      // Excel-style: 1x1 pasted into multi-cell selection fills the whole selection
      if (matrix.length === 1 && matrix[0].length === 1 && (maxRow > minRow || maxCol > minCol)) {
        const singleVal = matrix[0][0];
        for (let ri = minRow; ri <= maxRow && ri < totalRows; ri++) {
          const rowData = getDisplayedRowByIndex(ri);
          if (!rowData) continue;
          const rowId = String(rowData.id);
          for (let ci = minCol; ci <= maxCol && ci < orderedDataCols.length; ci++) {
            const col = orderedDataCols[ci];
            if (!col.editable) continue;
            const parsed =
              col.inputType === 'boolean'
                ? singleVal.toLowerCase() === 'true' || singleVal === '1' || singleVal.toLowerCase() === 'yes'
                : col.inputType === 'number'
                ? Number(singleVal)
                : singleVal;
            updates.push({ rowId, colKey: col.key, value: parsed });
          }
        }
      } else {
        for (let mr = 0; mr < matrix.length; mr++) {
          const ri = minRow + mr;
          if (ri >= totalRows) break;
          const rowData = getDisplayedRowByIndex(ri);
          if (!rowData) continue;
          const rowId = String(rowData.id);
          for (let mc = 0; mc < matrix[mr].length; mc++) {
            const ci = minCol + mc;
            if (ci >= orderedDataCols.length) break;
            const col = orderedDataCols[ci];
            if (!col.editable) continue;
            const rawVal = matrix[mr][mc];
            const parsed =
              col.inputType === 'boolean'
                ? rawVal.toLowerCase() === 'true' || rawVal === '1' || rawVal.toLowerCase() === 'yes'
                : col.inputType === 'number'
                ? Number(rawVal)
                : rawVal;
            updates.push({ rowId, colKey: col.key, value: parsed });
          }
        }
      }

      if (updates.length > 0) {
        applyBatchUpdates(updates);
        updateRangeState({
          startRow: minRow,
          startCol: minCol,
          endRow: Math.min(totalRows - 1, Math.max(maxRow, minRow + matrix.length - 1)),
          endCol: Math.min(
            orderedDataCols.length - 1,
            Math.max(maxCol, minCol + (matrix[0]?.length || 1) - 1)
          ),
        });
        onNoticeRef.current?.('success', `Pasted ${updates.length} cell value(s).`);
      }
    },
    [applyBatchUpdates, getDisplayedRowByIndex, getDisplayedRowCount, isAdmin, orderedDataCols, updateRangeState]
  );

  const fillDownSelection = useCallback(() => {
    if (!isAdmin) return;
    const r = rangeRef.current;
    if (!r) return;
    const minRow = Math.min(r.startRow, r.endRow);
    const maxRow = Math.max(r.startRow, r.endRow);
    const minCol = Math.min(r.startCol, r.endCol);
    const maxCol = Math.max(r.startCol, r.endCol);

    const updates: { rowId: string; colKey: string; value: unknown }[] = [];

    if (minRow === maxRow) {
      // Single row selected: copy from row above (standard Excel Ctrl+D)
      if (minRow === 0) return;
      const sourceRow = getDisplayedRowByIndex(minRow - 1);
      const targetRow = getDisplayedRowByIndex(minRow);
      if (!sourceRow || !targetRow) return;
      for (let ci = minCol; ci <= maxCol; ci++) {
        const col = orderedDataCols[ci];
        if (!col || !col.editable) continue;
        updates.push({ rowId: String(targetRow.id), colKey: col.key, value: sourceRow[col.key] });
      }
    } else {
      const topRow = getDisplayedRowByIndex(minRow);
      if (!topRow) return;
      for (let ri = minRow + 1; ri <= maxRow; ri++) {
        const targetRow = getDisplayedRowByIndex(ri);
        if (!targetRow) continue;
        for (let ci = minCol; ci <= maxCol; ci++) {
          const col = orderedDataCols[ci];
          if (!col || !col.editable) continue;
          updates.push({ rowId: String(targetRow.id), colKey: col.key, value: topRow[col.key] });
        }
      }
    }

    if (updates.length > 0) {
      applyBatchUpdates(updates);
      onNoticeRef.current?.('success', `Filled down ${updates.length} cell(s).`);
    }
  }, [applyBatchUpdates, getDisplayedRowByIndex, isAdmin, orderedDataCols]);

  const clearSelectedCells = useCallback(() => {
    if (!isAdmin) return;
    const r = rangeRef.current;
    if (!r) return;
    const minRow = Math.min(r.startRow, r.endRow);
    const maxRow = Math.max(r.startRow, r.endRow);
    const minCol = Math.min(r.startCol, r.endCol);
    const maxCol = Math.max(r.startCol, r.endCol);

    const updates: { rowId: string; colKey: string; value: unknown }[] = [];
    for (let ri = minRow; ri <= maxRow; ri++) {
      const rowData = getDisplayedRowByIndex(ri);
      if (!rowData) continue;
      for (let ci = minCol; ci <= maxCol; ci++) {
        const col = orderedDataCols[ci];
        if (!col || !col.editable) continue;
        const emptyVal = col.inputType === 'boolean' ? false : '';
        updates.push({ rowId: String(rowData.id), colKey: col.key, value: emptyVal });
      }
    }
    if (updates.length > 0) {
      applyBatchUpdates(updates);
    }
  }, [applyBatchUpdates, getDisplayedRowByIndex, isAdmin, orderedDataCols]);

  // Global mouseup terminates drag-selection OR fill-drag
  useEffect(() => {
    const handleMouseUp = () => {
      if (isDraggingFillRef.current) {
        isDraggingFillRef.current = false;
        const targetEnd = fillTargetEndRowRef.current;
        const curRange = rangeRef.current;
        if (targetEnd !== null && curRange && targetEnd > Math.max(curRange.startRow, curRange.endRow)) {
          const minCol = Math.min(curRange.startCol, curRange.endCol);
          const maxCol = Math.max(curRange.startCol, curRange.endCol);
          const minRow = Math.min(curRange.startRow, curRange.endRow);
          const sourceRow = getDisplayedRowByIndex(Math.max(curRange.startRow, curRange.endRow));
          if (sourceRow) {
            const updates: { rowId: string; colKey: string; value: unknown }[] = [];
            for (let ri = Math.max(curRange.startRow, curRange.endRow) + 1; ri <= targetEnd; ri++) {
              const destRow = getDisplayedRowByIndex(ri);
              if (!destRow) continue;
              for (let ci = minCol; ci <= maxCol; ci++) {
                const col = orderedDataCols[ci];
                if (col?.editable) {
                  updates.push({ rowId: String(destRow.id), colKey: col.key, value: sourceRow[col.key] });
                }
              }
            }
            if (updates.length > 0) {
              applyBatchUpdates(updates);
              updateRangeState({ startRow: minRow, startCol: minCol, endRow: targetEnd, endCol: maxCol });
            }
          }
        }
        fillTargetEndRowRef.current = null;
        setFillTargetEndRow(null);
      }
      isDraggingRangeRef.current = false;
    };

    const handleGlobalClick = () => {
      setContextMenu(null);
    };

    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('click', handleGlobalClick);
    return () => {
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('click', handleGlobalClick);
    };
  }, [applyBatchUpdates, getDisplayedRowByIndex, orderedDataCols, updateRangeState]);

  // Trigger AG Grid cell style refresh whenever selection, dirty cells, errors, or fill preview change
  useEffect(() => {
    if (!hasMountedRefreshRef.current) {
      hasMountedRefreshRef.current = true;
      prevNewRowIdsRef.current = newRowIds;
      return;
    }
    const api = gridApiRef.current;
    if (api) {
      if (api.getEditingCells().length === 0) {
        api.refreshCells({ force: true });
      }
      if (prevNewRowIdsRef.current !== newRowIds) {
        prevNewRowIdsRef.current = newRowIds;
        api.redrawRows();
      }
    }
  }, [range, fillTargetEndRow, dirtyCells, cellErrors, newRowIds]);

  // Sync external row selection checkboxes without triggering cascading selectionChanged loops
  useEffect(() => {
    const api = gridApiRef.current;
    if (!api || !selectedIds) return;
    isSyncingSelectionRef.current = true;
    try {
      api.forEachNode((node) => {
        const id = String(node.data?.id ?? '');
        const shouldBeSelected = selectedIds.has(id);
        if (Boolean(node.isSelected()) !== shouldBeSelected) {
          node.setSelected(shouldBeSelected, false);
        }
      });
    } finally {
      isSyncingSelectionRef.current = false;
    }
  }, [selectedIds, rows]);

  const hasDeleteAction = Boolean(onDeleteRows);

  const colDefs = useMemo<ColDef<Record<string, unknown>>[]>(() => {
    const defs: ColDef<Record<string, unknown>>[] = columns.map((col) => {
      const dataColIdx = orderedDataCols.findIndex((dc) => dc.key === col.key);
      const isBoolean = col.inputType === 'boolean';
      const isSelect = col.inputType === 'select' && col.getOptions;

      const def: ColDef<Record<string, unknown>> = {
        colId: col.key,
        field: col.key,
        headerName: col.label,
        width: col.width || 130,
        minWidth: col.minWidth ?? 54,
        flex: col.flex ?? (col.width ? Math.max(0.5, Number((col.width / 115).toFixed(2))) : 1),
        wrapHeaderText: true,
        autoHeaderHeight: true,
        sortable: col.sortable !== false,
        filter: col.inputType === 'password_reset' ? false : true,
        resizable: true,
        pinned: col.pinned,
        editable: (params) => {
          if (!isAdmin) return false;
          if (col.inputType === 'password_reset' || col.inputType === 'readonly') return false;
          if (params.node?.rowPinned === 'bottom') {
            return col.editable !== false;
          }
          return Boolean(col.editable);
        },
        ...(isSelect
          ? {
              valueGetter: (params) => {
                if (!params.data) return '';
                const raw = params.data[col.key];
                return raw === null || raw === undefined ? '' : String(raw);
              },
            }
          : {}),
        valueFormatter: (params) => {
          if (params.node?.rowPinned === 'bottom' && (params.value === undefined || params.value === '')) {
            return col.placeholder || '';
          }
          if (isSelect) {
            const liveOptions = col.getOptions ? col.getOptions() : [];
            const valStr = params.value === null || params.value === undefined ? '' : String(params.value);
            const matched = liveOptions.find((o) => o.value === valStr);
            if (!params.data) {
              return matched ? matched.label : valStr;
            }
            if (col.formatDisplay) return col.formatDisplay(params.data);
            return matched ? matched.label : valStr;
          }
          if (!params.data) {
            return params.value === null || params.value === undefined ? '' : String(params.value);
          }
          if (col.formatDisplay) return col.formatDisplay(params.data);
          return params.value === null || params.value === undefined ? '' : String(params.value);
        },
        tooltipValueGetter: (params) => {
          if (!params.data || params.node?.rowPinned === 'bottom') return undefined;
          const id = String(params.data.id || '');
          const err = cellErrorsRef.current[`${id}:${col.key}`];
          return err ? `Validation Error: ${err}` : undefined;
        },
        cellClass: (params: CellClassParams<Record<string, unknown>>) => {
          if (params.node?.rowPinned === 'bottom') {
            return 'sg-row-bottom-draft text-xs';
          }
          const classes: string[] = ['relative', 'text-xs'];
          if (col.align === 'center') classes.push('text-center');
          else if (col.align === 'right') classes.push('text-right');
          if (col.inputType === 'number' || col.key.toLowerCase().includes('cgpa') || col.key.toLowerCase().includes('sgpa') || col.key.toLowerCase().includes('reg')) {
            classes.push('tabular-nums');
          }

          const rowId = String(params.data?.id || '');
          const errKey = `${rowId}:${col.key}`;
          if (cellErrorsRef.current[errKey]) {
            classes.push('sg-cell-error');
          } else if (dirtyCellsRef.current?.has(errKey)) {
            classes.push('sg-cell-dirty');
          }

          const activeRange = normalizedRangeRef.current;
          const activeFillEnd = fillTargetEndRowRef.current;
          const rIdx = params.node?.rowIndex;
          if (
            activeRange &&
            rIdx !== null &&
            rIdx !== undefined &&
            dataColIdx >= 0 &&
            rIdx >= activeRange.minRow &&
            rIdx <= activeRange.maxRow &&
            dataColIdx >= activeRange.minCol &&
            dataColIdx <= activeRange.maxCol
          ) {
            classes.push('sg-cell-in-range');
            if (rIdx === activeRange.minRow) classes.push('sg-range-top');
            if (rIdx === activeRange.maxRow) classes.push('sg-range-bottom');
            if (dataColIdx === activeRange.minCol) classes.push('sg-range-left');
            if (dataColIdx === activeRange.maxCol) classes.push('sg-range-right');
          }

          if (
            activeRange &&
            activeFillEnd !== null &&
            rIdx !== null &&
            rIdx !== undefined &&
            dataColIdx >= activeRange.minCol &&
            dataColIdx <= activeRange.maxCol &&
            rIdx > activeRange.maxRow &&
            rIdx <= activeFillEnd
          ) {
            classes.push('sg-cell-fill-preview');
          }

          return classes;
        },
        cellRenderer: (params: ICellRendererParams<Record<string, unknown>>) => {
          if (col.customRenderer) {
            return col.customRenderer(params);
          }

          if (params.node?.rowPinned === 'bottom') {
            const val = params.value;
            const isEmpty = val === undefined || val === null || val === '';
            return (
              <span className={isEmpty ? 'text-slate-400 italic text-[11px]' : 'font-medium text-slate-800 dark:text-slate-100'}>
                {isEmpty ? (col.editable ? `+ ${col.placeholder || col.label}` : '') : String(params.valueFormatted ?? val)}
              </span>
            );
          }

          const rowId = String(params.data?.id || '');
          const err = cellErrorsRef.current[`${rowId}:${col.key}`];
          const activeRange = normalizedRangeRef.current;
          const rIdx = params.node?.rowIndex;
          const isBottomRightOfRange =
            isAdmin &&
            activeRange &&
            rIdx === activeRange.maxRow &&
            dataColIdx === activeRange.maxCol;

          const displayContent = isBoolean ? (
            <span className="font-mono text-[11px]">{params.value ? 'Yes' : 'No'}</span>
          ) : (
            <span className="truncate block">
              {params.valueFormatted !== undefined && params.valueFormatted !== null
                ? params.valueFormatted
                : String(params.value ?? '')}
            </span>
          );

          return (
            <div className="relative w-full h-full flex items-center justify-between gap-1">
              <div className="min-w-0 flex-1 truncate">{displayContent}</div>
              {err && (
                <span
                  title={err}
                  className="shrink-0 w-3.5 h-3.5 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center"
                >
                  !
                </span>
              )}
              {isBottomRightOfRange && activeRange && (
                <div
                  title="Drag down to fill"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    isDraggingFillRef.current = true;
                    isDraggingRangeRef.current = false;
                    fillTargetEndRowRef.current = activeRange.maxRow;
                    setFillTargetEndRow(activeRange.maxRow);
                  }}
                  className="sg-fill-handle"
                />
              )}
            </div>
          );
        },
      };

      if (isSelect) {
        def.cellEditor = 'agSelectCellEditor';
        def.cellEditorParams = () => ({
          values: (col.getOptions ? col.getOptions() : []).map((o) => o.value),
        });
      } else if (isBoolean) {
        def.cellEditor = 'agCheckboxCellEditor';
      } else if (col.inputType === 'number') {
        def.cellEditor = 'agNumberCellEditor';
      } else {
        def.cellEditor = 'agTextCellEditor';
      }

      return def;
    });

    if (isAdmin && allowDeleteRow && hasDeleteAction) {
      defs.push({
        colId: '__actions',
        headerName: '',
        width: 40,
        minWidth: 40,
        maxWidth: 40,
        sortable: false,
        filter: false,
        resizable: false,
        editable: false,
        pinned: 'right',
        cellRenderer: (params: ICellRendererParams<Record<string, unknown>>) => {
          if (params.node?.rowPinned === 'bottom' || !params.data) return null;
          const rowId = String(params.data.id || '');
          return (
            <button
              type="button"
              title="Delete row"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteRowsRef.current?.([rowId]);
              }}
              className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          );
        },
      });
    }

    return defs;
  }, [allowDeleteRow, columns, hasDeleteAction, isAdmin, orderedDataCols]);

  const rowSelection = useMemo<RowSelectionOptions<Record<string, unknown>> | undefined>(() => {
    if (!allowRowSelection) return undefined;
    return {
      mode: 'multiRow',
      checkboxes: true,
      headerCheckbox: true,
      enableClickSelection: false,
    };
  }, [allowRowSelection]);

  const selectionColumnDef = useMemo(
    () => ({
      width: 36,
      minWidth: 36,
      maxWidth: 36,
      pinned: 'left' as const,
      resizable: false,
    }),
    []
  );

  const agTheme = useMemo(
    () =>
      themeQuartz
        .withPart(isDark ? colorSchemeDarkBlue : colorSchemeLightWarm)
        .withParams({
          fontSize: 12,
          headerHeight: 34,
          rowHeight: 34,
          cellHorizontalPadding: 7,
          borderRadius: 0,
        }),
    [isDark]
  );

  const pinnedBottomRows = useMemo(() => {
    if (!enableBottomNewRow || !isAdmin) return undefined;
    return [
      {
        id: '__bottom_new__',
        ...(bottomNewRowTemplate || {}),
      },
    ];
  }, [bottomNewRowTemplate, enableBottomNewRow, isAdmin]);

  const copySelectionRef = useRef(copySelectionToClipboard);
  copySelectionRef.current = copySelectionToClipboard;
  const fillDownRef = useRef(fillDownSelection);
  fillDownRef.current = fillDownSelection;
  const clearSelectedRef = useRef(clearSelectedCells);
  clearSelectedRef.current = clearSelectedCells;

  const getRowId = useCallback((params: { data: Record<string, unknown> }) => String(params.data.id), []);

  const getRowClass = useCallback((params: { node: { rowPinned?: string | null }; data?: Record<string, unknown> }) => {
    if (params.node.rowPinned === 'bottom') return 'sg-row-bottom-draft';
    const id = String(params.data?.id || '');
    if (newRowIdsRef.current?.has(id)) return 'sg-row-new';
    return undefined;
  }, []);

  const handleGridReady = useCallback((params: { api: GridApi<Record<string, unknown>> }) => {
    gridApiRef.current = params.api;
  }, []);

  const handleCellValueChanged = useCallback(
    (e: CellValueChangedEvent<Record<string, unknown>>) => {
      if (!isAdmin || !e.data) return;
      const colKey = e.colDef.colId || e.colDef.field || '';
      if (!colKey || colKey === '__actions') return;

      if (e.node.rowPinned === 'bottom') {
        if (e.newValue !== undefined && e.newValue !== null && String(e.newValue).trim() !== '') {
          onPromoteBottomNewRowRef.current?.(colKey, e.newValue);
        }
        return;
      }

      if (e.newValue === e.oldValue) return;
      onCellCommitRef.current(String(e.data.id), colKey, e.newValue);
    },
    [isAdmin]
  );

  const handleCellMouseDown = useCallback(
    (e: CellMouseDownEvent<Record<string, unknown>>) => {
      setContextMenu(null);
      if (e.node?.rowPinned === 'bottom') return;
      const colKey = e.colDef.colId || e.colDef.field || '';
      const colIdx = orderedDataColsRef.current.findIndex((c) => c.key === colKey);
      const rowIdx = e.rowIndex;
      if (colIdx < 0 || rowIdx === null || rowIdx === undefined) return;

      const mouseEvent = e.event as MouseEvent | undefined;
      const activeRange = normalizedRangeRef.current;
      if (mouseEvent?.button === 2) {
        if (
          activeRange &&
          rowIdx >= activeRange.minRow &&
          rowIdx <= activeRange.maxRow &&
          colIdx >= activeRange.minCol &&
          colIdx <= activeRange.maxCol
        ) {
          return;
        }
      }

      if (mouseEvent?.shiftKey && rangeRef.current) {
        updateRangeState({
          ...rangeRef.current,
          endRow: rowIdx,
          endCol: colIdx,
        });
      } else {
        isDraggingRangeRef.current = true;
        updateRangeState({
          startRow: rowIdx,
          startCol: colIdx,
          endRow: rowIdx,
          endCol: colIdx,
        });
      }
    },
    [updateRangeState]
  );

  const handleCellMouseOver = useCallback(
    (e: CellMouseOverEvent<Record<string, unknown>>) => {
      if (e.node?.rowPinned === 'bottom') return;
      const rowIdx = e.rowIndex;
      if (rowIdx === null || rowIdx === undefined) return;

      if (isDraggingFillRef.current) {
        if (fillTargetEndRowRef.current !== rowIdx) {
          fillTargetEndRowRef.current = rowIdx;
          setFillTargetEndRow(rowIdx);
        }
        return;
      }

      if (!isDraggingRangeRef.current || !rangeRef.current) return;
      const colKey = e.colDef.colId || e.colDef.field || '';
      const colIdx = orderedDataColsRef.current.findIndex((c) => c.key === colKey);
      if (colIdx < 0) return;

      if (rangeRef.current.endRow !== rowIdx || rangeRef.current.endCol !== colIdx) {
        if (rowIdx !== rangeRef.current.startRow || colIdx !== rangeRef.current.startCol) {
          gridApiRef.current?.stopEditing(true);
        }
        updateRangeState({
          ...rangeRef.current,
          endRow: rowIdx,
          endCol: colIdx,
        });
      }
    },
    [updateRangeState]
  );

  const handleCellKeyDown = useCallback(
    (e: CellKeyDownEvent<Record<string, unknown>>) => {
      const keyEvent = e.event as KeyboardEvent | undefined;
      if (!keyEvent) return;

      const api = gridApiRef.current;
      const editingCount = api ? api.getEditingCells().length : 0;
      const targetTag = (keyEvent.target as HTMLElement | null)?.tagName;
      const insideInput = targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';

      const colKey = e.colDef.colId || e.colDef.field || '';
      const dataCols = orderedDataColsRef.current;
      const colIdx = dataCols.findIndex((c) => c.key === colKey);
      const rowIdx = e.rowIndex;

      if (
        !editingCount &&
        !insideInput &&
        rowIdx !== null &&
        rowIdx !== undefined &&
        colIdx >= 0 &&
        e.node?.rowPinned !== 'bottom'
      ) {
        if (keyEvent.key === 'F2' && isAdmin) {
          keyEvent.preventDefault();
          api?.startEditingCell({ rowIndex: rowIdx, colKey });
          return;
        }

        if ((keyEvent.ctrlKey || keyEvent.metaKey) && keyEvent.key.toLowerCase() === 'c') {
          keyEvent.preventDefault();
          void copySelectionRef.current();
          return;
        }

        if ((keyEvent.ctrlKey || keyEvent.metaKey) && keyEvent.key.toLowerCase() === 'd') {
          keyEvent.preventDefault();
          fillDownRef.current();
          return;
        }

        if ((keyEvent.ctrlKey || keyEvent.metaKey) && keyEvent.key.toLowerCase() === 'z') {
          keyEvent.preventDefault();
          if (keyEvent.shiftKey) onRedoRef.current?.();
          else onUndoRef.current?.();
          return;
        }

        if ((keyEvent.ctrlKey || keyEvent.metaKey) && keyEvent.key.toLowerCase() === 'y') {
          keyEvent.preventDefault();
          onRedoRef.current?.();
          return;
        }

        if (keyEvent.key === 'Delete' || keyEvent.key === 'Backspace') {
          keyEvent.preventDefault();
          clearSelectedRef.current();
          return;
        }

        if (
          isAdmin &&
          keyEvent.key.length === 1 &&
          !keyEvent.ctrlKey &&
          !keyEvent.metaKey &&
          !keyEvent.altKey
        ) {
          const colMeta = dataCols[colIdx];
          if (colMeta?.editable && colMeta.inputType !== 'boolean' && colMeta.inputType !== 'select') {
            api?.startEditingCell({
              rowIndex: rowIdx,
              colKey,
              key: keyEvent.key,
            });
          }
        }
      }
    },
    [isAdmin]
  );

  const handleCellFocused = useCallback(() => {
    const api = gridApiRef.current;
    if (!api || isDraggingRangeRef.current) return;
    const focused = api.getFocusedCell();
    if (!focused || focused.rowPinned === 'bottom') return;
    const colKey = focused.column.getColId();
    const colIdx = orderedDataColsRef.current.findIndex((c) => c.key === colKey);
    if (colIdx < 0) return;

    const cur = rangeRef.current;
    if (
      cur &&
      cur.startRow === focused.rowIndex &&
      cur.endRow === focused.rowIndex &&
      cur.startCol === colIdx &&
      cur.endCol === colIdx
    ) {
      return;
    }

    if (!cur || (cur.startRow === cur.endRow && cur.startCol === cur.endCol)) {
      updateRangeState({
        startRow: focused.rowIndex,
        startCol: colIdx,
        endRow: focused.rowIndex,
        endCol: colIdx,
      });
    }
  }, [updateRangeState]);

  const handleCellContextMenu = useCallback((e: CellContextMenuEvent<Record<string, unknown>>) => {
    const mouseEv = e.event as MouseEvent | undefined;
    if (!mouseEv || !e.data) return;
    mouseEv.preventDefault();
    mouseEv.stopPropagation();

    const colKey = e.colDef.colId || e.colDef.field || '';
    setContextMenu({
      x: mouseEv.clientX,
      y: mouseEv.clientY,
      rowIndex: e.rowIndex ?? 0,
      rowId: String(e.data.id || ''),
      colKey,
      isBottomDraft: e.node?.rowPinned === 'bottom',
    });
  }, []);

  const handleSelectionChanged = useCallback((e: SelectionChangedEvent<Record<string, unknown>>) => {
    if (isSyncingSelectionRef.current) return;
    const cb = onSelectionChangeRef.current;
    if (!cb) return;
    const selectedNodes = e.api.getSelectedNodes();
    const next = new Set(
      selectedNodes
        .filter((n) => n.data?.id && n.rowPinned !== 'bottom')
        .map((n) => String(n.data!.id))
    );
    const prev = selectedIdsRef.current;
    if (prev && prev.size === next.size && Array.from(next).every((id) => prev.has(id))) {
      return;
    }
    cb(next);
  }, []);

  const handleWrapperPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const api = gridApiRef.current;
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    if (
      (api && api.getEditingCells().length > 0) ||
      targetTag === 'INPUT' ||
      targetTag === 'TEXTAREA' ||
      targetTag === 'SELECT'
    ) {
      return;
    }
    const text = e.clipboardData?.getData('text/plain');
    if (text) {
      e.preventDefault();
      pasteTsvAtSelection(text);
    }
  };

  const handleContextPaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      pasteTsvAtSelection(text || clipboardFallbackRef.current);
    } catch {
      if (clipboardFallbackRef.current) {
        pasteTsvAtSelection(clipboardFallbackRef.current);
      } else {
        onNoticeRef.current?.('error', 'Use Ctrl+V to paste directly from clipboard.');
      }
    }
  };

  return (
    <div
      ref={wrapperRef}
      onPaste={handleWrapperPaste}
      className="relative select-none border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-slate-900"
      style={domLayout === 'normal' ? { height: `${heightPx}px` } : undefined}
    >
      <AgGridReact<Record<string, unknown>>
        theme={agTheme}
        rowData={rows}
        columnDefs={colDefs}
        pinnedBottomRowData={pinnedBottomRows}
        getRowId={getRowId}
        rowSelection={rowSelection}
        selectionColumnDef={allowRowSelection ? selectionColumnDef : undefined}
        quickFilterText={quickFilterText}
        domLayout={domLayout}
        singleClickEdit={true}
        enterNavigatesVertically={true}
        enterNavigatesVerticallyAfterEdit={true}
        stopEditingWhenCellsLoseFocus={true}
        suppressClickEdit={!isAdmin}
        preventDefaultOnContextMenu={true}
        tooltipShowDelay={250}
        getRowClass={getRowClass}
        onGridReady={handleGridReady}
        onCellValueChanged={handleCellValueChanged}
        onCellMouseDown={handleCellMouseDown}
        onCellMouseOver={handleCellMouseOver}
        onCellKeyDown={handleCellKeyDown}
        onCellFocused={handleCellFocused}
        onCellContextMenu={handleCellContextMenu}
        onSelectionChanged={handleSelectionChanged}
      />

      {contextMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl py-1 text-xs text-slate-800 dark:text-slate-200"
        >
          {isAdmin && !contextMenu.isBottomDraft && (
            <button
              type="button"
              onClick={() => {
                gridApiRef.current?.startEditingCell({
                  rowIndex: contextMenu.rowIndex,
                  colKey: contextMenu.colKey,
                });
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Edit3 className="w-3.5 h-3.5 text-slate-500" />
                Edit Cell
              </span>
              <span className="text-[10px] text-slate-400">F2</span>
            </button>
          )}

          {!contextMenu.isBottomDraft && (
            <button
              type="button"
              onClick={() => {
                void copySelectionToClipboard();
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Copy className="w-3.5 h-3.5 text-slate-500" />
                Copy
              </span>
              <span className="text-[10px] text-slate-400">Ctrl+C</span>
            </button>
          )}

          {isAdmin && !contextMenu.isBottomDraft && (
            <>
              <button
                type="button"
                onClick={() => {
                  void handleContextPaste();
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ClipboardPaste className="w-3.5 h-3.5 text-slate-500" />
                  Paste
                </span>
                <span className="text-[10px] text-slate-400">Ctrl+V</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  fillDownSelection();
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ArrowDownToLine className="w-3.5 h-3.5 text-slate-500" />
                  Fill Down
                </span>
                <span className="text-[10px] text-slate-400">Ctrl+D</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  clearSelectedCells();
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Eraser className="w-3.5 h-3.5 text-slate-500" />
                  Clear Selected Cells
                </span>
                <span className="text-[10px] text-slate-400">Del</span>
              </button>

              {(allowInsertRow || allowDeleteRow) && (
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              )}

              {allowInsertRow && onInsertRowRelative && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onInsertRowRelative(contextMenu.rowId, 'above');
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-emerald-600" />
                    Insert Row Above
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onInsertRowRelative(contextMenu.rowId, 'below');
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-emerald-600" />
                    Insert Row Below
                  </button>
                </>
              )}

              {allowDeleteRow && onDeleteRows && (
                <button
                  type="button"
                  onClick={() => {
                    const targetIds =
                      selectedIds && selectedIds.size > 0 && selectedIds.has(contextMenu.rowId)
                        ? Array.from(selectedIds)
                        : [contextMenu.rowId];
                    onDeleteRows(targetIds);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {selectedIds && selectedIds.size > 1 && selectedIds.has(contextMenu.rowId)
                    ? `Delete ${selectedIds.size} Selected Rows`
                    : 'Delete Row'}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

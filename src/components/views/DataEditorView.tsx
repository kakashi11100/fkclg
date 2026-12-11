/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  dbService,
  AdminTableName,
  DependencySummary,
  BatchCommitOp,
  getAffectedTemplatesForTable,
} from '../../services/db';
import { exportTableToExcel } from '../../services/excelExporter';
import { groupStudentsByBranch } from '../../services/branchGrouping';
import { Student, UserRole, StudentStatus } from '../../types';
import { TABLE_CONFIGS, TABLE_ORDER } from './dataGridConfig';
import { SpreadsheetGrid, SpreadsheetColumn } from '../grid/SpreadsheetGrid';
import { validateTableCell } from '../grid/gridValidation';
import { StudentResultsSheetView } from './StudentResultsSheetView';
import { ClassResultsMatrixView } from './ClassResultsMatrixView';
import {
  Search,
  CheckCircle,
  Plus,
  Trash2,
  Download,
  Undo2,
  Redo2,
  Save,
  RotateCcw,
  X,
  AlertTriangle,
  KeyRound,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';

interface DataEditorViewProps {
  currentRole?: UserRole;
  onUnsavedChange?: (dirty: boolean) => void;
}

type GridSubView = 'tables' | 'student_results' | 'class_results';

export const DataEditorView: React.FC<DataEditorViewProps> = ({
  currentRole = 'admin',
  onUnsavedChange,
}) => {
  const isAdmin = currentRole === 'admin';
  const adminUser = {
    id: 'u_admin_1',
    name: 'Academic Cell Admin',
    role: currentRole,
  };

  const [subView, setSubView] = useState<GridSubView>('tables');
  const [selectedTable, setSelectedTable] = useState<AdminTableName>('students');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterBatch, setFilterBatch] = useState('');
  const [filterBranch, setFilterBranch] = useState('');
  const [filterSemester, setFilterSemester] = useState('');
  const [filterStatus, setFilterStatus] = useState<StudentStatus | 'all'>('active');

  // Branch-wise Student List state (ON by default)
  const [groupByBranch, setGroupByBranch] = useState<boolean>(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  // Pending edit staging state for Database Tables
  const [draftRows, setDraftRows] = useState<Record<string, unknown>[]>([]);
  const [dirtyCells, setDirtyCells] = useState<Set<string>>(new Set());
  const [newRowIds, setNewRowIds] = useState<Set<string>>(new Set());
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  interface StageSnapshot {
    draftRows: Record<string, unknown>[];
    dirtyCells: string[];
    newRowIds: string[];
  }
  const [stageUndo, setStageUndo] = useState<StageSnapshot[]>([]);
  const [stageRedo, setStageRedo] = useState<StageSnapshot[]>([]);

  // Child sub-view dirty tracking
  const [childDirty, setChildDirty] = useState(false);

  // Bulk Action Bar state
  const [bulkField, setBulkField] = useState<string>('');
  const [bulkValue, setBulkValue] = useState<string>('');

  // Feedback banner
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add Row modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newRowData, setNewRowData] = useState<Record<string, unknown>>({});
  const [addFieldErrors, setAddFieldErrors] = useState<Record<string, string>>({});

  // Delete confirmation modal state
  const [deleteConfirm, setDeleteConfirm] = useState<{
    ids: string[];
    label: string;
    dependencies: DependencySummary[];
    requiresCascade: boolean;
  } | null>(null);

  // Password reset modal state (users table)
  const [resettingUser, setResettingUser] = useState<{ id: string; username: string } | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);

  const config = TABLE_CONFIGS[selectedTable];
  const batches = useMemo(() => dbService.getBatches(), [refreshTick]);
  const branches = useMemo(() => dbService.getBranches(), [refreshTick]);

  const showNotice = useCallback((type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 4500);
  }, []);

  // Build normalized rows for selectedTable from dbService
  const buildBaseRowsForTable = useCallback((table: AdminTableName): Record<string, unknown>[] => {
    const allStudents = dbService.getStudents();
    const allTeachers = dbService.getTeachers();
    const studentMap = new Map(allStudents.map((s) => [s.id, s]));
    const teacherMap = new Map(allTeachers.map((t) => [t.id, t]));

    switch (table) {
      case 'result_attempts':
        return dbService.getAttempts().map((att) => {
          const st = studentMap.get(att.studentId);
          return {
            ...att,
            admissionNumber: st?.admissionNumber || '',
            studentName: st?.name || '',
            _batchName: st?.batchName || '',
            _branchCode: st?.branchCode || '',
          };
        });
      case 'students':
        return allStudents.map((s) => ({
          ...s,
          _batchName: s.batchName,
          _branchCode: s.branchCode,
        }));
      case 'teachers':
        return allTeachers.map((t) => ({
          ...t,
          _branchCode: t.departmentCode,
        }));
      case 'batches':
        return dbService.getBatches().map((b) => ({ ...b }));
      case 'branches':
        return dbService.getBranches().map((b) => ({
          ...b,
          divisions: Array.isArray(b.divisions) ? b.divisions.join(', ') : '',
        }));
      case 'subjects':
        return dbService.getSubjects().map((s) => {
          const primaryAlloc = dbService.getPrimaryAllocationForSubject(s.code, s.branchCode);
          const teacher = primaryAlloc ? teacherMap.get(primaryAlloc.teacherId) : undefined;
          return {
            ...s,
            branchCode: s.branchCode || 'UNASSIGNED',
            facultyId: teacher ? teacher.id : '',
            facultyName: teacher ? `${teacher.name} (${teacher.ktuFacultyId})` : '',
            _branchCode: s.branchCode || 'UNASSIGNED',
          };
        });
      case 'allocations':
        return dbService.getAllocations().map((a) => ({
          ...a,
          teacherName: teacherMap.get(a.teacherId)?.name || a.teacherId,
          _batchName: a.batchName,
          _branchCode: a.branchCode,
        }));
      case 'semester_summaries':
        return dbService.getSemesterSummaries().map((sum) => {
          const st = studentMap.get(sum.studentId);
          return {
            ...sum,
            studentName: st?.name || '',
            _batchName: st?.batchName || '',
            _branchCode: st?.branchCode || '',
          };
        });
      case 'uploaded_files':
        return dbService.getUploadedFiles().map((f) => ({ ...f }));
      case 'users':
        return dbService.getUsers().map((u) => ({ ...u }));
      default:
        return [];
    }
  }, []);

  const resetTableStaging = useCallback(
    (table: AdminTableName) => {
      setDraftRows(buildBaseRowsForTable(table));
      setDirtyCells(new Set());
      setNewRowIds(new Set());
      setCellErrors({});
      setSelectedIds(new Set());
      setStageUndo([]);
      setStageRedo([]);
    },
    [buildBaseRowsForTable]
  );

  // Sync draftRows when table changes or DB commits happen
  useEffect(() => {
    resetTableStaging(selectedTable);
  }, [selectedTable, refreshTick, resetTableStaging]);

  useEffect(() => {
    const unsubscribe = dbService.subscribe(() => {
      if (dirtyCells.size === 0 && newRowIds.size === 0) {
        setRefreshTick((t) => t + 1);
      }
    });
    return unsubscribe;
  }, [dirtyCells.size, newRowIds.size]);

  const hasTableUnsaved = dirtyCells.size > 0 || newRowIds.size > 0;
  const hasAnyUnsaved = subView === 'tables' ? hasTableUnsaved : childDirty;

  // Browser unload warning + notify parent App guard
  useEffect(() => {
    onUnsavedChange?.(hasAnyUnsaved);
    const handler = (e: BeforeUnloadEvent) => {
      if (hasAnyUnsaved) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => {
      window.removeEventListener('beforeunload', handler);
    };
  }, [hasAnyUnsaved, onUnsavedChange]);

  useEffect(() => {
    return () => {
      onUnsavedChange?.(false);
    };
  }, [onUnsavedChange]);

  // In-page unsaved switch confirmation
  const [pendingSwitch, setPendingSwitch] = useState<(() => void) | null>(null);

  const handleSubViewChange = (next: GridSubView) => {
    if (next === subView) return;
    const exec = () => {
      setChildDirty(false);
      setSubView(next);
    };
    if (hasAnyUnsaved) {
      setPendingSwitch(() => exec);
      return;
    }
    exec();
  };

  const handleTableChange = (nextTable: AdminTableName) => {
    if (nextTable === selectedTable) return;
    const exec = () => {
      setSelectedTable(nextTable);
      setSearchQuery('');
      setFilterBatch('');
      setFilterBranch('');
      setFilterSemester('');
      setBulkField('');
      setBulkValue('');
    };
    if (hasTableUnsaved) {
      setPendingSwitch(() => exec);
      return;
    }
    exec();
  };

  const pushStageSnapshot = useCallback(() => {
    setStageUndo((prev) => [
      ...prev.slice(-24),
      {
        draftRows: JSON.parse(JSON.stringify(draftRows)),
        dirtyCells: Array.from(dirtyCells),
        newRowIds: Array.from(newRowIds),
      },
    ]);
    setStageRedo([]);
  }, [dirtyCells, draftRows, newRowIds]);

  const revalidateDraftRows = useCallback(
    (rowsToCheck: Record<string, unknown>[], dirtySet: Set<string>, createdSet: Set<string>) => {
      const nextErrs: Record<string, string> = {};
      rowsToCheck.forEach((row) => {
        const id = String(row.id);
        const isNew = createdSet.has(id);
        config.columns.forEach((col) => {
          if (!col.editable) return;
          if (isNew || dirtySet.has(`${id}:${col.key}`)) {
            const err = validateTableCell(selectedTable, id, col.key, row[col.key], rowsToCheck);
            if (err) nextErrs[`${id}:${col.key}`] = err;
          }
        });
      });
      setCellErrors(nextErrs);
    },
    [config.columns, selectedTable]
  );

  const applyStagedUpdates = useCallback(
    (updates: { rowId: string; colKey: string; value: unknown }[]) => {
      if (!isAdmin || !config.canEdit || updates.length === 0) return;
      pushStageSnapshot();

      const nextDirty = new Set(dirtyCells);
      const nextRows = draftRows.map((row) => {
        const id = String(row.id);
        const matches = updates.filter((u) => u.rowId === id);
        if (matches.length === 0) return row;

        const copy = { ...row };
        for (const u of matches) {
          let val = u.value;
          const colDef = config.columns.find((c) => c.key === u.colKey);
          if (colDef?.inputType === 'number') {
            val = val === '' ? '' : Number(val);
          } else if (colDef?.inputType === 'boolean') {
            val = Boolean(val);
          }
          if (u.colKey === 'registerNumber' || u.colKey === 'code' || u.colKey === 'subjectCode') {
            val = String(val ?? '').trim().toUpperCase();
          }
          copy[u.colKey] = val;
          if (u.colKey === 'branchCode') copy._branchCode = val;
          if (u.colKey === 'batchName') copy._batchName = val;
          if (u.colKey === 'departmentCode') copy._branchCode = val;
          if (u.colKey === 'facultyId') {
            const teacher = dbService.getTeachers().find((t) => t.id === String(val || ''));
            copy.facultyName = teacher ? `${teacher.name} (${teacher.ktuFacultyId})` : '';
          }
          nextDirty.add(`${id}:${u.colKey}`);
        }
        return copy;
      });

      setDraftRows(nextRows);
      setDirtyCells(nextDirty);
      revalidateDraftRows(nextRows, nextDirty, newRowIds);
    },
    [config.canEdit, config.columns, dirtyCells, draftRows, isAdmin, newRowIds, pushStageSnapshot, revalidateDraftRows]
  );

  const createEmptyDraftRecord = useCallback(
    (overrides?: Record<string, unknown>): Record<string, unknown> => {
      const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const base: Record<string, unknown> = { id: tempId };
      config.columns.forEach((col) => {
        if (col.inputType === 'readonly' || col.inputType === 'password_reset') return;
        if (col.defaultCreateValue !== undefined) {
          base[col.key] = col.defaultCreateValue;
        } else if (col.inputType === 'select' && col.getOptions) {
          const opts = col.getOptions();
          base[col.key] = opts[0]?.value || '';
        } else if (col.inputType === 'boolean') {
          base[col.key] = false;
        } else {
          base[col.key] = '';
        }
      });
      if (selectedTable === 'students') {
        if (filterBranch && filterBranch !== 'UNASSIGNED') base.branchCode = filterBranch;
        if (filterBatch) base.batchName = filterBatch;
        base._branchCode = base.branchCode;
        base._batchName = base.batchName;
      }
      return { ...base, ...(overrides || {}) };
    },
    [config.columns, filterBatch, filterBranch, selectedTable]
  );

  const handlePromoteBottomNewRow = useCallback(
    (colKey: string, value: unknown) => {
      if (!isAdmin || !config.canCreate) return;
      pushStageSnapshot();
      const created = createEmptyDraftRecord({ [colKey]: value });
      if (colKey === 'branchCode') created._branchCode = value;
      if (colKey === 'batchName') created._batchName = value;
      const tempId = String(created.id);

      const nextRows = [...draftRows, created];
      const nextDirty = new Set(dirtyCells);
      nextDirty.add(`${tempId}:${colKey}`);
      const nextNew = new Set(newRowIds);
      nextNew.add(tempId);

      setDraftRows(nextRows);
      setDirtyCells(nextDirty);
      setNewRowIds(nextNew);
      revalidateDraftRows(nextRows, nextDirty, nextNew);
    },
    [config.canCreate, createEmptyDraftRecord, dirtyCells, draftRows, isAdmin, newRowIds, pushStageSnapshot, revalidateDraftRows]
  );

  const handleInsertRowRelative = useCallback(
    (targetRowId: string, position: 'above' | 'below') => {
      if (!isAdmin || !config.canCreate) return;
      pushStageSnapshot();
      const targetRow = draftRows.find((r) => String(r.id) === targetRowId);
      const overrides: Record<string, unknown> = {};
      if (selectedTable === 'students' && targetRow) {
        if (targetRow.branchCode) overrides.branchCode = targetRow.branchCode;
        if (targetRow.batchName) overrides.batchName = targetRow.batchName;
        if (targetRow.division) overrides.division = targetRow.division;
        overrides._branchCode = overrides.branchCode;
        overrides._batchName = overrides.batchName;
      }
      const created = createEmptyDraftRecord(overrides);
      const tempId = String(created.id);

      const nextRows = [...draftRows];
      const idx = nextRows.findIndex((r) => String(r.id) === targetRowId);
      if (idx >= 0) {
        nextRows.splice(position === 'above' ? idx : idx + 1, 0, created);
      } else {
        nextRows.push(created);
      }

      const nextNew = new Set(newRowIds);
      nextNew.add(tempId);
      setDraftRows(nextRows);
      setNewRowIds(nextNew);
      revalidateDraftRows(nextRows, dirtyCells, nextNew);
    },
    [config.canCreate, createEmptyDraftRecord, dirtyCells, draftRows, isAdmin, newRowIds, pushStageSnapshot, revalidateDraftRows, selectedTable]
  );

  const handleSaveBatch = () => {
    if (!isAdmin) return;
    if (Object.keys(cellErrors).length > 0) {
      showNotice('error', 'Please resolve the highlighted red validation errors before saving.');
      return;
    }

    const ops: BatchCommitOp[] = [];
    draftRows.forEach((row) => {
      const id = String(row.id);
      if (newRowIds.has(id)) {
        ops.push({ type: 'create', tempId: id, payload: { ...row } });
      } else {
        config.columns.forEach((col) => {
          if (dirtyCells.has(`${id}:${col.key}`)) {
            ops.push({ type: 'update', id, field: col.key, value: row[col.key] });
          }
        });
      }
    });

    if (ops.length === 0) return;

    const res = dbService.adminBatchCommit(selectedTable, ops, adminUser);
    if (!res.ok) {
      if (res.data?.cellErrors && Object.keys(res.data.cellErrors).length > 0) {
        setCellErrors((prev) => ({ ...prev, ...res.data!.cellErrors }));
      }
      showNotice('error', res.error || 'Batch save failed validation.');
      return;
    }

    const touchedFields = ops
      .filter((o) => o.type === 'update' && o.field)
      .map((o) => o.field as string);
    const affectedTemplates = getAffectedTemplatesForTable(selectedTable, touchedFields);

    setRefreshTick((t) => t + 1);
    showNotice(
      'success',
      `Saved ${res.data?.createdCount || 0} created and ${res.data?.updatedCount || 0} updated cell(s) — Affects Templates: ${affectedTemplates.join(', ')}`
    );
  };

  const handleUndo = () => {
    if (stageUndo.length > 0) {
      const snap = stageUndo[stageUndo.length - 1];
      setStageRedo((prev) => [
        ...prev,
        {
          draftRows: JSON.parse(JSON.stringify(draftRows)),
          dirtyCells: Array.from(dirtyCells),
          newRowIds: Array.from(newRowIds),
        },
      ]);
      setStageUndo((prev) => prev.slice(0, -1));
      const nextDirty = new Set(snap.dirtyCells);
      const nextNew = new Set(snap.newRowIds);
      setDraftRows(snap.draftRows);
      setDirtyCells(nextDirty);
      setNewRowIds(nextNew);
      revalidateDraftRows(snap.draftRows, nextDirty, nextNew);
      return;
    }
    const res = dbService.undoLastChange(adminUser);
    if (!res.ok) {
      showNotice('error', res.error || 'Nothing to undo');
      return;
    }
    setRefreshTick((t) => t + 1);
    showNotice('success', `Undid: ${res.data}`);
  };

  const handleRedo = () => {
    if (stageRedo.length > 0) {
      const snap = stageRedo[stageRedo.length - 1];
      setStageUndo((prev) => [
        ...prev,
        {
          draftRows: JSON.parse(JSON.stringify(draftRows)),
          dirtyCells: Array.from(dirtyCells),
          newRowIds: Array.from(newRowIds),
        },
      ]);
      setStageRedo((prev) => prev.slice(0, -1));
      const nextDirty = new Set(snap.dirtyCells);
      const nextNew = new Set(snap.newRowIds);
      setDraftRows(snap.draftRows);
      setDirtyCells(nextDirty);
      setNewRowIds(nextNew);
      revalidateDraftRows(snap.draftRows, nextDirty, nextNew);
      return;
    }
    const res = dbService.redoLastChange(adminUser);
    if (!res.ok) {
      showNotice('error', res.error || 'Nothing to redo');
      return;
    }
    setRefreshTick((t) => t + 1);
    showNotice('success', `Redid: ${res.data}`);
  };

  // Filtered rows for display
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return draftRows.filter((row) => {
      if (selectedTable === 'students' && filterStatus !== 'all') {
        const st = String(row.status || 'active');
        if (st !== filterStatus) return false;
      }
      if (config.hasBatchFilter && filterBatch) {
        if (String(row._batchName || row.batchName || '') !== filterBatch) return false;
      }
      if (config.hasBranchFilter && filterBranch) {
        const bCode = String(row._branchCode || row.branchCode || row.departmentCode || '').toUpperCase();
        if (filterBranch === 'UNASSIGNED') {
          const valid = ['AD', 'CE', 'CS', 'CY', 'MC', 'ME'].includes(bCode);
          if (valid) return false;
        } else if (bCode !== filterBranch) {
          return false;
        }
      }
      if (config.hasSemesterFilter && filterSemester) {
        if (String(row.semester || '') !== filterSemester) return false;
      }
      if (q) {
        const haystack = config.columns
          .map((col) => (col.formatDisplay ? col.formatDisplay(row) : String(row[col.key] ?? '')))
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [config, draftRows, filterBatch, filterBranch, filterSemester, filterStatus, searchQuery, selectedTable]);

  // Student status chip counts
  const studentStatusCounts = useMemo(() => {
    if (selectedTable !== 'students') return null;
    const c = { active: 0, graduated: 0, inactive: 0, all: 0 };
    draftRows.forEach((r) => {
      c.all++;
      const s = String(r.status || 'active');
      if (s === 'graduated') c.graduated++;
      else if (s === 'inactive') c.inactive++;
      else c.active++;
    });
    return c;
  }, [draftRows, selectedTable]);

  // Branch chip counts when on Students table (respecting batch & status filters)
  const studentBranchChipCounts = useMemo(() => {
    if (selectedTable !== 'students') return null;
    const validCodes = new Set(['AD', 'CE', 'CS', 'CY', 'MC', 'ME']);
    const counts: Record<string, number> = {
      ALL: 0,
      AD: 0,
      CE: 0,
      CS: 0,
      CY: 0,
      MC: 0,
      ME: 0,
      UNASSIGNED: 0,
    };
    draftRows.forEach((r) => {
      if (filterStatus !== 'all' && String(r.status || 'active') !== filterStatus) return;
      if (filterBatch && String(r.batchName || '') !== filterBatch) return;
      counts.ALL++;
      const code = String(r.branchCode || '').toUpperCase();
      if (validCodes.has(code)) counts[code]++;
      else counts.UNASSIGNED++;
    });
    return counts;
  }, [draftRows, filterBatch, filterStatus, selectedTable]);

  // Grouped Student sections
  const studentGroups = useMemo(() => {
    if (selectedTable !== 'students' || !groupByBranch) return [];
    const groups = groupStudentsByBranch(filteredRows as unknown as Student[]);
    // Hide completely empty branch groups only when a specific branch/search filter is active
    if (filterBranch || searchQuery.trim()) {
      return groups.filter((g) => g.students.length > 0);
    }
    return groups;
  }, [filteredRows, filterBranch, groupByBranch, searchQuery, selectedTable]);

  // Delete handling (instant staging discard for unsaved temp rows, confirmation modal with dependency guard for persisted rows)
  const requestDelete = (ids: string[]) => {
    if (!isAdmin || ids.length === 0) return;

    const unsavedTemp = ids.filter((id) => newRowIds.has(id));
    const persisted = ids.filter((id) => !newRowIds.has(id));

    if (unsavedTemp.length > 0 && persisted.length === 0) {
      pushStageSnapshot();
      const rem = new Set(unsavedTemp);
      setDraftRows((prev) => prev.filter((r) => !rem.has(String(r.id))));
      setNewRowIds((prev) => {
        const next = new Set(prev);
        unsavedTemp.forEach((id) => next.delete(id));
        return next;
      });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        unsavedTemp.forEach((id) => next.delete(id));
        return next;
      });
      return;
    }

    if (persisted.length === 0) return;
    const label =
      persisted.length === 1
        ? `${config.label.replace(/s$/, '')} (${
            String(
              draftRows.find((r) => String(r.id) === persisted[0])?.registerNumber ||
                draftRows.find((r) => String(r.id) === persisted[0])?.name ||
                draftRows.find((r) => String(r.id) === persisted[0])?.code ||
                persisted[0]
            )
          })`
        : `${persisted.length} ${config.label.toLowerCase()} records`;

    const aggDeps = new Map<string, number>();
    persisted.forEach((id) => {
      dbService.adminGetDependencies(selectedTable, id).forEach((d) => {
        aggDeps.set(d.table, (aggDeps.get(d.table) || 0) + d.count);
      });
    });
    const dependencies: DependencySummary[] = Array.from(aggDeps.entries()).map(([t, count]) => ({
      table: t,
      count,
      label: `${count} ${t.replace(/_/g, ' ')} record(s)`,
    }));

    setDeleteConfirm({
      ids: persisted,
      label,
      dependencies,
      requiresCascade: dependencies.length > 0,
    });
  };

  const confirmDeleteExecution = (cascade: boolean) => {
    if (!deleteConfirm) return;
    const ops: BatchCommitOp[] = deleteConfirm.ids.map((id) => ({
      type: 'delete',
      id,
      cascade,
    }));
    const res = dbService.adminBatchCommit(selectedTable, ops, adminUser);
    if (!res.ok) {
      showNotice('error', res.error || 'Delete blocked');
      return;
    }
    setDeleteConfirm(null);
    setSelectedIds(new Set());
    setRefreshTick((t) => t + 1);
    const affected = getAffectedTemplatesForTable(selectedTable);
    showNotice('success', `Deleted ${ops.length} record(s) — Affects Templates: ${affected.join(', ')}`);
  };

  // Add Row modal handlers
  const openAddRowModal = () => {
    setNewRowData(createEmptyDraftRecord());
    setAddFieldErrors({});
    setShowAddModal(true);
  };

  const handleCreateRowSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = dbService.adminCreateRow(selectedTable, newRowData, adminUser);
    if (!res.ok) {
      setAddFieldErrors(res.fieldErrors || {});
      showNotice('error', res.error || 'Failed to add row');
      return;
    }
    setShowAddModal(false);
    setNewRowData({});
    setAddFieldErrors({});
    setRefreshTick((t) => t + 1);
    const affected = getAffectedTemplatesForTable(selectedTable);
    showNotice('success', `Added new record to ${config.label} — Affects Templates: ${affected.join(', ')}`);
  };

  // Bulk Edit on checked rows (stages into pending edits if table supports edit)
  const bulkEditableColumns = config.columns.filter((c) => c.bulkEditable);
  const activeBulkCol = bulkEditableColumns.find((c) => c.key === bulkField) || bulkEditableColumns[0];

  const handleBulkEditApply = () => {
    if (!isAdmin || !activeBulkCol || selectedIds.size === 0) return;
    let parsedVal: unknown = bulkValue;
    if (activeBulkCol.inputType === 'boolean') {
      parsedVal = bulkValue === 'true';
    } else if (activeBulkCol.inputType === 'number') {
      parsedVal = Number(bulkValue);
    }
    const updates = Array.from(selectedIds).map((rowId) => ({
      rowId,
      colKey: activeBulkCol.key,
      value: parsedVal,
    }));
    applyStagedUpdates(updates);
    showNotice('success', `Staged bulk edit on ${updates.length} row(s). Click Save Changes to commit.`);
  };

  // Password Reset handler (Users table)
  const handleResetPasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resettingUser) return;
    const res = dbService.adminUpdateField(
      'users',
      resettingUser.id,
      'passwordReset',
      newPasswordInput,
      adminUser
    );
    if (!res.ok) {
      setPasswordError(res.fieldErrors?.passwordReset || res.error || 'Invalid password');
      return;
    }
    setResettingUser(null);
    setNewPasswordInput('');
    setPasswordError(null);
    setRefreshTick((t) => t + 1);
    showNotice('success', `Password reset for ${resettingUser.username} and logged to Audit Log.`);
  };

  // Excel exports
  const handleExportExcel = async () => {
    const exportCols = config.columns
      .filter((c) => c.inputType !== 'password_reset')
      .map((c) => ({
        header: c.label,
        key: c.key,
        width: Math.max(c.label.length + 6, 15),
      }));

    const exportRows = filteredRows.map((row) => {
      const out: Record<string, unknown> = {};
      config.columns.forEach((col) => {
        if (col.inputType === 'password_reset') return;
        if (col.exportValue) out[col.key] = col.exportValue(row);
        else if (col.formatDisplay) out[col.key] = col.formatDisplay(row);
        else out[col.key] = row[col.key];
      });
      return out;
    });

    const blob = await exportTableToExcel(config.label, exportCols, exportRows, config.label);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedTable}_export_${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Map TableConfig columns -> SpreadsheetColumn[] (freeze first 2 non-action columns!)
  const spreadsheetColumns = useMemo<SpreadsheetColumn[]>(() => {
    let pinnedCount = 0;
    return config.columns.map((col) => {
      const canPin = col.inputType !== 'password_reset' && pinnedCount < 2;
      if (canPin) pinnedCount++;

      if (col.inputType === 'password_reset') {
        return {
          key: col.key,
          label: col.label,
          width: 145,
          editable: false,
          sortable: false,
          inputType: 'readonly',
          customRenderer: (params) => {
            if (!params.data || !isAdmin) return null;
            const uid = String(params.data.id);
            const uname = String(params.data.username || uid);
            return (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setResettingUser({ id: uid, username: uname });
                  setNewPasswordInput('');
                  setPasswordError(null);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 rounded cursor-pointer"
              >
                <KeyRound className="w-3 h-3" />
                Reset
              </button>
            );
          },
        };
      }

      const layoutMap: Record<string, { width: number; minWidth: number; flex: number }> = {
        name: { width: 175, minWidth: 110, flex: 1.6 },
        studentName: { width: 170, minWidth: 105, flex: 1.55 },
        subjectName: { width: 175, minWidth: 110, flex: 1.6 },
        email: { width: 175, minWidth: 115, flex: 1.5 },
        registerNumber: { width: 118, minWidth: 92, flex: 1.1 },
        studentId: { width: 118, minWidth: 88, flex: 1.1 },
        admissionNumber: { width: 105, minWidth: 74, flex: 0.95 },
        ktuFacultyId: { width: 115, minWidth: 88, flex: 1.0 },
        facultyId: { width: 180, minWidth: 120, flex: 1.5 },
        branchCode: { width: 84, minWidth: 62, flex: 0.72 },
        departmentCode: { width: 88, minWidth: 64, flex: 0.8 },
        division: { width: 92, minWidth: 68, flex: 0.85 },
        batchName: { width: 94, minWidth: 72, flex: 0.88 },
        admissionType: { width: 96, minWidth: 74, flex: 0.88 },
        status: { width: 82, minWidth: 64, flex: 0.75 },
        subjectCode: { width: 88, minWidth: 68, flex: 0.82 },
        code: { width: 92, minWidth: 68, flex: 0.85 },
        academicYear: { width: 92, minWidth: 70, flex: 0.82 },
        examMonthYear: { width: 92, minWidth: 70, flex: 0.82 },
        attemptType: { width: 96, minWidth: 72, flex: 0.86 },
        semester: { width: 58, minWidth: 44, flex: 0.48 },
        grade: { width: 62, minWidth: 48, flex: 0.52 },
        gradePoint: { width: 52, minWidth: 40, flex: 0.42 },
        isPass: { width: 54, minWidth: 44, flex: 0.46 },
        earnedCredits: { width: 64, minWidth: 48, flex: 0.52 },
        credits: { width: 66, minWidth: 50, flex: 0.55 },
        totalBacklogs: { width: 68, minWidth: 54, flex: 0.6 },
        activeBacklogs: { width: 68, minWidth: 54, flex: 0.6 },
        currentCgpa: { width: 66, minWidth: 52, flex: 0.56 },
        cgpa: { width: 66, minWidth: 52, flex: 0.56 },
        regularSgpa: { width: 76, minWidth: 58, flex: 0.65 },
        effectiveSgpa: { width: 78, minWidth: 60, flex: 0.68 },
        totalRegistered: { width: 56, minWidth: 44, flex: 0.48 },
        totalPassed: { width: 56, minWidth: 44, flex: 0.48 },
      };

      const layout = layoutMap[col.key] || (
        col.inputType === 'boolean'
          ? { width: 66, minWidth: 48, flex: 0.55 }
          : { width: 110, minWidth: 72, flex: 1.0 }
      );

      return {
        key: col.key,
        label: col.label,
        width: layout.width,
        minWidth: layout.minWidth,
        flex: layout.flex,
        pinned: canPin ? 'left' : undefined,
        sortable: col.sortable !== false,
        editable: Boolean(col.editable),
        align: col.align,
        inputType: col.inputType,
        placeholder: col.placeholder,
        getOptions: col.getOptions,
        formatDisplay: col.formatDisplay,
      };
    });
  }, [config.columns, isAdmin]);

  const handleGroupSelectionChange = useCallback(
    (groupRowIds: Set<string>, nextGroupSelected: Set<string>) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        groupRowIds.forEach((id) => next.delete(id));
        nextGroupSelected.forEach((id) => next.add(id));
        if (next.size === prev.size && Array.from(next).every((id) => prev.has(id))) {
          return prev;
        }
        return next;
      });
    },
    []
  );

  const handleGroupBottomPromote = useCallback(
    (branchCode: string, division: string | undefined, colKey: string, val: unknown) => {
      if (!isAdmin || !config.canCreate) return;
      pushStageSnapshot();
      const created = createEmptyDraftRecord({
        branchCode,
        division: division || '',
        [colKey]: val,
      });
      created._branchCode = created.branchCode;
      const tempId = String(created.id);
      const nextRows = [...draftRows, created];
      const nextDirty = new Set(dirtyCells).add(`${tempId}:${colKey}`);
      const nextNew = new Set(newRowIds).add(tempId);
      setDraftRows(nextRows);
      setDirtyCells(nextDirty);
      setNewRowIds(nextNew);
      revalidateDraftRows(nextRows, nextDirty, nextNew);
    },
    [
      config.canCreate,
      createEmptyDraftRecord,
      dirtyCells,
      draftRows,
      isAdmin,
      newRowIds,
      pushStageSnapshot,
      revalidateDraftRows,
    ]
  );

  const handleSingleCellCommit = useCallback(
    (rowId: string, colKey: string, val: unknown) => {
      applyStagedUpdates([{ rowId, colKey, value: val }]);
    },
    [applyStagedUpdates]
  );

  const toggleGroupCollapsed = (groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const pendingChangeCount = dirtyCells.size + newRowIds.size;
  const pendingMatchReviewCount = dbService.getPdfReviewQueue(false).length;

  return (
    <div className="space-y-4">
      {/* Header Row with Sub-View Segmented Switcher */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Data Grid
          </h1>

          {/* Sub-View Switcher (Database Tables | Student Results | Class Results) */}
          <div className="inline-flex items-center p-1 bg-slate-200/80 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => handleSubViewChange('tables')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                subView === 'tables'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Database Tables
            </button>
            <button
              type="button"
              onClick={() => handleSubViewChange('student_results')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                subView === 'student_results'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Student Results
            </button>
            <button
              type="button"
              onClick={() => handleSubViewChange('class_results')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                subView === 'class_results'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Class Results
            </button>
          </div>

          {!isAdmin && (
            <span className="text-xs font-medium text-slate-500">Read-Only</span>
          )}
        </div>

        {pendingMatchReviewCount > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {pendingMatchReviewCount} in PDF Match Review
            </span>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`px-3.5 py-2 rounded-lg text-xs flex items-center gap-1.5 border ${
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Specialized Sub-Views (Part 3) */}
      {subView === 'student_results' && (
        <StudentResultsSheetView
          isAdmin={isAdmin}
          currentRole={currentRole}
          onNotice={showNotice}
          onDirtyChange={setChildDirty}
        />
      )}

      {subView === 'class_results' && (
        <ClassResultsMatrixView
          isAdmin={isAdmin}
          currentRole={currentRole}
          onNotice={showNotice}
          onDirtyChange={setChildDirty}
        />
      )}

      {/* Database Tables View (Part 1 + Part 2) */}
      {subView === 'tables' && (
        <>
          <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
            {/* Primary Toolbar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <label htmlFor="table-selector" className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Table:
                </label>
                <select
                  id="table-selector"
                  value={selectedTable}
                  onChange={(e) => handleTableChange(e.target.value as AdminTableName)}
                  className="text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100"
                >
                  {TABLE_ORDER.map((tId) => (
                    <option key={tId} value={tId}>
                      {TABLE_CONFIGS[tId].label}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-slate-500">
                  {filteredRows.length === draftRows.length
                    ? `${draftRows.length} ${selectedTable === 'students' ? 'students' : 'rows'}`
                    : `${filteredRows.length} of ${draftRows.length} ${selectedTable === 'students' ? 'students' : 'rows'}`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Quick search..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full text-xs pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                  />
                </div>

                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={stageUndo.length === 0 && !dbService.canUndo()}
                      title="Undo (Ctrl+Z)"
                      className="flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded-lg disabled:opacity-40 cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRedo}
                      disabled={stageRedo.length === 0 && !dbService.canRedo()}
                      title="Redo (Ctrl+Y)"
                      className="flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded-lg disabled:opacity-40 cursor-pointer"
                    >
                      <Redo2 className="w-3.5 h-3.5" />
                      <span>Redo</span>
                    </button>
                  </>
                )}

                {selectedTable !== 'students' && (
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Excel</span>
                  </button>
                )}

                {isAdmin && config.canCreate && (
                  <button
                    type="button"
                    onClick={openAddRowModal}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Row</span>
                  </button>
                )}

                {isAdmin && config.canEdit && (
                  <>
                    {hasTableUnsaved && (
                      <button
                        type="button"
                        onClick={() => resetTableStaging(selectedTable)}
                        className="flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded-lg cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Discard</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveBatch}
                      disabled={!hasTableUnsaved || Object.keys(cellErrors).length > 0}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Save Changes{pendingChangeCount > 0 ? ` (${pendingChangeCount})` : ''}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Part 1: Students Status, Branch & Batch Filter Chips + Current Batches + Group by Branch Toggle */}
            {selectedTable === 'students' && studentBranchChipCounts && studentStatusCounts && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-500 mr-1">Status:</span>
                    {(
                      [
                        { id: 'active', label: 'Active', count: studentStatusCounts.active },
                        { id: 'graduated', label: 'Graduated', count: studentStatusCounts.graduated },
                        { id: 'inactive', label: 'Inactive', count: studentStatusCounts.inactive },
                        { id: 'all', label: 'All', count: studentStatusCounts.all },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setFilterStatus(st.id)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          filterStatus === st.id
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {st.label} ({st.count})
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={groupByBranch}
                        onChange={(e) => setGroupByBranch(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Group by Branch
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-500 mr-1">Branch:</span>
                    {[
                      { code: '', label: 'All', count: studentBranchChipCounts.ALL },
                      { code: 'AD', label: 'AD', count: studentBranchChipCounts.AD },
                      { code: 'CE', label: 'CE', count: studentBranchChipCounts.CE },
                      { code: 'CS', label: 'CS', count: studentBranchChipCounts.CS },
                      { code: 'CY', label: 'CY', count: studentBranchChipCounts.CY },
                      { code: 'MC', label: 'MC', count: studentBranchChipCounts.MC },
                      { code: 'ME', label: 'ME', count: studentBranchChipCounts.ME },
                      ...(studentBranchChipCounts.UNASSIGNED > 0
                        ? [{ code: 'UNASSIGNED', label: 'Unassigned', count: studentBranchChipCounts.UNASSIGNED }]
                        : []),
                    ].map((chip) => (
                      <button
                        key={chip.code || 'all'}
                        type="button"
                        onClick={() => setFilterBranch(chip.code)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          filterBranch === chip.code
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {chip.label} ({chip.count})
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="student-batch-filter" className="text-[11px] font-semibold text-slate-500">
                      Batch:
                    </label>
                    <select
                      id="student-batch-filter"
                      value={filterBatch}
                      onChange={(e) => setFilterBatch(e.target.value)}
                      className="text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1 text-slate-800 dark:text-slate-200"
                    >
                      <option value="">All Batches</option>
                      {batches.map((b) => (
                        <option key={b.id} value={b.name}>
                          {b.name}
                        </option>
                      ))}
                      <option value="Unassigned">Unassigned</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Dropdown Filters for non-Students tables */}
            {selectedTable !== 'students' &&
              (config.hasBatchFilter || config.hasBranchFilter || config.hasSemesterFilter) && (
                <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {config.hasBranchFilter && (
                    <div className="flex items-center gap-1.5">
                      <label className="text-[11px] font-medium text-slate-500">Branch:</label>
                      <select
                        value={filterBranch}
                        onChange={(e) => setFilterBranch(e.target.value)}
                        className="text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1"
                      >
                        <option value="">All Branches</option>
                        {branches.map((b) => (
                          <option key={b.id} value={b.code}>
                            {b.name} ({b.code})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {config.hasBatchFilter && (
                    <div className="flex items-center gap-1.5">
                      <label className="text-[11px] font-medium text-slate-500">Batch:</label>
                      <select
                        value={filterBatch}
                        onChange={(e) => setFilterBatch(e.target.value)}
                        className="text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1"
                      >
                        <option value="">All Batches</option>
                        {batches.map((b) => (
                          <option key={b.id} value={b.name}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {config.hasSemesterFilter && (
                    <div className="flex items-center gap-1.5">
                      <label className="text-[11px] font-medium text-slate-500">Semester:</label>
                      <select
                        value={filterSemester}
                        onChange={(e) => setFilterSemester(e.target.value)}
                        className="text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1"
                      >
                        <option value="">All Semesters</option>
                        {[1, 2, 3, 4, 5, 6, 7, 8].map((sem) => (
                          <option key={sem} value={String(sem)}>
                            S{sem}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {(filterBatch || filterBranch || filterSemester || searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilterBatch('');
                        setFilterBranch('');
                        setFilterSemester('');
                        setSearchQuery('');
                      }}
                      className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              )}
          </div>

          {/* Unsaved / Validation Status Strip */}
          {(hasTableUnsaved || Object.keys(cellErrors).length > 0) && (
            <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-amber-900 dark:text-amber-200">
                {pendingChangeCount} unsaved edit(s) staged
                {Object.keys(cellErrors).length > 0 &&
                  ` · ${Object.keys(cellErrors).length} inline validation error(s): ${Object.values(cellErrors)[0]}`}
              </span>
              <span className="text-[11px] text-amber-700 dark:text-amber-300">
                Click Save Changes to commit in a single transaction.
              </span>
            </div>
          )}

          {/* Multi-Row Bulk Actions Bar */}
          {isAdmin && selectedIds.size > 0 && (
            <div className="px-4 py-2.5 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-xl flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                  {selectedIds.size} selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-xs text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                >
                  Clear selection
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {config.canEdit && bulkEditableColumns.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={activeBulkCol?.key || ''}
                      onChange={(e) => {
                        setBulkField(e.target.value);
                        setBulkValue('');
                      }}
                      className="text-xs bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 rounded-md px-2 py-1"
                    >
                      {bulkEditableColumns.map((col) => (
                        <option key={col.key} value={col.key}>
                          {col.label}
                        </option>
                      ))}
                    </select>

                    {activeBulkCol?.inputType === 'select' && activeBulkCol.getOptions ? (
                      <select
                        value={bulkValue || ''}
                        onChange={(e) => setBulkValue(e.target.value)}
                        className="text-xs bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 rounded-md px-2 py-1"
                      >
                        <option value="">-- Choose value --</option>
                        {activeBulkCol.getOptions().map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : activeBulkCol?.inputType === 'boolean' ? (
                      <select
                        value={bulkValue}
                        onChange={(e) => setBulkValue(e.target.value)}
                        className="text-xs bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 rounded-md px-2 py-1"
                      >
                        <option value="">-- Choose --</option>
                        <option value="true">Yes</option>
                        <option value="false">No</option>
                      </select>
                    ) : (
                      <input
                        type={activeBulkCol?.inputType === 'number' ? 'number' : 'text'}
                        placeholder="New value..."
                        value={bulkValue}
                        onChange={(e) => setBulkValue(e.target.value)}
                        className="text-xs bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 rounded-md px-2 py-1 w-36"
                      />
                    )}

                    <button
                      type="button"
                      onClick={handleBulkEditApply}
                      disabled={bulkValue === ''}
                      className="px-2.5 py-1 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-md cursor-pointer"
                    >
                      Apply to Selected
                    </button>
                  </div>
                )}

                {config.canDelete && (
                  <button
                    type="button"
                    onClick={() => requestDelete(Array.from(selectedIds))}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Bulk Delete
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Grid Body: Collapsible Branch Groups (Part 1) OR Standard Single AG Grid (Part 2) */}
          {selectedTable === 'students' && groupByBranch ? (
            <div className="space-y-3">
              {studentGroups.map((group) => {
                const isCollapsed = collapsedGroups.has(group.groupKey);
                return (
                  <div
                    key={group.groupKey}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapsed(group.groupKey)}
                      className="w-full px-4 py-2.5 flex items-center justify-between text-left bg-slate-50/80 dark:bg-slate-950/60 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4 text-slate-500" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-500" />
                        )}
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {group.title}
                        </span>
                        <span className="text-xs text-slate-500">
                          · {group.students.length} student{group.students.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </button>

                    {!isCollapsed && (
                      <div className="p-2">
                        {group.students.length === 0 ? (
                          <div className="py-4 text-center text-xs text-slate-400">
                            No students in this branch
                          </div>
                        ) : (
                          <BranchStudentGroupGrid
                            rows={group.students as unknown as Record<string, unknown>[]}
                            branchCode={group.branchCode}
                            division={group.division}
                            columns={spreadsheetColumns}
                            isAdmin={isAdmin}
                            dirtyCells={dirtyCells}
                            newRowIds={newRowIds}
                            cellErrors={cellErrors}
                            selectedIds={selectedIds}
                            onGroupSelectionChange={handleGroupSelectionChange}
                            onCellCommit={handleSingleCellCommit}
                            onBatchCellUpdates={applyStagedUpdates}
                            onGroupBottomPromote={handleGroupBottomPromote}
                            onInsertRowRelative={handleInsertRowRelative}
                            onDeleteRows={requestDelete}
                            onUndo={handleUndo}
                            onRedo={handleRedo}
                            enableBottomNewRow={isAdmin && config.canCreate}
                            allowDeleteRow={config.canDelete}
                            allowInsertRow={config.canCreate}
                            onNotice={showNotice}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <SpreadsheetGrid
              rows={filteredRows}
              columns={spreadsheetColumns}
              isAdmin={isAdmin}
              dirtyCells={dirtyCells}
              newRowIds={newRowIds}
              cellErrors={cellErrors}
              selectedIds={selectedIds}
              onSelectionChange={setSelectedIds}
              onCellCommit={handleSingleCellCommit}
              onBatchCellUpdates={applyStagedUpdates}
              onPromoteBottomNewRow={handlePromoteBottomNewRow}
              onInsertRowRelative={handleInsertRowRelative}
              onDeleteRows={requestDelete}
              onUndo={handleUndo}
              onRedo={handleRedo}
              enableBottomNewRow={isAdmin && config.canCreate}
              heightPx={540}
              allowDeleteRow={config.canDelete}
              allowInsertRow={config.canCreate}
              onNotice={showNotice}
            />
          )}
        </>
      )}

      {/* Add Row Modal */}
      {showAddModal && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden shadow-lg">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Add Row — {config.label}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateRowSubmit} className="p-5 overflow-y-auto space-y-3">
              {config.columns
                .filter((col) => col.inputType !== 'readonly' && col.inputType !== 'password_reset')
                .map((col) => {
                  const err = addFieldErrors[col.key];
                  return (
                    <div key={col.key} className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {col.label}
                        {col.requiredOnCreate && <span className="text-rose-500 ml-0.5">*</span>}
                      </label>

                      {col.inputType === 'select' && col.getOptions ? (
                        <select
                          value={String(newRowData[col.key] ?? '')}
                          onChange={(e) =>
                            setNewRowData((prev) => ({ ...prev, [col.key]: e.target.value }))
                          }
                          className={`w-full text-xs px-3 py-2 rounded-lg border bg-white dark:bg-slate-950 ${
                            err ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          <option value="">-- Select --</option>
                          {col.getOptions().map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : col.inputType === 'boolean' ? (
                        <label className="inline-flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={Boolean(newRowData[col.key])}
                            onChange={(e) =>
                              setNewRowData((prev) => ({ ...prev, [col.key]: e.target.checked }))
                            }
                          />
                          <span>Enabled</span>
                        </label>
                      ) : (
                        <input
                          type={col.inputType === 'number' ? 'number' : 'text'}
                          step={col.inputType === 'number' ? 'any' : undefined}
                          placeholder={col.placeholder}
                          value={String(newRowData[col.key] ?? '')}
                          onChange={(e) =>
                            setNewRowData((prev) => ({ ...prev, [col.key]: e.target.value }))
                          }
                          className={`w-full text-xs px-3 py-2 rounded-lg border bg-white dark:bg-slate-950 ${
                            err ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                          }`}
                        />
                      )}

                      {err && <p className="text-[11px] text-rose-600">{err}</p>}
                    </div>
                  );
                })}

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                >
                  Save Row
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Password Reset Modal */}
      {resettingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPasswordSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-sm p-5 space-y-4 shadow-lg"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Reset Password — {resettingUser.username}
            </h2>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                New Password (min 6 chars)
              </label>
              <input
                type="password"
                value={newPasswordInput}
                onChange={(e) => setNewPasswordInput(e.target.value)}
                autoFocus
                className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              {passwordError && <p className="text-[11px] text-rose-600">{passwordError}</p>}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResettingUser(null)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
              >
                Reset Password
              </button>
            </div>
          </form>
        </div>
      )}

      {/* In-page Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4 shadow-lg">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {deleteConfirm.requiresCascade ? 'Dependent Data Found' : 'Confirm Deletion'}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  You are deleting <span className="font-semibold">{deleteConfirm.label}</span>.
                </p>
                {deleteConfirm.requiresCascade && (
                  <div className="p-2.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-lg text-xs text-rose-800 dark:text-rose-200 space-y-1">
                    <p className="font-semibold">Other records depend on this data:</p>
                    <ul className="list-disc pl-4">
                      {deleteConfirm.dependencies.map((d) => (
                        <li key={d.table}>{d.label}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              {deleteConfirm.requiresCascade ? (
                <button
                  type="button"
                  onClick={() => confirmDeleteExecution(true)}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                >
                  Delete with related data
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => confirmDeleteExecution(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                >
                  Confirm Delete
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Unsaved Edit Switch Confirmation Modal */}
      {pendingSwitch && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-sm p-5 space-y-4 shadow-lg">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Unsaved Changes
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              You have unsaved edits staged in the current sheet. Discard them and switch?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingSwitch(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = pendingSwitch;
                  setPendingSwitch(null);
                  fn();
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                Discard & Switch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface BranchStudentGroupGridProps {
  rows: Record<string, unknown>[];
  branchCode: string;
  division?: string;
  columns: SpreadsheetColumn[];
  isAdmin: boolean;
  dirtyCells: Set<string>;
  newRowIds: Set<string>;
  cellErrors: Record<string, string>;
  selectedIds: Set<string>;
  onGroupSelectionChange: (groupIds: Set<string>, nextSelected: Set<string>) => void;
  onCellCommit: (rowId: string, colKey: string, val: unknown) => void;
  onBatchCellUpdates: (updates: { rowId: string; colKey: string; value: unknown }[]) => void;
  onGroupBottomPromote: (branchCode: string, division: string | undefined, colKey: string, val: unknown) => void;
  onInsertRowRelative: (rowId: string, position: 'above' | 'below') => void;
  onDeleteRows: (ids: string[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  enableBottomNewRow: boolean;
  allowDeleteRow: boolean;
  allowInsertRow: boolean;
  onNotice: (type: 'success' | 'error', text: string) => void;
}

const BranchStudentGroupGrid: React.FC<BranchStudentGroupGridProps> = React.memo(
  ({
    rows,
    branchCode,
    division,
    columns,
    isAdmin,
    dirtyCells,
    newRowIds,
    cellErrors,
    selectedIds,
    onGroupSelectionChange,
    onCellCommit,
    onBatchCellUpdates,
    onGroupBottomPromote,
    onInsertRowRelative,
    onDeleteRows,
    onUndo,
    onRedo,
    enableBottomNewRow,
    allowDeleteRow,
    allowInsertRow,
    onNotice,
  }) => {
    const groupRowIds = useMemo(() => new Set(rows.map((r) => String(r.id))), [rows]);

    const handleSelection = useCallback(
      (nextSelected: Set<string>) => {
        onGroupSelectionChange(groupRowIds, nextSelected);
      },
      [groupRowIds, onGroupSelectionChange]
    );

    const handlePromote = useCallback(
      (colKey: string, val: unknown) => {
        onGroupBottomPromote(branchCode, division, colKey, val);
      },
      [branchCode, division, onGroupBottomPromote]
    );

    return (
      <SpreadsheetGrid
        rows={rows}
        columns={columns}
        isAdmin={isAdmin}
        dirtyCells={dirtyCells}
        newRowIds={newRowIds}
        cellErrors={cellErrors}
        selectedIds={selectedIds}
        onSelectionChange={handleSelection}
        onCellCommit={onCellCommit}
        onBatchCellUpdates={onBatchCellUpdates}
        onPromoteBottomNewRow={handlePromote}
        onInsertRowRelative={onInsertRowRelative}
        onDeleteRows={onDeleteRows}
        onUndo={onUndo}
        onRedo={onRedo}
        enableBottomNewRow={enableBottomNewRow}
        domLayout="autoHeight"
        allowDeleteRow={allowDeleteRow}
        allowInsertRow={allowInsertRow}
        onNotice={onNotice}
      />
    );
  }
);


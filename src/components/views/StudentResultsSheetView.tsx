/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { dbService, BatchCommitOp } from '../../services/db';
import { GradeLetter, UserRole, KTU_SCHEME_2019, SemesterValue } from '../../types';
import { formatSemesterLabel, semesterSortKey } from '../../services/semesterParser';
import { SpreadsheetGrid, SpreadsheetColumn } from '../grid/SpreadsheetGrid';
import { normalizeGradeInput, validateTableCell } from '../grid/gridValidation';
import { Plus, Save, RotateCcw, Undo2, Redo2, Search } from 'lucide-react';

interface StudentResultsSheetViewProps {
  isAdmin: boolean;
  currentRole: UserRole;
  onNotice: (type: 'success' | 'error', text: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface SheetAttemptDraft extends Record<string, unknown> {
  id: string;
  studentId: string;
  registerNumber: string;
  subjectCode: string;
  courseName: string;
  credits: number;
  semester: SemesterValue;
  academicYear: string;
  examMonthYear: string;
  attemptType: 'regular' | 'supplementary' | 'revaluation';
  grade: GradeLetter | string;
  statusLabel: string;
  timestamp: string;
  _isNew?: boolean;
}

function getStatusForGrade(grade: string): string {
  const g = normalizeGradeInput(grade) as GradeLetter;
  if (g === 'Absent') return 'Absent';
  if (g === 'TBP*') return 'Withheld';
  const info = KTU_SCHEME_2019.grades[g];
  if (!info) return 'Invalid';
  return info.isPass ? 'Pass' : 'Fail';
}

export const StudentResultsSheetView: React.FC<StudentResultsSheetViewProps> = ({
  isAdmin,
  currentRole,
  onNotice,
  onDirtyChange,
}) => {
  const [dbTick, setDbTick] = useState(0);
  const students = useMemo(
    () =>
      [...dbService.getStudents()].sort((a, b) =>
        a.registerNumber.localeCompare(b.registerNumber)
      ),
    [dbTick]
  );
  const subjects = useMemo(() => dbService.getSubjects(), [dbTick]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.code, s])), [subjects]);

  const [studentFilter, setStudentFilter] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(() => students[0]?.id || '');

  const filteredStudents = useMemo(() => {
    const q = studentFilter.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.registerNumber.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        (s.admissionNumber || '').toLowerCase().includes(q)
    );
  }, [students, studentFilter]);

  const activeStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || students[0] || null,
    [students, selectedStudentId]
  );

  const buildBaseRows = useCallback(
    (studentId: string): SheetAttemptDraft[] => {
      return dbService
        .getAttempts()
        .filter((a) => a.studentId === studentId)
        .sort((a, b) => semesterSortKey(a.semester) - semesterSortKey(b.semester) || a.subjectCode.localeCompare(b.subjectCode))
        .map((a) => {
          const subj = subjectMap.get(a.subjectCode);
          return {
            id: a.id,
            studentId: a.studentId,
            registerNumber: a.registerNumber,
            subjectCode: a.subjectCode,
            courseName: subj?.name || a.subjectCode,
            credits: subj ? Number(subj.credits) : 4,
            semester: a.semester,
            academicYear: a.academicYear,
            examMonthYear: a.examMonthYear,
            attemptType: a.attemptType,
            grade: a.grade,
            statusLabel: getStatusForGrade(a.grade),
            timestamp: a.timestamp,
          };
        });
    },
    [subjectMap]
  );

  const [draftRows, setDraftRows] = useState<SheetAttemptDraft[]>(() =>
    activeStudent ? buildBaseRows(activeStudent.id) : []
  );
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [dirtyCells, setDirtyCells] = useState<Set<string>>(new Set());
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  interface StageSnapshot {
    draftRows: SheetAttemptDraft[];
    deletedIds: string[];
    dirtyCells: string[];
  }
  const [stageUndo, setStageUndo] = useState<StageSnapshot[]>([]);
  const [stageRedo, setStageRedo] = useState<StageSnapshot[]>([]);

  const resetStageForStudent = useCallback(
    (stuId: string) => {
      setDraftRows(buildBaseRows(stuId));
      setDeletedIds(new Set());
      setDirtyCells(new Set());
      setCellErrors({});
      setSelectedIds(new Set());
      setStageUndo([]);
      setStageRedo([]);
    },
    [buildBaseRows]
  );

  useEffect(() => {
    if (activeStudent) {
      resetStageForStudent(activeStudent.id);
    } else {
      setDraftRows([]);
      setDeletedIds(new Set());
      setDirtyCells(new Set());
      setCellErrors({});
      setSelectedIds(new Set());
      setStageUndo([]);
      setStageRedo([]);
    }
  }, [activeStudent?.id, resetStageForStudent]);

  const hasUnsavedChanges = dirtyCells.size > 0 || deletedIds.size > 0 || draftRows.some((r) => r._isNew);

  useEffect(() => {
    onDirtyChange?.(hasUnsavedChanges);
  }, [hasUnsavedChanges, onDirtyChange]);

  const pushStageSnapshot = useCallback(() => {
    setStageUndo((prev) => [
      ...prev.slice(-24),
      {
        draftRows: JSON.parse(JSON.stringify(draftRows)),
        deletedIds: Array.from(deletedIds),
        dirtyCells: Array.from(dirtyCells),
      },
    ]);
    setStageRedo([]);
  }, [deletedIds, dirtyCells, draftRows]);

  const revalidateDrafts = useCallback((nextRows: SheetAttemptDraft[]) => {
    const errors: Record<string, string> = {};
    const fields = ['semester', 'subjectCode', 'grade', 'attemptType', 'examMonthYear', 'academicYear'];
    nextRows.forEach((row) => {
      fields.forEach((f) => {
        const err = validateTableCell('result_attempts', row.id, f, row[f], nextRows);
        if (err) errors[`${row.id}:${f}`] = err;
      });
    });
    setCellErrors(errors);
  }, []);

  const applyUpdates = useCallback(
    (updates: { rowId: string; colKey: string; value: unknown }[]) => {
      if (!isAdmin || updates.length === 0) return;
      pushStageSnapshot();

      const nextDirty = new Set(dirtyCells);
      const nextRows = draftRows.map((row) => {
        const rowUpdates = updates.filter((u) => u.rowId === row.id);
        if (rowUpdates.length === 0) return row;
        const updated: SheetAttemptDraft = { ...row };
        for (const u of rowUpdates) {
          let val = u.value;
          if (u.colKey === 'grade') {
            val = normalizeGradeInput(val);
            updated.statusLabel = getStatusForGrade(String(val));
          } else if (u.colKey === 'subjectCode') {
            const code = String(val || '').trim().toUpperCase();
            val = code;
            const subj = subjectMap.get(code);
            if (subj) {
              updated.courseName = subj.name;
              updated.credits = Number(subj.credits);
              updated.semester = subj.semester;
              nextDirty.add(`${row.id}:semester`);
            }
          } else if (u.colKey === 'semester') {
            val = Number(val);
          }
          updated[u.colKey] = val;
          nextDirty.add(`${row.id}:${u.colKey}`);
        }
        return updated;
      });

      setDraftRows(nextRows);
      setDirtyCells(nextDirty);
      revalidateDrafts(nextRows);
    },
    [dirtyCells, draftRows, isAdmin, pushStageSnapshot, revalidateDrafts, subjectMap]
  );

  const handleAddSittingRow = (attemptType: 'supplementary' | 'revaluation', anchorId?: string, pos?: 'above' | 'below') => {
    if (!isAdmin || !activeStudent) return;
    pushStageSnapshot();

    const defaultSubj = subjects[0];
    const newId = `temp_att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newRow: SheetAttemptDraft = {
      id: newId,
      studentId: activeStudent.id,
      registerNumber: activeStudent.registerNumber,
      subjectCode: defaultSubj?.code || 'MAT101',
      courseName: defaultSubj?.name || 'LINEAR ALGEBRA AND CALCULUS',
      credits: defaultSubj ? Number(defaultSubj.credits) : 4,
      semester: defaultSubj?.semester || 1,
      academicYear: '2025-2026',
      examMonthYear: 'June 2026',
      attemptType,
      grade: 'P',
      statusLabel: 'Pass',
      timestamp: new Date().toISOString(),
      _isNew: true,
    };

    const nextRows = [...draftRows];
    if (anchorId) {
      const idx = nextRows.findIndex((r) => r.id === anchorId);
      if (idx >= 0) {
        nextRows.splice(pos === 'above' ? idx : idx + 1, 0, newRow);
      } else {
        nextRows.push(newRow);
      }
    } else {
      nextRows.push(newRow);
    }

    const nextDirty = new Set(dirtyCells);
    nextDirty.add(`${newId}:grade`);
    setDraftRows(nextRows);
    setDirtyCells(nextDirty);
    revalidateDrafts(nextRows);
  };

  const handlePromoteBottomNewRow = (colKey: string, value: unknown) => {
    if (!isAdmin || !activeStudent) return;
    pushStageSnapshot();
    const defaultSubj = subjects[0];
    const newId = `temp_att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newRow: SheetAttemptDraft = {
      id: newId,
      studentId: activeStudent.id,
      registerNumber: activeStudent.registerNumber,
      subjectCode: defaultSubj?.code || 'MAT101',
      courseName: defaultSubj?.name || 'MATHEMATICS',
      credits: defaultSubj ? Number(defaultSubj.credits) : 4,
      semester: defaultSubj?.semester || 1,
      academicYear: '2025-2026',
      examMonthYear: 'Dec 2025',
      attemptType: 'supplementary',
      grade: 'P',
      statusLabel: 'Pass',
      timestamp: new Date().toISOString(),
      _isNew: true,
    };
    if (colKey === 'grade') {
      newRow.grade = normalizeGradeInput(value);
      newRow.statusLabel = getStatusForGrade(String(newRow.grade));
    } else if (colKey === 'subjectCode') {
      const code = String(value || '').trim().toUpperCase();
      newRow.subjectCode = code;
      const subj = subjectMap.get(code);
      if (subj) {
        newRow.courseName = subj.name;
        newRow.credits = Number(subj.credits);
        newRow.semester = subj.semester;
      }
    } else if (colKey === 'semester') {
      newRow.semester = Number(value);
    } else {
      newRow[colKey] = value;
    }

    const nextRows = [...draftRows, newRow];
    const nextDirty = new Set(dirtyCells);
    nextDirty.add(`${newId}:${colKey}`);
    setDraftRows(nextRows);
    setDirtyCells(nextDirty);
    revalidateDrafts(nextRows);
  };

  const handleDeleteRows = (idsToRemove: string[]) => {
    if (!isAdmin || idsToRemove.length === 0) return;
    pushStageSnapshot();

    const removeSet = new Set(idsToRemove);
    const nextDeleted = new Set(deletedIds);
    idsToRemove.forEach((id) => {
      if (!id.startsWith('temp_att_')) {
        nextDeleted.add(id);
      }
    });

    const nextRows = draftRows.filter((r) => !removeSet.has(r.id));
    setDraftRows(nextRows);
    setDeletedIds(nextDeleted);
    setSelectedIds(new Set());
    revalidateDrafts(nextRows);
  };

  const handleStageUndo = () => {
    if (stageUndo.length > 0) {
      const snap = stageUndo[stageUndo.length - 1];
      setStageRedo((prev) => [
        ...prev,
        {
          draftRows: JSON.parse(JSON.stringify(draftRows)),
          deletedIds: Array.from(deletedIds),
          dirtyCells: Array.from(dirtyCells),
        },
      ]);
      setStageUndo((prev) => prev.slice(0, -1));
      setDraftRows(snap.draftRows);
      setDeletedIds(new Set(snap.deletedIds));
      setDirtyCells(new Set(snap.dirtyCells));
      revalidateDrafts(snap.draftRows);
      return;
    }
    const res = dbService.undoLastChange({ id: 'u_admin_1', name: 'Academic Cell Admin', role: currentRole });
    if (res.ok && activeStudent) {
      setDbTick((t) => t + 1);
      onNotice('success', `Undid: ${res.data}`);
    } else if (!res.ok) {
      onNotice('error', res.error || 'Nothing to undo');
    }
  };

  const handleStageRedo = () => {
    if (stageRedo.length > 0) {
      const snap = stageRedo[stageRedo.length - 1];
      setStageUndo((prev) => [
        ...prev,
        {
          draftRows: JSON.parse(JSON.stringify(draftRows)),
          deletedIds: Array.from(deletedIds),
          dirtyCells: Array.from(dirtyCells),
        },
      ]);
      setStageRedo((prev) => prev.slice(0, -1));
      setDraftRows(snap.draftRows);
      setDeletedIds(new Set(snap.deletedIds));
      setDirtyCells(new Set(snap.dirtyCells));
      revalidateDrafts(snap.draftRows);
      return;
    }
    const res = dbService.redoLastChange({ id: 'u_admin_1', name: 'Academic Cell Admin', role: currentRole });
    if (res.ok && activeStudent) {
      setDbTick((t) => t + 1);
      onNotice('success', `Redid: ${res.data}`);
    } else if (!res.ok) {
      onNotice('error', res.error || 'Nothing to redo');
    }
  };

  const handleSaveChanges = () => {
    if (!isAdmin || !activeStudent) return;
    if (Object.keys(cellErrors).length > 0) {
      onNotice('error', 'Fix validation errors highlighted in red before saving.');
      return;
    }

    const ops: BatchCommitOp[] = [];
    deletedIds.forEach((id) => {
      ops.push({ type: 'delete', id });
    });

    draftRows.forEach((row) => {
      if (row._isNew) {
        ops.push({
          type: 'create',
          tempId: row.id,
          payload: {
            studentId: activeStudent.id,
            subjectCode: row.subjectCode,
            semester: Number(row.semester),
            academicYear: row.academicYear,
            examMonthYear: row.examMonthYear,
            attemptType: row.attemptType,
            grade: row.grade,
          },
        });
      } else {
        const editableFields = ['subjectCode', 'semester', 'grade', 'attemptType', 'examMonthYear', 'academicYear'];
        editableFields.forEach((field) => {
          if (dirtyCells.has(`${row.id}:${field}`)) {
            ops.push({ type: 'update', id: row.id, field, value: row[field] });
          }
        });
      }
    });

    if (ops.length === 0) return;

    const res = dbService.adminBatchCommit('result_attempts', ops, {
      id: 'u_admin_1',
      name: 'Academic Cell Admin',
      role: currentRole,
    });
    if (!res.ok) {
      if (res.data?.cellErrors && Object.keys(res.data.cellErrors).length > 0) {
        setCellErrors((prev) => ({ ...prev, ...res.data!.cellErrors }));
      }
      onNotice('error', res.error || 'Failed to commit student results batch.');
      return;
    }

    setDbTick((t) => t + 1);
    onNotice(
      'success',
      `Saved ${ops.length} change(s) for ${activeStudent.registerNumber} and recalculated SGPA/CGPA — Affects Templates: 1, 2, 3, 4, 5`
    );
  };

  const columns = useMemo<SpreadsheetColumn[]>(
    () => [
      {
        key: 'semester',
        label: 'Sem',
        width: 60,
        minWidth: 46,
        flex: 0.52,
        pinned: 'left',
        align: 'center',
        editable: true,
        inputType: 'select',
        getOptions: () => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: `S${n}` })),
        formatDisplay: (r) => formatSemesterLabel(r.semester),
      },
      {
        key: 'subjectCode',
        label: 'Course Code',
        width: 98,
        minWidth: 78,
        flex: 0.88,
        pinned: 'left',
        editable: true,
        inputType: 'select',
        getOptions: () => subjects.map((s) => ({ value: s.code, label: s.code })),
      },
      {
        key: 'courseName',
        label: 'Course Name',
        width: 210,
        minWidth: 125,
        flex: 1.85,
        editable: false,
        inputType: 'readonly',
      },
      {
        key: 'credits',
        label: 'Credits',
        width: 66,
        minWidth: 50,
        flex: 0.56,
        align: 'center',
        editable: false,
        inputType: 'number',
      },
      {
        key: 'grade',
        label: 'Grade',
        width: 68,
        minWidth: 52,
        flex: 0.58,
        align: 'center',
        editable: true,
        inputType: 'select',
        getOptions: () =>
          ['O', 'A+', 'A', 'B+', 'B', 'C+', 'C', 'D', 'P', 'F', 'FE', 'Absent', 'TBP*'].map((g) => ({
            value: g,
            label: g,
          })),
      },
      {
        key: 'attemptType',
        label: 'Sitting',
        width: 108,
        minWidth: 82,
        flex: 0.95,
        editable: true,
        inputType: 'select',
        getOptions: () => [
          { value: 'regular', label: 'regular' },
          { value: 'supplementary', label: 'supplementary' },
          { value: 'revaluation', label: 'revaluation' },
        ],
      },
      {
        key: 'statusLabel',
        label: 'Status',
        width: 74,
        minWidth: 56,
        flex: 0.65,
        align: 'center',
        editable: false,
        inputType: 'readonly',
      },
      {
        key: 'examMonthYear',
        label: 'Result Date',
        width: 96,
        minWidth: 74,
        flex: 0.85,
        editable: true,
        inputType: 'text',
        placeholder: 'June 2026',
      },
      {
        key: 'academicYear',
        label: 'Academic Year',
        width: 96,
        minWidth: 74,
        flex: 0.85,
        editable: true,
        inputType: 'text',
        placeholder: '2025-2026',
      },
    ],
    [subjects]
  );

  const newRowIds = useMemo(
    () => new Set(draftRows.filter((r) => r._isNew).map((r) => r.id)),
    [draftRows]
  );

  const bottomNewRowTemplate = useMemo(
    () => ({
      attemptType: 'supplementary',
      examMonthYear: 'June 2026',
      academicYear: '2025-2026',
    }),
    []
  );

  return (
    <div className="space-y-4">
      {/* Student Picker & Action Bar */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                value={studentFilter}
                onChange={(e) => setStudentFilter(e.target.value)}
                placeholder="Filter student list..."
                className="w-full text-xs pl-8 pr-2.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <select
              value={activeStudent?.id || ''}
              onChange={(e) => {
                if (hasUnsavedChanges) {
                  onNotice('error', 'Save or Discard unsaved edits before switching student.');
                  return;
                }
                setSelectedStudentId(e.target.value);
              }}
              className="text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 min-w-[260px]"
            >
              {filteredStudents.length === 0 ? (
                <option value="">No students uploaded yet</option>
              ) : (
                filteredStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.registerNumber} — {s.name} ({s.branchCode}, {s.batchName})
                  </option>
                ))
              )}
            </select>

            {activeStudent && (
              <span className="text-xs text-slate-500">
                Adm No: {activeStudent.admissionNumber || '—'} · Batch: {activeStudent.batchName}
              </span>
            )}
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!activeStudent}
                onClick={() => handleAddSittingRow('supplementary')}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Supplementary
              </button>
              <button
                type="button"
                disabled={!activeStudent}
                onClick={() => handleAddSittingRow('revaluation')}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Revaluation
              </button>

              <button
                type="button"
                onClick={handleStageUndo}
                disabled={stageUndo.length === 0 && !dbService.canUndo()}
                className="flex items-center gap-1 px-2.5 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-40 cursor-pointer"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo
              </button>
              <button
                type="button"
                onClick={handleStageRedo}
                disabled={stageRedo.length === 0 && !dbService.canRedo()}
                className="flex items-center gap-1 px-2.5 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-40 cursor-pointer"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-3.5 h-3.5" />
                Redo
              </button>

              {hasUnsavedChanges && (
                <button
                  type="button"
                  onClick={() => activeStudent && resetStageForStudent(activeStudent.id)}
                  className="flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Discard
                </button>
              )}

              <button
                type="button"
                onClick={handleSaveChanges}
                disabled={!hasUnsavedChanges || Object.keys(cellErrors).length > 0}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save Changes
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Full-Width Large Spreadsheet Table */}
      <div className="space-y-2 w-full">
        <SpreadsheetGrid
          rows={draftRows}
          columns={columns}
          isAdmin={isAdmin}
          dirtyCells={dirtyCells}
          newRowIds={newRowIds}
          cellErrors={cellErrors}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          onCellCommit={(rowId, colKey, val) => applyUpdates([{ rowId, colKey, value: val }])}
          onBatchCellUpdates={applyUpdates}
          onPromoteBottomNewRow={handlePromoteBottomNewRow}
          onInsertRowRelative={(id, pos) => handleAddSittingRow('supplementary', id, pos)}
          onDeleteRows={handleDeleteRows}
          onUndo={handleStageUndo}
          onRedo={handleStageRedo}
          enableBottomNewRow={isAdmin}
          bottomNewRowTemplate={bottomNewRowTemplate}
          heightPx={660}
          onNotice={onNotice}
        />
        <p className="text-[11px] text-slate-500">
          Original sittings remain untouched when you add Supplementary or Revaluation rows. Click Save Changes to commit.
        </p>
      </div>
    </div>
  );
};

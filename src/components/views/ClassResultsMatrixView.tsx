/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { dbService, BatchCommitOp } from '../../services/db';
import { normalizeCsDivision } from '../../services/branchGrouping';
import { GradeLetter, ResultAttempt, UserRole, VALID_EDITABLE_GRADES, BranchCode } from '../../types';
import { SpreadsheetGrid, SpreadsheetColumn } from '../grid/SpreadsheetGrid';
import { normalizeGradeInput, validateGradeCell } from '../grid/gridValidation';
import { Save, RotateCcw, Undo2, Redo2 } from 'lucide-react';

interface ClassResultsMatrixViewProps {
  isAdmin: boolean;
  currentRole: UserRole;
  onNotice: (type: 'success' | 'error', text: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const ClassResultsMatrixView: React.FC<ClassResultsMatrixViewProps> = ({
  isAdmin,
  currentRole,
  onNotice,
  onDirtyChange,
}) => {
  const [dbTick, setDbTick] = useState(0);
  const batches = useMemo(() => dbService.getBatches(), [dbTick]);
  const branches = useMemo(() => dbService.getBranches(), [dbTick]);
  const subjects = useMemo(() => dbService.getSubjects(), [dbTick]);
  const students = useMemo(() => dbService.getStudents(), [dbTick]);
  const attempts = useMemo(() => dbService.getAttempts(), [dbTick]);

  const [selectedBatch, setSelectedBatch] = useState<string>(() => batches[0]?.name || '');
  const [selectedBranch, setSelectedBranch] = useState<BranchCode | string>(
    () => (branches[0]?.code as BranchCode) || 'CS'
  );
  const [selectedDivision, setSelectedDivision] = useState<string>('');
  const [selectedSemester, setSelectedSemester] = useState<number>(1);
  const [writeMode, setWriteMode] = useState<'update_latest' | 'add_supplementary'>('update_latest');
  const [examSession, setExamSession] = useState<string>('Dec 2025');
  const [academicYear, setAcademicYear] = useState<string>('2025-2026');

  const cohortStudents = useMemo(() => {
    return students
      .filter((s) => {
        if (s.batchName !== selectedBatch) return false;
        if (s.branchCode !== selectedBranch) return false;
        if (selectedDivision && normalizeCsDivision(s.division) !== selectedDivision) return false;
        return true;
      })
      .sort((a, b) => a.registerNumber.localeCompare(b.registerNumber));
  }, [students, selectedBatch, selectedBranch, selectedDivision]);

  const semesterCourses = useMemo(() => {
    const courseCodes = new Set<string>();
    const cohortIds = new Set(cohortStudents.map((s) => s.id));

    attempts.forEach((a) => {
      if (cohortIds.has(a.studentId) && a.semester === selectedSemester) {
        courseCodes.add(a.subjectCode);
      }
    });

    subjects.forEach((s) => {
      if (s.semester === selectedSemester && (!s.branchCode || s.branchCode === selectedBranch)) {
        courseCodes.add(s.code);
      }
    });

    const subjectMap = new Map(subjects.map((s) => [s.code, s]));
    return Array.from(courseCodes)
      .sort()
      .map((code) => ({
        code,
        name: subjectMap.get(code)?.name || code,
        credits: subjectMap.get(code)?.credits ?? 4,
      }));
  }, [attempts, cohortStudents, selectedBranch, selectedSemester, subjects]);

  const hasDivisions = useMemo(() => {
    return (
      selectedBranch === 'CS' &&
      students.some(
        (s) => s.branchCode === 'CS' && s.batchName === selectedBatch && Boolean(normalizeCsDivision(s.division))
      )
    );
  }, [selectedBatch, selectedBranch, students]);

  // Build baseline matrix cells & attempt ID lookup
  const buildBaseline = useCallback(() => {
    const latestAttemptMap = new Map<string, ResultAttempt>();
    const stuIds = new Set(cohortStudents.map((s) => s.id));
    attempts
      .filter((a) => stuIds.has(a.studentId) && a.semester === selectedSemester)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .forEach((a) => {
        latestAttemptMap.set(`${a.studentId}:${a.subjectCode}`, a);
      });

    const rows = cohortStudents.map((s) => {
      const base: Record<string, unknown> = {
        id: s.id,
        registerNumber: s.registerNumber,
        studentName: s.name,
      };
      semesterCourses.forEach((c) => {
        const latest = latestAttemptMap.get(`${s.id}:${c.code}`);
        base[c.code] = latest ? latest.grade : '';
      });
      return base;
    });

    return { rows, latestAttemptMap };
  }, [attempts, cohortStudents, selectedSemester, semesterCourses]);

  const [{ rows: baselineRows, latestAttemptMap }, setBaselineState] = useState(() => buildBaseline());
  const [draftRows, setDraftRows] = useState<Record<string, unknown>[]>(() => baselineRows);
  const [dirtyCells, setDirtyCells] = useState<Set<string>>(new Set());
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});

  interface MatrixSnap {
    draftRows: Record<string, unknown>[];
    dirtyCells: string[];
  }
  const [undoStack, setUndoStack] = useState<MatrixSnap[]>([]);
  const [redoStack, setRedoStack] = useState<MatrixSnap[]>([]);

  const rebuildFromDb = useCallback(() => {
    const nextBase = buildBaseline();
    setBaselineState(nextBase);
    setDraftRows(nextBase.rows);
    setDirtyCells(new Set());
    setCellErrors({});
    setUndoStack([]);
    setRedoStack([]);
  }, [buildBaseline]);

  useEffect(() => {
    rebuildFromDb();
  }, [rebuildFromDb]);

  useEffect(() => {
    onDirtyChange?.(dirtyCells.size > 0);
  }, [dirtyCells.size, onDirtyChange]);

  const computeStandingForRow = useCallback(
    (row: Record<string, unknown>): { sgpa: string; backlogs: number } => {
      const stuId = String(row.id);
      const stu = cohortStudents.find((s) => s.id === stuId);
      const simulated: ResultAttempt[] = [];
      semesterCourses.forEach((c) => {
        const g = normalizeGradeInput(row[c.code]) as GradeLetter;
        if (g && VALID_EDITABLE_GRADES.includes(g)) {
          simulated.push({
            id: `sim_${stuId}_${c.code}`,
            studentId: stuId,
            registerNumber: String(row.registerNumber),
            subjectCode: c.code,
            semester: selectedSemester,
            academicYear,
            examMonthYear: examSession,
            attemptType: 'regular',
            grade: g,
            gradePoint: 0,
            isPass: false,
            earnedCredits: 0,
            timestamp: new Date().toISOString(),
          });
        }
      });
      const standing = dbService.computeLiveStudentStanding(simulated, stu?.batchName);
      const semStat = standing.semesters.find((s) => s.semester === selectedSemester);
      return {
        sgpa: semStat ? semStat.effectiveSgpa.toFixed(2) : '0.00',
        backlogs: semStat ? semStat.activeBacklogs : 0,
      };
    },
    [academicYear, cohortStudents, examSession, selectedSemester, semesterCourses]
  );

  const enrichedRows = useMemo(() => {
    return draftRows.map((row) => {
      const stats = computeStandingForRow(row);
      return {
        ...row,
        _semSgpa: stats.sgpa,
        _semBacklogs: stats.backlogs,
      };
    });
  }, [computeStandingForRow, draftRows]);

  const validateAllCells = useCallback(
    (rowsToCheck: Record<string, unknown>[]) => {
      const nextErrors: Record<string, string> = {};
      rowsToCheck.forEach((row) => {
        const rowId = String(row.id);
        semesterCourses.forEach((c) => {
          const val = row[c.code];
          if (dirtyCells.has(`${rowId}:${c.code}`) || (val !== '' && val !== undefined)) {
            const err = validateGradeCell(val);
            if (err) nextErrors[`${rowId}:${c.code}`] = err;
          }
        });
      });
      setCellErrors(nextErrors);
    },
    [dirtyCells, semesterCourses]
  );

  const applyMatrixUpdates = useCallback(
    (updates: { rowId: string; colKey: string; value: unknown }[]) => {
      if (!isAdmin || updates.length === 0) return;

      setUndoStack((prev) => [
        ...prev.slice(-24),
        { draftRows: JSON.parse(JSON.stringify(draftRows)), dirtyCells: Array.from(dirtyCells) },
      ]);
      setRedoStack([]);

      const nextDirty = new Set(dirtyCells);
      const nextRows = draftRows.map((row) => {
        const matching = updates.filter((u) => u.rowId === String(row.id));
        if (matching.length === 0) return row;
        const copy = { ...row };
        matching.forEach((u) => {
          const normalized = normalizeGradeInput(u.value);
          copy[u.colKey] = normalized;
          nextDirty.add(`${row.id}:${u.colKey}`);
        });
        return copy;
      });

      setDraftRows(nextRows);
      setDirtyCells(nextDirty);

      // Revalidate
      const nextErrors: Record<string, string> = {};
      nextRows.forEach((row) => {
        const rowId = String(row.id);
        semesterCourses.forEach((c) => {
          if (nextDirty.has(`${rowId}:${c.code}`) || (row[c.code] !== '' && row[c.code] !== undefined)) {
            const err = validateGradeCell(row[c.code]);
            if (err) nextErrors[`${rowId}:${c.code}`] = err;
          }
        });
      });
      setCellErrors(nextErrors);
    },
    [dirtyCells, draftRows, isAdmin, semesterCourses]
  );

  const handleUndo = () => {
    if (undoStack.length > 0) {
      const snap = undoStack[undoStack.length - 1];
      setRedoStack((prev) => [
        ...prev,
        { draftRows: JSON.parse(JSON.stringify(draftRows)), dirtyCells: Array.from(dirtyCells) },
      ]);
      setUndoStack((prev) => prev.slice(0, -1));
      setDraftRows(snap.draftRows);
      setDirtyCells(new Set(snap.dirtyCells));
      validateAllCells(snap.draftRows);
      return;
    }
    const res = dbService.undoLastChange({ id: 'u_admin_1', name: 'Academic Cell Admin', role: currentRole });
    if (res.ok) {
      setDbTick((t) => t + 1);
      onNotice('success', `Undid: ${res.data}`);
    } else {
      onNotice('error', res.error || 'Nothing to undo');
    }
  };

  const handleRedo = () => {
    if (redoStack.length > 0) {
      const snap = redoStack[redoStack.length - 1];
      setUndoStack((prev) => [
        ...prev,
        { draftRows: JSON.parse(JSON.stringify(draftRows)), dirtyCells: Array.from(dirtyCells) },
      ]);
      setRedoStack((prev) => prev.slice(0, -1));
      setDraftRows(snap.draftRows);
      setDirtyCells(new Set(snap.dirtyCells));
      validateAllCells(snap.draftRows);
      return;
    }
    const res = dbService.redoLastChange({ id: 'u_admin_1', name: 'Academic Cell Admin', role: currentRole });
    if (res.ok) {
      setDbTick((t) => t + 1);
      onNotice('success', `Redid: ${res.data}`);
    } else {
      onNotice('error', res.error || 'Nothing to redo');
    }
  };

  const handleSaveChanges = () => {
    if (!isAdmin) return;
    if (Object.keys(cellErrors).length > 0) {
      onNotice('error', 'Fix invalid grade cells before saving.');
      return;
    }

    const ops: BatchCommitOp[] = [];
    for (const row of draftRows) {
      const stuId = String(row.id);
      for (const course of semesterCourses) {
        const key = `${stuId}:${course.code}`;
        if (!dirtyCells.has(key)) continue;
        const gradeVal = normalizeGradeInput(row[course.code]);
        const existingAttempt = latestAttemptMap.get(key);

        if (!gradeVal) {
          if (existingAttempt) {
            ops.push({ type: 'delete', id: existingAttempt.id });
          }
          continue;
        }

        if (existingAttempt && writeMode === 'update_latest') {
          if (existingAttempt.grade !== gradeVal) {
            ops.push({ type: 'update', id: existingAttempt.id, field: 'grade', value: gradeVal });
          }
        } else {
          // Create new attempt: supplementary if existing sitting already exists and mode preserves original, otherwise regular
          ops.push({
            type: 'create',
            tempId: `matrix_${key}`,
            payload: {
              studentId: stuId,
              subjectCode: course.code,
              semester: selectedSemester,
              academicYear,
              examMonthYear: examSession,
              attemptType: existingAttempt ? 'supplementary' : 'regular',
              grade: gradeVal,
            },
          });
        }
      }
    }

    if (ops.length === 0) {
      setDirtyCells(new Set());
      return;
    }

    const res = dbService.adminBatchCommit('result_attempts', ops, {
      id: 'u_admin_1',
      name: 'Academic Cell Admin',
      role: currentRole,
    });

    if (!res.ok) {
      onNotice('error', res.error || 'Failed to save class matrix changes.');
      return;
    }

    setDbTick((t) => t + 1);
    onNotice(
      'success',
      `Saved ${ops.length} grade change(s) for ${selectedBranch} ${selectedBatch} S${selectedSemester} — Affects Templates: 1, 2, 3, 4, 5`
    );
  };

  const columns = useMemo<SpreadsheetColumn[]>(() => {
    const baseCols: SpreadsheetColumn[] = [
      {
        key: 'registerNumber',
        label: 'Register No',
        width: 118,
        minWidth: 92,
        flex: 1.1,
        pinned: 'left',
        editable: false,
        inputType: 'readonly',
      },
      {
        key: 'studentName',
        label: 'Student Name',
        width: 175,
        minWidth: 115,
        flex: 1.6,
        pinned: 'left',
        editable: false,
        inputType: 'readonly',
      },
    ];

    const courseCols: SpreadsheetColumn[] = semesterCourses.map((c) => ({
      key: c.code,
      label: c.code,
      width: 78,
      minWidth: 62,
      flex: 0.75,
      align: 'center',
      editable: true,
      inputType: 'select',
      getOptions: () => [
        { value: '', label: '—' },
        ...VALID_EDITABLE_GRADES.map((g) => ({ value: g, label: g })),
      ],
    }));

    const trailingCols: SpreadsheetColumn[] = [
      {
        key: '_semSgpa',
        label: 'SGPA',
        width: 68,
        minWidth: 52,
        flex: 0.6,
        align: 'center',
        editable: false,
        inputType: 'readonly',
      },
      {
        key: '_semBacklogs',
        label: 'Backlogs',
        width: 74,
        minWidth: 56,
        flex: 0.65,
        align: 'center',
        editable: false,
        inputType: 'readonly',
      },
    ];

    return [...baseCols, ...courseCols, ...trailingCols];
  }, [semesterCourses]);

  return (
    <div className="space-y-4">
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedBatch}
              onChange={(e) => {
                if (dirtyCells.size > 0) {
                  onNotice('error', 'Save or Discard unsaved matrix edits before changing Batch.');
                  return;
                }
                setSelectedBatch(e.target.value);
              }}
              className="text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-2"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.name}>
                  Batch: {b.name}
                </option>
              ))}
            </select>

            <select
              value={selectedBranch}
              onChange={(e) => {
                if (dirtyCells.size > 0) {
                  onNotice('error', 'Save or Discard unsaved matrix edits before changing Branch.');
                  return;
                }
                setSelectedBranch(e.target.value);
                setSelectedDivision('');
              }}
              className="text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-2"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.code}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>

            {hasDivisions && (
              <select
                value={selectedDivision}
                onChange={(e) => setSelectedDivision(e.target.value)}
                className="text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-2"
              >
                <option value="">All Sections</option>
                <option value="A Batch">A Batch</option>
                <option value="B Batch">B Batch</option>
              </select>
            )}

            <select
              value={selectedSemester}
              onChange={(e) => {
                if (dirtyCells.size > 0) {
                  onNotice('error', 'Save or Discard unsaved matrix edits before changing Semester.');
                  return;
                }
                setSelectedSemester(Number(e.target.value));
              }}
              className="text-xs font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-2"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                <option key={s} value={s}>
                  Semester S{s}
                </option>
              ))}
            </select>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0 && !dbService.canUndo()}
                className="flex items-center gap-1 px-2.5 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0 && !dbService.canRedo()}
                className="flex items-center gap-1 px-2.5 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
                Redo
              </button>
              {dirtyCells.size > 0 && (
                <button
                  type="button"
                  onClick={rebuildFromDb}
                  className="flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Discard
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveChanges}
                disabled={dirtyCells.size === 0 || Object.keys(cellErrors).length > 0}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save Changes ({dirtyCells.size})
              </button>
            </div>
          )}
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-500">Edit Mode:</span>
              <select
                value={writeMode}
                onChange={(e) => setWriteMode(e.target.value as 'update_latest' | 'add_supplementary')}
                className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1 text-xs"
              >
                <option value="update_latest">Update existing / create regular if missing</option>
                <option value="add_supplementary">Record as new supplementary sitting (preserve regular)</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">Session:</span>
              <input
                type="text"
                value={examSession}
                onChange={(e) => setExamSession(e.target.value)}
                className="w-24 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">AY:</span>
              <input
                type="text"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="w-24 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1 text-xs"
              />
            </div>
            <span className="text-slate-500 ml-auto">
              {cohortStudents.length} student(s) × {semesterCourses.length} course(s)
            </span>
          </div>
        )}
      </div>

      <SpreadsheetGrid
        rows={enrichedRows}
        columns={columns}
        isAdmin={isAdmin}
        dirtyCells={dirtyCells}
        cellErrors={cellErrors}
        allowRowSelection={false}
        allowInsertRow={false}
        allowDeleteRow={false}
        onCellCommit={(rowId, colKey, val) => applyMatrixUpdates([{ rowId, colKey, value: val }])}
        onBatchCellUpdates={applyMatrixUpdates}
        onUndo={handleUndo}
        onRedo={handleRedo}
        heightPx={540}
        onNotice={onNotice}
      />

      <p className="text-[11px] text-slate-500">
        Tip: Select a grade cell or column and press Ctrl+V to paste a column or block of grades directly from Excel.
      </p>
    </div>
  );
};

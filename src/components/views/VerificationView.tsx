/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { dbService, isPlaceholderStudentName, formatReportStudentName } from '../../services/db';
import { MatchReviewPanel } from './MatchReviewPanel';
import { DiagnosticCleanupPanel } from './DiagnosticCleanupPanel';
import { Search, CheckCircle2, RefreshCw } from 'lucide-react';

type VerificationTab = 'review' | 'diagnostic' | 'completeness';
type IssueFilter = 'all' | 'pending-reg' | 'missing-name' | 'unassigned-meta' | 'no-attempts';

interface VerificationViewProps {
  onNavigateToIngestion?: (target?: { batchName?: string; branchCode?: string }) => void;
}

export const VerificationView: React.FC<VerificationViewProps> = ({
  onNavigateToIngestion,
}) => {
  const [activeTab, setActiveTab] = useState<VerificationTab>('diagnostic');
  const [, setTick] = useState(0);
  const [filter, setFilter] = useState<IssueFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [regInputs, setRegInputs] = useState<Record<string, string>>({});
  const [admInputs, setAdmInputs] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    return dbService.subscribe(() => setTick((t) => t + 1));
  }, []);

  const pendingReviewCount =
    dbService.getPdfReviewQueue(false).length + dbService.getExistingPendingMatchProposals().length;
  const students = dbService.getStudents();
  const attempts = dbService.getAttempts();

  const adminUser = {
    id: 'u_admin_1',
    name: 'Academic Cell Admin',
  };

  const attemptCountByStudent = new Map<string, number>();
  attempts.forEach((a) => {
    attemptCountByStudent.set(a.studentId, (attemptCountByStudent.get(a.studentId) || 0) + 1);
  });

  const rowsWithIssues = students
    .map((student) => {
      const pendingReg = student.registerNumber.startsWith('PENDING-');
      const missingName = !student.name?.trim() || isPlaceholderStudentName(student.name);
      const unassignedMeta =
        !student.branchCode ||
        student.branchCode === 'UNASSIGNED' ||
        !student.batchName ||
        student.batchName === 'Unassigned';
      const attemptCount = attemptCountByStudent.get(student.id) || 0;
      const noAttempts = attemptCount === 0;

      const issues: string[] = [];
      if (pendingReg) issues.push('Pending Register No');
      if (missingName) issues.push('Missing / Placeholder Name');
      if (unassignedMeta) issues.push('Unassigned Branch/Batch');
      if (noAttempts) issues.push('No Exam Results');

      return {
        student,
        pendingReg,
        missingName,
        unassignedMeta,
        noAttempts,
        attemptCount,
        issues,
      };
    })
    .filter((item) => item.issues.length > 0);

  const filteredRows = rowsWithIssues.filter((item) => {
    if (filter === 'pending-reg' && !item.pendingReg) return false;
    if (filter === 'missing-name' && !item.missingName) return false;
    if (filter === 'unassigned-meta' && !item.unassignedMeta) return false;
    if (filter === 'no-attempts' && !item.noAttempts) return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const s = item.student;
      return (
        s.name.toLowerCase().includes(q) ||
        s.registerNumber.toLowerCase().includes(q) ||
        (s.admissionNumber || '').toLowerCase().includes(q) ||
        s.branchCode.toLowerCase().includes(q) ||
        s.batchName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 5000);
  };

  const handleAssignReg = (studentId: string) => {
    const val = (regInputs[studentId] || '').trim().toUpperCase();
    const res = dbService.assignRegisterNumber(studentId, val, adminUser);
    showNotice(`${res.message} — Affects Templates: 2, 3, 4, 5`);
  };

  const handleSaveAdm = (studentId: string) => {
    const val = (admInputs[studentId] || '').trim();
    if (!val) return;
    dbService.updateStudentDetails(studentId, { admissionNumber: val }, adminUser);
    showNotice(`Saved Admission No ${val} — Affects Templates: 2, 3, 4, 5`);
  };

  const handleRecalculateAll = () => {
    const count = dbService.recalculateAllStandings(adminUser);
    showNotice(`Recalculated CGPA & backlog standings for ${count} students — Affects Templates: 1, 2, 3, 4, 5`);
  };

  const counts = {
    all: rowsWithIssues.length,
    pendingReg: rowsWithIssues.filter((r) => r.pendingReg).length,
    missingName: rowsWithIssues.filter((r) => r.missingName).length,
    unassignedMeta: rowsWithIssues.filter((r) => r.unassignedMeta).length,
    noAttempts: rowsWithIssues.filter((r) => r.noAttempts).length,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Data Verification &amp; Cleanup
          </h1>

          <div className="inline-flex items-center p-1 bg-slate-200/80 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('review')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'review'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Match Review ({pendingReviewCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('diagnostic')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'diagnostic'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Verification &amp; Cleanup
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('completeness')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'completeness'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Record Completeness ({counts.all})
            </button>
          </div>
        </div>

        <button
          onClick={handleRecalculateAll}
          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Recalculate Standings</span>
        </button>
      </div>

      {notice && (
        <div className="px-3.5 py-2 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 rounded-lg text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {activeTab === 'review' && <MatchReviewPanel onNotice={showNotice} />}

      {activeTab === 'diagnostic' && (
        <DiagnosticCleanupPanel
          onNotice={showNotice}
          onOpenMatchReview={() => setActiveTab('review')}
          onOpenCompleteness={() => setActiveTab('completeness')}
          onNavigateToIngestion={onNavigateToIngestion}
        />
      )}

      {activeTab === 'completeness' && (
        <div className="space-y-4">
          <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                onClick={() => setFilter('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'all'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                All ({counts.all})
              </button>
              <button
                onClick={() => setFilter('pending-reg')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'pending-reg'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Pending Reg No ({counts.pendingReg})
              </button>
              <button
                onClick={() => setFilter('missing-name')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'missing-name'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Missing Name ({counts.missingName})
              </button>
              <button
                onClick={() => setFilter('unassigned-meta')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'unassigned-meta'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Unassigned Branch/Batch ({counts.unassignedMeta})
              </button>
              <button
                onClick={() => setFilter('no-attempts')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  filter === 'no-attempts'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                No Results ({counts.noAttempts})
              </button>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search register no, name, or branch..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full text-xs pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
              />
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 font-semibold border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4">Register No</th>
                    <th className="py-2.5 px-4">Student Name</th>
                    <th className="py-2.5 px-3">Branch / Batch</th>
                    <th className="py-2.5 px-4">Admission No (Optional)</th>
                    <th className="py-2.5 px-3 text-center">Results</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        All student records verified. No pending issues found.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map(({ student, pendingReg, attemptCount, issues }) => {
                      const hasAdm = Boolean(student.admissionNumber && student.admissionNumber.trim() !== '');
                      return (
                      <tr key={student.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-4 font-mono">
                          {pendingReg ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                placeholder="NIE22CS001"
                                value={regInputs[student.id] ?? ''}
                                onChange={(e) =>
                                  setRegInputs((prev) => ({ ...prev, [student.id]: e.target.value }))
                                }
                                className="w-28 px-2 py-1 text-xs uppercase bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-700 rounded"
                              />
                              <button
                                onClick={() => handleAssignReg(student.id)}
                                className="px-2 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded cursor-pointer"
                              >
                                Link
                              </button>
                            </div>
                          ) : (
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {student.registerNumber}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                          {formatReportStudentName(student)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          {student.branchCode} · {student.batchName}
                        </td>
                        <td className="py-2 px-4 font-mono text-slate-500">
                          {hasAdm ? (
                            student.admissionNumber
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                placeholder="Optional"
                                value={admInputs[student.id] ?? ''}
                                onChange={(e) =>
                                  setAdmInputs((prev) => ({ ...prev, [student.id]: e.target.value }))
                                }
                                className="w-24 px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                              />
                              <button
                                onClick={() => handleSaveAdm(student.id)}
                                className="px-2 py-1 text-[11px] font-semibold bg-slate-700 dark:bg-indigo-600 text-white rounded cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                          {attemptCount}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex flex-wrap gap-1">
                            {issues.map((issue) => (
                              <span
                                key={issue}
                                className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                              >
                                {issue}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

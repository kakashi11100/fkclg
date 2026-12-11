/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  dbService,
  BRANCH_DISPLAY_ORDER,
  ExistingPendingMatchProposal,
} from '../../services/db';
import { PdfReviewItem, StudentBranchCode } from '../../types';
import { formatSemesterLabel } from '../../services/semesterParser';
import {
  Link2,
  UserPlus,
  XCircle,
  Search,
  CheckCircle2,
  FileText,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';

interface MatchReviewPanelProps {
  onNotice?: (msg: string) => void;
}

export const MatchReviewPanel: React.FC<MatchReviewPanelProps> = ({ onNotice }) => {
  const [, setTick] = useState(0);
  const [searchFilter, setSearchFilter] = useState('');
  const [manualPickMap, setManualPickMap] = useState<Record<string, string>>({});
  const [manualSearchMap, setManualSearchMap] = useState<Record<string, string>>({});
  const [pendingManualPickMap, setPendingManualPickMap] = useState<Record<string, string>>({});
  const [pendingManualSearchMap, setPendingManualSearchMap] = useState<Record<string, string>>({});
  const [newEditMap, setNewEditMap] = useState<
    Record<string, { name: string; branch: StudentBranchCode; batch: string }>
  >({});

  useEffect(() => {
    return dbService.subscribe(() => setTick((t) => t + 1));
  }, []);

  const adminUser = {
    id: 'u_admin_1',
    name: 'Academic Cell Admin',
    role: 'admin' as const,
  };

  const pendingProposals = dbService.getExistingPendingMatchProposals();
  const pendingItems = dbService.getPdfReviewQueue(false);
  const crossBatchReviewItems = dbService.getCrossBatchReviewItems();
  const allStudents = dbService.getStudents();
  const attempts = dbService.getAttempts();
  const batches = dbService.getBatches();

  const attemptCountByStudent = useMemo(() => {
    const map = new Map<string, number>();
    attempts.forEach((a) => {
      map.set(a.studentId, (map.get(a.studentId) || 0) + 1);
    });
    return map;
  }, [attempts]);

  const unlinkedPdfStudents = useMemo(() => {
    return allStudents
      .filter((s) => !s.registerNumber.startsWith('PENDING-') && (!s.admissionNumber || s.admissionNumber.trim() === ''))
      .sort((a, b) => a.branchCode.localeCompare(b.branchCode) || a.registerNumber.localeCompare(b.registerNumber));
  }, [allStudents]);

  const sortedStudents = useMemo(() => {
    return [...allStudents].sort((a, b) => {
      const aPend = a.registerNumber.startsWith('PENDING-') ? 0 : 1;
      const bPend = b.registerNumber.startsWith('PENDING-') ? 0 : 1;
      if (aPend !== bPend) return aPend - bPend;
      return a.name.localeCompare(b.name);
    });
  }, [allStudents]);

  const filteredProposals = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return pendingProposals;
    return pendingProposals.filter((p) => {
      const s = p.pendingStudent;
      return (
        s.name.toLowerCase().includes(q) ||
        s.admissionNumber.toLowerCase().includes(q) ||
        s.registerNumber.toLowerCase().includes(q) ||
        s.branchCode.toLowerCase().includes(q) ||
        s.batchName.toLowerCase().includes(q) ||
        (p.bestMatch?.name.toLowerCase().includes(q) ?? false) ||
        (p.bestMatch?.registerNumber.toLowerCase().includes(q) ?? false)
      );
    });
  }, [pendingProposals, searchFilter]);

  // Unique non-colliding suggested links ready for 1-click batch confirmation
  const batchSuggestedLinks = useMemo(() => {
    const sorted = [...pendingProposals]
      .filter((p): p is ExistingPendingMatchProposal & { bestMatch: NonNullable<ExistingPendingMatchProposal['bestMatch']> } =>
        p.status === 'suggested' && Boolean(p.bestMatch)
      )
      .sort((a, b) => b.bestMatch.score - a.bestMatch.score);

    const usedTargets = new Set<string>();
    const pairs: Array<{ pendingStudentId: string; targetPdfStudentId: string }> = [];
    sorted.forEach((p) => {
      if (!usedTargets.has(p.bestMatch.pdfStudentId)) {
        usedTargets.add(p.bestMatch.pdfStudentId);
        pairs.push({
          pendingStudentId: p.pendingStudent.id,
          targetPdfStudentId: p.bestMatch.pdfStudentId,
        });
      }
    });
    return pairs;
  }, [pendingProposals]);

  const manualReviewCount = pendingProposals.filter((p) => p.status === 'manual_review').length;

  const filteredItems = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return pendingItems;
    return pendingItems.filter(
      (item) =>
        item.registerNumber.toLowerCase().includes(q) ||
        item.studentName.toLowerCase().includes(q) ||
        item.sourceFileName.toLowerCase().includes(q) ||
        item.detectedBranch.toLowerCase().includes(q) ||
        item.detectedBatch.toLowerCase().includes(q)
    );
  }, [pendingItems, searchFilter]);

  const queueAutoSuggestLinks = useMemo(() => {
    const usedStudentIds = new Set<string>();
    const pairs: Array<{ item: PdfReviewItem; studentId: string }> = [];
    pendingItems.forEach((item) => {
      const top = item.candidates[0];
      if (top && top.score >= 0.78 && !usedStudentIds.has(top.studentId)) {
        usedStudentIds.add(top.studentId);
        pairs.push({ item, studentId: top.studentId });
      }
    });
    return pairs;
  }, [pendingItems]);

  const notify = (msg: string) => {
    onNotice?.(`${msg} — Affects Templates: 1, 2, 3, 4, 5`);
  };

  const handleConfirmSinglePendingLink = (pendingStudentId: string, targetPdfStudentId: string) => {
    const res = dbService.confirmPendingStudentLinks(
      [{ pendingStudentId, targetPdfStudentId }],
      adminUser
    );
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to link student');
      return;
    }
    notify(
      `Linked Excel student to PDF record (${res.data?.attemptsPreserved || 0} results kept; backup: ${res.data?.backupFile || 'downloaded'})`
    );
    setTick((t) => t + 1);
  };

  const handleConfirmAllPendingLinks = () => {
    if (batchSuggestedLinks.length === 0) return;
    const res = dbService.confirmPendingStudentLinks(batchSuggestedLinks, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to confirm suggested links');
      return;
    }
    notify(
      `Confirmed ${res.data?.linkedCount || 0} Excel-to-PDF student links (${res.data?.attemptsPreserved || 0} exam results preserved; backup: ${res.data?.backupFile || 'downloaded'})`
    );
    setTick((t) => t + 1);
  };

  const handleConfirmAllQueueSuggestions = () => {
    if (queueAutoSuggestLinks.length === 0) return;
    const backup = dbService.downloadBackupFile('ktu_pre_queue_links');
    let linked = 0;
    let attached = 0;
    queueAutoSuggestLinks.forEach(({ item, studentId }) => {
      const res = dbService.resolvePdfReviewLink(item.id, studentId, adminUser);
      if (res.ok) {
        linked++;
        attached += res.data?.attemptsAttached || 0;
      }
    });
    notify(`Confirmed ${linked} incoming PDF link(s) (${attached} results attached; backup: ${backup})`);
    setTick((t) => t + 1);
  };

  const handleLinkCandidate = (item: PdfReviewItem, targetStudentId: string) => {
    const res = dbService.resolvePdfReviewLink(item.id, targetStudentId, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to link record');
      return;
    }
    notify(`Linked ${item.registerNumber} (${res.data?.attemptsAttached || 0} results attached)`);
    setTick((t) => t + 1);
  };

  const handleApproveNew = (item: PdfReviewItem) => {
    const edits = newEditMap[item.id];
    const res = dbService.resolvePdfReviewApproveNew(
      item.id,
      adminUser,
      edits?.name ?? item.studentName,
      edits?.branch ?? item.detectedBranch,
      edits?.batch ?? item.detectedBatch
    );
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to approve student');
      return;
    }
    notify(`Approved new student ${item.registerNumber} (${res.data?.attemptsAttached || 0} results attached)`);
    setTick((t) => t + 1);
  };

  const handleReject = (item: PdfReviewItem) => {
    const res = dbService.resolvePdfReviewReject(item.id, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to reject entry');
      return;
    }
    onNotice?.(`Rejected PDF entry ${item.registerNumber} from ${item.sourceFileName}`);
    setTick((t) => t + 1);
  };

  return (
    <div className="space-y-5">
      {/* Shared Filter Bar */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Student Match Review ({pendingProposals.length} Pending Excel · {pendingItems.length} Incoming PDF)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            When linked, your Excel name and admission number win (shortened or placeholder PDF names are replaced), the PENDING register number updates to the real one, and all exam results are preserved.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
          <input
            type="text"
            placeholder="Filter by reg no, adm no, or name..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            className="w-full text-xs pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
          />
        </div>
      </div>

      {/* SECTION 1: Pending Excel <-> Existing PDF Student Link Suggestions */}
      {pendingProposals.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Pending Excel ↔ PDF Link Suggestions ({batchSuggestedLinks.length} suggested · {manualReviewCount} manual review)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Matches by branch + trailing admission sequence number, shortened name prefix, and fuzzy spelling (≥ 80%). Auto-downloads a JSON backup before linking.
              </p>
            </div>

            {batchSuggestedLinks.length > 0 && (
              <button
                type="button"
                onClick={handleConfirmAllPendingLinks}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Confirm All Suggested Links ({batchSuggestedLinks.length})
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredProposals.map((prop) => {
              const stu = prop.pendingStudent;
              const best = prop.bestMatch;
              const pickQuery = (pendingManualSearchMap[stu.id] || '').trim().toLowerCase();

              // Prioritize ranked match candidates first, then same branch & unlinked PDF students
              const candidateIdOrder = new Map<string, number>();
              prop.candidates.forEach((c, idx) => candidateIdOrder.set(c.pdfStudentId, idx));

              const pool = unlinkedPdfStudents
                .filter((u) => {
                  if (candidateIdOrder.has(u.id)) return true;
                  if (!pickQuery) {
                    return stu.branchCode === 'UNASSIGNED' || u.branchCode === stu.branchCode || u.branchCode === 'UNASSIGNED';
                  }
                  return (
                    u.name.toLowerCase().includes(pickQuery) ||
                    u.registerNumber.toLowerCase().includes(pickQuery) ||
                    u.branchCode.toLowerCase().includes(pickQuery)
                  );
                })
                .sort((a, b) => {
                  const aIdx = candidateIdOrder.get(a.id);
                  const bIdx = candidateIdOrder.get(b.id);
                  if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
                  if (aIdx !== undefined) return -1;
                  if (bIdx !== undefined) return 1;
                  return a.registerNumber.localeCompare(b.registerNumber);
                })
                .slice(0, 60);

              const selectedPickId =
                pendingManualPickMap[stu.id] ||
                best?.pdfStudentId ||
                prop.candidates[0]?.pdfStudentId ||
                pool[0]?.id ||
                '';

              return (
                <div
                  key={stu.id}
                  className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 items-start text-xs"
                >
                  {/* LEFT: Excel Student */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        Excel Record (Wins)
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {stu.branchCode} · {stu.batchName}
                      </span>
                      {stu.attemptCount > 0 && (
                        <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                          {stu.attemptCount} existing result(s)
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{stu.name}</p>
                    <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      Admission No: <strong>{stu.admissionNumber || '—'}</strong> · Current Reg: {stu.registerNumber}
                    </p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                      Name after merge: <strong>{stu.name}</strong> (Adm: {stu.admissionNumber || '—'}, Reg:{' '}
                      {best?.registerNumber ||
                        unlinkedPdfStudents.find((u) => u.id === selectedPickId)?.registerNumber ||
                        stu.registerNumber}
                      )
                    </p>
                  </div>

                  {/* RIGHT: Proposed Match or Manual Review Picker */}
                  <div className="space-y-2.5">
                    {best ? (
                      <div className="p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/30 flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                              {best.registerNumber}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {best.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              {best.confidencePct}% match
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {best.attemptCount} result(s)
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            {best.reason}
                          </p>
                          {best.warning && (
                            <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {best.warning}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleConfirmSinglePendingLink(stu.id, best.pdfStudentId)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md cursor-pointer shrink-0"
                        >
                          <Link2 className="w-3 h-3" />
                          Confirm Link
                        </button>
                      </div>
                    ) : (
                      <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 space-y-1.5 text-amber-800 dark:text-amber-200 text-[11px]">
                        <div className="flex items-center gap-2 font-semibold">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>Needs manual review — select from ranked candidates or pick below</span>
                        </div>
                        {prop.candidates.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {prop.candidates.slice(0, 5).map((c) => (
                              <span
                                key={c.pdfStudentId}
                                className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-[10px] font-mono text-slate-800 dark:text-slate-200"
                              >
                                {c.registerNumber} ({c.name}) · {c.confidencePct}% · {c.reason}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Manual PDF student picker for override / manual review */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        placeholder="Search PDF reg no / name..."
                        value={pendingManualSearchMap[stu.id] ?? ''}
                        onChange={(e) =>
                          setPendingManualSearchMap((prev) => ({ ...prev, [stu.id]: e.target.value }))
                        }
                        className="w-40 text-[11px] px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                      />
                      <select
                        value={selectedPickId}
                        onChange={(e) =>
                          setPendingManualPickMap((prev) => ({ ...prev, [stu.id]: e.target.value }))
                        }
                        className="flex-1 min-w-[180px] text-[11px] px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                      >
                        {pool.length === 0 ? (
                          <option value="">No unlinked PDF records found (try searching all branches)</option>
                        ) : (
                          pool.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.registerNumber} — {u.name} [{u.branchCode}] ({attemptCountByStudent.get(u.id) || 0} results)
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedPickId}
                        onClick={() => selectedPickId && handleConfirmSinglePendingLink(stu.id, selectedPickId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 rounded-md disabled:opacity-40 cursor-pointer"
                      >
                        <Link2 className="w-3 h-3" />
                        Link Selected
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CROSS-BATCH RECORDS REVIEW (non-destructive select resolution, zero buttons added) */}
      {crossBatchReviewItems.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 bg-amber-50/70 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-200">
              Cross-Batch Records Review ({crossBatchReviewItems.length})
            </h3>
            <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
              Students whose stored batch differs from their register-number batch. Supplementary-only unresolved records are excluded from stored batch Templates 2, 3, and 4 until you choose an action below.
            </p>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {crossBatchReviewItems.map((ev) => (
              <div
                key={ev.studentId}
                className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {ev.registerNumber}
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{ev.name}</span>
                    {ev.isSupplementaryOnly && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        Supplementary-only
                      </span>
                    )}
                    {!ev.crossBatchResolution && ev.isSupplementaryOnly && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                        Excluded from stored batch T2/T3/T4 until resolved
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Stored batch: <strong>{ev.storedBatchName}</strong> · Reg-number batch:{' '}
                    <strong>{ev.regDerivedBatchName}</strong> · Branch: {ev.storedBranchCode} ·{' '}
                    {ev.attemptsCount} attempt(s)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Sessions: {ev.examSessions.join(', ') || '—'} · Files: {ev.sourceFiles.join(', ') || '—'}
                  </p>
                </div>

                <div className="shrink-0">
                  <select
                    aria-label={`Cross-batch resolution for ${ev.registerNumber}`}
                    value={ev.crossBatchResolution || ''}
                    onChange={(e) => {
                      const val = e.target.value as '' | 'keep_stored' | 'unlink_reg_batch';
                      const res = dbService.resolveCrossBatchStudent(ev.studentId, val, adminUser);
                      if (res.ok) {
                        notify(`Updated cross-batch status for ${ev.registerNumber}`);
                        setTick((t) => t + 1);
                      } else {
                        onNotice?.(res.error || 'Failed to update cross-batch record');
                      }
                    }}
                    className="text-xs px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md min-w-[260px]"
                  >
                    <option value="">
                      Unresolved (exclude from stored batch T2/T3/T4 if supplementary-only)
                    </option>
                    <option value="keep_stored">
                      Same person - keep in {ev.storedBatchName}
                    </option>
                    <option value="unlink_reg_batch">
                      Unlink - keep in the register-number batch ({ev.regDerivedBatchName})
                    </option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 2: Incoming PDF Match Review Queue */}
      <div className="space-y-3">
        {pendingItems.length > 0 && queueAutoSuggestLinks.length > 0 && (
          <div className="p-3 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-indigo-900 dark:text-indigo-200">
              {queueAutoSuggestLinks.length} incoming PDF record(s) have high-confidence suggested Excel matches (≥ 78%).
            </span>
            <button
              type="button"
              onClick={handleConfirmAllQueueSuggestions}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Confirm All Suggested Links ({queueAutoSuggestLinks.length})
            </button>
          </div>
        )}

        {filteredItems.length === 0 ? (
          pendingProposals.length === 0 ? (
            <div className="p-10 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-center space-y-2">
              <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No pending PDF or Excel match suggestions
              </p>
              <p className="text-xs text-slate-500">
                Exact matches link automatically during upload, and all PENDING-* Excel records are matched.
              </p>
            </div>
          ) : null
        ) : (
          <div className="space-y-4">
            {filteredItems.map((item) => {
              const pickSearch = (manualSearchMap[item.id] || '').trim().toLowerCase();
              const pickPool = pickSearch
                ? sortedStudents.filter(
                    (s) =>
                      s.name.toLowerCase().includes(pickSearch) ||
                      s.registerNumber.toLowerCase().includes(pickSearch) ||
                      (s.admissionNumber || '').toLowerCase().includes(pickSearch)
                  )
                : sortedStudents;
              const selectedManualId = manualPickMap[item.id] || pickPool[0]?.id || '';

              const editState = newEditMap[item.id] || {
                name: item.studentName,
                branch: item.detectedBranch,
                batch: item.detectedBatch,
              };

              return (
                <div
                  key={item.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs"
                >
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono">
                      <FileText className="w-3.5 h-3.5 text-indigo-600" />
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.sourceFileName}
                      </span>
                      <span className="text-slate-400">· {formatSemesterLabel(item.semester)} · {item.examMonthYear}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleReject(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject Entry
                    </button>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
                    {/* LEFT: PDF Student */}
                    <div className="p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                          PDF Record (Incoming)
                        </span>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                          {item.attempts.length} result{item.attempts.length === 1 ? '' : 's'}
                        </span>
                      </div>

                      <div className="space-y-1 text-xs">
                        <p className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                          {item.registerNumber}
                        </p>
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {item.studentName || 'No name in PDF'}
                        </p>
                        <p className="text-slate-500 font-mono text-[11px]">
                          Detected: {item.detectedBranch} · {item.detectedBatch} · {item.admissionType}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {item.attempts.slice(0, 10).map((att, idx) => (
                          <span
                            key={idx}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                              att.isPass
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                                : 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
                            }`}
                          >
                            {att.subjectCode}: {att.grade}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* RIGHT: Excel Student Candidates / Pick Another / Approve New */}
                    <div className="p-4 space-y-4">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                        Link to Excel Student or Approve New
                      </span>

                      {item.candidates.length > 0 ? (
                        <div className="space-y-2">
                          <p className="text-[11px] font-semibold text-slate-500">Suggested Matches:</p>
                          {item.candidates.map((cand) => (
                            <div
                              key={cand.studentId}
                              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {cand.name}
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-500">
                                    ({cand.registerNumber})
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                    {Math.round(cand.score * 100)}%
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500 font-mono">
                                  Adm: {cand.admissionNumber || '—'} · {cand.branchCode} · {cand.batchName} ·{' '}
                                  <span className="text-amber-700 dark:text-amber-300">{cand.reason}</span>
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleLinkCandidate(item, cand.studentId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded cursor-pointer"
                              >
                                <Link2 className="w-3 h-3" />
                                Confirm Link
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 font-medium">
                          Needs manual review — no clear automatic match in current Excel list.
                        </div>
                      )}

                      {/* Pick Another Existing Student */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                        <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Pick Another Student:
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            placeholder="Search Excel/existing student..."
                            value={manualSearchMap[item.id] ?? ''}
                            onChange={(e) =>
                              setManualSearchMap((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            className="w-44 text-xs px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                          />
                          <select
                            value={selectedManualId}
                            onChange={(e) =>
                              setManualPickMap((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            className="flex-1 min-w-[200px] text-xs px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                          >
                            {pickPool.length === 0 ? (
                              <option value="">No matching students</option>
                            ) : (
                              pickPool.slice(0, 80).map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} — {s.registerNumber} (Adm: {s.admissionNumber || '—'}) [{s.branchCode}]
                                </option>
                              ))
                            )}
                          </select>
                          <button
                            type="button"
                            disabled={!selectedManualId}
                            onClick={() => selectedManualId && handleLinkCandidate(item, selectedManualId)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 rounded-md disabled:opacity-40 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            Link
                          </button>
                        </div>
                      </div>

                      {/* Approve as New Student */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                        <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Or Approve as New Student:
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={editState.name}
                            onChange={(e) =>
                              setNewEditMap((prev) => ({
                                ...prev,
                                [item.id]: { ...editState, name: e.target.value },
                              }))
                            }
                            placeholder="Student Name"
                            className="flex-1 min-w-[150px] text-xs px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                          />
                          <select
                            value={editState.branch}
                            onChange={(e) =>
                              setNewEditMap((prev) => ({
                                ...prev,
                                [item.id]: {
                                  ...editState,
                                  branch: e.target.value as StudentBranchCode,
                                },
                              }))
                            }
                            className="text-xs px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                          >
                            {BRANCH_DISPLAY_ORDER.map((b) => (
                              <option key={b.code} value={b.code}>
                                {b.label} ({b.code})
                              </option>
                            ))}
                            <option value="UNASSIGNED">UNASSIGNED</option>
                          </select>
                          <select
                            value={editState.batch}
                            onChange={(e) =>
                              setNewEditMap((prev) => ({
                                ...prev,
                                [item.id]: { ...editState, batch: e.target.value },
                              }))
                            }
                            className="text-xs px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                          >
                            {batches.map((b) => (
                              <option key={b.id} value={b.name}>
                                {b.name}
                              </option>
                            ))}
                            <option value="Unassigned">Unassigned</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleApproveNew(item)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Approve New
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { dbService } from '../../services/db';
import {
  buildTemplate1Spec,
  buildTemplate2Spec,
  buildTemplate3Spec,
  buildTemplate4Spec,
  buildTemplate5Spec,
} from '../../services/reportLayoutSpec';
import { PrintSheetPreview } from '../reports/PrintSheetPreview';
import {
  computeAcademicYearForBatchSem,
  formatAcademicYearShort,
  normalizeAcademicYearFull,
} from '../../services/ktuCourseUtils';
import { FileDown } from 'lucide-react';

export const PrincipalOfficeView: React.FC = () => {
  const [, setDbVersion] = useState<number>(0);

  useEffect(() => {
    const unsubscribe = dbService.subscribe(() => {
      setDbVersion((v) => v + 1);
    });
    return unsubscribe;
  }, []);

  const batches = dbService.getBatches();
  const branches = dbService.getBranches();
  const teachers = dbService.getTeachers();

  const [activeTemplate, setActiveTemplate] = useState<'t1' | 't2' | 't3' | 't4' | 't5'>('t3');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const initialBatch = batches.some((b) => b.name === '2022-2026')
    ? '2022-2026'
    : batches[0]?.name || '2022-2026';

  // Parameter states
  const [t1TeacherId, setT1TeacherId] = useState<string>(() => teachers[0]?.id || '');
  const [t2Batch, setT2Batch] = useState<string>(initialBatch);
  const [t2Branch, setT2Branch] = useState<string>('');
  const [t3Ay, setT3Ay] = useState<string>('2025-26');
  const [t5Sem, setT5Sem] = useState<number>(1);
  const [t5Branch, setT5Branch] = useState<string>('ME');
  const [t5Batch, setT5Batch] = useState<string>(initialBatch);
  const [t5Ay, setT5Ay] = useState<string>(
    () => computeAcademicYearForBatchSem(initialBatch, 1) || '2022-2023'
  );

  // Build dynamic AY lists from existing batches & attempts while always including standard years
  const allAyFullSet = new Set<string>(['2022-2023', '2023-2024', '2024-2025', '2025-2026']);
  batches.forEach((b) => {
    const m = b.name.match(/^(20\d{2})\s*[-–]\s*(20\d{2})$/);
    if (m) {
      const startY = parseInt(m[1], 10);
      for (let offset = 0; offset < 4; offset++) {
        allAyFullSet.add(`${startY + offset}-${startY + offset + 1}`);
      }
    }
  });
  dbService.getAttempts().forEach((a) => {
    const norm = normalizeAcademicYearFull(a.academicYear);
    if (norm && norm !== 'Unassigned') allAyFullSet.add(norm);
  });
  if (t5Ay) allAyFullSet.add(normalizeAcademicYearFull(t5Ay));

  const t5AyOptions = Array.from(allAyFullSet)
    .filter((ay) => /^20\d{2}-20\d{2}$/.test(ay))
    .sort((a, b) => a.localeCompare(b));
  const t3AyOptions = Array.from(
    new Set([...t5AyOptions.map((ay) => formatAcademicYearShort(ay)), t3Ay])
  )
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));

  const activeTeacherId = teachers.some((t) => t.id === t1TeacherId)
    ? t1TeacherId
    : teachers[0]?.id || '';

  const handleDownload = async () => {
    try {
      setIsExporting(true);
      setExportError(null);
      let urlPath = '';
      let filename = '';

      if (activeTemplate === 't1') {
        const params = new URLSearchParams({ teacherId: activeTeacherId });
        urlPath = `/api/reports/template1/export?${params.toString()}`;
        const t = teachers.find((x) => x.id === activeTeacherId);
        filename = `Template_1_Faculty_History_${t?.name.replace(/\s+/g, '_') || 'Faculty'}.xlsx`;
      } else if (activeTemplate === 't2') {
        const params = new URLSearchParams({ batchName: t2Batch });
        if (t2Branch) params.set('branchCode', t2Branch);
        urlPath = `/api/reports/template2/export?${params.toString()}`;
        filename = `Template_2_Supplementary_Status_${t2Batch}_${t2Branch || 'ALL'}.xlsx`;
      } else if (activeTemplate === 't3') {
        const params = new URLSearchParams({ academicYear: t3Ay });
        urlPath = `/api/reports/template3/export?${params.toString()}`;
        filename = `Template_3_Program_Semester_Wise_${t3Ay}.xlsx`;
      } else if (activeTemplate === 't4') {
        urlPath = `/api/reports/template4/export`;
        filename = `Template_4_Graduation_Statistics_15Years.xlsx`;
      } else {
        const branchObj = branches.find((b) => b.code === t5Branch);
        const params = new URLSearchParams({
          semester: String(t5Sem),
          programName: branchObj ? branchObj.name : 'Engineering',
          branchCode: t5Branch,
          batchName: t5Batch,
          academicYear: t5Ay,
        });
        urlPath = `/api/reports/template5/export?${params.toString()}`;
        filename = `Template_5_Course_Faculty_Wise_S${t5Sem}_${t5Branch}.xlsx`;
      }

      const res = await fetch(urlPath);
      if (!res.ok) {
        throw new Error(`Backend export failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setExportError('Failed to generate Excel workbook. Please try again.');
    } finally {
      setIsExporting(false);
    }
  };

  const t1Data = activeTeacherId ? dbService.getFacultyPerformanceHistory(activeTeacherId) : null;
  const t2Data = dbService.getSupplementaryStatus(t2Batch, t2Branch || undefined);
  const t3Data = dbService.getProgramSemesterWise(t3Ay);
  const t4Data = dbService.getGraduationStatistics();
  const t4Diag = dbService.getGraduationStatisticsDiagnostics();
  const t5Data = dbService.getCourseWiseFacultyWisePerformance(
    t5Sem,
    branches.find((b) => b.code === t5Branch)?.name || 'Mechanical Engineering',
    t5Branch,
    t5Batch,
    t5Ay
  );

  const templates = [
    { id: 't1' as const, num: 'Template 1', title: 'Faculty Performance History' },
    { id: 't2' as const, num: 'Template 2', title: 'Supplementary Status' },
    { id: 't3' as const, num: 'Template 3', title: 'Program & Semester Wise' },
    { id: 't4' as const, num: 'Template 4', title: 'Graduation Statistics' },
    { id: 't5' as const, num: 'Template 5', title: 'Course & Faculty Performance' },
  ];

  return (
    <div className="space-y-5">
      {/* Letterhead + Template Selector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">
              Office of the Principal · Examination Cell
            </p>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
              NIRMALA COLLEGE OF ENGINEERING TECHNOLOGY AND MANAGEMENT
            </h1>
            <p className="text-xs text-slate-500">
              APJ Abdul Kalam Technological University (KTU) · College Code: NIE
            </p>
          </div>

          <button
            onClick={handleDownload}
            disabled={isExporting || (activeTemplate === 't1' && !t1Data)}
            className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 self-start sm:self-center"
          >
            <FileDown className="w-4 h-4" />
            <span>{isExporting ? 'Generating...' : 'Download Excel (.xlsx)'}</span>
          </button>
        </div>

        {exportError && (
          <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{exportError}</p>
        )}

        {/* Template Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {templates.map((tpl) => {
            const isSelected = activeTemplate === tpl.id;
            return (
              <button
                key={tpl.id}
                onClick={() => setActiveTemplate(tpl.id)}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-slate-900 dark:border-indigo-500 bg-slate-50 dark:bg-slate-800'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                }`}
              >
                <span
                  className={`block text-[11px] font-bold ${
                    isSelected ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500'
                  }`}
                >
                  {tpl.num}
                </span>
                <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {tpl.title}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Parameter Dropdowns + Live Preview */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
          {activeTemplate === 't1' && (
            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                Faculty:
              </label>
              <select
                value={activeTeacherId}
                onChange={(e) => setT1TeacherId(e.target.value)}
                className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
              >
                {teachers.length === 0 ? (
                  <option value="">No faculty data uploaded yet</option>
                ) : (
                  teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.ktuFacultyId}) · {t.departmentCode}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {activeTemplate === 't2' && (
            <>
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                  Batch:
                </label>
                <select
                  value={t2Batch}
                  onChange={(e) => setT2Batch(e.target.value)}
                  className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.name}>
                      {b.name} ({b.regulationScheme} Scheme)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                  Branch:
                </label>
                <select
                  value={t2Branch}
                  onChange={(e) => setT2Branch(e.target.value)}
                  className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
                >
                  <option value="">All Branches</option>
                  {branches.map((br) => (
                    <option key={br.id} value={br.code}>
                      {br.name} ({br.code})
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {activeTemplate === 't3' && (
            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                Academic Year:
              </label>
              <select
                value={t3Ay}
                onChange={(e) => setT3Ay(e.target.value)}
                className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
              >
                {t3AyOptions.map((ayShort) => (
                  <option key={ayShort} value={ayShort}>
                    AY {ayShort}
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeTemplate === 't4' && (
            <span className="text-xs text-slate-500 font-medium">
              2012–2026 Cohorts
            </span>
          )}

          {activeTemplate === 't5' && (
            <>
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                  Semester:
                </label>
                <select
                  value={t5Sem}
                  onChange={(e) => {
                    const nextSem = parseInt(e.target.value, 10);
                    setT5Sem(nextSem);
                    const syncedAy = computeAcademicYearForBatchSem(t5Batch, nextSem);
                    if (syncedAy) setT5Ay(syncedAy);
                  }}
                  className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                    <option key={s} value={s}>
                      S{s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                  Department:
                </label>
                <select
                  value={t5Branch}
                  onChange={(e) => setT5Branch(e.target.value)}
                  className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
                >
                  {branches.map((br) => (
                    <option key={br.id} value={br.code}>
                      {br.name} ({br.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                  Batch:
                </label>
                <select
                  value={t5Batch}
                  onChange={(e) => {
                    const nextBatch = e.target.value;
                    setT5Batch(nextBatch);
                    const syncedAy = computeAcademicYearForBatchSem(nextBatch, t5Sem);
                    if (syncedAy) setT5Ay(syncedAy);
                  }}
                  className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                  AY:
                </label>
                <select
                  value={t5Ay}
                  onChange={(e) => setT5Ay(e.target.value)}
                  className="text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100"
                >
                  {t5AyOptions.map((ay) => (
                    <option key={ay} value={ay}>
                      {ay}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>

        {/* Live Report Preview (driven by canonical GridSheetSpec matching Excel exports) */}
        <div className="p-4">
          {(() => {
            if (activeTemplate === 't1') {
              if (!t1Data) {
                return (
                  <p className="text-xs text-slate-500 p-4 text-center">
                    Select a faculty member to preview Template 1.
                  </p>
                );
              }
              return (
                <>
                  {t1Data.omittedCourseNote && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                      {t1Data.omittedCourseNote}
                    </p>
                  )}
                  <PrintSheetPreview spec={buildTemplate1Spec(t1Data)} />
                  {(t1Data.rows.length === 0 || t1Data.diagnostics?.emptyReason) && (
                    <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {t1Data.diagnostics?.emptyReason ? `${t1Data.diagnostics.emptyReason} ` : ''}
                      Filter pipeline: {t1Data.diagnostics.attemptsFound} attempts found →{' '}
                      {t1Data.diagnostics.afterCourseCode} matching course code(s) →{' '}
                      {t1Data.diagnostics.afterStudentMatch} matched student →{' '}
                      {t1Data.diagnostics.afterBatchBranch} after batch &amp; branch (
                      {t1Data.diagnostics.rowsReturned} row(s) shown).
                    </p>
                  )}
                </>
              );
            }
            if (activeTemplate === 't2') {
              return (
                <>
                  <PrintSheetPreview
                    spec={buildTemplate2Spec({
                      ...t2Data,
                      unknownSemBacklogs: t2Data.diagnostics.unknownSemBacklogs,
                    })}
                  />
                  {(t2Data.rows.length === 0 ||
                    t2Data.diagnostics.afterWithBacklogs === 0 ||
                    t2Data.diagnostics.unknownSemBacklogs > 0) && (
                    <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {t2Data.diagnostics.emptyReason ? `${t2Data.diagnostics.emptyReason} ` : ''}
                      {t2Data.diagnostics.unknownSemBacklogs > 0
                        ? `${t2Data.diagnostics.unknownSemBacklogs} supplementary papers with unresolved semester (listed in Data Verification). `
                        : ''}
                      Filter pipeline: {t2Data.diagnostics.attemptsFound} attempts found →{' '}
                      {t2Data.diagnostics.afterCanonicalStudents} canonical students →{' '}
                      {t2Data.diagnostics.afterBatch} after batch →{' '}
                      {t2Data.diagnostics.afterBranch} after branch (
                      {t2Data.diagnostics.afterWithBacklogs} with active supply).
                    </p>
                  )}
                </>
              );
            }
            if (activeTemplate === 't3') {
              return (
                <>
                  <PrintSheetPreview spec={buildTemplate3Spec(t3Data)} />
                  {(t3Data.totalCollegeReg === 0 || t3Data.diagnostics.missingCohortSems.length > 0) && (
                    <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {t3Data.diagnostics.emptyReason ? `${t3Data.diagnostics.emptyReason} ` : ''}
                      Filter pipeline: {t3Data.diagnostics.attemptsFound} attempts found →{' '}
                      {t3Data.diagnostics.afterRegular} regular →{' '}
                      {t3Data.diagnostics.afterSemester} after semester →{' '}
                      {t3Data.diagnostics.afterStudentMatch} after student match →{' '}
                      {t3Data.diagnostics.afterBatchBranch} student-semester pairs in AY {t3Ay}.
                    </p>
                  )}
                </>
              );
            }
            if (activeTemplate === 't4') {
              return (
                <>
                  <PrintSheetPreview spec={buildTemplate4Spec({ batches: t4Data })} />
                  {(t4Diag.totalRegisteredS8 === 0 || t4Diag.emptyBatches.length > 0) && (
                    <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {t4Diag.emptyReason ? `${t4Diag.emptyReason} ` : ''}
                      Filter pipeline: {t4Diag.attemptsFound} attempts found →{' '}
                      {t4Diag.afterRegular} regular →{' '}
                      {t4Diag.afterSemester} after S8 semester →{' '}
                      {t4Diag.afterStudentMatch} after student match ({t4Diag.totalRegisteredS8} S8 registered).
                    </p>
                  )}
                </>
              );
            }
            return (
              <>
                {t5Data.coursesWithoutAllocation && t5Data.coursesWithoutAllocation.length > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 mb-2">
                    Faculty allocation missing for: {t5Data.coursesWithoutAllocation.join(', ')} (assign via Course Book or Allocations table).
                  </p>
                )}
                <PrintSheetPreview spec={buildTemplate5Spec(t5Data)} />
                {(t5Data.overall.registered === 0 || t5Data.diagnostics.emptyReason) && (
                  <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {t5Data.diagnostics.emptyReason ? `${t5Data.diagnostics.emptyReason} ` : ''}
                    Filter pipeline: {t5Data.diagnostics.attemptsFound} attempts found →{' '}
                    {t5Data.diagnostics.afterRegular} regular →{' '}
                    {t5Data.diagnostics.afterSemester} after S{t5Sem} semester →{' '}
                    {t5Data.diagnostics.afterBatch} after batch →{' '}
                    {t5Data.diagnostics.afterBranch} after branch.
                  </p>
                )}
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
};

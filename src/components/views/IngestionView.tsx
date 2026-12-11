/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { dbService } from '../../services/db';
import { parsePdfFile, ParseResult } from '../../services/pdfParser';
import {
  isSpreadsheetFile,
  parseSpreadsheetFile,
  validateAndBuildPreview,
  computePreviewCounts,
  ColumnMapping,
  ParsedSpreadsheetData,
  StudentValidationPreview,
  StudentPreviewRow,
} from '../../services/studentListParser';
import {
  UploadCloud,
  FileText,
  FileSpreadsheet,
  Clock,
  CheckCircle2,
  RefreshCw,
  XCircle,
  Trash2,
  AlertTriangle,
  ArrowRight,
  X,
} from 'lucide-react';

interface BatchFileStatus {
  file: File;
  fileName: string;
  fileSize: number;
  fileKind: 'pdf' | 'spreadsheet';
  status: 'pending' | 'processing' | 'success' | 'duplicate' | 'error' | 'cancelled';
  message?: string;
  result?: ParseResult;
}

interface IngestionViewProps {
  targetContext?: { batchName?: string; branchCode?: string } | null;
  onClearTargetContext?: () => void;
}

export const IngestionView: React.FC<IngestionViewProps> = ({
  targetContext,
  onClearTargetContext,
}) => {
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState<boolean>(false);
  const [confirmClearAllData, setConfirmClearAllData] = useState<boolean>(false);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<{
    id: string;
    fileName: string;
    depCount: number;
  } | null>(null);
  const [, setDbTick] = useState(0);
  const [batchQueue, setBatchQueue] = useState<BatchFileStatus[]>([]);
  const [currentProgress, setCurrentProgress] = useState<{
    current: number;
    total: number;
    currentFileName: string;
  } | null>(null);
  const [batchSummary, setBatchSummary] = useState<{
    totalFiles: number;
    successFiles: number;
    duplicateFiles: number;
    errorFiles: number;
    totalRecords: number;
  } | null>(null);

  // Column Mapping Modal State
  const [mappingModal, setMappingModal] = useState<{
    parsed: ParsedSpreadsheetData;
    mapping: ColumnMapping;
    resolve: (mapping: ColumnMapping | null) => void;
  } | null>(null);

  // Student Preview Modal State
  const [previewModal, setPreviewModal] = useState<{
    preview: StudentValidationPreview;
    resolve: (confirmedPreview: StudentValidationPreview | null) => void;
  } | null>(null);
  const [previewSheetFilter, setPreviewSheetFilter] = useState<string>('ALL');

  const uploadedFiles = dbService.getUploadedFiles();

  const adminUser = {
    id: 'u_admin_1',
    name: 'Academic Cell Admin',
  };

  const promptColumnMapping = (parsed: ParsedSpreadsheetData): Promise<ColumnMapping | null> => {
    return new Promise((resolve) => {
      setMappingModal({
        parsed,
        mapping: {
          registerNumber: parsed.detectedMapping.registerNumber || '',
          studentName: parsed.detectedMapping.studentName || '',
          admissionNumber: parsed.detectedMapping.admissionNumber || '',
          branch: parsed.detectedMapping.branch || '',
          batch: parsed.detectedMapping.batch || '',
        },
        resolve,
      });
    });
  };

  const promptPreviewConfirmation = (
    preview: StudentValidationPreview
  ): Promise<StudentValidationPreview | null> => {
    setPreviewSheetFilter('ALL');
    return new Promise((resolve) => {
      setPreviewModal({
        preview,
        resolve,
      });
    });
  };

  const processSpreadsheetInQueue = async (
    file: File,
    forceReingest: boolean
  ): Promise<ParseResult> => {
    const parsed = await parseSpreadsheetFile(file, forceReingest);

    let mapping: ColumnMapping = {
      admissionNumber: parsed.detectedMapping.admissionNumber || '',
      studentName: parsed.detectedMapping.studentName || '',
      registerNumber: parsed.detectedMapping.registerNumber,
      branch: parsed.detectedMapping.branch,
      batch: parsed.detectedMapping.batch,
    };

    if (parsed.needsMapping) {
      const userMapping = await promptColumnMapping(parsed);
      if (!userMapping) {
        throw new Error('CANCELLED: Column mapping cancelled');
      }
      mapping = userMapping;
    }

    await dbService.hydrateFromBackend();
    const initialPreview = validateAndBuildPreview(parsed, mapping);
    const confirmedPreview = await promptPreviewConfirmation(initialPreview);
    if (!confirmedPreview) {
      throw new Error('CANCELLED: Import cancelled');
    }

    const operations = confirmedPreview.rows
      .filter((r) => {
        if (r.status === 'new' || r.status === 'update') return true;
        if (r.status === 'review' && (r.reviewAction === 'create' || (r.reviewAction === 'link' && r.matchedStudentId))) {
          return true;
        }
        return false;
      })
      .map((r) => {
        if (r.status === 'update' || (r.status === 'review' && r.reviewAction === 'link')) {
          return {
            type: 'update' as const,
            targetStudentId: r.matchedStudentId,
            admissionNumber: r.admissionNumber,
            name: r.studentName,
            registerNumber: r.registerNumber || undefined,
            branchCode: r.branchCode,
            batchName: r.batchName,
          };
        }
        return {
          type: 'create' as const,
          admissionNumber: r.admissionNumber,
          name: r.studentName,
          registerNumber: r.registerNumber || undefined,
          branchCode: r.branchCode,
          batchName: r.batchName,
        };
      });

    if (operations.length === 0) {
      throw new Error('No valid new or updated student rows selected to import.');
    }

    const committed = await dbService.commitStudentListImportToBackend({
      fileName: confirmedPreview.fileName,
      fileHash: confirmedPreview.fileHash,
      fileSize: confirmedPreview.fileSize,
      operations,
      adminUser,
    });

    const totalCommitted = committed.created + committed.updated;
    return {
      fileType: 'student_list',
      recordsParsed: totalCommitted,
      studentsAdded: committed.created,
      attemptsAdded: 0,
      teachersAdded: 0,
      warnings: [],
      details: `${committed.created} created, ${committed.updated} updated`,
    };
  };

  const handleMultipleFilesUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setUploadError(null);
    const filesArray = Array.from(fileList).filter((f) => {
      const lower = f.name.toLowerCase();
      return lower.endsWith('.pdf') || isSpreadsheetFile(lower);
    });

    if (filesArray.length === 0) {
      setUploadError('Select valid .pdf, .xlsx, .xls, or .csv files.');
      e.target.value = '';
      return;
    }

    const initialQueue: BatchFileStatus[] = filesArray.map((f) => ({
      file: f,
      fileName: f.name,
      fileSize: f.size,
      fileKind: isSpreadsheetFile(f.name) ? 'spreadsheet' : 'pdf',
      status: 'pending',
    }));

    setBatchQueue(initialQueue);
    setIsProcessing(true);
    setBatchSummary(null);

    let successFiles = 0;
    let duplicateFiles = 0;
    let errorFiles = 0;
    let totalRecords = 0;

    for (let i = 0; i < filesArray.length; i++) {
      const file = filesArray[i];
      const isExcel = isSpreadsheetFile(file.name);

      setCurrentProgress({
        current: i + 1,
        total: filesArray.length,
        currentFileName: file.name,
      });

      setBatchQueue((prev) =>
        prev.map((item, idx) =>
          idx === i
            ? {
                ...item,
                status: 'processing',
                message: isExcel ? 'Parsing spreadsheet...' : 'Parsing PDF...',
              }
            : item
        )
      );

      try {
        const result = isExcel
          ? await processSpreadsheetInQueue(file, false)
          : await parsePdfFile(file, adminUser);

        if (result.duplicateHandled) {
          duplicateFiles++;
          setBatchQueue((prev) =>
            prev.map((item, idx) =>
              idx === i
                ? {
                    ...item,
                    status: 'duplicate',
                    message: result.message || result.details || 'Duplicate file skipped',
                    result,
                  }
                : item
            )
          );
          continue;
        }

        successFiles++;
        totalRecords += result.recordsParsed;

        const successMsg = isExcel
          ? result.details || `${result.recordsParsed} students imported`
          : result.details
          ? `Parsed ${result.recordsParsed} records (${result.details})`
          : `Parsed ${result.recordsParsed} records`;

        setBatchQueue((prev) =>
          prev.map((item, idx) =>
            idx === i
              ? {
                  ...item,
                  status: 'success',
                  message: successMsg,
                  result,
                }
              : item
          )
        );
      } catch (err: any) {
        const msg = err?.message || 'Parsing error';
        if (msg.startsWith('CANCELLED:')) {
          setBatchQueue((prev) =>
            prev.map((item, idx) =>
              idx === i
                ? {
                    ...item,
                    status: 'cancelled',
                    message: msg.replace('CANCELLED: ', ''),
                  }
                : item
            )
          );
        } else if (msg.includes('Duplicate')) {
          duplicateFiles++;
          setBatchQueue((prev) =>
            prev.map((item, idx) =>
              idx === i
                ? {
                    ...item,
                    status: 'duplicate',
                    message: msg,
                  }
                : item
            )
          );
        } else {
          errorFiles++;
          setBatchQueue((prev) =>
            prev.map((item, idx) =>
              idx === i
                ? {
                    ...item,
                    status: 'error',
                    message: msg,
                  }
                : item
            )
          );
        }
      }
    }

    setIsProcessing(false);
    setCurrentProgress(null);
    setBatchSummary({
      totalFiles: filesArray.length,
      successFiles,
      duplicateFiles,
      errorFiles,
      totalRecords,
    });

    e.target.value = '';
  };

  const handleReingestSingle = async (queueIndex: number) => {
    const item = batchQueue[queueIndex];
    if (!item) return;

    setBatchQueue((prev) =>
      prev.map((it, idx) =>
        idx === queueIndex ? { ...it, status: 'processing', message: 'Re-ingesting...' } : it
      )
    );

    try {
      const result =
        item.fileKind === 'spreadsheet'
          ? await processSpreadsheetInQueue(item.file, true)
          : await parsePdfFile(item.file, adminUser, true);

      const successMsg =
        item.fileKind === 'spreadsheet'
          ? `Re-ingested: ${result.details || `${result.recordsParsed} students`}`
          : `Re-ingested: ${result.recordsParsed} records`;

      setBatchQueue((prev) =>
        prev.map((it, idx) =>
          idx === queueIndex
            ? {
                ...it,
                status: 'success',
                message: successMsg,
                result,
              }
            : it
        )
      );

      setBatchSummary((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          successFiles: prev.successFiles + 1,
          duplicateFiles: Math.max(0, prev.duplicateFiles - 1),
          totalRecords: prev.totalRecords + result.recordsParsed,
        };
      });
    } catch (err: any) {
      const msg = err?.message || 'Re-ingest error';
      if (msg.startsWith('CANCELLED:')) {
        setBatchQueue((prev) =>
          prev.map((it, idx) =>
            idx === queueIndex
              ? {
                  ...it,
                  status: 'duplicate',
                  message: 'Re-ingestion cancelled',
                }
              : it
          )
        );
      } else {
        setBatchQueue((prev) =>
          prev.map((it, idx) =>
            idx === queueIndex
              ? {
                  ...it,
                  status: 'error',
                  message: msg,
                }
              : it
          )
        );
      }
    }
  };

  const updatePreviewRow = (rowIndex: number, patch: Partial<StudentPreviewRow>) => {
    setPreviewModal((prev) => {
      if (!prev) return null;
      const updatedRows = prev.preview.rows.map((row, idx) =>
        idx === rowIndex ? { ...row, ...patch } : row
      );
      return {
        ...prev,
        preview: {
          ...prev.preview,
          rows: updatedRows,
          counts: computePreviewCounts(updatedRows),
        },
      };
    });
  };

  const handleSetAllUnmatchedAction = (action: 'create' | 'skip') => {
    setPreviewModal((prev) => {
      if (!prev) return null;
      const updatedRows = prev.preview.rows.map((row) =>
        row.status === 'review' && row.reviewType === 'unmatched'
          ? { ...row, reviewAction: action }
          : row
      );
      return {
        ...prev,
        preview: {
          ...prev.preview,
          rows: updatedRows,
          counts: computePreviewCounts(updatedRows),
        },
      };
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Upload Files
        </h1>

        {confirmClearAllData ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await dbService.clearAllDataViaBackend();
                setBatchQueue([]);
                setBatchSummary(null);
                setCurrentProgress(null);
                setUploadError(null);
                setConfirmClearHistory(false);
                setConfirmClearAllData(false);
              }}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
            >
              Confirm Clear All
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearAllData(false)}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => setConfirmClearAllData(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear All Data</span>
          </button>
        )}
      </div>

      {targetContext && (
        <div className="px-4 py-2.5 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-xl flex items-center justify-between gap-2 text-xs text-indigo-900 dark:text-indigo-200">
          <span>
            Ready to upload the student list spreadsheet for{' '}
            <strong className="font-mono">
              {targetContext.batchName || 'All Batches'}
              {targetContext.branchCode ? ` · ${targetContext.branchCode}` : ''}
            </strong>{' '}
            to fill waiting names and missing admission numbers.
          </span>
          {onClearTargetContext && (
            <button
              type="button"
              onClick={onClearTargetContext}
              className="p-1 text-indigo-500 hover:text-indigo-800 dark:hover:text-indigo-100 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {uploadError && (
        <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg text-xs text-rose-700 dark:text-rose-300 font-medium">
          {uploadError}
        </div>
      )}

      {/* Progress Bar */}
      {currentProgress && (
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200">
            <span>
              Processing {currentProgress.current} of {currentProgress.total}
            </span>
            <span className="font-mono truncate ml-2">{currentProgress.currentFileName}</span>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
            <div
              className="bg-indigo-600 h-2 rounded-full"
              style={{
                width: `${(currentProgress.current / currentProgress.total) * 100}%`,
              }}
            ></div>
          </div>
        </div>
      )}

      {/* Compact Batch Summary */}
      {batchSummary && (
        <div className="px-4 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            Batch complete: {batchSummary.totalFiles} files
          </span>
          <span className="text-slate-600 dark:text-slate-400">
            {batchSummary.successFiles} ingested · {batchSummary.duplicateFiles} duplicates ·{' '}
            {batchSummary.errorFiles} errors · {batchSummary.totalRecords} records
          </span>
        </div>
      )}

      {/* Dropzone */}
      <div className="p-8 bg-white dark:bg-slate-900 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl flex flex-col items-center justify-center text-center space-y-2 relative hover:border-indigo-500 transition-colors">
        <input
          type="file"
          accept=".pdf,.xlsx,.xls,.csv"
          multiple
          disabled={isProcessing}
          onChange={handleMultipleFilesUpload}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        />

        <UploadCloud className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />

        <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
          {isProcessing
            ? 'Processing files...'
            : 'Drop or select PDF, Excel (.xlsx, .xls), or CSV files'}
        </p>
        <p className="text-xs text-slate-500">
          Mixed batches supported · Spreadsheets preview before import
        </p>
      </div>

      {/* Queue Status */}
      {batchQueue.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wide">
              Upload Queue ({batchQueue.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {batchQueue.map((item, idx) => (
              <div key={idx} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {item.fileKind === 'spreadsheet' ? (
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.fileName}
                    </p>
                    {item.message && (
                      <p className="text-[11px] text-slate-500 mt-0.5">{item.message}</p>
                    )}
                    {item.result?.warnings && item.result.warnings.length > 0 && (
                      <div className="mt-1 space-y-0.5">
                        {item.result.warnings.map((w, wIdx) => (
                          <p
                            key={wIdx}
                            className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1"
                          >
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{w}</span>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="shrink-0 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-slate-400 font-mono">
                    {(item.fileSize / 1024).toFixed(1)} KB
                  </span>

                  {item.status === 'processing' && (
                    <span className="px-2.5 py-1 text-[11px] font-bold rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      Ingesting
                    </span>
                  )}

                  {item.status === 'success' && (
                    <span className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      <CheckCircle2 className="w-3 h-3" /> Ingested
                    </span>
                  )}

                  {item.status === 'duplicate' && (
                    <>
                      <span className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        <Clock className="w-3 h-3" /> Skipped (Duplicate)
                      </span>
                      <button
                        onClick={() => handleReingestSingle(idx)}
                        disabled={isProcessing}
                        className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-700 rounded transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Re-ingest anyway</span>
                      </button>
                    </>
                  )}

                  {item.status === 'cancelled' && (
                    <span className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                      <XCircle className="w-3 h-3" /> Cancelled
                    </span>
                  )}

                  {item.status === 'error' && (
                    <span className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                      <XCircle className="w-3 h-3" /> Failed
                    </span>
                  )}

                  {item.status === 'pending' && (
                    <span className="px-2.5 py-1 text-[11px] font-medium rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                      Queued
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ingestion History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wide">
            Ingestion History ({uploadedFiles.length})
          </h2>

          {uploadedFiles.length > 0 && (
            confirmClearHistory ? (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    dbService.clearIngestionHistory(adminUser);
                    setBatchQueue([]);
                    setBatchSummary(null);
                    setConfirmClearHistory(false);
                  }}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                >
                  Confirm Clear
                </button>
                <button
                  onClick={() => setConfirmClearHistory(false)}
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmClearHistory(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear ingestion history</span>
              </button>
            )
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 font-semibold border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Filename</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">SHA-256</th>
                <th className="py-2.5 px-4 text-center">Records</th>
                <th className="py-2.5 px-4 text-center">Status</th>
                <th className="py-2.5 px-4 text-right">Uploaded</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-slate-700 dark:text-slate-300">
              {uploadedFiles.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-400 font-sans">
                    No files ingested yet.
                  </td>
                </tr>
              ) : (
                uploadedFiles.map((f) => {
                  const isConfirming = confirmDeleteFile?.id === f.id;
                  return (
                    <tr key={f.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-2.5 px-4 font-sans font-medium text-slate-900 dark:text-slate-100">
                        {f.fileName}
                      </td>
                      <td className="py-2.5 px-4 font-sans uppercase text-[11px] text-slate-500">
                        {f.fileType.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-[11px] text-slate-400">
                        {f.fileHash.substring(0, 16)}...
                      </td>
                      <td className="py-2.5 px-4 text-center tabular-nums font-semibold">
                        {f.recordsParsed}
                      </td>
                      <td className="py-2.5 px-4 text-center">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          {f.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-sans text-slate-400 text-[11px]">
                        {new Date(f.uploadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="py-2.5 px-4 text-right font-sans">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            {confirmDeleteFile.depCount > 0 && (
                              <span className="text-[10px] text-amber-700 dark:text-amber-300 font-medium">
                                +{confirmDeleteFile.depCount} results
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                dbService.adminDeleteRow(
                                  'uploaded_files',
                                  f.id,
                                  { ...adminUser, role: 'admin' },
                                  confirmDeleteFile.depCount > 0
                                );
                                setConfirmDeleteFile(null);
                                setDbTick((t) => t + 1);
                              }}
                              className="px-2 py-0.5 text-[11px] font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded cursor-pointer"
                            >
                              {confirmDeleteFile.depCount > 0 ? 'Delete + Results' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFile(null)}
                              className="px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              const deps = dbService.adminGetDependencies('uploaded_files', f.id);
                              const depCount = deps.reduce((acc, d) => acc + d.count, 0);
                              setConfirmDeleteFile({ id: f.id, fileName: f.fileName, depCount });
                            }}
                            title="Delete file record so it can be re-uploaded"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Column Mapping Dialog */}
      {mappingModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Map Spreadsheet Columns
                </h3>
                <p className="text-[11px] text-slate-500 font-mono">
                  {mappingModal.parsed.fileName}
                </p>
              </div>
              <button
                onClick={() => {
                  const res = mappingModal.resolve;
                  setMappingModal(null);
                  res(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Register Number <span className="text-indigo-600 text-[10px]">(Primary Key)</span>
                  </label>
                  <select
                    value={mappingModal.mapping.registerNumber || ''}
                    onChange={(e) =>
                      setMappingModal({
                        ...mappingModal,
                        mapping: { ...mappingModal.mapping, registerNumber: e.target.value || undefined },
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">-- Select Column --</option>
                    {mappingModal.parsed.headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Student Name <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={mappingModal.mapping.studentName}
                    onChange={(e) =>
                      setMappingModal({
                        ...mappingModal,
                        mapping: { ...mappingModal.mapping, studentName: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">-- Select Column --</option>
                    {mappingModal.parsed.headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Admission Number (Optional)
                  </label>
                  <select
                    value={mappingModal.mapping.admissionNumber || ''}
                    onChange={(e) =>
                      setMappingModal({
                        ...mappingModal,
                        mapping: { ...mappingModal.mapping, admissionNumber: e.target.value || undefined },
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">(None — Use Register Number)</option>
                    {mappingModal.parsed.headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Branch (Optional)
                  </label>
                  <select
                    value={mappingModal.mapping.branch || ''}
                    onChange={(e) =>
                      setMappingModal({
                        ...mappingModal,
                        mapping: { ...mappingModal.mapping, branch: e.target.value || undefined },
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">(Auto-infer)</option>
                    {mappingModal.parsed.headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Batch (Optional)
                  </label>
                  <select
                    value={mappingModal.mapping.batch || ''}
                    onChange={(e) =>
                      setMappingModal({
                        ...mappingModal,
                        mapping: { ...mappingModal.mapping, batch: e.target.value || undefined },
                      })
                    }
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">(Auto-infer)</option>
                    {mappingModal.parsed.headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-left">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50 dark:bg-slate-950">
                      <tr>
                        <th className="px-3 py-1.5 font-semibold whitespace-nowrap">Sheet / Row</th>
                        {mappingModal.parsed.headers.map((h) => (
                          <th key={h} className="px-3 py-1.5 font-semibold whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                      {mappingModal.parsed.rawRows.slice(0, 2).map((row, rIdx) => (
                        <tr key={rIdx}>
                          <td className="px-3 py-1.5 whitespace-nowrap text-slate-400">
                            {row.sheetName} #{row.excelRowNumber}
                          </td>
                          {mappingModal.parsed.headers.map((h) => (
                            <td key={h} className="px-3 py-1.5 whitespace-nowrap text-slate-700 dark:text-slate-300">
                              {row.data[h] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-end gap-2">
              <button
                onClick={() => {
                  const res = mappingModal.resolve;
                  setMappingModal(null);
                  res(null);
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Skip File
              </button>
              <button
                disabled={(!mappingModal.mapping.admissionNumber && !mappingModal.mapping.registerNumber) || !mappingModal.mapping.studentName}
                onClick={() => {
                  const { mapping, resolve } = mappingModal;
                  setMappingModal(null);
                  resolve(mapping);
                }}
                className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <span>Validate &amp; Preview</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Validation & Preview Confirmation Modal */}
      {previewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Import Preview
                </h3>
                <p className="text-[11px] text-slate-500">
                  <span className="font-mono font-semibold">{previewModal.preview.fileName}</span> · {previewModal.preview.counts.total} rows
                </p>
              </div>

              <button
                onClick={() => {
                  const res = previewModal.resolve;
                  setPreviewModal(null);
                  res(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 shrink-0 space-y-2.5">
              <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                <span className="text-emerald-700 dark:text-emerald-400">New: {previewModal.preview.counts.new}</span>
                <span className="text-indigo-700 dark:text-indigo-400">Updated: {previewModal.preview.counts.updated}</span>
                <span className="text-slate-600 dark:text-slate-400">Skipped: {previewModal.preview.counts.skipped}</span>
                <span className="text-amber-700 dark:text-amber-400">Review: {previewModal.preview.counts.review}</span>
                <span className="text-rose-700 dark:text-rose-400">Errors: {previewModal.preview.counts.error}</span>
              </div>

              {previewModal.preview.rows.some((r) => r.status === 'review' && r.reviewType === 'unmatched') && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg text-xs">
                  <span className="text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Unmatched rows can be created as new students or skipped.
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => handleSetAllUnmatchedAction('create')}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded cursor-pointer"
                    >
                      Create All Unmatched
                    </button>
                    <button
                      onClick={() => handleSetAllUnmatchedAction('skip')}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 rounded cursor-pointer"
                    >
                      Skip All Unmatched
                    </button>
                  </div>
                </div>
              )}

              {previewModal.preview.sheetNames.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    onClick={() => setPreviewSheetFilter('ALL')}
                    className={`px-2.5 py-1 rounded font-semibold cursor-pointer border transition-colors ${
                      previewSheetFilter === 'ALL'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    All ({previewModal.preview.rows.length})
                  </button>
                  {previewModal.preview.sheetNames.map((sn) => {
                    const sheetCount = previewModal.preview.rows.filter((r) => r.sheetName === sn).length;
                    return (
                      <button
                        key={sn}
                        onClick={() => setPreviewSheetFilter(sn)}
                        className={`px-2.5 py-1 rounded font-mono font-semibold cursor-pointer border transition-colors ${
                          previewSheetFilter === sn
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {sn} ({sheetCount})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 font-semibold border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Sheet / Row</th>
                    <th className="py-2 px-3">Register No</th>
                    <th className="py-2 px-3">Student Name</th>
                    <th className="py-2 px-3">Admission No</th>
                    <th className="py-2 px-3">Branch / Batch</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Action / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {previewModal.preview.rows
                    .map((row, idx) => ({ row, idx }))
                    .filter(({ row }) => previewSheetFilter === 'ALL' || row.sheetName === previewSheetFilter)
                    .map(({ row, idx }) => {
                      const effectiveStatus =
                        row.status === 'review' && row.reviewAction === 'create'
                          ? 'new'
                          : row.status === 'review' && row.reviewAction === 'link'
                          ? 'update'
                          : row.status;

                      return (
                        <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {row.sheetName} #{row.rowNumber}
                          </td>
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {row.registerNumber || (
                              row.admissionNumber
                                ? <span className="text-slate-400">PENDING</span>
                                : <span className="text-rose-500 italic">blank</span>
                            )}
                          </td>
                          <td className="py-2 px-3 font-medium">
                            {row.studentName || <span className="text-rose-500 italic">blank</span>}
                          </td>
                          <td className="py-2 px-3 font-mono">
                            {row.admissionNumber || <span className="text-slate-400">—</span>}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px]">
                            {row.branchCode} · {row.batchName}
                          </td>
                          <td className="py-2 px-3">
                            {effectiveStatus === 'new' && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                                New
                              </span>
                            )}
                            {effectiveStatus === 'update' && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                                Update
                              </span>
                            )}
                            {effectiveStatus === 'skip' && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                Skipped
                              </span>
                            )}
                            {effectiveStatus === 'review' && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                Review
                              </span>
                            )}
                            {effectiveStatus === 'error' && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                                Error
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-[11px]">
                            {row.status === 'error' ? (
                              <span className="text-rose-600 dark:text-rose-400 font-medium">{row.errors.join('; ')}</span>
                            ) : row.status === 'review' ? (
                              <div className="space-y-1">
                                <p className="text-amber-700 dark:text-amber-300">{row.reason}</p>
                                {row.reviewType === 'unmatched' && (
                                  <select
                                    value={row.reviewAction || 'skip'}
                                    onChange={(e) =>
                                      updatePreviewRow(idx, {
                                        reviewAction: e.target.value as 'skip' | 'create',
                                      })
                                    }
                                    className="px-2 py-0.5 text-[11px] bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-700 rounded"
                                  >
                                    <option value="skip">Skip (Flag for review)</option>
                                    <option value="create">Create as new student</option>
                                  </select>
                                )}
                                {(row.reviewType === 'ambiguous' || row.reviewType === 'conflict') && row.ambiguousCandidates && (
                                  <select
                                    value={
                                      row.reviewAction === 'link' && row.matchedStudentId
                                        ? `link:${row.matchedStudentId}`
                                        : row.reviewAction || 'skip'
                                    }
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      if (val.startsWith('link:')) {
                                        const sid = val.replace('link:', '');
                                        const cand = row.ambiguousCandidates?.find((c) => c.id === sid);
                                        updatePreviewRow(idx, {
                                          reviewAction: 'link',
                                          matchedStudentId: sid,
                                          registerNumber: cand?.registerNumber || row.registerNumber,
                                        });
                                      } else {
                                        updatePreviewRow(idx, {
                                          reviewAction: val as 'skip' | 'create',
                                          matchedStudentId: undefined,
                                        });
                                      }
                                    }}
                                    className="px-2 py-0.5 text-[11px] bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-700 rounded"
                                  >
                                    <option value="skip">Skip (Flag for review)</option>
                                    {row.ambiguousCandidates.map((c) => (
                                      <option key={c.id} value={`link:${c.id}`}>
                                        Link to {c.registerNumber} ({c.branchCode} {c.batchName})
                                      </option>
                                    ))}
                                    <option value="create">Create as separate student</option>
                                  </select>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-500">{row.reason}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-end gap-2 shrink-0">
              <button
                onClick={() => {
                  const res = previewModal.resolve;
                  setPreviewModal(null);
                  res(null);
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={previewModal.preview.counts.new + previewModal.preview.counts.updated === 0}
                onClick={() => {
                  const { preview, resolve } = previewModal;
                  setPreviewModal(null);
                  resolve(preview);
                }}
                className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  Import ({previewModal.preview.counts.new + previewModal.preview.counts.updated} students)
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

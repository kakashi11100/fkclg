/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import {
  dbService,
  detectBranchFromRegNo,
  normalizePersonName,
  parseAdmissionNumberMeta,
  parseRegisterNumberMeta,
  isPlaceholderStudentName,
  mapBranchToken,
  normalizeFullBatchName,
  evaluateExcelToPdfStudentMatch,
} from './db';
import { BranchCode, StudentBranchCode } from '../types';

export interface ColumnMapping {
  registerNumber?: string;
  studentName: string;
  admissionNumber?: string;
  branch?: string;
  batch?: string;
}

export interface ParsedSpreadsheetRow {
  sheetName: string;
  excelRowNumber: number;
  data: Record<string, string>;
}

export interface ParsedSpreadsheetData {
  fileName: string;
  fileSize: number;
  fileHash: string;
  sheetNames: string[];
  headers: string[];
  rawRows: ParsedSpreadsheetRow[];
  detectedMapping: Partial<ColumnMapping>;
  needsMapping: boolean;
}

export type PreviewRowStatus = 'new' | 'update' | 'skip' | 'review' | 'error';

export interface StudentPreviewRow {
  sheetName: string;
  rowNumber: number;
  admissionNumber: string;
  studentName: string;
  registerNumber: string;
  branchCode: StudentBranchCode;
  batchName: string;
  status: PreviewRowStatus;
  reason: string;
  errors: string[];
  matchedStudentId?: string;
  matchedStudentName?: string;
  matchedStudentRegNo?: string;
  matchedStudentAdmNo?: string;
  reviewType?: 'unmatched' | 'ambiguous' | 'conflict';
  ambiguousCandidates?: Array<{
    id: string;
    name: string;
    registerNumber: string;
    admissionNumber?: string;
    branchCode: StudentBranchCode;
    batchName: string;
  }>;
  /** User choice for 'review' rows: 'skip', 'create', or 'link' (using matchedStudentId) */
  reviewAction?: 'skip' | 'create' | 'link';
}

export interface StudentValidationPreview {
  fileName: string;
  fileSize: number;
  fileHash: string;
  sheetNames: string[];
  rows: StudentPreviewRow[];
  counts: {
    total: number;
    new: number;
    updated: number;
    skipped: number;
    review: number;
    unmatchedPendingCreate: number;
    error: number;
  };
}

const REG_NO_REGEX = /^L?[A-Z]{2,4}\d{2}[A-Z]{2,3}\d{1,4}$/;
const SHORT_ROLL_REGEX = /^(\d{2})L?([A-Z]{2,4})\d{1,4}$/;

export function isSpreadsheetFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv');
}

function normalizeHeader(header: string): string {
  // Strip spaces, dots, underscores, hyphens, and punctuation case-insensitively
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeName(name: string): string {
  return normalizePersonName(name);
}

const ADM_HEADER_ALIASES = new Set([
  'admissionnumber',
  'admissionno',
  'admno',
  'admnumber',
  'admissionid',
  'rollno',
  'rollnumber',
  'roll',
]);

const NAME_HEADER_ALIASES = new Set([
  'studentname',
  'studentsname',
  'nameofthestudent',
  'nameofthestudents',
  'nameofstudent',
  'studname',
  'name',
  'fullname',
  'candidatename',
  'student',
]);

const REG_HEADER_ALIASES = new Set([
  'registernumber',
  'registerno',
  'regno',
  'regnumber',
  'regid',
  'kturegisternumber',
  'kturegisterno',
  'kturegno',
  'ktuid',
  'universityregisternumber',
  'universityregisterno',
  'universityregno',
]);

const BRANCH_HEADER_ALIASES = new Set([
  'branch',
  'branchcode',
  'dept',
  'deptcode',
  'department',
  'departmentcode',
  'program',
  'programme',
  'course',
]);

const BATCH_HEADER_ALIASES = new Set([
  'batch',
  'batchname',
  'batchyear',
  'academicyear',
  'year',
]);

function inferBranchCode(rawBranch?: string, regNo?: string, sheetName?: string, admOrRoll?: string): BranchCode | null {
  const validCodes: BranchCode[] = ['AD', 'CE', 'CS', 'CY', 'MC', 'ME'];

  const matchStringToBranch = (val: string): BranchCode | null => {
    const clean = val.trim().toUpperCase();
    if (!clean) return null;
    const compact = clean.replace(/[^A-Z0-9]/g, '');
    if (validCodes.includes(clean as BranchCode)) return clean as BranchCode;
    if (validCodes.includes(compact as BranchCode)) return compact as BranchCode;
    if (clean === 'CSE' || compact === 'CSEA' || compact === 'CSEB' || clean.includes('COMPUTER SCIENCE')) return 'CS';
    if (compact === 'AIDS' || compact === 'AIANDDS' || clean.includes('ARTIFICIAL') || clean.includes('DATA SCIENCE')) return 'AD';
    if (clean === 'CC' || compact === 'CC' || clean.includes('CYBER')) return 'CY';
    if (compact === 'MCTR' || clean.includes('MECHATRONICS')) return 'MC';
    if (clean.includes('MECHANICAL')) return 'ME';
    if (clean.includes('CIVIL')) return 'CE';
    return mapBranchToken(compact) || mapBranchToken(clean);
  };

  if (rawBranch) {
    const fromCol = matchStringToBranch(rawBranch);
    if (fromCol) return fromCol;
  }

  if (regNo) {
    const detected = detectBranchFromRegNo(regNo);
    if (detected) return detected;
    const genericReg = /^L?[A-Z]{2,4}\d{2}([A-Z]{2,3})\d{1,4}$/.exec(regNo.trim().toUpperCase());
    if (genericReg) {
      const fromReg = matchStringToBranch(genericReg[1]);
      if (fromReg) return fromReg;
    }
  }

  if (sheetName) {
    const fromSheet = matchStringToBranch(sheetName);
    if (fromSheet) return fromSheet;
  }

  if (admOrRoll) {
    const admMeta = parseAdmissionNumberMeta(admOrRoll);
    if (admMeta?.branchCode) return admMeta.branchCode;
    const m = admOrRoll.trim().toUpperCase().replace(/\s+/g, '').match(SHORT_ROLL_REGEX);
    if (m) {
      const fromRoll = matchStringToBranch(m[2]);
      if (fromRoll) return fromRoll;
    }
  }

  return null;
}

function inferBatchName(rawBatch?: string, regNo?: string, admOrRoll?: string): string | null {
  if (rawBatch && rawBatch.trim()) {
    const normalized = normalizeFullBatchName(rawBatch.trim());
    if (normalized && normalized !== 'Unassigned') return normalized;
  }

  if (regNo) {
    const cleanReg = regNo.trim().toUpperCase().replace(/\s+/g, '');
    const m = /^L?[A-Z]{2,4}(\d{2})[A-Z]{2,3}\d{1,4}$/.exec(cleanReg);
    if (m) {
      const yy = parseInt(m[1], 10);
      if (yy >= 10 && yy <= 40) {
        return `20${yy}-20${yy + 4}`;
      }
    }
  }

  if (admOrRoll) {
    const admMeta = parseAdmissionNumberMeta(admOrRoll);
    if (admMeta?.batchName) return admMeta.batchName;
    const m = admOrRoll.trim().toUpperCase().replace(/\s+/g, '').match(SHORT_ROLL_REGEX);
    if (m) {
      const yy = parseInt(m[1], 10);
      if (yy >= 10 && yy <= 40) {
        return `20${yy}-20${yy + 4}`;
      }
    }
  }

  return null;
}

function detectMappingFromHeaders(headers: string[]): Partial<ColumnMapping> {
  const detected: Partial<ColumnMapping> = {};
  for (const h of headers) {
    const norm = normalizeHeader(h);
    if (!detected.admissionNumber && ADM_HEADER_ALIASES.has(norm)) {
      detected.admissionNumber = h;
    } else if (!detected.studentName && NAME_HEADER_ALIASES.has(norm)) {
      detected.studentName = h;
    } else if (!detected.registerNumber && REG_HEADER_ALIASES.has(norm)) {
      detected.registerNumber = h;
    } else if (!detected.branch && BRANCH_HEADER_ALIASES.has(norm)) {
      detected.branch = h;
    } else if (!detected.batch && BATCH_HEADER_ALIASES.has(norm)) {
      detected.batch = h;
    }
  }
  return detected;
}

function findBestHeaderRowIndex(matrix: any[][]): { index: number; isHeaderless: boolean } {
  const limit = Math.min(matrix.length, 30);
  let bestScore = -1;
  let bestIdx = -1;

  for (let i = 0; i < limit; i++) {
    const row = matrix[i] || [];
    const nonEmptyCells = row.map((c) => String(c ?? '').trim()).filter(Boolean);
    if (nonEmptyCells.length === 0) continue;

    let score = 0;
    for (const cellText of nonEmptyCells) {
      const norm = normalizeHeader(cellText);
      if (ADM_HEADER_ALIASES.has(norm)) score += 10;
      else if (NAME_HEADER_ALIASES.has(norm)) score += 10;
      else if (REG_HEADER_ALIASES.has(norm)) score += 10;
      else if (BRANCH_HEADER_ALIASES.has(norm) || BATCH_HEADER_ALIASES.has(norm)) score += 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestScore >= 10) return { index: bestIdx, isHeaderless: false };

  // Check if the first non-empty row actually looks like a student data row (headerless sheet)
  for (let i = 0; i < limit; i++) {
    const cells = (matrix[i] || []).map((c) => String(c ?? '').trim()).filter(Boolean);
    if (cells.length >= 2) {
      const hasRegToken = cells.some((c) => REG_NO_REGEX.test(c.toUpperCase().replace(/\s+/g, '')));
      if (hasRegToken) {
        return { index: i, isHeaderless: true };
      }
      return { index: i, isHeaderless: false };
    }
  }

  for (let i = 0; i < matrix.length; i++) {
    const nonEmpty = (matrix[i] || []).filter((c) => String(c ?? '').trim() !== '');
    if (nonEmpty.length > 0) return { index: i, isHeaderless: false };
  }
  return { index: -1, isHeaderless: false };
}

async function computeSha256Hex(arrayBuffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback deterministic byte fingerprint if crypto.subtle unavailable
  const bytes = new Uint8Array(arrayBuffer);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 2654435761);
    h2 = Math.imul(h2 ^ bytes[i], 1597334677);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    bytes.length.toString(16).padStart(8, '0')
  );
}

export async function parseSpreadsheetFile(
  file: File,
  forceReingest: boolean = false
): Promise<ParsedSpreadsheetData> {
  const arrayBuffer = await file.arrayBuffer();
  const fileHash = await computeSha256Hex(arrayBuffer);

  // Duplicate check: only treat as duplicate if matching hash exists AND recordsParsed > 0 AND status is success/Ingested
  const existingFiles = dbService.getUploadedFiles();
  const duplicate = existingFiles.find(
    (f) =>
      f.fileHash === fileHash &&
      (f.recordsParsed || 0) > 0 &&
      (f.status === 'success' || (f.status as string) === 'Ingested')
  );

  if (duplicate && !forceReingest) {
    const uploadDateStr = duplicate.uploadedAt
      ? new Date(duplicate.uploadedAt).toLocaleString()
      : 'a previous session';
    throw new Error(
      `Duplicate file: matches previously ingested "${duplicate.fileName}" uploaded on ${uploadDateStr}`
    );
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
  } catch (err: any) {
    throw new Error(`Unable to read spreadsheet "${file.name}": ${err?.message || 'corrupted or unsupported format'}`);
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error(`Spreadsheet "${file.name}" contains no worksheets.`);
  }

  const allHeadersSet = new Set<string>();
  const allHeaders: string[] = [];
  const allRawRows: ParsedSpreadsheetRow[] = [];
  const parsedSheets: string[] = [];

  // Iterate over ALL worksheet tabs (e.g. ME, MC, CE, CSE)
  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;

    const matrix = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1, defval: '' });
    if (!matrix || matrix.length === 0) continue;

    const headerPick = findBestHeaderRowIndex(matrix);
    if (headerPick.index === -1) continue;
    const headerRowIdx = headerPick.index;

    const rawHeaderRow = matrix[headerRowIdx] || [];
    const colIndices: { index: number; header: string }[] = [];
    const usedNames = new Set<string>();

    if (headerPick.isHeaderless) {
      rawHeaderRow.forEach((cell, idx) => {
        if (String(cell ?? '').trim() !== '' || matrix.some((r) => String((r || [])[idx] ?? '').trim() !== '')) {
          const uniqueLabel = `Column ${idx + 1}`;
          usedNames.add(uniqueLabel);
          colIndices.push({ index: idx, header: uniqueLabel });
          if (!allHeadersSet.has(uniqueLabel)) {
            allHeadersSet.add(uniqueLabel);
            allHeaders.push(uniqueLabel);
          }
        }
      });
    } else {
      rawHeaderRow.forEach((cell, idx) => {
        const label = String(cell ?? '').trim();
        if (label) {
          let uniqueLabel = label;
          let suffix = 2;
          while (usedNames.has(uniqueLabel)) {
            uniqueLabel = `${label} (${suffix++})`;
          }
          usedNames.add(uniqueLabel);
          colIndices.push({ index: idx, header: uniqueLabel });
          if (!allHeadersSet.has(uniqueLabel)) {
            allHeadersSet.add(uniqueLabel);
            allHeaders.push(uniqueLabel);
          }
        }
      });
    }

    if (colIndices.length === 0) continue;

    // Detect merged header span for vertically merged header rows (capped to max 2 sub-header rows)
    let skipMergedHeaderRowsUntil = headerRowIdx;
    if (!headerPick.isHeaderless) {
      const merges: XLSX.Range[] = worksheet['!merges'] || [];
      for (const m of merges) {
        if (m.s.r <= headerRowIdx && m.e.r > headerRowIdx && m.e.r <= headerRowIdx + 2 && m.s.c < 3) {
          if (m.e.r > skipMergedHeaderRowsUntil) {
            skipMergedHeaderRowsUntil = m.e.r;
          }
        }
      }
    }

    let sheetRowCount = 0;
    const startDataRow = headerPick.isHeaderless ? headerRowIdx : headerRowIdx + 1;
    for (let r = startDataRow; r < matrix.length; r++) {
      if (!headerPick.isHeaderless && r <= skipMergedHeaderRowsUntil) {
        const firstTwoBlank = colIndices
          .slice(0, 2)
          .every(({ index }) => String((matrix[r] || [])[index] ?? '').trim() === '');
        if (firstTwoBlank) continue;
      }

      const rowArr = matrix[r] || [];
      const rowObj: Record<string, string> = {};
      let rowHasContent = false;

      colIndices.forEach(({ index, header }) => {
        const val = String(rowArr[index] ?? '').trim();
        rowObj[header] = val;
        if (val !== '') rowHasContent = true;
      });

      if (rowHasContent) {
        allRawRows.push({
          sheetName,
          excelRowNumber: r + 1,
          data: rowObj,
        });
        sheetRowCount++;
      }
    }

    if (sheetRowCount > 0) {
      parsedSheets.push(sheetName);
    }
  }

  if (allHeaders.length === 0 || allRawRows.length === 0) {
    throw new Error(`Spreadsheet "${file.name}" has no valid data rows across any worksheet. Hash not registered.`);
  }

  const detectedMapping = detectMappingFromHeaders(allHeaders);
  const needsMapping = !detectedMapping.studentName || (!detectedMapping.admissionNumber && !detectedMapping.registerNumber);

  return {
    fileName: file.name,
    fileSize: file.size,
    fileHash,
    sheetNames: parsedSheets,
    headers: allHeaders,
    rawRows: allRawRows,
    detectedMapping,
    needsMapping,
  };
}

export function validateAndBuildPreview(
  parsed: ParsedSpreadsheetData,
  mapping: ColumnMapping
): StudentValidationPreview {
  const existingStudents = dbService.getStudents();
  const seenAdmNos = new Map<string, string>();
  const seenRegNos = new Map<string, string>();

  const rows: StudentPreviewRow[] = [];

  const getMappedCell = (
    row: Record<string, string>,
    headerName?: string,
    fallbackAliases?: Set<string>
  ): string => {
    if (headerName) {
      if (headerName in row) return String(row[headerName] ?? '').trim();
      const targetNorm = normalizeHeader(headerName);
      for (const key of Object.keys(row)) {
        if (normalizeHeader(key) === targetNorm) {
          return String(row[key] ?? '').trim();
        }
      }
    }
    if (fallbackAliases) {
      for (const key of Object.keys(row)) {
        if (fallbackAliases.has(normalizeHeader(key))) {
          return String(row[key] ?? '').trim();
        }
      }
    }
    return '';
  };

  for (const rawEntry of parsed.rawRows) {
    const raw = rawEntry.data;
    const sheetName = rawEntry.sheetName;
    const rowNumber = rawEntry.excelRowNumber;

    const admNo = mapping.admissionNumber
      ? getMappedCell(raw, mapping.admissionNumber, ADM_HEADER_ALIASES)
      : '';
    const studentName = getMappedCell(raw, mapping.studentName, NAME_HEADER_ALIASES).replace(/\s+/g, ' ');
    const rawRegNo = (mapping.registerNumber
      ? getMappedCell(raw, mapping.registerNumber, REG_HEADER_ALIASES)
      : getMappedCell(raw, undefined, REG_HEADER_ALIASES)
    )
      .toUpperCase()
      .replace(/\s+/g, '');
    const rawBranch = mapping.branch
      ? getMappedCell(raw, mapping.branch, BRANCH_HEADER_ALIASES)
      : getMappedCell(raw, undefined, BRANCH_HEADER_ALIASES);
    const rawBatch = mapping.batch
      ? getMappedCell(raw, mapping.batch, BATCH_HEADER_ALIASES)
      : getMappedCell(raw, undefined, BATCH_HEADER_ALIASES);

    // Skip non-student sub-header / blank spacer rows where all mapped student fields are empty
    if (!admNo && !studentName && !rawRegNo) {
      continue;
    }

    // Skip repeated header rows inside multi-section sheets (e.g. a second header row partway down)
    if (
      (NAME_HEADER_ALIASES.has(normalizeHeader(studentName)) &&
        (REG_HEADER_ALIASES.has(normalizeHeader(rawRegNo)) || ADM_HEADER_ALIASES.has(normalizeHeader(admNo)))) ||
      (studentName && !admNo && !rawRegNo && /^(total|grand total|summary)$/i.test(studentName))
    ) {
      continue;
    }

    const inferredBranch = inferBranchCode(rawBranch, rawRegNo, sheetName, admNo);
    const branchCode: StudentBranchCode = inferredBranch || 'UNASSIGNED';
    const inferredBatch = inferBatchName(rawBatch, rawRegNo, admNo);
    const batchName: string = inferredBatch || 'Unassigned';

    const errors: string[] = [];

    if (!rawRegNo && !admNo) {
      errors.push('Blank Register Number (and no Admission No fallback)');
    } else if (!rawRegNo && admNo) {
      // Only enforce file-level Admission No uniqueness when Register Number is absent
      const admKey = admNo.toUpperCase();
      if (seenAdmNos.has(admKey)) {
        errors.push(`Duplicate Admission/Roll No in file without Register No (first seen at ${seenAdmNos.get(admKey)})`);
      } else {
        seenAdmNos.set(admKey, `${sheetName} row #${rowNumber}`);
      }
    }

    if (!studentName) {
      errors.push('Blank Student Name');
    }

    if (rawRegNo) {
      if (!REG_NO_REGEX.test(rawRegNo)) {
        errors.push('Invalid Register Number (expected format e.g. NIE22ME004 or LNIE22CS001)');
      } else {
        if (seenRegNos.has(rawRegNo)) {
          errors.push(`Duplicate Register Number (first seen at ${seenRegNos.get(rawRegNo)})`);
        } else {
          seenRegNos.set(rawRegNo, `${sheetName} row #${rowNumber}`);
        }
      }
    }

    if (errors.length > 0) {
      rows.push({
        sheetName,
        rowNumber,
        admissionNumber: admNo,
        studentName,
        registerNumber: rawRegNo,
        branchCode,
        batchName,
        status: 'error',
        reason: errors.join('; '),
        errors,
      });
      continue;
    }

    // Also derive potential KTU Register Number if Roll No follows YYBB### (e.g. 22CS001 -> NIE22CS001, 23CS001 -> NIE23CS001)
    const inferredRegNo =
      !rawRegNo && SHORT_ROLL_REGEX.test(admNo.toUpperCase().replace(/\s+/g, ''))
        ? `NIE${admNo.toUpperCase().replace(/\s+/g, '')}`
        : '';

    const byRegDirect = rawRegNo
      ? existingStudents.find((s) => s.registerNumber.toUpperCase() === rawRegNo)
      : inferredRegNo
      ? existingStudents.find((s) => s.registerNumber.toUpperCase() === inferredRegNo)
      : undefined;

    // Also match existing PDF students (e.g. NIE23xx) by branch + batch/year + trailing sequence number from admission number
    const admMeta = !rawRegNo ? parseAdmissionNumberMeta(admNo) : null;
    const trailingDigitsMatch = !rawRegNo && !admMeta ? /(\d{1,4})$/.exec(admNo.trim()) : null;
    const effectiveSeqNum =
      admMeta?.seqNum ?? (trailingDigitsMatch ? parseInt(trailingDigitsMatch[1], 10) : null);
    const effectiveTargetBranch =
      inferredBranch || admMeta?.branchCode || '';
    const canMatchByTrailingSeqOnly =
      !admMeta &&
      effectiveSeqNum !== null &&
      effectiveTargetBranch !== '' &&
      batchName !== 'Unassigned';

    const seqBranchCandidates =
      !byRegDirect &&
      effectiveSeqNum !== null &&
      effectiveTargetBranch !== '' &&
      (admMeta !== null || canMatchByTrailingSeqOnly)
        ? existingStudents.filter((s) => {
            if (s.registerNumber.startsWith('PENDING-')) return false;
            if (s.admissionNumber && s.admissionNumber.toUpperCase() !== admNo.toUpperCase()) return false;
            const regMeta = parseRegisterNumberMeta(s.registerNumber);
            if (!regMeta || regMeta.seqNum === null) return false;
            if (regMeta.branchCode !== effectiveTargetBranch) return false;
            if (regMeta.seqNum !== effectiveSeqNum) return false;
            if (admMeta && regMeta.isLateral !== admMeta.isLateral) return false;
            if (admMeta?.yearShort && regMeta.yearShort && admMeta.yearShort !== regMeta.yearShort) return false;
            const stuBatchNorm = normalizeFullBatchName(s.batchName);
            const rowBatchNorm = normalizeFullBatchName(batchName);
            if (canMatchByTrailingSeqOnly && (stuBatchNorm === 'Unassigned' || stuBatchNorm !== rowBatchNorm)) {
              return false;
            }
            if (stuBatchNorm !== 'Unassigned' && rowBatchNorm !== 'Unassigned' && stuBatchNorm !== rowBatchNorm) {
              return false;
            }
            return true;
          })
        : [];

    const bySeqMatch = seqBranchCandidates.length === 1 ? seqBranchCandidates[0] : undefined;
    const byReg = byRegDirect || bySeqMatch;

    const byAdm = admNo
      ? existingStudents.find(
          (s) =>
            s.admissionNumber &&
            s.admissionNumber.toUpperCase() === admNo.toUpperCase() &&
            (!rawRegNo || s.registerNumber.startsWith('PENDING-'))
        )
      : undefined;

    // Register Number is the canonical primary key: always prefer byReg over optional admissionNumber
    const directMatch = byReg || byAdm;
    if (directMatch) {
      const effectiveNewReg = rawRegNo || inferredRegNo || (bySeqMatch ? bySeqMatch.registerNumber : '');
      const nextRegNo =
        effectiveNewReg && (!directMatch.registerNumber || directMatch.registerNumber.startsWith('PENDING-'))
          ? effectiveNewReg
          : directMatch.registerNumber;
      const nextBranch = inferredBranch || directMatch.branchCode;
      const nextBatch = inferredBatch || directMatch.batchName;
      const nextAdm = admNo || directMatch.admissionNumber || '';

      const isIdentical =
        directMatch.name === studentName &&
        (directMatch.admissionNumber || '') === nextAdm &&
        directMatch.registerNumber === nextRegNo &&
        directMatch.branchCode === nextBranch &&
        directMatch.batchName === nextBatch;

      if (isIdentical) {
        rows.push({
          sheetName,
          rowNumber,
          admissionNumber: admNo,
          studentName,
          registerNumber: directMatch.registerNumber,
          branchCode: nextBranch,
          batchName: nextBatch,
          status: 'skip',
          reason: 'Already up to date (no changes)',
          errors: [],
          matchedStudentId: directMatch.id,
          matchedStudentName: directMatch.name,
          matchedStudentRegNo: directMatch.registerNumber,
          matchedStudentAdmNo: directMatch.admissionNumber,
        });
      } else {
        const matchReason = byRegDirect
          ? `Matched by Register No (${directMatch.registerNumber})`
          : bySeqMatch
          ? isPlaceholderStudentName(directMatch.name)
            ? `Fills name & Adm No on ${directMatch.registerNumber} (branch + #${String(effectiveSeqNum ?? '').padStart(3, '0')})`
            : `Matched by Branch + Adm Sequence (${directMatch.registerNumber})`
          : `Matched by Admission/Roll No (${directMatch.admissionNumber})`;
        rows.push({
          sheetName,
          rowNumber,
          admissionNumber: admNo,
          studentName,
          registerNumber: nextRegNo,
          branchCode: nextBranch,
          batchName: nextBatch,
          status: 'update',
          reason: matchReason,
          errors: [],
          matchedStudentId: directMatch.id,
          matchedStudentName: directMatch.name,
          matchedStudentRegNo: directMatch.registerNumber,
          matchedStudentAdmNo: directMatch.admissionNumber,
        });
      }
      continue;
    }

    // No direct match by Register Number or Admission Number
    if (rawRegNo) {
      const needsBranchBatchReview = branchCode === 'UNASSIGNED' || batchName === 'Unassigned';
      rows.push({
        sheetName,
        rowNumber,
        admissionNumber: admNo,
        studentName,
        registerNumber: rawRegNo,
        branchCode,
        batchName,
        status: needsBranchBatchReview ? 'review' : 'new',
        reviewType: needsBranchBatchReview ? 'unmatched' : undefined,
        reviewAction: needsBranchBatchReview ? 'create' : undefined,
        reason: needsBranchBatchReview
          ? 'Branch or Batch could not be detected — marked Unassigned for review'
          : 'New student record',
        errors: [],
      });
      continue;
    }

    // Excel has no explicit Register Number column -> attempt exact name match ONLY within compatible branch & batch
    const targetNormName = normalizeName(studentName);
    const exactMatchesAll = existingStudents.filter((s) => normalizeName(s.name) === targetNormName);
    const rowBatchNorm = normalizeFullBatchName(batchName);
    const exactMatches = exactMatchesAll.filter((s) => {
      const stuBatchNorm = normalizeFullBatchName(s.batchName);
      const batchOk =
        rowBatchNorm === 'Unassigned' ||
        stuBatchNorm === 'Unassigned' ||
        rowBatchNorm === stuBatchNorm;
      const branchOk =
        branchCode === 'UNASSIGNED' ||
        s.branchCode === 'UNASSIGNED' ||
        branchCode === s.branchCode;
      const sLateral = Boolean(s.admissionType === 'lateral_entry' || /^LNIE/i.test(s.registerNumber));
      const lateralOk = !admMeta || admMeta.isLateral === sLateral;
      return batchOk && branchOk && lateralOk;
    });

    if (exactMatches.length === 1) {
      const target = exactMatches[0];
      if (target.admissionNumber && admNo && target.admissionNumber.toUpperCase() !== admNo.toUpperCase()) {
        rows.push({
          sheetName,
          rowNumber,
          admissionNumber: admNo,
          studentName,
          registerNumber: '',
          branchCode: inferredBranch || target.branchCode,
          batchName: inferredBatch || target.batchName,
          status: 'review',
          reviewType: 'conflict',
          reviewAction: 'create',
          reason: `Name matched "${target.name}" (${target.registerNumber}) with different Adm No — will create new student`,
          errors: [],
          ambiguousCandidates: exactMatches.map((c) => ({
            id: c.id,
            name: c.name,
            registerNumber: c.registerNumber,
            admissionNumber: c.admissionNumber,
            branchCode: c.branchCode,
            batchName: c.batchName,
          })),
        });
      } else {
        rows.push({
          sheetName,
          rowNumber,
          admissionNumber: admNo,
          studentName,
          registerNumber: target.registerNumber,
          branchCode: inferredBranch || target.branchCode,
          batchName: inferredBatch || target.batchName,
          status: 'update',
          reason: `Linked by exact name match to ${target.registerNumber}`,
          errors: [],
          matchedStudentId: target.id,
          matchedStudentName: target.name,
          matchedStudentRegNo: target.registerNumber,
          matchedStudentAdmNo: target.admissionNumber,
        });
      }
      continue;
    }

    if (exactMatches.length === 0 && exactMatchesAll.length > 0) {
      rows.push({
        sheetName,
        rowNumber,
        admissionNumber: admNo,
        studentName,
        registerNumber: '',
        branchCode,
        batchName,
        status: 'review',
        reviewType: 'conflict',
        reviewAction: 'create',
        reason: `Name "${studentName}" matches student(s) in a different batch/branch (${exactMatchesAll.map((c) => `${c.registerNumber} ${c.batchName}`).join(', ')}) — review before linking`,
        errors: [],
        ambiguousCandidates: exactMatchesAll.map((c) => ({
          id: c.id,
          name: c.name,
          registerNumber: c.registerNumber,
          admissionNumber: c.admissionNumber,
          branchCode: c.branchCode,
          batchName: c.batchName,
        })),
      });
      continue;
    }

    if (exactMatches.length > 1) {
      const branchBatchMatches = exactMatches.filter(
        (c) => c.branchCode === branchCode && normalizeFullBatchName(c.batchName) === rowBatchNorm && !c.admissionNumber
      );
      if (branchBatchMatches.length === 1) {
        const target = branchBatchMatches[0];
        rows.push({
          sheetName,
          rowNumber,
          admissionNumber: admNo,
          studentName,
          registerNumber: target.registerNumber,
          branchCode: inferredBranch || target.branchCode,
          batchName: inferredBatch || target.batchName,
          status: 'update',
          reason: `Linked by name + branch/batch match to ${target.registerNumber}`,
          errors: [],
          matchedStudentId: target.id,
          matchedStudentName: target.name,
          matchedStudentRegNo: target.registerNumber,
          matchedStudentAdmNo: target.admissionNumber,
        });
      } else {
        rows.push({
          sheetName,
          rowNumber,
          admissionNumber: admNo,
          studentName,
          registerNumber: '',
          branchCode,
          batchName,
          status: 'review',
          reviewType: 'ambiguous',
          reviewAction: 'create',
          reason: `${exactMatches.length} existing students share name "${studentName}" — will create as separate student`,
          errors: [],
          ambiguousCandidates: exactMatches.map((c) => ({
            id: c.id,
            name: c.name,
            registerNumber: c.registerNumber,
            admissionNumber: c.admissionNumber,
            branchCode: c.branchCode,
            batchName: c.batchName,
          })),
        });
      }
      continue;
    }

    // 0 exact name matches and no Register Number -> evaluate prefix, fuzzy >=80%, and number+branch matches before falling back to PENDING-*
    const unlinkedExisting = existingStudents.filter(
      (s) => !s.registerNumber.startsWith('PENDING-') && (!s.admissionNumber || s.admissionNumber.trim() === '')
    );
    const evaluatedCandidates = unlinkedExisting
      .map((s) => ({
        student: s,
        eval: evaluateExcelToPdfStudentMatch(
          {
            name: studentName,
            admissionNumber: admNo,
            branchCode,
            batchName,
          },
          {
            registerNumber: s.registerNumber,
            name: s.name,
            branchCode: s.branchCode,
            batchName: s.batchName,
          }
        ),
      }))
      .filter((x) => x.eval.matched)
      .sort((a, b) => b.eval.score - a.eval.score);

    if (evaluatedCandidates.length > 0) {
      const top = evaluatedCandidates[0];
      rows.push({
        sheetName,
        rowNumber,
        admissionNumber: admNo,
        studentName,
        registerNumber: top.student.registerNumber,
        branchCode: inferredBranch || top.student.branchCode,
        batchName: inferredBatch || top.student.batchName,
        status: 'review',
        reviewType: 'ambiguous',
        reviewAction: 'link',
        matchedStudentId: top.student.id,
        matchedStudentName: top.student.name,
        matchedStudentRegNo: top.student.registerNumber,
        matchedStudentAdmNo: top.student.admissionNumber,
        reason: `Suggested link (${top.eval.confidencePct}%): ${top.student.name} (${top.student.registerNumber}) — ${top.eval.reason}`,
        errors: [],
        ambiguousCandidates: evaluatedCandidates.slice(0, 5).map((c) => ({
          id: c.student.id,
          name: c.student.name,
          registerNumber: c.student.registerNumber,
          admissionNumber: c.student.admissionNumber,
          branchCode: c.student.branchCode,
          batchName: c.student.batchName,
        })),
      });
      continue;
    }

    const missingMeta = branchCode === 'UNASSIGNED' || batchName === 'Unassigned';
    rows.push({
      sheetName,
      rowNumber,
      admissionNumber: admNo,
      studentName,
      registerNumber: '',
      branchCode,
      batchName,
      status: 'review',
      reviewType: 'unmatched',
      reviewAction: 'create',
      reason: missingMeta
        ? 'Branch or Batch undetectable (Unassigned) and no Register No — review before creating'
        : 'Excel student without Register No (will create PENDING-* record awaiting PDF match)',
      errors: [],
    });
  }

  const counts = computePreviewCounts(rows);

  return {
    fileName: parsed.fileName,
    fileSize: parsed.fileSize,
    fileHash: parsed.fileHash,
    sheetNames: parsed.sheetNames,
    rows,
    counts,
  };
}

export function computePreviewCounts(rows: StudentPreviewRow[]) {
  let newCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let reviewCount = 0;
  let unmatchedPendingCreate = 0;
  let errorCount = 0;

  rows.forEach((r) => {
    if (r.status === 'new') {
      newCount++;
    } else if (r.status === 'review' && r.reviewAction === 'create') {
      newCount++;
      reviewCount++;
      unmatchedPendingCreate++;
    } else if (r.status === 'update') {
      updatedCount++;
    } else if (r.status === 'review' && r.reviewAction === 'link' && r.matchedStudentId) {
      updatedCount++;
      reviewCount++;
    } else if (r.status === 'skip') {
      skippedCount++;
    } else if (r.status === 'review') {
      reviewCount++;
    } else if (r.status === 'error') {
      errorCount++;
    }
  });

  return {
    total: rows.length,
    new: newCount,
    updated: updatedCount,
    skipped: skippedCount,
    review: reviewCount,
    unmatchedPendingCreate,
    error: errorCount,
  };
}

export async function downloadStudentListTemplate(): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Student List');

  const headers = ['Register Number', 'Student Name', 'Branch', 'Batch', 'Admission Number (Optional)'];
  const headerRow = ws.getRow(1);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF94A3B8' } },
      bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FF94A3B8' } },
      right: { style: 'thin', color: { argb: 'FF94A3B8' } },
    };
  });
  headerRow.height = 24;

  const sampleRows = [
    ['NIE22ME004', 'ANTO P B', 'ME', '2022-2026', ''],
    ['NIE22CS010', 'ANANYA KRISHNA', 'CS', '2022-2026', 'ADM2022002'],
    ['NIE22CS015', 'DEVADATHAN P', 'CS', '2022-2026', ''],
  ];

  sampleRows.forEach((rowData, idx) => {
    const r = ws.getRow(idx + 2);
    rowData.forEach((val, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      cell.value = val;
      cell.font = { name: 'Arial', size: 10 };
    });
  });

  ws.columns = [
    { width: 20 },
    { width: 30 },
    { width: 14 },
    { width: 16 },
    { width: 24 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Student_List_Template.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

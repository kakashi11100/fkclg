/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const COLLEGE_TITLE_STANDARD =
  'NIRMALA COLLEGE OF ENGINEERING TECHNOLOGY AND MANAGEMENT';
export const COLLEGE_TITLE_T3 =
  'NIRMALA COLLEGE OF ENGINEERING & MANAGEMENT';

export interface CellBorderSpec {
  top?: boolean;
  right?: boolean;
  bottom?: boolean;
  left?: boolean;
}

export const ALL_BORDERS: CellBorderSpec = {
  top: true,
  right: true,
  bottom: true,
  left: true,
};

export interface SpecCell {
  value: string | number;
  bold?: boolean;
  italic?: boolean;
  fontSize?: number;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  wrapText?: boolean;
  border?: CellBorderSpec;
}

export interface SpecMerge {
  startRow: number; // 1-indexed
  startCol: number; // 1-indexed
  endRow: number;
  endCol: number;
}

export interface SpecRow {
  rowIndex: number; // 1-indexed
  height?: number;
  cells: Record<number, SpecCell>; // 1-indexed col -> SpecCell
}

export interface GridSheetSpec {
  sheetName: string;
  orientation: 'landscape' | 'portrait';
  numCols: number;
  colWidths: number[];
  printTitleRows?: string;
  pageBreaks?: number[];
  rows: SpecRow[];
  merges: SpecMerge[];
}

export function formatShortBatch(val: string): string {
  if (!val) return '';
  return String(val).replace(/^(\d{4})-(\d{2})(\d{2})$/, '$1-$3');
}

export function formatLongBatch(val: string): string {
  if (!val) return '';
  return String(val).replace(/^(\d{4})-(\d{2})$/, '$1-20$2');
}

export function formatPercentRatio(
  numerator: number | undefined | null,
  denominator: number | undefined | null,
  fallbackPercent?: number | null
): string {
  const den = Number(denominator ?? 0);
  if (!Number.isFinite(den) || den <= 0) {
    return '-';
  }
  const num = Number(numerator ?? 0);
  if (!Number.isFinite(num)) {
    if (fallbackPercent !== undefined && fallbackPercent !== null && Number.isFinite(Number(fallbackPercent))) {
      return `${Number(fallbackPercent).toFixed(2)}%`;
    }
    return '-';
  }
  return `${((num / den) * 100).toFixed(2)}%`;
}

export function formatPercentNumber(val: number | string | undefined | null, denominator?: number | null): string {
  if (denominator !== undefined && denominator !== null && Number(denominator) <= 0) {
    return '-';
  }
  if (val === undefined || val === null || val === '') return '-';
  const num = Number(String(val).replace('%', '').trim());
  if (!Number.isFinite(num)) return '-';
  return `${num.toFixed(2)}%`;
}

function getTodayDDMMYYYY(overrideDate?: string): string {
  if (overrideDate) return overrideDate;
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function cleanFacultyDisplayName(rawName: string | undefined | null): string {
  let s = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const qpMatch = s.match(/^.*\bQP\s*Setter\b[\s:\-\|]*/i);
  if (qpMatch) {
    s = s.slice(qpMatch[0].length).trim();
  } else if (/\bName\s+of\s+Faculty\b/i.test(s)) {
    s = s.replace(/^.*\bName\s+of\s+Faculty\b[\s:\-\|]*/i, '').trim();
  } else if (/^\s*\b(?:Course\s*Name|Course\s*Code|Name\s+and\s+Year\s+of\s+Batch|Contact\s*Number|Email|Main\s*Faculty)\b/i.test(s)) {
    s = s
      .replace(/^\s*(?:\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty)\b[\s:\-\|]*)+/i, '')
      .trim();
  }
  return s
    .replace(/^(?:Yes|No)\s+/i, '')
    .replace(
      /\s+\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty|QP\s*Setter|Page\s*No|Slot)\b.*$/i,
      ''
    )
    .replace(/\s*\(KTU-F[0-9]+\).*$/i, '')
    .replace(/\s+[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+.*$/i, '')
    .replace(/\s+\b\d{10}\b.*$/i, '')
    .replace(/^[\s:\-\|]+|[\s:\-\|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function setBoxBorders(
  rowsMap: Map<number, SpecRow>,
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number,
  defaults?: Partial<SpecCell>
) {
  for (let r = startRow; r <= endRow; r++) {
    let row = rowsMap.get(r);
    if (!row) {
      row = { rowIndex: r, cells: {} };
      rowsMap.set(r, row);
    }
    for (let c = startCol; c <= endCol; c++) {
      const prev = row.cells[c] || { value: '' };
      row.cells[c] = {
        ...defaults,
        ...prev,
        border: { ...ALL_BORDERS, ...(prev.border || {}) },
      };
    }
  }
}

function makeRow(rowIndex: number, height?: number): SpecRow {
  return { rowIndex, height, cells: {} };
}

// =============================================================================
// TEMPLATE 1: Faculty Performance History (Landscape, 14 cols A-N)
// =============================================================================
export interface Template1Input {
  teacher: {
    name: string;
    ktuFacultyId?: string;
    departmentCode: string;
  };
  rows: Array<{
    slNo?: number;
    batch: string;
    ay: string;
    courseCode: string;
    courseName: string;
    registered: number;
    appeared: number;
    absent: number;
    pass: number;
    fail: number;
    withheld: number;
    passWrtRegistered?: number;
    passWrtAppeared?: number;
    remarks?: string;
  }>;
  omittedNoResultsCount?: number;
  omittedCourses?: string[];
  omittedCourseNote?: string;
}

export function buildTemplate1Spec(data: Template1Input): GridSheetSpec {
  const numCols = 14;
  const colWidths = [6.5, 10.5, 11, 12.5, 34, 10, 10, 8.5, 8.5, 8.5, 10, 13, 13, 15];
  const rowsMap = new Map<number, SpecRow>();
  const merges: SpecMerge[] = [];

  // Row 1 & 2: Titles
  const r1 = makeRow(1, 22);
  r1.cells[1] = {
    value: COLLEGE_TITLE_STANDARD,
    bold: true,
    fontSize: 13,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(1, r1);
  merges.push({ startRow: 1, startCol: 1, endRow: 1, endCol: 14 });

  const r2 = makeRow(2, 20);
  r2.cells[1] = {
    value: 'RESULT ANALYSIS - Faculty Performance History',
    bold: true,
    fontSize: 11,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(2, r2);
  merges.push({ startRow: 2, startCol: 1, endRow: 2, endCol: 14 });

  // Row 3: Metadata
  const r3 = makeRow(3, 20);
  const cleanedTeacherName = cleanFacultyDisplayName(data.teacher.name) || data.teacher.name;
  const facultyLabel = data.teacher.ktuFacultyId
    ? `${cleanedTeacherName} (${data.teacher.ktuFacultyId})`
    : cleanedTeacherName;
  r3.cells[1] = {
    value: `Name of the Faculty: ${facultyLabel}`,
    bold: true,
    fontSize: 10,
    align: 'left',
    valign: 'middle',
  };
  merges.push({ startRow: 3, startCol: 1, endRow: 3, endCol: 9 });

  r3.cells[10] = {
    value: `Dept. ${data.teacher.departmentCode || ''}`.trim(),
    bold: true,
    fontSize: 10,
    align: 'left',
    valign: 'middle',
  };
  merges.push({ startRow: 3, startCol: 10, endRow: 3, endCol: 14 });
  rowsMap.set(3, r3);

  // Row 4: Spacer (or brief non-intrusive omission note for allocations without results)
  if (data.omittedCourseNote) {
    const r4 = makeRow(4, 16);
    r4.cells[1] = {
      value: `Note: ${data.omittedCourseNote}`,
      italic: true,
      fontSize: 8.5,
      align: 'left',
      valign: 'middle',
    };
    rowsMap.set(4, r4);
    merges.push({ startRow: 4, startCol: 1, endRow: 4, endCol: 14 });
  } else {
    rowsMap.set(4, makeRow(4, 8));
  }

  // Rows 5-6: Table Headers
  const r5 = makeRow(5, 22);
  const r6 = makeRow(6, 28);
  r5.cells[1] = { value: 'SL.\nNO', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[2] = { value: 'Batch', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[3] = { value: 'AY', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[4] = { value: 'Course\nCode', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[5] = { value: 'Course Name', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[6] = { value: 'Number of students', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[12] = { value: 'Pass %', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[14] = { value: 'Remarks', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };

  r6.cells[6] = { value: 'Registered', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[7] = { value: 'Appeared', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[8] = { value: 'Absent', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[9] = { value: 'Pass', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[10] = { value: 'Fail', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[11] = { value: 'With held', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[12] = { value: 'w.r.t.\nRegistered', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[13] = { value: 'w.r.t.\nAppeared', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };

  rowsMap.set(5, r5);
  rowsMap.set(6, r6);

  merges.push(
    { startRow: 5, startCol: 1, endRow: 6, endCol: 1 },
    { startRow: 5, startCol: 2, endRow: 6, endCol: 2 },
    { startRow: 5, startCol: 3, endRow: 6, endCol: 3 },
    { startRow: 5, startCol: 4, endRow: 6, endCol: 4 },
    { startRow: 5, startCol: 5, endRow: 6, endCol: 5 },
    { startRow: 5, startCol: 6, endRow: 5, endCol: 11 },
    { startRow: 5, startCol: 12, endRow: 5, endCol: 13 },
    { startRow: 5, startCol: 14, endRow: 6, endCol: 14 }
  );
  setBoxBorders(rowsMap, 5, 1, 6, 14);

  // Data Rows (minimum 20 numbered rows)
  const sourceRows = data.rows || [];
  const totalRows = Math.max(20, sourceRows.length);
  const pageBreaks: number[] = [];

  for (let i = 0; i < totalRows; i++) {
    const rowIdx = 7 + i;
    const row = makeRow(rowIdx, 19);
    const item = sourceRows[i];

    row.cells[1] = { value: i + 1, fontSize: 9.5, align: 'center', valign: 'middle' };
    if (item) {
      row.cells[2] = { value: formatShortBatch(item.batch), fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[3] = { value: formatShortBatch(item.ay), fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[4] = { value: item.courseCode || '', fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[5] = { value: item.courseName || '', fontSize: 9.5, align: 'left', valign: 'middle', wrapText: true };
      row.cells[6] = { value: item.registered, fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[7] = { value: item.appeared, fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[8] = { value: item.absent, fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[9] = { value: item.pass, fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[10] = { value: item.fail, fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[11] = { value: item.withheld, fontSize: 9.5, align: 'center', valign: 'middle' };
      row.cells[12] = {
        value: formatPercentRatio(item.pass, item.registered, item.passWrtRegistered),
        fontSize: 9.5,
        align: 'center',
        valign: 'middle',
      };
      row.cells[13] = {
        value: formatPercentRatio(item.pass, item.appeared, item.passWrtAppeared),
        fontSize: 9.5,
        align: 'center',
        valign: 'middle',
      };
      row.cells[14] = { value: item.remarks || '', fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
    }
    rowsMap.set(rowIdx, row);

    if ((i + 1) % 20 === 0 && i + 1 < totalRows) {
      pageBreaks.push(rowIdx);
    }
  }
  setBoxBorders(rowsMap, 7, 1, 6 + totalRows, 14);

  const rows = Array.from(rowsMap.values()).sort((a, b) => a.rowIndex - b.rowIndex);
  return {
    sheetName: 'Faculty Performance History',
    orientation: 'landscape',
    numCols,
    colWidths,
    printTitleRows: '5:6',
    pageBreaks,
    rows,
    merges,
  };
}

// =============================================================================
// TEMPLATE 2: Supplementary Status (Portrait, 14 cols A-N)
// =============================================================================
export interface Template2Input {
  batchName: string;
  branchCode?: string;
  updatedOn?: string;
  rows: Array<{
    slNo?: number;
    registerNumber: string;
    name: string;
    s1: number;
    s2: number;
    s3: number;
    s4: number;
    s5: number;
    s6: number;
    s7: number;
    s8: number;
    totalSupply: number;
    totalCourses: number;
    cgpa: number;
  }>;
  distribution: Record<string, number>;
  unknownSemBacklogs?: number;
  diagnostics?: {
    unknownSemBacklogs?: number;
  };
}

export function buildTemplate2Spec(data: Template2Input): GridSheetSpec {
  const numCols = 14;
  const colWidths = [6, 15, 25, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 6.5, 11, 8.5];
  const rowsMap = new Map<number, SpecRow>();
  const merges: SpecMerge[] = [];

  // Row 1 & 2: Merged across FULL width A1:N1, A2:N2
  const r1 = makeRow(1, 22);
  r1.cells[1] = {
    value: COLLEGE_TITLE_STANDARD,
    bold: true,
    fontSize: 12,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(1, r1);
  merges.push({ startRow: 1, startCol: 1, endRow: 1, endCol: 14 });

  const r2 = makeRow(2, 19);
  r2.cells[1] = {
    value: 'RESULT ANALYSIS - Supplementary status',
    bold: true,
    fontSize: 10.5,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(2, r2);
  merges.push({ startRow: 2, startCol: 1, endRow: 2, endCol: 14 });

  const BRANCH_FULL_LABELS: Record<string, string> = {
    AD: 'Artificial Intelligence & Data Science (AD)',
    CE: 'Civil Engineering (CE)',
    CS: 'Computer Science (CS)',
    CY: 'Cyber Security (CY)',
    MC: 'Mechatronics Engineering (MC)',
    ME: 'Mechanical Engineering (ME)',
  };
  const r3 = makeRow(3, 18);
  const rawBranchCode = String(data.branchCode || '').trim().toUpperCase();
  const branchText =
    !rawBranchCode || rawBranchCode === 'ALL'
      ? 'B.Tech All Branches'
      : `B.Tech ${BRANCH_FULL_LABELS[rawBranchCode] || rawBranchCode}`;
  r3.cells[1] = {
    value: `Program: ${branchText}`,
    bold: true,
    fontSize: 9.5,
    align: 'left',
    valign: 'middle',
  };
  merges.push({ startRow: 3, startCol: 1, endRow: 3, endCol: 9 });

  r3.cells[10] = {
    value: `Batch: ${data.batchName || ''}`,
    bold: true,
    fontSize: 9.5,
    align: 'right',
    valign: 'middle',
  };
  merges.push({ startRow: 3, startCol: 10, endRow: 3, endCol: 14 });
  rowsMap.set(3, r3);

  // Row 4: Centered (Updated as on ...)
  const r4 = makeRow(4, 17);
  r4.cells[1] = {
    value: `(Updated as on ${getTodayDDMMYYYY(data.updatedOn)})`,
    bold: false,
    fontSize: 9.5,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(4, r4);
  merges.push({ startRow: 4, startCol: 1, endRow: 4, endCol: 14 });

  // Row 5: Spacer
  rowsMap.set(5, makeRow(5, 6));

  // Rows 6-7: Table Headers
  const r6 = makeRow(6, 20);
  const r7 = makeRow(7, 20);
  r6.cells[1] = { value: 'SL.\nNO', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[2] = { value: 'Register Number', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[3] = { value: 'Name of the student', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[4] = { value: 'Number of supplementary papers', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  for (let s = 1; s <= 8; s++) {
    r7.cells[3 + s] = { value: `S${s}`, bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  }
  r7.cells[12] = { value: 'Total', bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  r6.cells[13] = { value: 'Total No.\nof courses', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[14] = { value: 'C.G.P.A.', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };

  rowsMap.set(6, r6);
  rowsMap.set(7, r7);
  merges.push(
    { startRow: 6, startCol: 1, endRow: 7, endCol: 1 },
    { startRow: 6, startCol: 2, endRow: 7, endCol: 2 },
    { startRow: 6, startCol: 3, endRow: 7, endCol: 3 },
    { startRow: 6, startCol: 4, endRow: 6, endCol: 12 },
    { startRow: 6, startCol: 13, endRow: 7, endCol: 13 },
    { startRow: 6, startCol: 14, endRow: 7, endCol: 14 }
  );
  setBoxBorders(rowsMap, 6, 1, 7, 14);

  // Data rows: 30 numbered rows per page (pad to multiple of 30)
  const sourceRows = data.rows || [];
  const totalRows = Math.max(30, Math.ceil(sourceRows.length / 30) * 30);
  const pageBreaks: number[] = [];

  for (let i = 0; i < totalRows; i++) {
    const rowIdx = 8 + i;
    const row = makeRow(rowIdx, 17);
    const s = sourceRows[i];

    row.cells[1] = { value: i + 1, fontSize: 8.5, align: 'center', valign: 'middle' };
    if (s) {
      row.cells[2] = { value: s.registerNumber || '', fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[3] = { value: s.name || '', fontSize: 8.5, align: 'left', valign: 'middle', wrapText: true };
      row.cells[4] = { value: s.s1 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[5] = { value: s.s2 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[6] = { value: s.s3 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[7] = { value: s.s4 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[8] = { value: s.s5 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[9] = { value: s.s6 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[10] = { value: s.s7 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[11] = { value: s.s8 ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[12] = { value: s.totalSupply ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[13] = { value: s.totalCourses ?? 0, fontSize: 8.5, align: 'center', valign: 'middle' };
      row.cells[14] = {
        value: s.cgpa !== undefined && s.cgpa !== null && Number(s.cgpa) > 0 ? Number(s.cgpa).toFixed(2) : '-',
        fontSize: 8.5,
        align: 'center',
        valign: 'middle',
      };
    }
    rowsMap.set(rowIdx, row);

    if ((i + 1) % 30 === 0 && i + 1 < totalRows) {
      pageBreaks.push(rowIdx);
    }
  }
  setBoxBorders(rowsMap, 8, 1, 7 + totalRows, 14);

  let curRow = 8 + totalRows;
  // Spacer
  rowsMap.set(curRow, makeRow(curRow, 10));
  curRow++;

  // Status block (cols 1..12 matching S1-S8 + Total directly above)
  const stHead = makeRow(curRow, 22);
  stHead.cells[1] = { value: 'Status', bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  stHead.cells[3] = { value: '0 (NIL / ALL PASS)', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  for (let i = 1; i <= 8; i++) {
    stHead.cells[3 + i] = { value: i, bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  }
  stHead.cells[12] = { value: 'Total', bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  rowsMap.set(curRow, stHead);
  merges.push({ startRow: curRow, startCol: 1, endRow: curRow, endCol: 2 });

  const stVal = makeRow(curRow + 1, 22);
  stVal.cells[1] = {
    value: 'Number of students with supply papers',
    bold: true,
    fontSize: 8.5,
    align: 'left',
    valign: 'middle',
    wrapText: true,
  };
  const dist = data.distribution || {};
  stVal.cells[3] = { value: dist['0'] ?? 0, bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  for (let i = 1; i <= 8; i++) {
    stVal.cells[3 + i] = { value: dist[String(i)] ?? 0, bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  }
  stVal.cells[12] = { value: dist.total ?? sourceRows.length, bold: true, fontSize: 8.5, align: 'center', valign: 'middle' };
  rowsMap.set(curRow + 1, stVal);
  merges.push({ startRow: curRow + 1, startCol: 1, endRow: curRow + 1, endCol: 2 });
  setBoxBorders(rowsMap, curRow, 1, curRow + 1, 12);

  curRow += 2;
  const unresolvedSuppCount = Number(
    data.unknownSemBacklogs ?? data.diagnostics?.unknownSemBacklogs ?? 0
  );
  if (unresolvedSuppCount > 0) {
    const noteRow = makeRow(curRow, 16);
    noteRow.cells[1] = {
      value: `Note: ${unresolvedSuppCount} supplementary papers with unresolved semester`,
      italic: true,
      fontSize: 8.5,
      align: 'left',
      valign: 'middle',
    };
    rowsMap.set(curRow, noteRow);
    merges.push({ startRow: curRow, startCol: 1, endRow: curRow, endCol: 14 });
    curRow++;
  }
  rowsMap.set(curRow, makeRow(curRow, 10));
  curRow++;

  // Action Plans (exact wording from form)
  const apTitle = makeRow(curRow, 17);
  apTitle.cells[1] = { value: 'Action Plans:', bold: true, fontSize: 9, align: 'left', valign: 'middle' };
  rowsMap.set(curRow, apTitle);
  merges.push({ startRow: curRow, startCol: 1, endRow: curRow, endCol: 14 });

  const actionLines = [
    '1. Ensure that 5 all pass students do not get any supplementary till S8',
    '2. Support the students to clear the supplementary papers in the next chance.',
    '3. Class Tutors shall prepare the Plan for achieving graduation % not less than 75%',
  ];
  actionLines.forEach((line, idx) => {
    const r = makeRow(curRow + 1 + idx, 16);
    r.cells[1] = { value: line, fontSize: 9, align: 'left', valign: 'middle', wrapText: true };
    rowsMap.set(curRow + 1 + idx, r);
    merges.push({ startRow: curRow + 1 + idx, startCol: 1, endRow: curRow + 1 + idx, endCol: 14 });
  });

  curRow += 4;
  rowsMap.set(curRow, makeRow(curRow, 18));
  rowsMap.set(curRow + 1, makeRow(curRow + 1, 18));
  curRow += 2;

  // Signatures footer: Sign/Name stacked left, KTU Coordinator bottom center, Principal bottom right
  const sigSign = makeRow(curRow, 17);
  sigSign.cells[1] = { value: 'Sign', bold: true, fontSize: 9.5, align: 'left', valign: 'middle' };
  rowsMap.set(curRow, sigSign);
  merges.push({ startRow: curRow, startCol: 1, endRow: curRow, endCol: 4 });

  const sigName = makeRow(curRow + 1, 17);
  sigName.cells[1] = { value: 'Name', bold: true, fontSize: 9.5, align: 'left', valign: 'middle' };
  sigName.cells[6] = { value: 'KTU Coordinator', bold: true, fontSize: 9.5, align: 'center', valign: 'middle' };
  sigName.cells[11] = { value: 'Principal', bold: true, fontSize: 9.5, align: 'right', valign: 'middle' };
  rowsMap.set(curRow + 1, sigName);
  merges.push(
    { startRow: curRow + 1, startCol: 1, endRow: curRow + 1, endCol: 4 },
    { startRow: curRow + 1, startCol: 6, endRow: curRow + 1, endCol: 9 },
    { startRow: curRow + 1, startCol: 11, endRow: curRow + 1, endCol: 14 }
  );

  const rows = Array.from(rowsMap.values()).sort((a, b) => a.rowIndex - b.rowIndex);
  return {
    sheetName: 'Supplementary Status',
    orientation: 'portrait',
    numCols,
    colWidths,
    printTitleRows: '6:7',
    pageBreaks,
    rows,
    merges,
  };
}

// =============================================================================
// TEMPLATE 3: Program & Semester Wise (Landscape, 8 cols A-H)
// =============================================================================
export interface Template3Input {
  academicYear: string;
  programBlocks: Array<{
    programName: string;
    rows: Array<{
      slNo?: number;
      batch: string;
      semester: string;
      registered: number;
      passed: number;
      passPercent?: number;
    }>;
  }>;
  totalCollegeReg: number;
  totalCollegePass: number;
  collegeOverallPassPercent?: number;
}

export function buildTemplate3Spec(data: Template3Input): GridSheetSpec {
  const numCols = 8;
  const colWidths = [6.5, 9, 30, 12, 10, 20, 18, 12];
  const rowsMap = new Map<number, SpecRow>();
  const merges: SpecMerge[] = [];

  const r1 = makeRow(1, 22);
  r1.cells[1] = {
    value: COLLEGE_TITLE_T3,
    bold: true,
    fontSize: 13,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(1, r1);
  merges.push({ startRow: 1, startCol: 1, endRow: 1, endCol: 8 });

  const r2 = makeRow(2, 20);
  r2.cells[1] = {
    value: 'Result Analysis - Program & Semester wise',
    bold: true,
    fontSize: 11.5,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(2, r2);
  merges.push({ startRow: 2, startCol: 1, endRow: 2, endCol: 8 });

  const r3 = makeRow(3, 19);
  r3.cells[1] = {
    value: `AY  ${formatShortBatch(data.academicYear || '2025-26')}`,
    bold: true,
    fontSize: 11,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(3, r3);
  merges.push({ startRow: 3, startCol: 1, endRow: 3, endCol: 8 });

  rowsMap.set(4, makeRow(4, 8));

  // Two-level Header (Rows 5-6)
  const r5 = makeRow(5, 22);
  const r6 = makeRow(6, 36);
  r5.cells[1] = { value: 'SI\nNo:', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[2] = { value: 'Program', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[4] = { value: 'Batch', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[5] = { value: 'Semester', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[6] = { value: 'Number of students', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[6] = { value: 'Registered for the examination (Regular)', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[7] = { value: 'Successfully passed', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[8] = { value: 'Pass %', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };

  rowsMap.set(5, r5);
  rowsMap.set(6, r6);
  merges.push(
    { startRow: 5, startCol: 1, endRow: 6, endCol: 1 },
    { startRow: 5, startCol: 2, endRow: 6, endCol: 3 },
    { startRow: 5, startCol: 4, endRow: 6, endCol: 4 },
    { startRow: 5, startCol: 5, endRow: 6, endCol: 5 },
    { startRow: 5, startCol: 6, endRow: 5, endCol: 7 },
    { startRow: 5, startCol: 8, endRow: 6, endCol: 8 }
  );
  setBoxBorders(rowsMap, 5, 1, 6, 8);

  // Data Rows
  let curRow = 7;
  let slNo = 1;
  (data.programBlocks || []).forEach((prog) => {
    const progRows = prog.rows || [];
    if (progRows.length === 0) return;
    const startRow = curRow;
    const cleanProgName = (prog.programName || '').replace(/^B\.?\s*Tech\s+/i, '').trim();

    progRows.forEach((b, idx) => {
      const row = makeRow(curRow, 17);
      row.cells[1] = { value: b.slNo ?? slNo, fontSize: 9, align: 'center', valign: 'middle' };
      if (idx === 0) {
        row.cells[2] = { value: 'B Tech', fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
        row.cells[3] = { value: cleanProgName, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
      }
      row.cells[4] = { value: formatShortBatch(b.batch), fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[5] = { value: b.semester, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[6] = { value: b.registered, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[7] = { value: b.passed, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[8] = {
        value: formatPercentRatio(b.passed, b.registered, b.passPercent),
        fontSize: 9,
        align: 'center',
        valign: 'middle',
      };
      rowsMap.set(curRow, row);
      slNo++;
      curRow++;
    });

    const endRow = curRow - 1;
    if (endRow > startRow) {
      merges.push(
        { startRow, startCol: 2, endRow, endCol: 2 },
        { startRow, startCol: 3, endRow, endCol: 3 }
      );
    }
  });

  // Pad to minimum 48 numbered rows (e.g. 47 and 48 in Photo 4)
  while (slNo <= 48) {
    const row = makeRow(curRow, 17);
    row.cells[1] = { value: slNo, fontSize: 9, align: 'center', valign: 'middle' };
    rowsMap.set(curRow, row);
    slNo++;
    curRow++;
  }

  // Avg. percentage summary row
  const avgRow = makeRow(curRow, 20);
  avgRow.cells[1] = { value: '', fontSize: 9.5, align: 'center', valign: 'middle' };
  avgRow.cells[2] = { value: 'Avg. percentage', bold: true, fontSize: 9.5, align: 'center', valign: 'middle' };
  avgRow.cells[6] = { value: data.totalCollegeReg ?? 0, bold: true, fontSize: 9.5, align: 'center', valign: 'middle' };
  avgRow.cells[7] = { value: data.totalCollegePass ?? 0, bold: true, fontSize: 9.5, align: 'center', valign: 'middle' };
  avgRow.cells[8] = {
    value: formatPercentRatio(data.totalCollegePass, data.totalCollegeReg, data.collegeOverallPassPercent),
    bold: true,
    fontSize: 9.5,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(curRow, avgRow);
  merges.push({ startRow: curRow, startCol: 2, endRow: curRow, endCol: 5 });

  setBoxBorders(rowsMap, 7, 1, curRow, 8);

  curRow++;
  rowsMap.set(curRow, makeRow(curRow, 14));
  rowsMap.set(curRow + 1, makeRow(curRow + 1, 14));
  curRow += 2;

  // Bottom-left 3-line Principal signature
  const sigLines = ['Prof. M D Sreekumar', 'Principal', 'Nirmala College of Engineering'];
  sigLines.forEach((line, idx) => {
    const r = makeRow(curRow + idx, 16);
    r.cells[1] = { value: line, bold: true, fontSize: 9.5, align: 'left', valign: 'middle' };
    rowsMap.set(curRow + idx, r);
    merges.push({ startRow: curRow + idx, startCol: 1, endRow: curRow + idx, endCol: 4 });
  });

  const rows = Array.from(rowsMap.values()).sort((a, b) => a.rowIndex - b.rowIndex);
  return {
    sheetName: 'Program & Semester Wise',
    orientation: 'landscape',
    numCols,
    colWidths,
    printTitleRows: '5:6',
    rows,
    merges,
  };
}

// =============================================================================
// TEMPLATE 4: Graduation Statistics (Landscape, 7 cols A-G)
// =============================================================================
export interface Template4Input {
  updatedOn?: string;
  batches: Array<{
    batch: string;
    branchStats: Array<{
      slNo?: number;
      batch: string;
      program: string;
      programCode?: string;
      registeredS8: number;
      graduatedZeroSupply: number;
      graduationPercent?: number;
    }>;
    batchTotal: {
      registeredS8: number;
      graduatedZeroSupply: number;
      graduationPercent?: number;
    };
  }>;
}

export function buildTemplate4Spec(data: Template4Input): GridSheetSpec {
  const numCols = 7;
  const colWidths = [7, 13, 38, 8, 18, 22, 15];
  const rowsMap = new Map<number, SpecRow>();
  const merges: SpecMerge[] = [];

  const r1 = makeRow(1, 22);
  r1.cells[1] = {
    value: COLLEGE_TITLE_STANDARD,
    bold: true,
    fontSize: 13,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(1, r1);
  merges.push({ startRow: 1, startCol: 1, endRow: 1, endCol: 7 });

  const r2 = makeRow(2, 20);
  r2.cells[1] = {
    value: 'RESULT ANALYSIS - Graduation Statics',
    bold: true,
    fontSize: 11,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(2, r2);
  merges.push({ startRow: 2, startCol: 1, endRow: 2, endCol: 7 });

  const r3 = makeRow(3, 18);
  r3.cells[1] = {
    value: `(Updated as on ${getTodayDDMMYYYY(data.updatedOn)})`,
    bold: false,
    fontSize: 10,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(3, r3);
  merges.push({ startRow: 3, startCol: 1, endRow: 3, endCol: 7 });

  rowsMap.set(4, makeRow(4, 8));

  // Two-level Header (Rows 5-6)
  const r5 = makeRow(5, 22);
  const r6 = makeRow(6, 28);
  r5.cells[1] = { value: 'SL. NO', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[2] = { value: 'Batch', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[3] = { value: 'Program', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[5] = { value: 'Number of students', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[5] = { value: 'Registered for S8', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[6] = { value: 'Graduated\n(Zero supply)', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[7] = { value: 'Graduation\n%', bold: true, fontSize: 9.5, align: 'center', valign: 'middle', wrapText: true };

  rowsMap.set(5, r5);
  rowsMap.set(6, r6);
  merges.push(
    { startRow: 5, startCol: 1, endRow: 6, endCol: 1 },
    { startRow: 5, startCol: 2, endRow: 6, endCol: 2 },
    { startRow: 5, startCol: 3, endRow: 6, endCol: 4 },
    { startRow: 5, startCol: 5, endRow: 5, endCol: 6 },
    { startRow: 5, startCol: 7, endRow: 6, endCol: 7 }
  );
  setBoxBorders(rowsMap, 5, 1, 6, 7);

  let curRow = 7;
  let slNo = 1;
  (data.batches || []).forEach((bGroup) => {
    const bName = formatLongBatch(bGroup.batch);
    (bGroup.branchStats || []).forEach((st) => {
      let progLabel = st.program || '';
      let progCode = st.programCode || '';
      if (!progCode) {
        const m = progLabel.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
        if (m) {
          progLabel = m[1].trim();
          progCode = m[2].trim();
        }
      }
      if (progCode.toUpperCase() === 'EEE' || progCode.toUpperCase() === 'ECE') {
        return;
      }

      const row = makeRow(curRow, 18);
      row.cells[1] = { value: slNo, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[2] = { value: formatLongBatch(st.batch || bName), fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[3] = { value: progLabel, fontSize: 9, align: 'left', valign: 'middle', wrapText: true };
      row.cells[4] = { value: progCode, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[5] = { value: st.registeredS8, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[6] = { value: st.graduatedZeroSupply, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[7] = {
        value: formatPercentRatio(st.graduatedZeroSupply, st.registeredS8, st.graduationPercent),
        fontSize: 9,
        align: 'center',
        valign: 'middle',
      };
      rowsMap.set(curRow, row);
      slNo++;
      curRow++;
    });

    // Batch Total Row
    const subRow = makeRow(curRow, 19);
    const bt = bGroup.batchTotal || { registeredS8: 0, graduatedZeroSupply: 0, graduationPercent: 0 };
    subRow.cells[1] = { value: '', fontSize: 9, align: 'center', valign: 'middle' };
    subRow.cells[2] = { value: bName, bold: true, fontSize: 9, align: 'center', valign: 'middle' };
    subRow.cells[3] = { value: 'Total', bold: true, fontSize: 9, align: 'center', valign: 'middle' };
    subRow.cells[5] = { value: bt.registeredS8, bold: true, fontSize: 9, align: 'center', valign: 'middle' };
    subRow.cells[6] = { value: bt.graduatedZeroSupply, bold: true, fontSize: 9, align: 'center', valign: 'middle' };
    subRow.cells[7] = {
      value: formatPercentRatio(bt.graduatedZeroSupply, bt.registeredS8, bt.graduationPercent),
      bold: true,
      fontSize: 9,
      align: 'center',
      valign: 'middle',
    };
    rowsMap.set(curRow, subRow);
    merges.push({ startRow: curRow, startCol: 3, endRow: curRow, endCol: 4 });
    curRow++;
  });

  // Ensure at least 29 numbered rows if fewer rows were rendered
  while (curRow - 7 < 29) {
    const row = makeRow(curRow, 18);
    row.cells[1] = { value: slNo, fontSize: 9, align: 'center', valign: 'middle' };
    rowsMap.set(curRow, row);
    slNo++;
    curRow++;
  }

  setBoxBorders(rowsMap, 7, 1, curRow - 1, 7);

  rowsMap.set(curRow, makeRow(curRow, 14));
  rowsMap.set(curRow + 1, makeRow(curRow + 1, 14));
  curRow += 2;

  // Footer signatures: Sign / Name left, Academic Coordinator center, Principal right
  const sig1 = makeRow(curRow, 17);
  sig1.cells[1] = { value: 'Sign', bold: true, fontSize: 9.5, align: 'left', valign: 'middle' };
  rowsMap.set(curRow, sig1);
  merges.push({ startRow: curRow, startCol: 1, endRow: curRow, endCol: 2 });

  const sig2 = makeRow(curRow + 1, 17);
  sig2.cells[1] = { value: 'Name', bold: true, fontSize: 9.5, align: 'left', valign: 'middle' };
  sig2.cells[3] = { value: 'Academic Coordinator', bold: true, fontSize: 9.5, align: 'center', valign: 'middle' };
  sig2.cells[6] = { value: 'Principal', bold: true, fontSize: 9.5, align: 'right', valign: 'middle' };
  rowsMap.set(curRow + 1, sig2);
  merges.push(
    { startRow: curRow + 1, startCol: 1, endRow: curRow + 1, endCol: 2 },
    { startRow: curRow + 1, startCol: 3, endRow: curRow + 1, endCol: 5 },
    { startRow: curRow + 1, startCol: 6, endRow: curRow + 1, endCol: 7 }
  );

  const rows = Array.from(rowsMap.values()).sort((a, b) => a.rowIndex - b.rowIndex);
  return {
    sheetName: 'Graduation Statistics',
    orientation: 'landscape',
    numCols,
    colWidths,
    printTitleRows: '5:6',
    rows,
    merges,
  };
}

// =============================================================================
// TEMPLATE 5: Course Wise Faculty Wise Performance (Landscape, 13 cols A-M)
// =============================================================================
export interface Template5Input {
  semester: string;
  program: string;
  ay: string;
  batch: string;
  courseRows: Array<{
    slNo?: number;
    courseCode: string;
    courseTitle: string;
    facultyAssigned: string;
    registered: number;
    appeared: number;
    absent: number;
    pass: number;
    fail: number;
    withheld: number;
    passWrtRegistered?: number;
    passWrtAppeared?: number;
    remarks?: string;
  }>;
  overall: {
    registered: number;
    appeared: number;
    clearedAll: number;
    classAllPassPercent?: number;
  };
  toppers: Array<{
    rank?: number;
    name: string;
    sgpa: number | string;
  }>;
  backlogDistribution: Record<string, number>;
}

export function buildTemplate5Spec(data: Template5Input): GridSheetSpec {
  const numCols = 13;
  const colWidths = [6, 12, 30, 22, 9.5, 9.5, 8, 8, 8, 9, 11.5, 11.5, 12];
  const rowsMap = new Map<number, SpecRow>();
  const merges: SpecMerge[] = [];

  // Title rows
  const r1 = makeRow(1, 22);
  r1.cells[1] = {
    value: COLLEGE_TITLE_STANDARD,
    bold: true,
    fontSize: 12.5,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(1, r1);
  merges.push({ startRow: 1, startCol: 1, endRow: 1, endCol: 13 });

  const r2 = makeRow(2, 19);
  r2.cells[1] = {
    value: 'RESULT ANALYSIS - Course wise Faculty wise Performance',
    bold: true,
    fontSize: 10.5,
    align: 'center',
    valign: 'middle',
  };
  rowsMap.set(2, r2);
  merges.push({ startRow: 2, startCol: 1, endRow: 2, endCol: 13 });

  // Row 3: Semester, Program, AY, Batch
  const r3 = makeRow(3, 18);
  r3.cells[1] = { value: `Semester: ${data.semester}`, bold: true, fontSize: 9.5, align: 'left', valign: 'middle' };
  r3.cells[3] = { value: `Program: ${data.program}`, bold: true, fontSize: 9.5, align: 'center', valign: 'middle' };
  r3.cells[6] = { value: `AY: ${data.ay}`, bold: true, fontSize: 9.5, align: 'center', valign: 'middle' };
  r3.cells[10] = { value: `Batch: ${data.batch}`, bold: true, fontSize: 9.5, align: 'right', valign: 'middle' };
  rowsMap.set(3, r3);
  merges.push(
    { startRow: 3, startCol: 1, endRow: 3, endCol: 2 },
    { startRow: 3, startCol: 3, endRow: 3, endCol: 5 },
    { startRow: 3, startCol: 6, endRow: 3, endCol: 9 },
    { startRow: 3, startCol: 10, endRow: 3, endCol: 13 }
  );

  rowsMap.set(4, makeRow(4, 6));

  // Rows 5-6: Header
  const r5 = makeRow(5, 20);
  const r6 = makeRow(6, 26);
  r5.cells[1] = { value: 'Sl\nNo.', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[2] = { value: 'Course\nCode', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[3] = { value: 'Course Title', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[4] = { value: 'Faculty assigned', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[5] = { value: 'Number of students', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[5] = { value: 'Registered', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[6] = { value: 'Appeared', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[7] = { value: 'Absent', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[8] = { value: 'Pass', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[9] = { value: 'Fail', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[10] = { value: 'With\nheld', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[11] = { value: 'Pass %', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[11] = { value: 'w.r.t.\nRegistered', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r6.cells[12] = { value: 'w.r.t.\nAppeared', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  r5.cells[13] = { value: 'Remarks', bold: true, fontSize: 9, align: 'center', valign: 'middle', wrapText: true };

  rowsMap.set(5, r5);
  rowsMap.set(6, r6);
  merges.push(
    { startRow: 5, startCol: 1, endRow: 6, endCol: 1 },
    { startRow: 5, startCol: 2, endRow: 6, endCol: 2 },
    { startRow: 5, startCol: 3, endRow: 6, endCol: 3 },
    { startRow: 5, startCol: 4, endRow: 6, endCol: 4 },
    { startRow: 5, startCol: 5, endRow: 5, endCol: 10 },
    { startRow: 5, startCol: 11, endRow: 5, endCol: 12 },
    { startRow: 5, startCol: 13, endRow: 6, endCol: 13 }
  );
  setBoxBorders(rowsMap, 5, 1, 6, 13);

  // Course Rows: Minimum 8 numbered rows (extend if >8 courses)
  const sourceCourses = data.courseRows || [];
  const totalCourseRows = Math.max(8, sourceCourses.length);
  for (let i = 0; i < totalCourseRows; i++) {
    const rowIdx = 7 + i;
    const row = makeRow(rowIdx, 19);
    const cRow = sourceCourses[i];
    row.cells[1] = { value: i + 1, fontSize: 9, align: 'center', valign: 'middle' };
    if (cRow) {
      const cleanedFaculty = String(cRow.facultyAssigned || '')
        .split(',')
        .map((part) => cleanFacultyDisplayName(part) || part.trim())
        .filter(Boolean)
        .filter((v, idx, arr) => arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === idx)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
        .join(', ');
      row.cells[2] = { value: cRow.courseCode || '', fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[3] = { value: cRow.courseTitle || '', fontSize: 9, align: 'left', valign: 'middle', wrapText: true };
      row.cells[4] = { value: cleanedFaculty, fontSize: 9, align: 'left', valign: 'middle', wrapText: true };
      row.cells[5] = { value: cRow.registered, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[6] = { value: cRow.appeared, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[7] = { value: cRow.absent, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[8] = { value: cRow.pass, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[9] = { value: cRow.fail, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[10] = { value: cRow.withheld, fontSize: 9, align: 'center', valign: 'middle' };
      row.cells[11] = {
        value: formatPercentRatio(cRow.pass, cRow.registered, cRow.passWrtRegistered),
        fontSize: 9,
        align: 'center',
        valign: 'middle',
      };
      row.cells[12] = {
        value: formatPercentRatio(cRow.pass, cRow.appeared, cRow.passWrtAppeared),
        fontSize: 9,
        align: 'center',
        valign: 'middle',
      };
      row.cells[13] = { value: cRow.remarks || '', fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
    }
    rowsMap.set(rowIdx, row);
  }
  setBoxBorders(rowsMap, 7, 1, 6 + totalCourseRows, 13);

  let curRow = 7 + totalCourseRows;

  // Footer Block 1: Status Table (contiguous 13-column grid)
  const stHead = makeRow(curRow, 22);
  stHead.cells[1] = { value: 'Status', bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  stHead.cells[3] = { value: '0 (NIL / ALL PASS)', bold: true, fontSize: 8.5, align: 'center', valign: 'middle', wrapText: true };
  for (let i = 1; i <= 8; i++) {
    stHead.cells[4 + i] = { value: i, bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  }
  stHead.cells[13] = { value: 'Total', bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  rowsMap.set(curRow, stHead);
  merges.push(
    { startRow: curRow, startCol: 1, endRow: curRow, endCol: 2 },
    { startRow: curRow, startCol: 3, endRow: curRow, endCol: 4 }
  );

  const stVal = makeRow(curRow + 1, 22);
  const bDist = data.backlogDistribution || {};
  stVal.cells[1] = {
    value: 'Number of students with supply papers',
    bold: true,
    fontSize: 8.5,
    align: 'left',
    valign: 'middle',
    wrapText: true,
  };
  stVal.cells[3] = { value: bDist['0'] ?? 0, fontSize: 9, align: 'center', valign: 'middle' };
  for (let i = 1; i <= 8; i++) {
    stVal.cells[4 + i] = { value: bDist[String(i)] ?? 0, fontSize: 9, align: 'center', valign: 'middle' };
  }
  stVal.cells[13] = { value: bDist.total ?? 0, bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  rowsMap.set(curRow + 1, stVal);
  merges.push(
    { startRow: curRow + 1, startCol: 1, endRow: curRow + 1, endCol: 2 },
    { startRow: curRow + 1, startCol: 3, endRow: curRow + 1, endCol: 4 }
  );
  setBoxBorders(rowsMap, curRow, 1, curRow + 1, 13);

  curRow += 2;

  // Footer Block 2: Overall Performance Table (Header + 4 Data Rows)
  const ovHead = makeRow(curRow, 20);
  ovHead.cells[1] = { value: 'Overall Performance', bold: true, fontSize: 9, align: 'left', valign: 'middle' };
  for (let s = 1; s <= 8; s++) {
    ovHead.cells[4 + s] = { value: `S${s}`, bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  }
  ovHead.cells[13] = { value: 'Remarks', bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  rowsMap.set(curRow, ovHead);
  merges.push({ startRow: curRow, startCol: 1, endRow: curRow, endCol: 4 });

  const semMatch = String(data.semester || '').match(/\d+/);
  const semNum = semMatch ? Math.min(8, Math.max(1, parseInt(semMatch[0], 10))) : 1;
  const activeSemCol = 4 + semNum; // S1->5 (E) ... S8->12 (L)
  const ov = data.overall || { registered: 0, appeared: 0, clearedAll: 0 };

  const overallRows: Array<{ label: string; value: string | number; bold?: boolean }> = [
    { label: 'Number of students registered for the semester examination', value: ov.registered },
    { label: 'Number of students appeared for all the examinations', value: ov.appeared },
    { label: 'Number of students cleared all the courses', value: ov.clearedAll },
    {
      label: 'Class ALL Pass percentage',
      value: formatPercentRatio(ov.clearedAll, ov.registered, ov.classAllPassPercent),
      bold: true,
    },
  ];

  overallRows.forEach((item, idx) => {
    const rIdx = curRow + 1 + idx;
    const row = makeRow(rIdx, 19);
    row.cells[1] = { value: item.label, fontSize: 9, align: 'left', valign: 'middle', wrapText: true };
    row.cells[activeSemCol] = {
      value: item.value,
      bold: item.bold,
      fontSize: 9,
      align: 'center',
      valign: 'middle',
    };
    rowsMap.set(rIdx, row);
    merges.push({ startRow: rIdx, startCol: 1, endRow: rIdx, endCol: 4 });
  });
  setBoxBorders(rowsMap, curRow, 1, curRow + 4, 13);

  curRow += 5;

  // Footer Block 3: Class Toppers (cols A-H) + Signatures Box (cols I-M)
  const topHeadRow = curRow;
  const topHead = makeRow(topHeadRow, 20);
  topHead.cells[1] = { value: 'Class Toppers', bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  topHead.cells[3] = { value: 'Name of the Student', bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  topHead.cells[6] = { value: 'SGPA', bold: true, fontSize: 9, align: 'center', valign: 'middle' };
  topHead.cells[9] = { value: 'Sign', bold: true, fontSize: 9, align: 'left', valign: 'middle' };
  rowsMap.set(topHeadRow, topHead);
  merges.push(
    { startRow: topHeadRow, startCol: 1, endRow: topHeadRow, endCol: 2 },
    { startRow: topHeadRow, startCol: 3, endRow: topHeadRow, endCol: 5 },
    { startRow: topHeadRow, startCol: 6, endRow: topHeadRow, endCol: 8 },
    { startRow: topHeadRow, startCol: 9, endRow: topHeadRow, endCol: 13 }
  );

  const toppers = data.toppers || [];
  for (let i = 0; i < 3; i++) {
    const rIdx = topHeadRow + 1 + i;
    const row = makeRow(rIdx, 19);
    const t = toppers[i];
    row.cells[1] = { value: i + 1, fontSize: 9, align: 'center', valign: 'middle' };
    row.cells[3] = { value: t?.name || '', fontSize: 9, align: 'left', valign: 'middle', wrapText: true };
    const sgpaVal =
      t?.sgpa !== undefined && t?.sgpa !== null && t.sgpa !== '' && Number.isFinite(Number(t.sgpa))
        ? Number(t.sgpa).toFixed(2)
        : '';
    row.cells[6] = { value: sgpaVal, fontSize: 9, align: 'center', valign: 'middle' };

    if (i === 0) {
      row.cells[9] = { value: 'Name', bold: true, fontSize: 9, align: 'left', valign: 'middle' };
      merges.push({ startRow: rIdx, startCol: 9, endRow: rIdx, endCol: 13 });
    } else if (i === 1) {
      row.cells[9] = { value: '', fontSize: 9, align: 'left', valign: 'middle' };
      merges.push({ startRow: rIdx, startCol: 9, endRow: rIdx, endCol: 13 });
    } else if (i === 2) {
      row.cells[9] = { value: 'KTU Coordinator', bold: true, fontSize: 9, align: 'center', valign: 'bottom' };
      row.cells[12] = { value: 'Principal', bold: true, fontSize: 9, align: 'center', valign: 'bottom' };
      merges.push(
        { startRow: rIdx, startCol: 9, endRow: rIdx, endCol: 11 },
        { startRow: rIdx, startCol: 12, endRow: rIdx, endCol: 13 }
      );
    }

    rowsMap.set(rIdx, row);
    merges.push(
      { startRow: rIdx, startCol: 1, endRow: rIdx, endCol: 2 },
      { startRow: rIdx, startCol: 3, endRow: rIdx, endCol: 5 },
      { startRow: rIdx, startCol: 6, endRow: rIdx, endCol: 8 }
    );
  }

  // Borders for Class Toppers (full inner grid A..H)
  setBoxBorders(rowsMap, topHeadRow, 1, topHeadRow + 3, 8);

  // Outer perimeter border only for Signatures Box (cols 9..13, rows topHeadRow..topHeadRow+3)
  for (let r = topHeadRow; r <= topHeadRow + 3; r++) {
    const row = rowsMap.get(r)!;
    for (let c = 9; c <= 13; c++) {
      const prev = row.cells[c] || { value: '' };
      row.cells[c] = {
        ...prev,
        border: {
          top: r === topHeadRow,
          bottom: r === topHeadRow + 3,
          left: c === 9,
          right: c === 13,
        },
      };
    }
  }

  const rows = Array.from(rowsMap.values()).sort((a, b) => a.rowIndex - b.rowIndex);
  return {
    sheetName: 'Course Wise Faculty Wise',
    orientation: 'landscape',
    numCols,
    colWidths,
    printTitleRows: '5:6',
    rows,
    merges,
  };
}

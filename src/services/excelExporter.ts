/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import ExcelJS from 'exceljs';
import { dbService } from './db';
import {
  GridSheetSpec,
  CellBorderSpec,
  buildTemplate1Spec,
  buildTemplate2Spec,
  buildTemplate3Spec,
  buildTemplate4Spec,
  buildTemplate5Spec,
} from './reportLayoutSpec';

const COLLEGE_TITLE = 'NIRMALA COLLEGE OF ENGINEERING TECHNOLOGY AND MANAGEMENT';

const BLACK_THIN: Partial<ExcelJS.Border> = {
  style: 'thin',
  color: { argb: 'FF000000' },
};

const thinBorder: Partial<ExcelJS.Borders> = {
  top: BLACK_THIN,
  left: BLACK_THIN,
  bottom: BLACK_THIN,
  right: BLACK_THIN,
};

function toExcelBorder(b?: CellBorderSpec): Partial<ExcelJS.Borders> | undefined {
  if (!b) return undefined;
  const res: Partial<ExcelJS.Borders> = {};
  if (b.top) res.top = BLACK_THIN;
  if (b.right) res.right = BLACK_THIN;
  if (b.bottom) res.bottom = BLACK_THIN;
  if (b.left) res.left = BLACK_THIN;
  return Object.keys(res).length > 0 ? res : undefined;
}

export async function renderSpecToExcelBuffer(spec: GridSheetSpec): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(spec.sheetName.slice(0, 31));

  worksheet.pageSetup = {
    orientation: spec.orientation,
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: {
      left: 0.35,
      right: 0.35,
      top: 0.4,
      bottom: 0.4,
      header: 0.2,
      footer: 0.2,
    },
  };
  if (spec.printTitleRows) {
    worksheet.pageSetup.printTitlesRow = spec.printTitleRows;
  }

  worksheet.columns = spec.colWidths.map((w) => ({ width: w }));

  for (const rowSpec of spec.rows) {
    const row = worksheet.getRow(rowSpec.rowIndex);
    if (rowSpec.height) {
      row.height = rowSpec.height;
    }
    for (const [colKey, cellSpec] of Object.entries(rowSpec.cells)) {
      const colNum = Number(colKey);
      const cell = row.getCell(colNum);
      cell.value = cellSpec.value;
      cell.font = {
        name: 'Arial',
        size: cellSpec.fontSize ?? 9.5,
        bold: Boolean(cellSpec.bold),
        italic: Boolean(cellSpec.italic),
        color: { argb: 'FF000000' },
      };
      cell.alignment = {
        horizontal: cellSpec.align ?? 'center',
        vertical: cellSpec.valign ?? 'middle',
        wrapText: Boolean(cellSpec.wrapText),
      };
      const borderObj = toExcelBorder(cellSpec.border);
      if (borderObj) {
        cell.border = borderObj;
      }
    }
  }

  for (const m of spec.merges) {
    worksheet.mergeCells(m.startRow, m.startCol, m.endRow, m.endCol);
  }

  if (spec.pageBreaks && spec.pageBreaks.length > 0) {
    for (const breakRow of spec.pageBreaks) {
      worksheet.getRow(breakRow).addPageBreak();
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

export async function renderSpecToExcelJS(spec: GridSheetSpec): Promise<Blob> {
  const bytes = await renderSpecToExcelBuffer(spec);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export async function generateTemplate1Buffer(teacherId: string): Promise<Uint8Array> {
  const data = dbService.getFacultyPerformanceHistory(teacherId);
  if (!data) throw new Error('Faculty not found');
  return renderSpecToExcelBuffer(buildTemplate1Spec(data));
}

export async function generateTemplate1Excel(teacherId: string): Promise<Blob> {
  const data = dbService.getFacultyPerformanceHistory(teacherId);
  if (!data) throw new Error('Faculty not found');
  return renderSpecToExcelJS(buildTemplate1Spec(data));
}

export async function generateTemplate2Buffer(batchName: string, branchCode?: string): Promise<Uint8Array> {
  const data = dbService.getSupplementaryStatus(batchName, branchCode);
  return renderSpecToExcelBuffer(
    buildTemplate2Spec({
      ...data,
      unknownSemBacklogs: data.diagnostics?.unknownSemBacklogs ?? 0,
    })
  );
}

export async function generateTemplate2Excel(batchName: string, branchCode?: string): Promise<Blob> {
  const data = dbService.getSupplementaryStatus(batchName, branchCode);
  return renderSpecToExcelJS(
    buildTemplate2Spec({
      ...data,
      unknownSemBacklogs: data.diagnostics?.unknownSemBacklogs ?? 0,
    })
  );
}

export async function generateTemplate3Buffer(academicYear: string): Promise<Uint8Array> {
  const data = dbService.getProgramSemesterWise(academicYear);
  return renderSpecToExcelBuffer(buildTemplate3Spec(data));
}

export async function generateTemplate3Excel(academicYear: string): Promise<Blob> {
  const data = dbService.getProgramSemesterWise(academicYear);
  return renderSpecToExcelJS(buildTemplate3Spec(data));
}

export async function generateTemplate4Buffer(): Promise<Uint8Array> {
  const batches = dbService.getGraduationStatistics();
  return renderSpecToExcelBuffer(buildTemplate4Spec({ batches }));
}

export async function generateTemplate4Excel(): Promise<Blob> {
  const batches = dbService.getGraduationStatistics();
  return renderSpecToExcelJS(buildTemplate4Spec({ batches }));
}

export async function generateTemplate5Buffer(
  semester: number,
  programName: string,
  branchCode: string,
  batchName: string,
  academicYear: string
): Promise<Uint8Array> {
  const data = dbService.getCourseWiseFacultyWisePerformance(
    semester,
    programName,
    branchCode,
    batchName,
    academicYear
  );
  return renderSpecToExcelBuffer(buildTemplate5Spec(data));
}

export async function generateTemplate5Excel(
  semester: number,
  programName: string,
  branchCode: string,
  batchName: string,
  academicYear: string
): Promise<Blob> {
  const data = dbService.getCourseWiseFacultyWisePerformance(
    semester,
    programName,
    branchCode,
    batchName,
    academicYear
  );
  return renderSpecToExcelJS(buildTemplate5Spec(data));
}

export async function exportTableToExcel(
  title: string,
  columns: { header: string; key: string; width?: number }[],
  rows: Record<string, unknown>[],
  sheetName: string = 'Export'
): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName.slice(0, 31));
  worksheet.pageSetup.orientation = 'landscape';
  worksheet.pageSetup.paperSize = 9;

  const colCount = Math.max(columns.length, 1);
  const lastColLetter = worksheet.getColumn(colCount).letter;

  worksheet.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = worksheet.getCell('A1');
  titleCell.value = `${COLLEGE_TITLE} — ${title}`;
  titleCell.font = { name: 'Arial', size: 12, bold: true };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  worksheet.getRow(1).height = 24;

  worksheet.mergeCells(`A2:${lastColLetter}2`);
  const subCell = worksheet.getCell('A2');
  subCell.value = `Exported: ${new Date().toLocaleString()} | Records: ${rows.length}`;
  subCell.font = { name: 'Arial', size: 9, italic: true };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  worksheet.getRow(2).height = 18;

  const headerRow = worksheet.getRow(4);
  columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.font = { name: 'Arial', size: 10, bold: true };
    cell.border = thinBorder;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  headerRow.height = 24;

  rows.forEach((rowObj, rIdx) => {
    const row = worksheet.getRow(5 + rIdx);
    columns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      const val = rowObj[col.key];
      cell.value = val === null || val === undefined ? '' : (val as ExcelJS.CellValue);
      cell.font = { name: 'Arial', size: 9 };
      cell.border = thinBorder;
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
  });

  columns.forEach((col, idx) => {
    worksheet.getColumn(idx + 1).width = col.width || Math.max(col.header.length + 6, 14);
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export async function exportStudentsBranchWiseExcel(students: import('../types').Student[]): Promise<Blob> {
  const { groupStudentsByBranch } = await import('./branchGrouping');
  const groups = groupStudentsByBranch(students).filter((g) => g.students.length > 0);
  const workbook = new ExcelJS.Workbook();

  const columns = [
    { header: 'SL. NO', width: 8 },
    { header: 'Register Number', width: 18 },
    { header: 'Admission Number', width: 18 },
    { header: 'Student Name', width: 32 },
    { header: 'Branch', width: 10 },
    { header: 'Batch', width: 14 },
    { header: 'Section', width: 12 },
    { header: 'Admission Type', width: 15 },
    { header: 'Status', width: 13 },
    { header: 'Backlogs', width: 10 },
    { header: 'CGPA', width: 10 },
  ];

  const ensureGroups =
    groups.length > 0
      ? groups
      : [
          {
            groupKey: 'EMPTY',
            title: 'Students',
            sheetName: 'Students',
            branchCode: 'UNASSIGNED' as const,
            students: [],
          },
        ];

  const usedSheetNames = new Set<string>();

  for (const group of ensureGroups) {
    let sheetTitle = group.sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31).trim() || 'Branch';
    let suffix = 2;
    while (usedSheetNames.has(sheetTitle.toLowerCase())) {
      const tag = ` (${suffix++})`;
      sheetTitle = `${group.sheetName.slice(0, 31 - tag.length)}${tag}`;
    }
    usedSheetNames.add(sheetTitle.toLowerCase());

    const ws = workbook.addWorksheet(sheetTitle);
    ws.pageSetup.orientation = 'landscape';
    ws.pageSetup.paperSize = 9;
    ws.pageSetup.fitToPage = true;
    ws.pageSetup.fitToWidth = 1;
    ws.pageSetup.fitToHeight = 0;

    const lastColLetter = ws.getColumn(columns.length).letter;
    ws.mergeCells(`A1:${lastColLetter}1`);
    const titleCell = ws.getCell('A1');
    titleCell.value = COLLEGE_TITLE;
    titleCell.font = { name: 'Arial', size: 11, bold: true };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 22;

    ws.mergeCells(`A2:${lastColLetter}2`);
    const subCell = ws.getCell('A2');
    subCell.value = `STUDENT LIST — ${group.title.toUpperCase()} (${group.students.length} Students)`;
    subCell.font = { name: 'Arial', size: 10, bold: true };
    subCell.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 20;

    const headerRow = ws.getRow(4);
    columns.forEach((col, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = col.header;
      cell.font = { name: 'Arial', size: 9.5, bold: true };
      cell.border = thinBorder;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      ws.getColumn(idx + 1).width = col.width;
    });
    headerRow.height = 22;

    group.students.forEach((st, idx) => {
      const r = ws.getRow(5 + idx);
      const values = [
        idx + 1,
        st.registerNumber,
        st.admissionNumber || '',
        st.name,
        st.branchCode || 'Unassigned',
        st.batchName,
        st.division || '',
        st.admissionType,
        st.status,
        st.totalBacklogs,
        Number(st.currentCgpa || 0).toFixed(2),
      ];
      values.forEach((v, cIdx) => {
        const cell = r.getCell(cIdx + 1);
        cell.value = v;
        cell.font = { name: 'Arial', size: 9 };
        cell.border = thinBorder;
        cell.alignment = {
          horizontal: cIdx === 3 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
      });
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}


/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Student, BranchCode } from '../types';

export const BRANCH_DISPLAY_ORDER: { code: BranchCode; label: string }[] = [
  { code: 'AD', label: 'Artificial Intelligence & Data Science' },
  { code: 'CE', label: 'Civil Engineering' },
  { code: 'CS', label: 'Computer Science' },
  { code: 'CY', label: 'Cyber Security' },
  { code: 'MC', label: 'Mechatronics Engineering' },
  { code: 'ME', label: 'Mechanical Engineering' },
];

export interface BranchStudentGroup {
  groupKey: string;
  title: string;
  sheetName: string;
  branchCode: BranchCode | 'UNASSIGNED';
  division?: string;
  students: Student[];
}

const VALID_BRANCH_CODES = new Set<string>(BRANCH_DISPLAY_ORDER.map((b) => b.code));

export function normalizeCsDivision(division?: string): 'A Batch' | 'B Batch' | undefined {
  const clean = String(division || '')
    .trim()
    .toUpperCase()
    .replace(/[\-_]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!clean) return undefined;
  if (
    clean === 'A' ||
    clean === 'A BATCH' ||
    clean === 'BATCH A' ||
    clean === 'SECTION A' ||
    clean === 'SEC A' ||
    clean === 'CSE A' ||
    clean === 'CS A'
  ) {
    return 'A Batch';
  }
  if (
    clean === 'B' ||
    clean === 'B BATCH' ||
    clean === 'BATCH B' ||
    clean === 'SECTION B' ||
    clean === 'SEC B' ||
    clean === 'CSE B' ||
    clean === 'CS B'
  ) {
    return 'B Batch';
  }
  return undefined;
}

export function groupStudentsByBranch(students: Student[]): BranchStudentGroup[] {
  const sortByRegNo = (list: Student[]) =>
    [...list].sort((a, b) =>
      String(a.registerNumber || '').localeCompare(String(b.registerNumber || ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      })
    );

  const byBranch = new Map<string, Student[]>();
  BRANCH_DISPLAY_ORDER.forEach((b) => byBranch.set(b.code, []));
  const unassigned: Student[] = [];

  for (const s of students) {
    const code = String(s.branchCode || '').trim().toUpperCase();
    if (VALID_BRANCH_CODES.has(code)) {
      byBranch.get(code)!.push(s);
    } else {
      unassigned.push(s);
    }
  }

  const groups: BranchStudentGroup[] = [];

  const SHEET_NAMES: Record<BranchCode, string> = {
    AD: 'AI & Data Science (AD)',
    CE: 'Civil Engineering (CE)',
    CS: 'Computer Science (CS)',
    CY: 'Cyber Security (CY)',
    MC: 'Mechatronics Engineering (MC)',
    ME: 'Mechanical Engineering (ME)',
  };

  for (const branch of BRANCH_DISPLAY_ORDER) {
    const branchStudents = sortByRegNo(byBranch.get(branch.code) || []);
    if (branch.code === 'CS') {
      const aBatch = branchStudents.filter((s) => normalizeCsDivision(s.division) === 'A Batch');
      const bBatch = branchStudents.filter((s) => normalizeCsDivision(s.division) === 'B Batch');
      const otherCs = branchStudents.filter((s) => !normalizeCsDivision(s.division));

      if (aBatch.length > 0 || bBatch.length > 0) {
        if (aBatch.length > 0) {
          groups.push({
            groupKey: 'CS_A',
            title: 'Computer Science (CS) — A Batch',
            sheetName: 'Computer Science - A Batch (CS)',
            branchCode: 'CS',
            division: 'A Batch',
            students: aBatch,
          });
        }
        if (bBatch.length > 0) {
          groups.push({
            groupKey: 'CS_B',
            title: 'Computer Science (CS) — B Batch',
            sheetName: 'Computer Science - B Batch (CS)',
            branchCode: 'CS',
            division: 'B Batch',
            students: bBatch,
          });
        }
        if (otherCs.length > 0) {
          groups.push({
            groupKey: 'CS',
            title: 'Computer Science (CS)',
            sheetName: 'Computer Science (CS)',
            branchCode: 'CS',
            students: otherCs,
          });
        }
      } else {
        groups.push({
          groupKey: 'CS',
          title: 'Computer Science (CS)',
          sheetName: 'Computer Science (CS)',
          branchCode: 'CS',
          students: branchStudents,
        });
      }
      continue;
    }

    groups.push({
      groupKey: branch.code,
      title: `${branch.label} (${branch.code})`,
      sheetName: SHEET_NAMES[branch.code],
      branchCode: branch.code,
      students: branchStudents,
    });
  }

  if (unassigned.length > 0) {
    groups.push({
      groupKey: 'UNASSIGNED',
      title: 'Unassigned',
      sheetName: 'Unassigned',
      branchCode: 'UNASSIGNED',
      students: sortByRegNo(unassigned),
    });
  }

  return groups;
}

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { dbService, AdminTableName, formatReportStudentName } from '../../services/db';
import { formatSemesterLabel } from '../../services/semesterParser';
import { VALID_EDITABLE_GRADES } from '../../types';

export type ColumnInputType =
  | 'text'
  | 'number'
  | 'boolean'
  | 'select'
  | 'readonly'
  | 'password_reset';

export interface SelectOption {
  value: string;
  label: string;
}

export interface GridColumnDef {
  key: string;
  label: string;
  sortable?: boolean;
  editable?: boolean;
  bulkEditable?: boolean;
  inputType: ColumnInputType;
  widthClass?: string;
  align?: 'left' | 'center' | 'right';
  placeholder?: string;
  requiredOnCreate?: boolean;
  defaultCreateValue?: unknown;
  getOptions?: () => SelectOption[];
  formatDisplay?: (row: Record<string, unknown>) => string;
  exportValue?: (row: Record<string, unknown>) => unknown;
}

export interface TableConfig {
  id: AdminTableName;
  label: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  hasBatchFilter: boolean;
  hasBranchFilter: boolean;
  hasSemesterFilter: boolean;
  columns: GridColumnDef[];
}

const getBatchOptions = (): SelectOption[] => [
  ...dbService.getBatches().map((b) => ({ value: b.name, label: `${b.name} (${b.regulationScheme})` })),
  { value: 'Unassigned', label: 'Unassigned' },
];

const getBranchOptions = (): SelectOption[] => [
  ...dbService.getBranches().map((b) => ({ value: b.code, label: `${b.name} (${b.code})` })),
  { value: 'UNASSIGNED', label: 'UNASSIGNED' },
];

const getSubjectBranchOptions = (): SelectOption[] => [...getBranchOptions()];

const getSubjectOptions = (): SelectOption[] =>
  dbService.getSubjects().map((s) => ({ value: s.code, label: `${s.code} - ${s.name}` }));

const getTeacherOptions = (): SelectOption[] =>
  [...dbService.getTeachers()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({ value: t.id, label: `${t.name} (${t.ktuFacultyId})` }));

const getSubjectFacultyOptions = (): SelectOption[] => [
  { value: '', label: '-- Unassigned --' },
  ...[...dbService.getTeachers()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({ value: t.id, label: `${t.name} (${t.ktuFacultyId})` })),
];

const getStudentOptions = (): SelectOption[] =>
  dbService.getStudents().map((s) => ({ value: s.id, label: `${s.registerNumber} - ${s.name}` }));

const SCHEME_OPTIONS: SelectOption[] = [
  { value: '2015', label: '2015' },
  { value: '2019', label: '2019' },
  { value: '2024', label: '2024' },
];

const GRADE_OPTIONS: SelectOption[] = VALID_EDITABLE_GRADES.map((g) => ({
  value: g,
  label: g,
}));

const SEMESTER_OPTIONS: SelectOption[] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
  value: String(n),
  label: `S${n}`,
}));

export const TABLE_CONFIGS: Record<AdminTableName, TableConfig> = {
  result_attempts: {
    id: 'result_attempts',
    label: 'Result Attempts (All Sittings)',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: true,
    hasBranchFilter: true,
    hasSemesterFilter: true,
    columns: [
      {
        key: 'studentId',
        label: 'Student (Reg No)',
        sortable: true,
        editable: false,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getStudentOptions,
        formatDisplay: (r) => String(r.registerNumber || ''),
      },
      {
        key: 'studentName',
        label: 'Student Name',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        formatDisplay: (r) =>
          formatReportStudentName({
            name: String(r.studentName || ''),
            registerNumber: String(r.registerNumber || ''),
          }),
      },
      {
        key: 'admissionNumber',
        label: 'Adm No (Opt)',
        sortable: true,
        editable: false,
        inputType: 'readonly',
      },
      {
        key: 'subjectCode',
        label: 'Course Code',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getSubjectOptions,
      },
      {
        key: 'semester',
        label: 'Sem',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        align: 'center',
        requiredOnCreate: true,
        defaultCreateValue: '1',
        getOptions: () => SEMESTER_OPTIONS,
        formatDisplay: (r) => formatSemesterLabel(r.semester),
      },
      {
        key: 'academicYear',
        label: 'Academic Year',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'text',
        requiredOnCreate: true,
        defaultCreateValue: '2025-2026',
        placeholder: '2025-2026',
      },
      {
        key: 'examMonthYear',
        label: 'Exam Session',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'text',
        requiredOnCreate: true,
        defaultCreateValue: 'Dec 2025',
        placeholder: 'Dec 2025',
      },
      {
        key: 'attemptType',
        label: 'Sitting',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        defaultCreateValue: 'regular',
        getOptions: () => [
          { value: 'regular', label: 'regular' },
          { value: 'supplementary', label: 'supplementary' },
          { value: 'revaluation', label: 'revaluation' },
        ],
      },
      {
        key: 'grade',
        label: 'Grade',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        align: 'center',
        requiredOnCreate: true,
        defaultCreateValue: 'P',
        getOptions: () => GRADE_OPTIONS,
      },
      {
        key: 'gradePoint',
        label: 'Pts',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        align: 'center',
      },
      {
        key: 'isPass',
        label: 'Pass',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        align: 'center',
        formatDisplay: (r) => (r.isPass ? 'Yes' : 'No'),
      },
      {
        key: 'earnedCredits',
        label: 'Credits',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        align: 'center',
      },
    ],
  },
  students: {
    id: 'students',
    label: 'Students',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: true,
    hasBranchFilter: true,
    hasSemesterFilter: false,
    columns: [
      {
        key: 'registerNumber',
        label: 'Register Number',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'NIE22CS001',
      },
      {
        key: 'name',
        label: 'Student Name',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'Full Name',
        formatDisplay: (r) =>
          formatReportStudentName({
            name: String(r.name || ''),
            registerNumber: String(r.registerNumber || ''),
          }),
      },
      {
        key: 'admissionNumber',
        label: 'Admission No (Optional)',
        sortable: true,
        editable: true,
        inputType: 'text',
        placeholder: 'Optional',
      },
      {
        key: 'branchCode',
        label: 'Branch',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getBranchOptions,
      },
      {
        key: 'division',
        label: 'Section / Batch',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'text',
        placeholder: 'A Batch / B Batch',
      },
      {
        key: 'batchName',
        label: 'Batch',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getBatchOptions,
      },
      {
        key: 'admissionType',
        label: 'Admission Type',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        defaultCreateValue: 'regular',
        getOptions: () => [
          { value: 'regular', label: 'regular' },
          { value: 'lateral_entry', label: 'lateral_entry' },
        ],
      },
      {
        key: 'status',
        label: 'Status',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        defaultCreateValue: 'active',
        getOptions: () => [
          { value: 'active', label: 'active' },
          { value: 'graduated', label: 'graduated' },
          { value: 'inactive', label: 'inactive' },
        ],
      },
      {
        key: 'totalBacklogs',
        label: 'Backlogs',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        align: 'center',
      },
      {
        key: 'currentCgpa',
        label: 'CGPA',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        align: 'center',
        formatDisplay: (r) => Number(r.currentCgpa || 0).toFixed(2),
      },
    ],
  },
  teachers: {
    id: 'teachers',
    label: 'Teachers (Faculty)',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: false,
    hasBranchFilter: true,
    hasSemesterFilter: false,
    columns: [
      {
        key: 'ktuFacultyId',
        label: 'KTU Faculty ID',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'KTU-F12345',
      },
      {
        key: 'name',
        label: 'Faculty Name',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'Name',
      },
      {
        key: 'departmentCode',
        label: 'Department',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getBranchOptions,
      },
      {
        key: 'contactNumber',
        label: 'Contact Number',
        sortable: true,
        editable: true,
        inputType: 'text',
        placeholder: 'Phone',
      },
      {
        key: 'email',
        label: 'Email',
        sortable: true,
        editable: true,
        inputType: 'text',
        placeholder: 'faculty@college.edu',
      },
    ],
  },
  batches: {
    id: 'batches',
    label: 'Batches',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: false,
    hasBranchFilter: false,
    hasSemesterFilter: false,
    columns: [
      {
        key: 'name',
        label: 'Batch Name',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: '2024-2028',
      },
      {
        key: 'admissionYear',
        label: 'Admission Year',
        sortable: true,
        editable: true,
        inputType: 'number',
        requiredOnCreate: true,
        defaultCreateValue: 2024,
      },
      {
        key: 'graduationYear',
        label: 'Graduation Year',
        sortable: true,
        editable: true,
        inputType: 'number',
        requiredOnCreate: true,
        defaultCreateValue: 2028,
      },
      {
        key: 'regulationScheme',
        label: 'Regulation Scheme',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        defaultCreateValue: '2019',
        getOptions: () => SCHEME_OPTIONS,
      },
    ],
  },
  branches: {
    id: 'branches',
    label: 'Branches',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: false,
    hasBranchFilter: false,
    hasSemesterFilter: false,
    columns: [
      {
        key: 'code',
        label: 'Branch Code',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'CS',
      },
      {
        key: 'name',
        label: 'Branch Name',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'Computer Science & Engineering',
      },
      {
        key: 'divisions',
        label: 'Divisions',
        sortable: false,
        editable: true,
        inputType: 'text',
        placeholder: 'A Batch, B Batch',
        formatDisplay: (r) => (Array.isArray(r.divisions) ? r.divisions.join(', ') : String(r.divisions || '')),
        exportValue: (r) => (Array.isArray(r.divisions) ? r.divisions.join(', ') : ''),
      },
    ],
  },
  subjects: {
    id: 'subjects',
    label: 'Subjects (Courses)',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: false,
    hasBranchFilter: true,
    hasSemesterFilter: true,
    columns: [
      {
        key: 'code',
        label: 'Course Code',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'MAT101',
      },
      {
        key: 'name',
        label: 'Course Name',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'LINEAR ALGEBRA AND CALCULUS',
      },
      {
        key: 'branchCode',
        label: 'Branch',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        defaultCreateValue: 'UNASSIGNED',
        getOptions: getSubjectBranchOptions,
      },
      {
        key: 'facultyId',
        label: 'Faculty',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        defaultCreateValue: '',
        getOptions: getSubjectFacultyOptions,
        formatDisplay: (r) => String(r.facultyName || '— Unassigned —'),
      },
      {
        key: 'semester',
        label: 'Semester',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        align: 'center',
        requiredOnCreate: true,
        defaultCreateValue: '1',
        getOptions: () => SEMESTER_OPTIONS,
        formatDisplay: (r) => formatSemesterLabel(r.semester),
      },
      {
        key: 'credits',
        label: 'Credits',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'number',
        align: 'center',
        requiredOnCreate: true,
        defaultCreateValue: 4,
      },
      {
        key: 'scheme',
        label: 'Scheme',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        defaultCreateValue: '2019',
        getOptions: () => SCHEME_OPTIONS,
      },
      {
        key: 'isLab',
        label: 'Lab',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'boolean',
        align: 'center',
        defaultCreateValue: false,
      },
    ],
  },
  allocations: {
    id: 'allocations',
    label: 'Teacher-Subject Allocations',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: true,
    hasBranchFilter: true,
    hasSemesterFilter: true,
    columns: [
      {
        key: 'teacherId',
        label: 'Teacher',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getTeacherOptions,
        formatDisplay: (r) => String(r.teacherName || r.teacherId || ''),
      },
      {
        key: 'subjectCode',
        label: 'Course Code',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getSubjectOptions,
      },
      {
        key: 'subjectName',
        label: 'Course Name',
        sortable: true,
        editable: false,
        inputType: 'readonly',
      },
      {
        key: 'branchCode',
        label: 'Branch',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getBranchOptions,
      },
      {
        key: 'batchName',
        label: 'Batch',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getBatchOptions,
      },
      {
        key: 'semester',
        label: 'Sem',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        align: 'center',
        requiredOnCreate: true,
        defaultCreateValue: '1',
        getOptions: () => SEMESTER_OPTIONS,
        formatDisplay: (r) => formatSemesterLabel(r.semester),
      },
      {
        key: 'academicYear',
        label: 'Academic Year',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'text',
        requiredOnCreate: true,
        defaultCreateValue: '2025-2026',
      },
      {
        key: 'isMainFaculty',
        label: 'Main',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'boolean',
        align: 'center',
        defaultCreateValue: true,
      },
      {
        key: 'isQpSetter',
        label: 'QP Setter',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'boolean',
        align: 'center',
        defaultCreateValue: false,
      },
    ],
  },
  semester_summaries: {
    id: 'semester_summaries',
    label: 'Semester Summaries',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: true,
    hasBranchFilter: true,
    hasSemesterFilter: true,
    columns: [
      {
        key: 'studentId',
        label: 'Register Number',
        sortable: true,
        editable: false,
        inputType: 'select',
        requiredOnCreate: true,
        getOptions: getStudentOptions,
        formatDisplay: (r) => String(r.registerNumber || ''),
      },
      {
        key: 'studentName',
        label: 'Student Name',
        sortable: true,
        editable: false,
        inputType: 'readonly',
      },
      {
        key: 'semester',
        label: 'Sem',
        sortable: true,
        editable: false,
        inputType: 'select',
        align: 'center',
        requiredOnCreate: true,
        defaultCreateValue: '1',
        getOptions: () => SEMESTER_OPTIONS,
        formatDisplay: (r) => formatSemesterLabel(r.semester),
      },
      {
        key: 'regularSgpa',
        label: 'Regular SGPA',
        sortable: true,
        editable: true,
        inputType: 'number',
        align: 'center',
        defaultCreateValue: 0,
      },
      {
        key: 'effectiveSgpa',
        label: 'Effective SGPA',
        sortable: true,
        editable: true,
        inputType: 'number',
        align: 'center',
        defaultCreateValue: 0,
      },
      {
        key: 'cgpa',
        label: 'CGPA',
        sortable: true,
        editable: true,
        inputType: 'number',
        align: 'center',
        defaultCreateValue: 0,
      },
      {
        key: 'totalRegistered',
        label: 'Reg',
        sortable: true,
        editable: true,
        inputType: 'number',
        align: 'center',
        defaultCreateValue: 0,
      },
      {
        key: 'totalPassed',
        label: 'Pass',
        sortable: true,
        editable: true,
        inputType: 'number',
        align: 'center',
        defaultCreateValue: 0,
      },
      {
        key: 'activeBacklogs',
        label: 'Backlogs',
        sortable: true,
        editable: true,
        inputType: 'number',
        align: 'center',
        defaultCreateValue: 0,
      },
      {
        key: 'hasAllPass',
        label: 'All Pass',
        sortable: true,
        editable: true,
        inputType: 'boolean',
        align: 'center',
        defaultCreateValue: true,
      },
    ],
  },
  uploaded_files: {
    id: 'uploaded_files',
    label: 'Uploaded Files (View & Delete Only)',
    canCreate: false,
    canEdit: false,
    canDelete: true,
    hasBatchFilter: false,
    hasBranchFilter: false,
    hasSemesterFilter: false,
    columns: [
      { key: 'fileName', label: 'File Name', sortable: true, editable: false, inputType: 'readonly' },
      { key: 'fileType', label: 'Parser Type', sortable: true, editable: false, inputType: 'readonly' },
      { key: 'recordsParsed', label: 'Records', sortable: true, editable: false, inputType: 'readonly', align: 'center' },
      { key: 'status', label: 'Status', sortable: true, editable: false, inputType: 'readonly', align: 'center' },
      {
        key: 'sizeBytes',
        label: 'Size',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        align: 'right',
        formatDisplay: (r) => `${Math.max(1, Math.round(Number(r.sizeBytes || 0) / 1024))} KB`,
      },
      {
        key: 'fileHash',
        label: 'SHA-256',
        sortable: false,
        editable: false,
        inputType: 'readonly',
        formatDisplay: (r) => String(r.fileHash || '').slice(0, 14) + '...',
      },
      {
        key: 'uploadedAt',
        label: 'Uploaded At',
        sortable: true,
        editable: false,
        inputType: 'readonly',
        formatDisplay: (r) => (r.uploadedAt ? new Date(String(r.uploadedAt)).toLocaleString() : '—'),
      },
    ],
  },
  users: {
    id: 'users',
    label: 'Users',
    canCreate: true,
    canEdit: true,
    canDelete: true,
    hasBatchFilter: false,
    hasBranchFilter: false,
    hasSemesterFilter: false,
    columns: [
      {
        key: 'username',
        label: 'Username',
        sortable: true,
        editable: false,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'username',
      },
      {
        key: 'name',
        label: 'Full Name',
        sortable: true,
        editable: true,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'Full Name',
      },
      {
        key: 'email',
        label: 'Email',
        sortable: true,
        editable: false,
        inputType: 'text',
        requiredOnCreate: true,
        placeholder: 'user@nirmalacollege.edu.in',
      },
      {
        key: 'role',
        label: 'Role',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'select',
        requiredOnCreate: true,
        defaultCreateValue: 'principal',
        getOptions: () => [
          { value: 'admin', label: 'admin' },
          { value: 'principal', label: 'principal' },
        ],
      },
      {
        key: 'isActive',
        label: 'Active',
        sortable: true,
        editable: true,
        bulkEditable: true,
        inputType: 'boolean',
        align: 'center',
        defaultCreateValue: true,
      },
      {
        key: 'passwordReset',
        label: 'Password Reset',
        sortable: false,
        editable: true,
        inputType: 'password_reset',
        align: 'center',
      },
    ],
  },
};

export const TABLE_ORDER: AdminTableName[] = [
  'students',
  'subjects',
  'teachers',
];

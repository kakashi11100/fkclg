/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type UserRole = 'admin' | 'principal';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  title: string;
}

export type BranchCode = 'AD' | 'CE' | 'CS' | 'CY' | 'MC' | 'ME';
export type LegacyBranchCode = 'EEE' | 'ECE';
export type StudentBranchCode = BranchCode | LegacyBranchCode | 'COMMON' | 'UNASSIGNED';

export interface Branch {
  id: string;
  code: BranchCode;
  name: string;
  divisions?: string[]; // e.g. ['A Batch', 'B Batch']
}

export interface Batch {
  id: string;
  name: string; // e.g. '2020-2024'
  admissionYear: number;
  graduationYear: number;
  regulationScheme: '2015' | '2019' | '2024';
}

export type SemesterValue = number | 'Unknown' | 'Unassigned';

export interface Subject {
  id: string;
  code: string; // e.g. 'MAT101'
  name: string; // e.g. 'LINEAR ALGEBRA AND CALCULUS'
  semester: SemesterValue; // 1 to 8 or 'Unknown'/'Unassigned'
  credits: number;
  scheme: '2015' | '2019' | '2024';
  isLab: boolean;
  branchCode?: StudentBranchCode;
}

export interface Teacher {
  id: string;
  ktuFacultyId: string; // e.g. 'KTU-F38689'
  name: string; // e.g. 'Ms Anu Jose'
  departmentCode: StudentBranchCode;
  contactNumber: string;
  email: string;
}

export interface TeacherAllocation {
  id: string;
  teacherId: string;
  subjectCode: string;
  subjectName: string;
  branchCode: StudentBranchCode;
  batchName: string;
  academicYear: string; // e.g. '2022-2023'
  semester: SemesterValue;
  isMainFaculty: boolean;
  isQpSetter: boolean;
}

export type GradeLetter =
  | 'S'
  | 'O'
  | 'A+'
  | 'A'
  | 'B+'
  | 'B'
  | 'C+'
  | 'C'
  | 'D'
  | 'P'
  | 'F'
  | 'FE'
  | 'Absent'
  | 'TBP*';

export const VALID_EDITABLE_GRADES: GradeLetter[] = [
  'S',
  'O',
  'A+',
  'A',
  'B+',
  'B',
  'C+',
  'C',
  'D',
  'P',
  'F',
  'FE',
  'Absent',
  'TBP*',
];

export interface StudentSemesterSummary {
  id: string;
  studentId: string;
  registerNumber: string;
  semester: number;
  regularSgpa: number;
  effectiveSgpa: number;
  cgpa: number;
  totalRegistered: number;
  totalPassed: number;
  activeBacklogs: number;
  hasAllPass: boolean;
}

export interface ManagedUser {
  id: string;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt?: string;
  passwordUpdatedAt?: string;
}

export type SupplementarySemesterSource =
  | 'regular_attempt'
  | 'batch_mode'
  | 'course_book'
  | 'ktu_code_pattern'
  | 'unknown';

export interface ResultAttempt {
  id: string;
  studentId: string;
  registerNumber: string;
  subjectCode: string;
  semester: SemesterValue;
  semesterSource?: SupplementarySemesterSource;
  academicYear: string;
  examMonthYear: string;
  attemptType: 'regular' | 'supplementary' | 'revaluation';
  grade: GradeLetter;
  gradePoint: number;
  isPass: boolean;
  earnedCredits: number;
  sourceFileId?: string;
  timestamp: string;
}

export type StudentStatus = 'active' | 'graduated' | 'inactive';

export interface Student {
  id: string;
  registerNumber: string; // e.g. 'NIE22ME004'
  admissionNumber?: string; // e.g. 'ADM2022001'
  name: string;
  branchCode: StudentBranchCode;
  division?: string; // e.g. 'A Batch', 'B Batch'
  batchName: string;
  admissionType: 'regular' | 'lateral_entry';
  status: StudentStatus;
  crossBatchResolution?: 'keep_stored' | 'unlink_reg_batch';
  createdByFileName?: string;
  currentCgpa: number;
  totalBacklogs: number; // Active uncleared backlogs
  // Active backlogs per semester (S1 to S8)
  backlogsBySemester: Record<number, number>;
  // Total courses registered
  totalCoursesRegistered: number;
}

export interface StudentEffectiveCourse {
  studentId: string;
  subjectCode: string;
  latestAttemptId: string;
  bestGrade: GradeLetter;
  isCleared: boolean;
  attemptsCount: number;
}

export interface PdfReviewMatchCandidate {
  studentId: string;
  name: string;
  admissionNumber?: string;
  registerNumber: string;
  branchCode: StudentBranchCode;
  batchName: string;
  score: number;
  reason: string;
}

export interface PdfReviewItem {
  id: string;
  sourceFileId: string;
  sourceFileName: string;
  sourceType: 'semester_grade_card' | 'university_result';
  registerNumber: string;
  studentName: string;
  detectedBranch: StudentBranchCode;
  detectedBatch: string;
  semester: SemesterValue;
  academicYear: string;
  examMonthYear: string;
  admissionType: 'regular' | 'lateral_entry';
  attempts: ResultAttempt[];
  candidates: PdfReviewMatchCandidate[];
  status: 'pending' | 'approved' | 'linked' | 'rejected';
  resolvedStudentId?: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE' | 'BULK_INGEST';
  tableName: string;
  recordId: string;
  field?: string;
  oldValue?: string;
  newValue?: string;
  timestamp: string;
  notes?: string;
}

export interface UploadedFile {
  id: string;
  fileName: string;
  fileHash: string;
  fileType: 'course_book' | 'semester_grade_card' | 'university_result' | 'student_list';
  sizeBytes: number;
  recordsParsed: number;
  status: 'success' | 'failed' | 'warning' | 'duplicate';
  errorLog?: string[];
  uploadedAt: string;
}

export interface KTUSchemeDefinition {
  grades: Record<GradeLetter, { points: number; isPass: boolean; isWithheld?: boolean }>;
  passThreshold: number;
  totalCredits: number;
}

export const KTU_SCHEME_2019: KTUSchemeDefinition = {
  grades: {
    'S': { points: 10, isPass: true },
    'O': { points: 10, isPass: true },
    'A+': { points: 9, isPass: true },
    'A': { points: 8.5, isPass: true },
    'B+': { points: 8, isPass: true },
    'B': { points: 7.5, isPass: true },
    'C+': { points: 7, isPass: true },
    'C': { points: 6.5, isPass: true },
    'D': { points: 6, isPass: true },
    'P': { points: 5.5, isPass: true },
    'F': { points: 0, isPass: false },
    'FE': { points: 0, isPass: false },
    'Absent': { points: 0, isPass: false },
    'TBP*': { points: 0, isPass: false, isWithheld: true },
  },
  passThreshold: 5.0,
  totalCredits: 160,
};

export const BRANCHES_LIST: Branch[] = [
  { id: '1', code: 'AD', name: 'Artificial Intelligence & Data Science' },
  { id: '2', code: 'CE', name: 'Civil Engineering' },
  { id: '3', code: 'CS', name: 'Computer Science', divisions: ['A Batch', 'B Batch'] },
  { id: '4', code: 'CY', name: 'Cyber Security' },
  { id: '5', code: 'MC', name: 'Mechatronics Engineering' },
  { id: '6', code: 'ME', name: 'Mechanical Engineering' },
];

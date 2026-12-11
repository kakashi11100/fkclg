/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Student,
  Subject,
  Teacher,
  TeacherAllocation,
  ResultAttempt,
  AuditLog,
  UploadedFile,
  Batch,
  Branch,
  BRANCHES_LIST,
  GradeLetter,
  VALID_EDITABLE_GRADES,
  KTU_SCHEME_2019,
  StudentSemesterSummary,
  StudentEffectiveCourse,
  ManagedUser,
  UserRole,
  BranchCode,
  StudentBranchCode,
  StudentStatus,
  PdfReviewItem,
  PdfReviewMatchCandidate,
  SemesterValue,
  SupplementarySemesterSource,
} from '../types';
import { INITIAL_BATCHES, DEFAULT_CURRENT_BATCHES } from './mockSeedData';
import {
  DB_STORAGE_KEY,
  STORAGE_MODE_KEY,
  StorageStats,
  readFromIndexedDB,
  persistSnapshot,
  getStorageStats as computeStorageStats,
  getAsyncStorageStats as computeAsyncStorageStats,
  cleanupLegacyLocalStorageBackups,
  writeBackupToIndexedDB,
  migrateLocalStorageToIndexedDB,
  clearIndexedDB,
  fetchDatabaseFromBackend,
  fetchDatabaseVersionFromBackend,
  bootstrapBackendIfEmpty,
  clearLegacyBrowserDatabaseStorage,
  flushPendingBackendSaves,
  isBackendSaveInFlight,
} from './storageEngine';
import { isNumericSemester, semesterSortKey } from './semesterParser';
import {
  KTU_STANDARD_SUBJECT_NAMES,
  academicYearsEqual,
  computeAcademicYearForBatchSem,
  deriveAcademicYearFromExamSession,
  getCanonicalKnownCredits,
  getDefaultKtuCourseCredits,
  getValidSemesterPairForCourseCode,
  inferBranchFromCourseCode,
  inferSemesterFromCourseCode,
  inferSemesterFromKtu2019Pattern,
  isCommonFirstYearSwappableCode,
  isSharedCommonCourse,
  isValidKtuCourseCode,
  normalizeAcademicYearFull,
  parseNumericSemester,
  resolveSubjectSemesterAndBranch,
  stripTrailingGradesFromStudentName,
} from './ktuCourseUtils';
import { BRANCH_DISPLAY_ORDER, normalizeCsDivision } from './branchGrouping';
export { BRANCH_DISPLAY_ORDER };

export type AdminTableName =
  | 'batches'
  | 'branches'
  | 'students'
  | 'subjects'
  | 'teachers'
  | 'allocations'
  | 'result_attempts'
  | 'semester_summaries'
  | 'uploaded_files'
  | 'users';

export interface DependencySummary {
  table: string;
  count: number;
  label: string;
}

export interface CrudResult<T = unknown> {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
  requiresCascade?: boolean;
  dependencies?: DependencySummary[];
  data?: T;
}

interface DbSnapshot {
  label: string;
  students: Student[];
  subjects: Subject[];
  teachers: Teacher[];
  allocations: TeacherAllocation[];
  attempts: ResultAttempt[];
  uploadedFiles: UploadedFile[];
  batches: Batch[];
  branches: Branch[];
  semesterSummaries: StudentSemesterSummary[];
  effectiveCourses: StudentEffectiveCourse[];
  users: ManagedUser[];
  currentBatches: string[];
  pdfReviewQueue: PdfReviewItem[];
}

export interface DiagnosticStudentSample {
  id: string;
  registerNumber: string;
  admissionNumber: string;
  name: string;
  branchCode: string;
  batchName: string;
  status: string;
  attemptCount: number;
  origin: string;
}

export interface DiagnosticTeacherSample {
  id: string;
  ktuFacultyId: string;
  name: string;
  departmentCode: string;
  allocationCount: number;
  issue: string;
}

export interface DiagnosticBatchBranchGroup {
  key: string;
  batchName: string;
  branchCode: string;
  count: number;
  withResultsCount: number;
  zeroResultsCount: number;
  samples: DiagnosticStudentSample[];
}

export interface DiagnosticZeroResultGroup {
  key: string;
  batchName: string;
  branchCode: string;
  createdByFileName: string;
  count: number;
  samples: DiagnosticStudentSample[];
}

export interface LiveDiagnosticReport {
  generatedAt: string;
  totalStudents: number;
  totalTeachers: number;
  totalSubjects: number;
  totalAttempts: number;
  totalAllocations: number;
  pendingPdfReviews: number;
  studentsByOrigin: {
    excelList: { count: number; samples: DiagnosticStudentSample[] };
    pendingExcel: { count: number; samples: DiagnosticStudentSample[] };
    pdfPlaceholders: { count: number; samples: DiagnosticStudentSample[] };
    seedPattern: { count: number; samples: DiagnosticStudentSample[] };
    otherPdf: { count: number; samples: DiagnosticStudentSample[] };
  };
  studentsMissingAdmNo: { count: number; samples: DiagnosticStudentSample[] };
  studentsWithZeroResults: { count: number; samples: DiagnosticStudentSample[] };
  zeroResultGroups: DiagnosticZeroResultGroup[];
  studentsUnassigned: { count: number; samples: DiagnosticStudentSample[] };
  waitingByBatchBranch: DiagnosticBatchBranchGroup[];
  missingAdmRealNameByBatchBranch: DiagnosticBatchBranchGroup[];
  studentsByBatch: Array<{
    batchName: string;
    total: number;
    active: number;
    graduated: number;
    inactive: number;
    isCurrentBatch: boolean;
  }>;
  duplicateStudentGroups: Array<{
    key: string;
    reason: string;
    keeperId?: string;
    nameAfterMerge?: string;
    admNoAfterMerge?: string;
    students: DiagnosticStudentSample[];
  }>;
  teacherIssues: {
    duplicateGroups: Array<{
      normalizedName: string;
      teachers: DiagnosticTeacherSample[];
    }>;
    unusedTeachers: { count: number; samples: DiagnosticTeacherSample[] };
    missingKtuId: { count: number; samples: DiagnosticTeacherSample[] };
    wrongDepartment: { count: number; samples: DiagnosticTeacherSample[] };
    coursesWithNoTeacher: {
      count: number;
      samples: Array<{
        id: string;
        code: string;
        name: string;
        semester: SemesterValue;
        branchCode: string;
        batchName?: string;
      }>;
    };
  };
  legacyBranchRecords: {
    students: DiagnosticStudentSample[];
    subjects: Array<{ id: string; code: string; name: string; semester: SemesterValue; branchCode: string }>;
    teachers: DiagnosticTeacherSample[];
  };
}

export interface TeacherMigrationNotice {
  fixedCount: number;
  mergedCount: number;
  samples: string[];
  completedAt: string;
}

export interface CyberMigrationNotice {
  movedCount: number;
  fixedRecordsCount: number;
  mergedCount: number;
  movedRegisterNumbers: string[];
  beforeCounts: { cc: number; cy: number; unassigned: number };
  afterCounts: { cc: number; cy: number; unassigned: number };
  completedAt: string;
}

export interface XlsxStatusMigrationNotice {
  restoredCount: number;
  batches: string[];
  sampleNames: string[];
  completedAt: string;
}

export interface CrossBatchMismatchEvidence {
  studentId: string;
  registerNumber: string;
  name: string;
  storedBatchName: string;
  regDerivedBatchName: string;
  storedBranchCode: string;
  regDerivedBranchCode: string;
  attemptsCount: number;
  attemptBatches: string[];
  examSessions: string[];
  sourceFiles: string[];
  auditNotes: string[];
  likelyCause: string;
  crossBatchResolution?: 'keep_stored' | 'unlink_reg_batch';
  isSupplementaryOnly?: boolean;
}

export interface SupplementaryRuleDReviewItem {
  attemptId: string;
  registerNumber: string;
  studentName: string;
  batchName: string;
  branchCode: string;
  subjectCode: string;
  resolvedSemester: number;
  examMonthYear: string;
  grade: GradeLetter;
}

export interface SupplementaryResolutionSummary {
  totalSupplementary: number;
  bySource: Record<SupplementarySemesterSource, number>;
  ruleDItems: SupplementaryRuleDReviewItem[];
  unknownCount: number;
  unknownSamples: UnresolvedSupplementaryItem[];
}

export interface DataAuditBeforeAfterStats {
  t3S7S8RegCount: number;
  t4S8RegCount: number;
  t2SuppBySem: Record<number, number>;
  t2UnknownBacklogs: number;
  unknownSuppCount: number;
  subjectsAtS1Count: number;
  missingSubjectNamesCount: number;
  junkCourseCount: number;
}

export interface UnresolvedSupplementaryItem {
  attemptId: string;
  registerNumber: string;
  studentName: string;
  batchName: string;
  branchCode: string;
  subjectCode: string;
  examMonthYear: string;
  academicYear: string;
  grade: GradeLetter;
}

export interface DataAuditMigrationNotice {
  backupFile: string;
  cleanedNamesCount: number;
  cleanedNameSamples: Array<{ registerNumber: string; before: string; after: string }>;
  fixedSubjectsCount: number;
  commonSubjectsCount: number;
  filledSubjectNamesCount: number;
  fixedAttemptsSemCount: number;
  fixedAttemptsAyCount: number;
  fixedGradePointsCount: number;
  fixedAllocationsCount: number;
  fixedAllocationsAyCount: number;
  fixedTeacherDeptCount: number;
  removedJunkCourses: string[];
  unresolvedSupplementaryCount: number;
  suppBySourceAfter?: Record<SupplementarySemesterSource, number>;
  beforeStats?: DataAuditBeforeAfterStats;
  afterStats?: DataAuditBeforeAfterStats;
  crossBatchEvidence: CrossBatchMismatchEvidence[];
  lateralPlaceholderCount: number;
  completedAt: string;
}

export interface TeacherCleanupPreviewItem {
  teacherId: string;
  ktuFacultyId: string;
  oldName: string;
  newName: string;
  oldDept: StudentBranchCode;
  newDept: StudentBranchCode;
  courseCodes: string[];
  nameChanged: boolean;
  deptChanged: boolean;
}

export interface SubjectBackfillPreviewItem {
  subjectId: string;
  code: string;
  currentName: string;
  proposedName: string;
  source: string;
  semester: SemesterValue;
  branchCode: string;
}

export interface StatusSyncPreview {
  currentBatches: string[];
  toActiveCount: number;
  toGraduatedCount: number;
  unchangedInactiveCount: number;
  byBatch: Array<{
    batchName: string;
    total: number;
    currentlyActive: number;
    currentlyGraduated: number;
    targetStatus: 'active' | 'graduated';
    affectedCount: number;
  }>;
}

export interface ExistingPendingMatchCandidate {
  pdfStudentId: string;
  registerNumber: string;
  name: string;
  branchCode: StudentBranchCode;
  batchName: string;
  attemptCount: number;
  score: number;
  confidencePct: number;
  matchType: 'exact_name' | 'number_and_name' | 'prefix_name' | 'fuzzy_name' | 'number_only' | 'branch_only';
  reason: string;
  warning?: string;
}

export interface ExistingPendingMatchProposal {
  pendingStudent: {
    id: string;
    name: string;
    admissionNumber: string;
    registerNumber: string;
    branchCode: StudentBranchCode;
    batchName: string;
    attemptCount: number;
  };
  status: 'suggested' | 'manual_review';
  bestMatch: ExistingPendingMatchCandidate | null;
  candidates: ExistingPendingMatchCandidate[];
  statusNote: string;
}

export interface CleanupPreviewData {
  placeholderStudents: DiagnosticStudentSample[];
  duplicateStudentGroups: Array<{
    key: string;
    reason: string;
    keeperId?: string;
    nameAfterMerge?: string;
    admNoAfterMerge?: string;
    students: DiagnosticStudentSample[];
  }>;
  unusedTeachers: DiagnosticTeacherSample[];
  duplicateTeacherGroups: Array<{
    normalizedName: string;
    teachers: DiagnosticTeacherSample[];
  }>;
}

const INITIAL_USERS: ManagedUser[] = [
  {
    id: 'u_admin_1',
    username: 'admin',
    name: 'Academic Cell Admin',
    email: 'admin@nirmalacollege.edu.in',
    role: 'admin',
    isActive: true,
    lastLoginAt: '2026-11-10T09:15:00Z',
  },
  {
    id: 'u_principal_1',
    username: 'principal',
    name: 'Dr. Principal (NCETM)',
    email: 'principal@nirmalacollege.edu.in',
    role: 'principal',
    isActive: true,
    lastLoginAt: '2026-11-11T10:30:00Z',
  },
];

export interface StudentBranchFixPreview {
  studentId: string;
  registerNumber: string;
  admissionNumber?: string;
  name: string;
  oldBranch: string;
  newBranch: BranchCode;
}

export interface BatchCommitOp {
  type: 'create' | 'update' | 'delete';
  id?: string;
  tempId?: string;
  payload?: Record<string, unknown>;
  field?: string;
  value?: unknown;
  cascade?: boolean;
}

export interface BatchCommitResult {
  createdCount: number;
  updatedCount: number;
  deletedCount: number;
  cellErrors: Record<string, string>;
}

export interface LiveSemesterStanding {
  semester: number;
  regularSgpa: number;
  effectiveSgpa: number;
  cgpa: number;
  totalRegistered: number;
  totalPassed: number;
  activeBacklogs: number;
}

export interface LiveStudentStanding {
  cgpa: number;
  totalBacklogs: number;
  totalCourses: number;
  semesters: LiveSemesterStanding[];
}

export function mapBranchToken(token: string | undefined | null): BranchCode | null {
  const clean = String(token || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return null;
  if (clean === 'AD' || clean === 'AIDS' || clean === 'AIANDDS') return 'AD';
  if (clean === 'CE' || clean === 'CIVIL') return 'CE';
  if (clean === 'CS' || clean === 'CSE' || clean === 'CSEA' || clean === 'CSEB') return 'CS';
  if (clean === 'CY' || clean === 'CC' || clean === 'CYBER' || clean === 'CSCY') return 'CY';
  if (clean === 'MC' || clean === 'MCTR' || clean === 'MECHATRONICS' || clean === 'MT') return 'MC';
  if (clean === 'ME' || clean === 'MECH' || clean === 'MECHANICAL') return 'ME';
  return null;
}

export function detectBranchFromRegNo(regNo: string | undefined | null): BranchCode | null {
  const clean = String(regNo || '').trim().toUpperCase().replace(/\s+/g, '');
  const match = /^L?NIE\d{2}(AD|CE|CS|CY|CC|MC|ME)\d{1,4}$/.exec(clean);
  if (!match) return null;
  return mapBranchToken(match[1]);
}

export function normalizeStoredBranchCode(
  rawBranch: string | undefined | null,
  regNo?: string | null
): StudentBranchCode {
  const fromReg = detectBranchFromRegNo(regNo);
  const rawUpper = String(rawBranch || '').trim().toUpperCase();
  const mappedRaw = mapBranchToken(rawUpper);
  if (mappedRaw === 'CY' || rawUpper === 'CC') return 'CY';
  if (fromReg === 'CY' && (!rawUpper || rawUpper === 'UNASSIGNED' || rawUpper === 'CC' || rawUpper === 'CY')) {
    return 'CY';
  }
  if (!rawUpper || rawUpper === 'UNASSIGNED') {
    return fromReg || 'UNASSIGNED';
  }
  return mappedRaw || (rawUpper as StudentBranchCode);
}

export function detectBatchFromRegNo(regNo: string | undefined | null): string | null {
  const clean = String(regNo || '').trim().toUpperCase().replace(/\s+/g, '');
  const match = /^L?NIE(\d{2})[A-Z]{2,3}\d{1,4}$/.exec(clean);
  if (!match) return null;
  const yy = parseInt(match[1], 10);
  if (Number.isNaN(yy) || yy < 10 || yy > 40) return null;
  return `20${yy}-20${yy + 4}`;
}

export function normalizeFullBatchName(batchName: string | undefined | null): string {
  const trimmed = String(batchName || '').trim();
  if (!trimmed || /^unassigned$/i.test(trimmed)) return 'Unassigned';
  const match = trimmed.match(/(20\d{2})\s*[-–\/]\s*(?:(20\d{2})|(\d{2}))\b/);
  if (match) {
    const y1 = match[1];
    const y2 = match[2] ? match[2] : `${y1.slice(0, 2)}${match[3]}`;
    return `${y1}-${y2}`;
  }
  return trimmed;
}

export interface ParsedIdentifierMeta {
  branchCode: BranchCode | null;
  yearShort: string | null;
  batchName: string | null;
  seqNum: number | null;
  isLateral: boolean;
  directRegNo?: string;
}

export function parseRegisterNumberMeta(regNo: string | undefined | null): ParsedIdentifierMeta | null {
  const clean = String(regNo || '').trim().toUpperCase().replace(/\s+/g, '');
  const m = /^(L)?NIE(\d{2})([A-Z]{2,3})(\d{1,4})$/.exec(clean);
  if (!m) return null;
  const yy = parseInt(m[2], 10);
  return {
    branchCode: mapBranchToken(m[3]),
    yearShort: m[2],
    batchName: Number.isNaN(yy) ? null : `20${yy}-20${yy + 4}`,
    seqNum: parseInt(m[4], 10),
    isLateral: Boolean(m[1]),
    directRegNo: clean,
  };
}

export function parseAdmissionNumberMeta(admNo: string | undefined | null): ParsedIdentifierMeta | null {
  const raw = String(admNo || '').trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();

  // Format: Nir/22/015/CSE or NIR/22/015/MCTR
  const slashMatch1 = upper.match(/^(?:[A-Z]+)[\/\-](\d{2})[\/\-](\d{1,4})[\/\-]([A-Z]{2,6})$/);
  if (slashMatch1) {
    const yy = parseInt(slashMatch1[1], 10);
    return {
      branchCode: mapBranchToken(slashMatch1[3]),
      yearShort: slashMatch1[1],
      batchName: !Number.isNaN(yy) && yy >= 10 && yy <= 40 ? `20${yy}-20${yy + 4}` : null,
      seqNum: parseInt(slashMatch1[2], 10),
      isLateral: false,
    };
  }

  // Format: Nir/22/CSE/015
  const slashMatch2 = upper.match(/^(?:[A-Z]+)[\/\-](\d{2})[\/\-]([A-Z]{2,6})[\/\-](\d{1,4})$/);
  if (slashMatch2) {
    const yy = parseInt(slashMatch2[1], 10);
    return {
      branchCode: mapBranchToken(slashMatch2[2]),
      yearShort: slashMatch2[1],
      batchName: !Number.isNaN(yy) && yy >= 10 && yy <= 40 ? `20${yy}-20${yy + 4}` : null,
      seqNum: parseInt(slashMatch2[3], 10),
      isLateral: false,
    };
  }

  const compact = upper.replace(/[\s\-_\/]+/g, '');

  // Format: LNIE22CE001 or NIE22MC005
  const nieMatch = /^(L)?NIE(\d{2})([A-Z]{2,6})(\d{1,4})$/.exec(compact);
  if (nieMatch) {
    const yy = parseInt(nieMatch[2], 10);
    const branchCode = mapBranchToken(nieMatch[3]);
    return {
      branchCode,
      yearShort: nieMatch[2],
      batchName: !Number.isNaN(yy) && yy >= 10 && yy <= 40 ? `20${yy}-20${yy + 4}` : null,
      seqNum: parseInt(nieMatch[4], 10),
      isLateral: Boolean(nieMatch[1]),
      directRegNo: branchCode ? `${nieMatch[1] || ''}NIE${nieMatch[2]}${branchCode}${nieMatch[4].padStart(3, '0')}` : undefined,
    };
  }

  // Format: 22MCTR005, 22LMCTR 001, 22LCE002, 22LCSE001, 22CS015
  const shortRoll = /^(\d{2})(L)?([A-Z]{2,6})(\d{1,4})$/.exec(compact);
  if (shortRoll) {
    const yy = parseInt(shortRoll[1], 10);
    const branchCode = mapBranchToken(shortRoll[3]);
    if (branchCode) {
      return {
        branchCode,
        yearShort: shortRoll[1],
        batchName: !Number.isNaN(yy) && yy >= 10 && yy <= 40 ? `20${yy}-20${yy + 4}` : null,
        seqNum: parseInt(shortRoll[4], 10),
        isLateral: Boolean(shortRoll[2]),
      };
    }
  }

  return null;
}

export function cleanCorruptedFacultyName(rawName: string | undefined | null): string {
  let s = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';

  // 1. Strip everything up to and including "QP Setter" (handles Course Book column concatenation)
  const qpMatch = s.match(/^.*\bQP\s*Setter\b[\s:\-\|]*/i);
  if (qpMatch) {
    s = s.slice(qpMatch[0].length).trim();
  } else {
    // Strip leading Course Book headers before the faculty name
    if (/\bName\s+of\s+Faculty\b/i.test(s)) {
      s = s.replace(/^.*\bName\s+of\s+Faculty\b[\s:\-\|]*/i, '').trim();
    } else if (/^.*\b(?:Course\s*Name|Course\s*Code)\b.*\bMain\s*Faculty\b/i.test(s) || /^\s*\bMain\s*Faculty\b/i.test(s)) {
      s = s.replace(/^.*\bMain\s*Faculty\b[\s:\-\|]*/i, '').trim();
    } else if (/^\s*\b(?:Course\s*Name|Course\s*Code|Name\s+and\s+Year\s+of\s+Batch|Contact\s*Number|Email)\b/i.test(s)) {
      s = s
        .replace(/^\s*(?:\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty)\b[\s:\-\|]*)+/i, '')
        .trim();
    }
  }

  // 2. Strip any trailing Course Book headers, Yes/No flags, phone numbers, email addresses, or KTU IDs
  s = s
    .replace(/^(?:Yes|No)\s+/i, '')
    .replace(
      /\s+\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty|QP\s*Setter|Page\s*No|Slot)\b.*$/i,
      ''
    )
    .replace(/\s*\(KTU-F[0-9]+\).*$/i, '')
    .replace(/\s+[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+.*$/i, '')
    .replace(/\s+\b\d{10}\b.*$/i, '')
    .replace(/\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty|QP\s*Setter)\b/gi, ' ')
    .replace(/^[\s:\-\|]+|[\s:\-\|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}

export function isCorruptedTeacherName(name: string | undefined | null): boolean {
  const raw = String(name || '').replace(/\s+/g, ' ').trim();
  if (!raw) return false;
  if (
    /\b(?:QP\s*Setter|Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty)\b/i.test(
      raw
    )
  ) {
    return true;
  }
  if (/\(KTU-F[0-9]+\)/i.test(raw)) return true;
  if (/[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+/.test(raw)) return true;
  if (/\b\d{10}\b/.test(raw)) return true;
  const cleaned = cleanCorruptedFacultyName(raw);
  return Boolean(cleaned && cleaned !== raw);
}

export function cleanCourseNameNoise(rawName: string | undefined | null, fallbackCode: string): string {
  let s = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!s) return fallbackCode;
  s = s
    .replace(/\s*\b(?:Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty|QP\s*Setter|Page\s*No|Slot\s+[A-Z0-9]+)\b.*$/i, '')
    .replace(/^Course\s*Name\s*[:\-]?\s*/i, '')
    .replace(/^[\s:\-\|]+|[\s:\-\|]+$/g, '')
    .trim();
  return s || fallbackCode;
}

export { KTU_STANDARD_SUBJECT_NAMES };

export function normalizePersonName(name: string | undefined | null): string {
  const cleaned = String(name || '')
    .toLowerCase()
    .replace(/\./g, ' ')
    .replace(/,/g, ' ')
    .replace(/\b(mr|mrs|ms|miss|dr|prof|professor|shri|smt|sri|kumari)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) dp[j] = prev;
      else dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[n];
}

function checkPrefixNameMatch(normA: string, normB: string): { matched: boolean; score: number } {
  if (!normA || !normB || normA === normB) return { matched: false, score: 0 };
  const tA = normA.split(' ').filter(Boolean);
  const tB = normB.split(' ').filter(Boolean);
  if (tA.length === 0 || tB.length === 0) return { matched: false, score: 0 };

  const shorter = tA.length <= tB.length ? tA : tB;
  const longer = tA.length <= tB.length ? tB : tA;

  if (shorter.length < longer.length) {
    const allPrefixTokensMatch = shorter.every((tok, idx) => tok === longer[idx]);
    if (allPrefixTokensMatch && (shorter[0].length >= 4 || shorter.length >= 2)) {
      const restAreInitials = longer.slice(shorter.length).every((tok) => tok.length <= 2);
      return { matched: true, score: restAreInitials ? 0.92 : 0.85 };
    }
  }

  // Handle single first-name token matching compact leading substring before initials
  const compactA = tA.join('');
  const compactB = tB.join('');
  const minCompact = compactA.length <= compactB.length ? compactA : compactB;
  const maxCompact = compactA.length <= compactB.length ? compactB : compactA;
  if (minCompact.length >= 5 && maxCompact.startsWith(minCompact) && maxCompact.length - minCompact.length <= 4) {
    return { matched: true, score: 0.90 };
  }

  return { matched: false, score: 0 };
}

export function computeNameSimilarity(rawA: string, rawB: string): number {
  const a = normalizePersonName(rawA);
  const b = normalizePersonName(rawB);
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  const compactA = a.replace(/\s+/g, '');
  const compactB = b.replace(/\s+/g, '');
  if (compactA === compactB) return 0.98;

  const prefixCheck = checkPrefixNameMatch(a, b);

  const tokensA = a.split(' ').filter(Boolean);
  const tokensB = b.split(' ').filter(Boolean);

  // Compare core name words (length >= 3) by Levenshtein to handle minor spelling variations like ABINAV vs ABHINAV
  const wordsA = tokensA.filter((t) => t.length >= 3);
  const wordsB = tokensB.filter((t) => t.length >= 3);
  let coreFuzzyScore = 0;
  if (wordsA.length > 0 && wordsB.length > 0) {
    const minWords = wordsA.length <= wordsB.length ? wordsA : wordsB;
    const maxWords = wordsA.length <= wordsB.length ? wordsB : wordsA;
    let sumBest = 0;
    minWords.forEach((w1) => {
      let best = 0;
      maxWords.forEach((w2) => {
        const ml = Math.max(w1.length, w2.length);
        const sim = ml > 0 ? 1 - levenshteinDistance(w1, w2) / ml : 0;
        if (sim > best) best = sim;
      });
      sumBest += best;
    });
    const avgBest = sumBest / minWords.length;
    // Penalize if longer side has extra full multi-char surname tokens (avoid false positives like ABHINAV B MENON vs ABINAV M)
    const unmatchedLongWords = maxWords.length - minWords.length;
    const penalty = unmatchedLongWords * 0.22;

    const initA = tokensA.filter((t) => t.length <= 2);
    const initB = tokensB.filter((t) => t.length <= 2);
    const initBonus =
      initA.length > 0 && initB.length > 0 && initA.some((x) => initB.includes(x)) ? 0.04 : 0;

    coreFuzzyScore = Math.max(0, Math.min(0.95, avgBest - penalty + initBonus));
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  setA.forEach((t) => {
    if (setB.has(t)) overlap++;
  });
  const unionSize = new Set([...tokensA, ...tokensB]).size;
  const jaccard = unionSize > 0 ? overlap / unionSize : 0;

  const maxLen = Math.max(compactA.length, compactB.length);
  const levSim = maxLen > 0 ? 1 - levenshteinDistance(compactA, compactB) / maxLen : 0;

  const longestA = tokensA.reduce((x, y) => (y.length > x.length ? y : x), '');
  const longestB = tokensB.reduce((x, y) => (y.length > x.length ? y : x), '');
  const primaryMatch = longestA.length >= 3 && longestA === longestB ? 0.2 : 0;

  const baseScore = Math.min(
    0.97,
    Math.max(jaccard * 0.65 + levSim * 0.35, levSim) + primaryMatch * 0.5
  );

  return Number(Math.max(prefixCheck.score, coreFuzzyScore, baseScore).toFixed(3));
}

export interface StudentMatchEvaluation {
  matched: boolean;
  score: number;
  confidencePct: number;
  matchType: 'exact_name' | 'number_and_name' | 'prefix_name' | 'fuzzy_name' | 'number_only' | 'branch_only';
  reason: string;
  warning?: string;
}

export function evaluateExcelToPdfStudentMatch(
  excelStudent: { name: string; admissionNumber?: string; branchCode: StudentBranchCode; batchName: string },
  pdfCandidate: { registerNumber: string; name: string; branchCode: StudentBranchCode; batchName: string }
): StudentMatchEvaluation {
  const regUpper = String(pdfCandidate.registerNumber || '').trim().toUpperCase();
  const regMeta = parseRegisterNumberMeta(regUpper);
  const admMeta = parseAdmissionNumberMeta(excelStudent.admissionNumber);

  const excelBranch =
    excelStudent.branchCode !== 'UNASSIGNED'
      ? excelStudent.branchCode
      : admMeta?.branchCode || 'UNASSIGNED';
  const pdfBranch =
    pdfCandidate.branchCode !== 'UNASSIGNED'
      ? pdfCandidate.branchCode
      : regMeta?.branchCode || 'UNASSIGNED';

  if (excelBranch !== 'UNASSIGNED' && pdfBranch !== 'UNASSIGNED' && excelBranch !== pdfBranch) {
    return { matched: false, score: 0, confidencePct: 0, matchType: 'branch_only', reason: 'Branch mismatch' };
  }

  const excelBatchNorm = normalizeFullBatchName(excelStudent.batchName);
  const pdfBatchNorm = normalizeFullBatchName(pdfCandidate.batchName);
  const batchCompatible =
    excelBatchNorm === 'Unassigned' ||
    pdfBatchNorm === 'Unassigned' ||
    excelBatchNorm === pdfBatchNorm;

  const admYy = admMeta?.yearShort ? parseInt(admMeta.yearShort, 10) : NaN;
  const regYy = regMeta?.yearShort ? parseInt(regMeta.yearShort, 10) : NaN;
  const lateralYearMatch =
    Boolean(admMeta?.isLateral && regMeta?.isLateral) &&
    !Number.isNaN(admYy) &&
    !Number.isNaN(regYy) &&
    (admYy === regYy || admYy === regYy + 1);

  const seqMatch = Boolean(
    admMeta?.branchCode &&
      regMeta?.branchCode &&
      admMeta.branchCode === regMeta.branchCode &&
      admMeta.seqNum !== null &&
      regMeta.seqNum !== null &&
      admMeta.seqNum === regMeta.seqNum &&
      (!admMeta.yearShort || !regMeta.yearShort || admMeta.yearShort === regMeta.yearShort || lateralYearMatch) &&
      // Guard against regular #002 colliding with lateral entry #002 unless lateral flag aligns
      admMeta.isLateral === regMeta.isLateral
  );

  const hasRealPdfName = Boolean(pdfCandidate.name) && !isPlaceholderStudentName(pdfCandidate.name);
  const normExcel = normalizePersonName(excelStudent.name);
  const normPdf = hasRealPdfName ? normalizePersonName(pdfCandidate.name) : '';

  const exactName = Boolean(hasRealPdfName && normExcel && normExcel === normPdf);
  const prefixCheck = hasRealPdfName ? checkPrefixNameMatch(normExcel, normPdf) : { matched: false, score: 0 };
  const nameSim = hasRealPdfName ? computeNameSimilarity(excelStudent.name, pdfCandidate.name) : 0;

  // Prioritize 1st by branch + trailing admission sequence number (seqMatch), 2nd by name
  if (exactName && seqMatch) {
    return {
      matched: true,
      score: 0.99,
      confidencePct: 99,
      matchType: 'number_and_name',
      reason: `Exact name + Adm sequence #${String(admMeta!.seqNum).padStart(3, '0')} (${pdfBranch})`,
    };
  }

  if (seqMatch && (prefixCheck.matched || nameSim >= 0.72)) {
    const pct = Math.min(98, Math.max(92, Math.round(nameSim * 100)));
    return {
      matched: true,
      score: pct / 100,
      confidencePct: pct,
      matchType: 'number_and_name',
      reason: `Branch + Sequence #${String(admMeta!.seqNum).padStart(3, '0')} & ${prefixCheck.matched ? 'shortened prefix' : 'fuzzy'} name (${Math.round(nameSim * 100)}%)`,
      warning: `PDF name "${pdfCandidate.name}" vs Excel "${excelStudent.name}"`,
    };
  }

  if (seqMatch) {
    const score = hasRealPdfName ? 0.91 : 0.93;
    const confidencePct = Math.round(score * 100);
    return {
      matched: true,
      score,
      confidencePct,
      matchType: 'number_only',
      reason: `Matched 1st by ${pdfBranch} sequence #${String(admMeta!.seqNum).padStart(3, '0')} (${excelStudent.admissionNumber} → ${regUpper})`,
      warning: hasRealPdfName
        ? `Sequence number match (PDF name "${pdfCandidate.name}" → Excel "${excelStudent.name}" wins on merge)`
        : `PDF has waiting placeholder name — Excel name "${excelStudent.name}" will apply`,
    };
  }

  if (exactName) {
    const score = batchCompatible ? 0.89 : 0.85;
    return {
      matched: true,
      score,
      confidencePct: Math.round(score * 100),
      matchType: 'exact_name',
      reason: `Exact normalized name in ${pdfBranch}`,
    };
  }

  if (prefixCheck.matched && batchCompatible) {
    const score = Math.min(0.84, Number(prefixCheck.score.toFixed(3)));
    const pct = Math.round(score * 100);
    return {
      matched: true,
      score,
      confidencePct: pct,
      matchType: 'prefix_name',
      reason: `Shortened prefix name match (${pct}%) in ${pdfBranch}`,
      warning: `PDF shortened name "${pdfCandidate.name}" -> will restore Excel name "${excelStudent.name}"`,
    };
  }

  if (nameSim >= 0.8 && batchCompatible) {
    const score = Math.min(0.83, Number(nameSim.toFixed(3)));
    const pct = Math.round(score * 100);
    return {
      matched: true,
      score,
      confidencePct: pct,
      matchType: 'fuzzy_name',
      reason: `Fuzzy name similarity (${pct}%) in ${pdfBranch}`,
      warning: `PDF name "${pdfCandidate.name}" differs slightly — please confirm`,
    };
  }

  return {
    matched: false,
    score: nameSim,
    confidencePct: Math.round(nameSim * 100),
    matchType: 'branch_only',
    reason: 'No clear match',
  };
}

export function isPlaceholderStudentName(name: string | undefined | null): boolean {
  const trimmed = String(name || '').trim();
  if (!trimmed) return false;
  return (
    /^Student\s*(?:\(|L?NIE\d)/i.test(trimmed) ||
    /^L?NIE\d{2}[A-Z]{2,3}\d{1,4}$/i.test(trimmed.replace(/\s+/g, ''))
  );
}

export function formatReportStudentName(student: { name?: string | null; registerNumber: string }): string {
  const clean = String(student.name || '').trim();
  if (!clean || isPlaceholderStudentName(clean)) {
    return student.registerNumber;
  }
  return clean;
}

export function getAffectedTemplatesForTable(table: AdminTableName, fields?: string[]): number[] {
  if (table === 'students') return [2, 3, 4, 5];
  if (table === 'teachers') return [1, 5];
  if (table === 'allocations') return [1, 5];
  if (table === 'result_attempts' || table === 'semester_summaries') return [1, 2, 3, 4, 5];
  if (table === 'subjects') {
    if (fields && fields.length > 0 && fields.every((f) => f === 'facultyId')) {
      return [1, 5];
    }
    return [1, 2, 3, 4, 5];
  }
  return [1, 2, 3, 4, 5];
}

const REG_NO_REGEX = /^L?[A-Z]{2,4}\d{2}[A-Z]{2,3}\d{1,4}$/;
const PENDING_REG_REGEX = /^PENDING-\S/i;
const COURSE_CODE_REGEX = /^[A-Z]{3}[0-9]{3}$/;
const TEACHER_MIGRATION_DONE_KEY = 'KTU_TEACHER_NAME_MIGRATION_V1_DONE';
const CYBER_MIGRATION_DONE_KEY = 'KTU_CYBER_CC_TO_CY_MIGRATION_V1_DONE';
const XLSX_ACTIVE_MIGRATION_DONE_KEY = 'KTU_XLSX_2020_2026_ACTIVE_MIGRATION_V1_DONE';
const DATA_AUDIT_MIGRATION_DONE_KEY = 'KTU_DATA_AUDIT_MIGRATION_V5_DONE';

class ResultDatabaseService {
  private students: Student[] = [];
  private subjects: Subject[] = [];
  private teachers: Teacher[] = [];
  private allocations: TeacherAllocation[] = [];
  private attempts: ResultAttempt[] = [];
  private auditLogs: AuditLog[] = [];
  private uploadedFiles: UploadedFile[] = [];
  private batches: Batch[] = [];
  private branches: Branch[] = [];
  private semesterSummaries: StudentSemesterSummary[] = [];
  private effectiveCourses: StudentEffectiveCourse[] = [];
  private users: ManagedUser[] = [];
  private currentBatches: string[] = [...DEFAULT_CURRENT_BATCHES];
  private pdfReviewQueue: PdfReviewItem[] = [];
  private undoStack: DbSnapshot[] = [];
  private redoStack: DbSnapshot[] = [];
  private teacherMigrationNotice: TeacherMigrationNotice | null = null;
  private cyberMigrationNotice: CyberMigrationNotice | null = null;
  private xlsxStatusMigrationNotice: XlsxStatusMigrationNotice | null = null;
  private dataAuditMigrationNotice: DataAuditMigrationNotice | null = null;
  private lastSaveError: string | null = null;
  private lastPreMigrationBackup: { key: string; json: string } | null = null;
  private listeners: (() => void)[] = [];
  private serverPersistHandler: ((json: string) => void) | null = null;
  private serverBackupHandler: ((prefix: string, json: string) => string) | null = null;
  private isServerRuntime = false;
  private lastKnownServerRevision = 0;
  private isHydratedFromBackend = false;
  private hydratePromise: Promise<void> | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private syncListenersAttached = false;
  private pauseBackendSync = false;
  private pendingServerBackupFilename: string | null = null;

  constructor() {
    this.resetMemoryCollectionsToEmpty();
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      void this.hydrateFromBackend();
      this.startBackendSyncPolling();
    }
  }

  private resetMemoryCollectionsToEmpty() {
    this.students = [];
    this.subjects = [];
    this.teachers = [];
    this.allocations = [];
    this.attempts = [];
    this.auditLogs = [];
    this.uploadedFiles = [];
    this.batches = this.cloneData(INITIAL_BATCHES);
    this.branches = this.cloneData(BRANCHES_LIST);
    this.users = this.cloneData(INITIAL_USERS);
    this.semesterSummaries = [];
    this.effectiveCourses = [];
    this.currentBatches = [...DEFAULT_CURRENT_BATCHES];
    this.pdfReviewQueue = [];
    this.undoStack = [];
    this.redoStack = [];
  }

  public configureServerPersistence(options: {
    initialJson?: string | null;
    onPersist: (json: string) => void;
    onServerBackup?: (prefix: string, json: string) => string;
  }) {
    this.isServerRuntime = true;
    this.serverPersistHandler = options.onPersist;
    this.serverBackupHandler = options.onServerBackup || null;
    this.lastSaveError = null;

    if (options.initialJson) {
      try {
        const parsed = JSON.parse(options.initialJson);
        if (parsed && typeof parsed === 'object') {
          this.applyParsedDbPayload(parsed as Record<string, unknown>);
          this.runServerStartupMigrationsIfNeeded();
        }
      } catch (e) {
        console.error('Error parsing server database JSON, starting empty:', e);
        this.resetMemoryCollectionsToEmpty();
      }
    } else {
      this.resetMemoryCollectionsToEmpty();
    }
    this.isHydratedFromBackend = true;
  }

  public runServerStartupMigrationsIfNeeded() {
    const hasAnyData =
      this.students.length > 0 ||
      this.subjects.length > 0 ||
      this.teachers.length > 0 ||
      this.allocations.length > 0 ||
      this.attempts.length > 0 ||
      this.pdfReviewQueue.length > 0;
    if (!hasAnyData) return;

    if (this.hasCyberMigrationIssues()) {
      this.runAutomaticCyberMigrationIfNeeded('load');
    }
    if (this.hasDataAuditMigrationIssues()) {
      this.runAutomaticDataAuditMigrationIfNeeded('load');
    }
  }

  public getSerializedSnapshot(): string {
    return this.serializeCurrentState();
  }

  public getParsedSnapshotObject(): Record<string, unknown> {
    return {
      students: this.students,
      subjects: this.subjects,
      teachers: this.teachers,
      allocations: this.allocations,
      attempts: this.attempts,
      auditLogs: this.auditLogs,
      uploadedFiles: this.uploadedFiles,
      batches: this.batches,
      branches: this.branches,
      semesterSummaries: this.semesterSummaries,
      effectiveCourses: this.effectiveCourses,
      users: this.users,
      currentBatches: this.currentBatches,
      pdfReviewQueue: this.pdfReviewQueue,
    };
  }

  public getLastKnownServerRevision(): number {
    return this.lastKnownServerRevision;
  }

  public isBackendHydrated(): boolean {
    return this.isHydratedFromBackend;
  }

  public applyServerSnapshot(parsed: Record<string, unknown>, revision?: number) {
    this.applyParsedDbPayload(parsed);
    if (typeof revision === 'number' && revision >= 0) {
      this.lastKnownServerRevision = revision;
    }
    this.isHydratedFromBackend = true;
    this.lastSaveError = null;
    this.notify();
  }

  private async readLegacyLocalBrowserJson(): Promise<string | null> {
    try {
      if (typeof localStorage !== 'undefined') {
        const lsSaved = localStorage.getItem(DB_STORAGE_KEY);
        if (lsSaved && localStorage.getItem(STORAGE_MODE_KEY) !== 'indexedDB') {
          const parsed = JSON.parse(lsSaved);
          if (
            parsed &&
            typeof parsed === 'object' &&
            ((Array.isArray(parsed.students) && parsed.students.length > 0) ||
              (Array.isArray(parsed.attempts) && parsed.attempts.length > 0) ||
              (Array.isArray(parsed.teachers) && parsed.teachers.length > 0) ||
              (Array.isArray(parsed.uploadedFiles) && parsed.uploadedFiles.length > 0))
          ) {
            return lsSaved;
          }
        }
      }
      const idbData = await readFromIndexedDB();
      if (idbData) {
        const parsed = JSON.parse(idbData);
        if (
          parsed &&
          typeof parsed === 'object' &&
          ((Array.isArray(parsed.students) && parsed.students.length > 0) ||
            (Array.isArray(parsed.attempts) && parsed.attempts.length > 0) ||
            (Array.isArray(parsed.teachers) && parsed.teachers.length > 0) ||
            (Array.isArray(parsed.uploadedFiles) && parsed.uploadedFiles.length > 0))
        ) {
          return idbData;
        }
      }
    } catch {
      // ignore invalid legacy browser cache
    }
    return null;
  }

  public async hydrateFromBackend(): Promise<void> {
    if (this.isServerRuntime || typeof window === 'undefined' || typeof fetch !== 'function') {
      return;
    }
    if (this.hydratePromise) {
      return this.hydratePromise;
    }

    this.hydratePromise = (async () => {
      try {
        const res = await fetchDatabaseFromBackend();
        if (!res.ok) {
          this.lastSaveError = res.error || 'Unable to connect to backend server.';
          this.notify();
          return;
        }

        const serverHasData = Boolean(
          res.existsOnDisk ||
            res.revision > 0 ||
            (res.payload &&
              ((Array.isArray(res.payload.students) && res.payload.students.length > 0) ||
                (Array.isArray(res.payload.teachers) && res.payload.teachers.length > 0) ||
                (Array.isArray(res.payload.attempts) && res.payload.attempts.length > 0) ||
                (Array.isArray(res.payload.uploadedFiles) && res.payload.uploadedFiles.length > 0)))
        );

        if (serverHasData && res.payload) {
          this.applyServerSnapshot(res.payload, res.revision);
          clearLegacyBrowserDatabaseStorage();
          return;
        }

        // Server is fresh/empty: one-time migrate pre-existing browser data if present
        const legacyJson = await this.readLegacyLocalBrowserJson();
        if (legacyJson) {
          const boot = await bootstrapBackendIfEmpty(legacyJson);
          if (boot.ok && boot.payload) {
            this.applyServerSnapshot(boot.payload, boot.revision);
            clearLegacyBrowserDatabaseStorage();
            return;
          }
        }

        if (res.payload) {
          this.applyServerSnapshot(res.payload, res.revision);
        } else {
          this.isHydratedFromBackend = true;
          this.lastSaveError = null;
          this.notify();
        }
      } finally {
        this.hydratePromise = null;
      }
    })();

    return this.hydratePromise;
  }

  public setPauseBackendSync(paused: boolean) {
    this.pauseBackendSync = paused;
  }

  public async refreshFromBackendIfChanged(): Promise<boolean> {
    if (this.isServerRuntime || typeof window === 'undefined' || typeof fetch !== 'function') {
      return false;
    }
    if (this.pauseBackendSync || isBackendSaveInFlight()) return false;
    const ver = await fetchDatabaseVersionFromBackend();
    if (!ver) return false;
    if (ver.revision > this.lastKnownServerRevision) {
      const res = await fetchDatabaseFromBackend();
      if (res.ok && res.payload && !this.pauseBackendSync && !isBackendSaveInFlight()) {
        this.applyServerSnapshot(res.payload, res.revision);
        return true;
      }
    }
    return false;
  }

  public startBackendSyncPolling() {
    if (this.isServerRuntime || typeof window === 'undefined' || typeof fetch !== 'function') {
      return;
    }
    if (!this.syncTimer) {
      this.syncTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        void this.refreshFromBackendIfChanged();
      }, 5000);
    }
    if (!this.syncListenersAttached) {
      this.syncListenersAttached = true;
      window.addEventListener('focus', () => {
        void this.refreshFromBackendIfChanged();
      });
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void this.refreshFromBackendIfChanged();
          }
        });
      }
    }
  }

  public async commitStudentListImportToBackend(data: {
    fileName: string;
    fileHash: string;
    fileSize: number;
    operations: Array<{
      type: 'create' | 'update';
      targetStudentId?: string;
      admissionNumber?: string;
      name: string;
      registerNumber?: string;
      branchCode: Student['branchCode'];
      batchName: string;
    }>;
    adminUser: { id: string; name: string };
  }): Promise<{ created: number; updated: number }> {
    if (!this.isServerRuntime && typeof window !== 'undefined' && typeof fetch === 'function') {
      await flushPendingBackendSaves();
      const response = await fetch('/api/ingest/student-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        committed?: { created: number; updated: number };
        revision?: number;
        snapshot?: Record<string, unknown>;
      };
      if (!response.ok || !body.ok || !body.committed) {
        throw new Error(body.error || `Backend student list import failed (HTTP ${response.status})`);
      }
      if (body.snapshot) {
        this.applyServerSnapshot(body.snapshot, body.revision);
      }
      return body.committed;
    }
    return this.commitStudentListImport(data);
  }

  public async restoreFromBackupJsonViaBackend(
    jsonText: string,
    adminUser: { id: string; name: string; role?: UserRole }
  ): Promise<CrudResult<{ students: number; teachers: number; attempts: number }>> {
    if (!this.isServerRuntime && typeof window !== 'undefined' && typeof fetch === 'function') {
      await flushPendingBackendSaves();
      const response = await fetch('/api/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonText, adminUser }),
      });
      const body = (await response.json().catch(() => ({}))) as CrudResult<{
        students: number;
        teachers: number;
        attempts: number;
      }> & {
        revision?: number;
        snapshot?: Record<string, unknown>;
      };
      if (!response.ok) {
        return { ok: false, error: body.error || `Backend restore failed (HTTP ${response.status})` };
      }
      if (body.ok && body.snapshot) {
        this.applyServerSnapshot(body.snapshot, body.revision);
      }
      return { ok: body.ok, error: body.error, data: body.data };
    }
    return this.restoreFromBackupJson(jsonText, adminUser);
  }

  public async saveServerBackup(
    prefix = 'ktu_pre_cleanup'
  ): Promise<{ ok: boolean; filename?: string; error?: string }> {
    if (this.serverBackupHandler) {
      const filename = this.serverBackupHandler(prefix, this.exportFullBackupJson());
      return { ok: true, filename };
    }
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        await flushPendingBackendSaves();
        const res = await fetch('/api/backup/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prefix }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          filename?: string;
          error?: string;
        };
        if (!res.ok || !body.ok) {
          return { ok: false, error: body.error || `Server backup failed (HTTP ${res.status})` };
        }
        return { ok: true, filename: body.filename };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Server backup failed' };
      }
    }
    return { ok: true, filename: `${prefix}_local.json` };
  }

  public async runWithServerAutoBackup<T>(prefix: string, action: () => T): Promise<T> {
    const saved = await this.saveServerBackup(prefix);
    this.pendingServerBackupFilename = saved.ok && saved.filename ? saved.filename : null;
    try {
      return action();
    } finally {
      this.pendingServerBackupFilename = null;
    }
  }

  public async listServerBackups(): Promise<Array<{ filename: string; sizeBytes: number; createdAt: string }>> {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return [];
    try {
      const res = await fetch('/api/backups', { cache: 'no-store' });
      if (!res.ok) return [];
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        backups?: Array<{ filename: string; sizeBytes: number; createdAt: string }>;
      };
      return body.ok && Array.isArray(body.backups) ? body.backups : [];
    } catch {
      return [];
    }
  }

  public async restoreServerBackupByFilename(
    filename: string,
    adminUser: { id: string; name: string; role?: UserRole }
  ): Promise<CrudResult<{ students: number; teachers: number; attempts: number }>> {
    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      return { ok: false, error: 'Server backup restore is only available in browser mode.' };
    }
    await flushPendingBackendSaves();
    const res = await fetch('/api/backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, adminUser }),
    });
    const body = (await res.json().catch(() => ({}))) as CrudResult<{
      students: number;
      teachers: number;
      attempts: number;
    }> & {
      revision?: number;
      snapshot?: Record<string, unknown>;
    };
    if (!res.ok) {
      return { ok: false, error: body.error || `Server backup restore failed (HTTP ${res.status})` };
    }
    if (body.ok && body.snapshot) {
      this.applyServerSnapshot(body.snapshot, body.revision);
    }
    return { ok: body.ok, error: body.error, data: body.data };
  }

  public async clearAllDataViaBackend(): Promise<void> {
    clearLegacyBrowserDatabaseStorage();
    this.resetMemoryCollectionsToEmpty();
    this.lastSaveError = null;
    if (!this.isServerRuntime && typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/db', { method: 'DELETE' });
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          revision?: number;
          snapshot?: Record<string, unknown>;
        };
        if (res.ok && body.snapshot) {
          this.applyServerSnapshot(body.snapshot, body.revision);
          return;
        }
      } catch {
        // fall through to notify/saveToStorage
      }
    }
    this.saveToStorage();
  }

  private cloneData<T>(obj: T): T {
    return JSON.parse(JSON.stringify(obj));
  }

  private createSnapshot(label: string): DbSnapshot {
    return {
      label,
      students: this.cloneData(this.students),
      subjects: this.cloneData(this.subjects),
      teachers: this.cloneData(this.teachers),
      allocations: this.cloneData(this.allocations),
      attempts: this.cloneData(this.attempts),
      uploadedFiles: this.cloneData(this.uploadedFiles),
      batches: this.cloneData(this.batches),
      branches: this.cloneData(this.branches),
      semesterSummaries: this.cloneData(this.semesterSummaries),
      effectiveCourses: this.cloneData(this.effectiveCourses),
      users: this.cloneData(this.users),
      currentBatches: this.cloneData(this.currentBatches),
      pdfReviewQueue: this.cloneData(this.pdfReviewQueue),
    };
  }

  private restoreSnapshot(snap: DbSnapshot) {
    this.students = this.cloneData(snap.students);
    this.subjects = this.cloneData(snap.subjects);
    this.teachers = this.cloneData(snap.teachers);
    this.allocations = this.cloneData(snap.allocations);
    this.attempts = this.cloneData(snap.attempts);
    this.uploadedFiles = this.cloneData(snap.uploadedFiles);
    this.batches = this.cloneData(snap.batches);
    this.branches = this.cloneData(snap.branches);
    this.semesterSummaries = this.cloneData(snap.semesterSummaries);
    this.effectiveCourses = this.cloneData(snap.effectiveCourses);
    this.users = this.cloneData(snap.users);
    this.currentBatches = this.cloneData(snap.currentBatches || DEFAULT_CURRENT_BATCHES);
    this.pdfReviewQueue = this.cloneData(snap.pdfReviewQueue || []);
  }

  private pushUndoSnapshot(label: string) {
    this.undoStack.push(this.createSnapshot(label));
    if (this.undoStack.length > 25) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  private ensureRequiredBatchesAndMigrateStatuses() {
    INITIAL_BATCHES.forEach((b) => {
      if (!this.batches.some((eb) => eb.name === b.name)) {
        this.batches.push(this.cloneData(b));
      }
    });
    const excelIds = this.getExcelImportedStudentIdSet();
    this.students.forEach((s) => {
      if ((s.status as string) === 'discontinued') {
        s.status = 'inactive';
      } else if (!['active', 'graduated', 'inactive'].includes(s.status)) {
        s.status = this.inferStudentStatus(s.batchName, s, excelIds);
      }
    });
  }

  private applyParsedDbPayload(parsed: Record<string, unknown>) {
    this.students = Array.isArray(parsed.students) ? (parsed.students as Student[]) : [];
    this.subjects = Array.isArray(parsed.subjects) ? (parsed.subjects as Subject[]) : [];
    this.teachers = Array.isArray(parsed.teachers) ? (parsed.teachers as Teacher[]) : [];
    this.allocations = Array.isArray(parsed.allocations) ? (parsed.allocations as TeacherAllocation[]) : [];
    this.attempts = Array.isArray(parsed.attempts) ? (parsed.attempts as ResultAttempt[]) : [];
    this.auditLogs = Array.isArray(parsed.auditLogs) ? (parsed.auditLogs as AuditLog[]) : [];
    this.uploadedFiles = Array.isArray(parsed.uploadedFiles) ? (parsed.uploadedFiles as UploadedFile[]) : [];
    this.batches = Array.isArray(parsed.batches) && parsed.batches.length > 0
      ? (parsed.batches as Batch[])
      : this.cloneData(INITIAL_BATCHES);
    this.branches = this.cloneData(BRANCHES_LIST);
    this.users = Array.isArray(parsed.users) && parsed.users.length > 0
      ? (parsed.users as ManagedUser[])
      : this.cloneData(INITIAL_USERS);
    this.semesterSummaries = Array.isArray(parsed.semesterSummaries)
      ? (parsed.semesterSummaries as StudentSemesterSummary[])
      : [];
    this.effectiveCourses = Array.isArray(parsed.effectiveCourses)
      ? (parsed.effectiveCourses as StudentEffectiveCourse[])
      : [];
    this.currentBatches = Array.isArray(parsed.currentBatches) && parsed.currentBatches.length > 0
      ? (parsed.currentBatches as string[])
      : [...DEFAULT_CURRENT_BATCHES];
    this.pdfReviewQueue = Array.isArray(parsed.pdfReviewQueue)
      ? (parsed.pdfReviewQueue as PdfReviewItem[])
      : [];

    this.ensureRequiredBatchesAndMigrateStatuses();
    if (
      this.students.length > 0 &&
      (this.semesterSummaries.length === 0 || this.effectiveCourses.length === 0)
    ) {
      this.students.forEach((s) => this.recalculateStudentStanding(s.id, true));
    }
  }

  private serializeCurrentState(): string {
    return JSON.stringify({
      students: this.students,
      subjects: this.subjects,
      teachers: this.teachers,
      allocations: this.allocations,
      attempts: this.attempts,
      auditLogs: this.auditLogs,
      uploadedFiles: this.uploadedFiles,
      batches: this.batches,
      branches: this.branches,
      semesterSummaries: this.semesterSummaries,
      effectiveCourses: this.effectiveCourses,
      users: this.users,
      currentBatches: this.currentBatches,
      pdfReviewQueue: this.pdfReviewQueue,
    });
  }

  public getTeacherMigrationNotice(): TeacherMigrationNotice | null {
    return this.teacherMigrationNotice;
  }

  public dismissTeacherMigrationNotice() {
    this.teacherMigrationNotice = null;
    this.notify();
  }

  public getCyberMigrationNotice(): CyberMigrationNotice | null {
    return this.cyberMigrationNotice;
  }

  public dismissCyberMigrationNotice() {
    this.cyberMigrationNotice = null;
    this.notify();
  }

  public getXlsxStatusMigrationNotice(): XlsxStatusMigrationNotice | null {
    return this.xlsxStatusMigrationNotice;
  }

  public dismissXlsxStatusMigrationNotice() {
    this.xlsxStatusMigrationNotice = null;
    this.notify();
  }

  public getDataAuditMigrationNotice(): DataAuditMigrationNotice | null {
    return this.dataAuditMigrationNotice;
  }

  public dismissDataAuditMigrationNotice() {
    this.dataAuditMigrationNotice = null;
    this.notify();
  }

  private getExcelImportedStudentIdSet(): Set<string> {
    const ids = new Set<string>();
    for (const log of this.auditLogs) {
      if (log.field === 'student_list_import' && log.recordId) {
        ids.add(log.recordId);
      }
    }
    return ids;
  }

  public isExcelUploadedStudent(
    student: Pick<Student, 'id' | 'name' | 'registerNumber' | 'admissionNumber'> & { createdByFileName?: string },
    excelAuditIdSet?: Set<string>
  ): boolean {
    if (!student || isPlaceholderStudentName(student.name)) return false;
    if (PENDING_REG_REGEX.test(String(student.registerNumber || '').trim())) return true;
    if (student.createdByFileName && /\.(?:xlsx?|csv)$/i.test(student.createdByFileName)) return true;
    if (student.admissionNumber && student.admissionNumber.trim() !== '') return true;
    if (excelAuditIdSet) return excelAuditIdSet.has(student.id);
    return this.auditLogs.some((log) => log.recordId === student.id && log.field === 'student_list_import');
  }

  private isWithin2020To2026OrCurrent(batchName: string, currentSet?: Set<string>): boolean {
    const normalized = normalizeFullBatchName(batchName);
    if (!normalized || normalized === 'Unassigned') return true;
    const activeSet = currentSet || new Set(this.currentBatches.map((b) => normalizeFullBatchName(b)));
    if (activeSet.has(normalized)) return true;
    const match = /^(\d{4})-(\d{4})$/.exec(normalized);
    if (!match) return false;
    const admYr = parseInt(match[1], 10);
    const gradYr = parseInt(match[2], 10);
    return admYr >= 2020 && gradYr <= 2026;
  }

  private runAutomaticXlsxStudentStatusMigrationIfNeeded(
    trigger: 'load' | 'idb_hydrate' | 'restore'
  ) {
    if (this.students.length === 0) return;

    let migrationDone = false;
    try {
      migrationDone = localStorage.getItem(XLSX_ACTIVE_MIGRATION_DONE_KEY) === 'true';
    } catch {
      migrationDone = false;
    }

    const excelIds = this.getExcelImportedStudentIdSet();
    const currentSet = new Set(this.currentBatches.map((b) => normalizeFullBatchName(b)));

    const studentsToRestore = this.students.filter(
      (s) =>
        s.status === 'graduated' &&
        this.isExcelUploadedStudent(s, excelIds) &&
        this.isWithin2020To2026OrCurrent(s.batchName, currentSet)
    );

    if (migrationDone && studentsToRestore.length === 0) return;

    if (studentsToRestore.length === 0) {
      try {
        localStorage.setItem(XLSX_ACTIVE_MIGRATION_DONE_KEY, 'true');
      } catch {
        // ignore storage quota
      }
      return;
    }

    // 1. Save pre-migration snapshot in IndexedDB AND download .json backup before modifying statuses
    const preBackupJson = this.exportFullBackupJson();
    this.lastPreMigrationBackup = { key: 'ktu_pre_xlsx_active_backup', json: preBackupJson };
    void writeBackupToIndexedDB('ktu_pre_xlsx_active_backup', preBackupJson);
    const backupFile = this.downloadBackupFile('ktu_pre_xlsx_active_backup');

    // 2. Restore status = 'active' ONLY for .xlsx-uploaded students (keep true batchName untouched)
    const batchSet = new Set<string>();
    const sampleNames: string[] = [];
    studentsToRestore.forEach((s) => {
      s.status = 'active';
      const bNorm = normalizeFullBatchName(s.batchName);
      if (bNorm) batchSet.add(bNorm);
      if (sampleNames.length < 5 && s.name) {
        sampleNames.push(`${s.name} (${s.batchName})`);
      }
    });

    try {
      localStorage.setItem(XLSX_ACTIVE_MIGRATION_DONE_KEY, 'true');
    } catch {
      // ignore
    }

    const batches = Array.from(batchSet).sort();
    this.auditLogs.push({
      id: 'log_' + Date.now() + '_xlsx_active',
      userId: 'system_migration',
      userName: 'Automatic Excel Student Status Migration',
      action: 'UPDATE',
      tableName: 'students',
      recordId: 'xlsx_2020_2026_active_v1',
      timestamp: new Date().toISOString(),
      notes: `Auto-migration (${trigger}): Restored status to Active for ${studentsToRestore.length} Excel (.xlsx)-uploaded student(s) in ${batches.join(', ')} while keeping PDF-only passed-out students Graduated and preserving original batches [backup: ${backupFile}]`,
    });

    this.xlsxStatusMigrationNotice = {
      restoredCount: studentsToRestore.length,
      batches,
      sampleNames,
      completedAt: new Date().toISOString(),
    };

    this.saveToStorage();
  }

  private isCcOrCyberToken(val: unknown): boolean {
    const raw = String(val || '').trim().toUpperCase();
    if (!raw) return false;
    if (raw === 'CC') return true;
    return mapBranchToken(raw) === 'CY' && raw !== 'CY';
  }

  private isCyberRegNo(regNo: unknown): boolean {
    const clean = String(regNo || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!clean) return false;
    return detectBranchFromRegNo(clean) === 'CY' || /^L?NIE\d{2}(?:CC|CY)\d{1,4}$/.test(clean);
  }

  private hasCyberMigrationIssues(): boolean {
    const hasStudentIssue = this.students.some((s) => {
      const br = String(s.branchCode || '').trim().toUpperCase();
      if (this.isCcOrCyberToken(br)) return true;
      if ((!br || br === 'UNASSIGNED') && this.isCyberRegNo(s.registerNumber)) return true;
      return false;
    });
    if (hasStudentIssue) return true;

    // Duplicate CY/CC student records by registerNumber
    const cyberRegCounts = new Map<string, number>();
    for (const s of this.students) {
      const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!regUpper || PENDING_REG_REGEX.test(regUpper)) continue;
      if (String(s.branchCode || '').trim().toUpperCase() === 'CY' || this.isCyberRegNo(regUpper)) {
        cyberRegCounts.set(regUpper, (cyberRegCounts.get(regUpper) || 0) + 1);
      }
    }
    if (Array.from(cyberRegCounts.values()).some((c) => c > 1)) return true;

    if (this.subjects.some((sub) => this.isCcOrCyberToken(sub.branchCode))) return true;
    if (this.allocations.some((a) => this.isCcOrCyberToken(a.branchCode))) return true;
    if (this.teachers.some((t) => this.isCcOrCyberToken(t.departmentCode))) return true;
    if (
      this.pdfReviewQueue.some(
        (q) =>
          this.isCcOrCyberToken(q.detectedBranch) ||
          ((!q.detectedBranch || q.detectedBranch === 'UNASSIGNED') && this.isCyberRegNo(q.registerNumber)) ||
          (q.candidates || []).some((c) => this.isCcOrCyberToken(c.branchCode))
      )
    ) {
      return true;
    }
    if (
      this.uploadedFiles.some((f) => {
        const extra = f as unknown as Record<string, unknown>;
        return (
          this.isCcOrCyberToken(extra.branchCode) ||
          this.isCcOrCyberToken(extra.branch) ||
          this.isCcOrCyberToken(extra.detectedBranch)
        );
      })
    ) {
      return true;
    }
    return false;
  }

  private runAutomaticCyberMigrationIfNeeded(trigger: 'load' | 'idb_hydrate' | 'ingest' | 'restore') {
    const hasAnyData =
      this.students.length > 0 ||
      this.subjects.length > 0 ||
      this.teachers.length > 0 ||
      this.allocations.length > 0 ||
      this.pdfReviewQueue.length > 0;
    if (!hasAnyData) return;

    let migrationDone = false;
    try {
      migrationDone = localStorage.getItem(CYBER_MIGRATION_DONE_KEY) === 'true';
    } catch {
      migrationDone = false;
    }

    const hasIssues = this.hasCyberMigrationIssues();
    if (migrationDone && !hasIssues) return;

    if (!hasIssues) {
      try {
        localStorage.setItem(CYBER_MIGRATION_DONE_KEY, 'true');
      } catch {
        // ignore storage quota
      }
      return;
    }

    const countStats = () => {
      let cc = 0;
      let cy = 0;
      let unassigned = 0;
      this.students.forEach((s) => {
        const b = String(s.branchCode || '').trim().toUpperCase();
        if (b === 'CC') cc++;
        else if (b === 'CY') cy++;
        else if (!b || b === 'UNASSIGNED') unassigned++;
      });
      return { cc, cy, unassigned };
    };

    const beforeCounts = countStats();

    // 1. Save backup copy in IndexedDB AND download .json backup BEFORE modifying anything
    const preBackupJson = this.exportFullBackupJson();
    this.lastPreMigrationBackup = { key: 'ktu_pre_cyber_cc_to_cy_backup', json: preBackupJson };
    void writeBackupToIndexedDB('ktu_pre_cyber_cc_to_cy_backup', preBackupJson);
    const backupFile = this.downloadBackupFile('ktu_pre_cyber_cc_to_cy_backup');

    let movedCount = 0;
    let fixedRecordsCount = 0;
    const movedRegNosSet = new Set<string>();
    const affectedStudentIds = new Set<string>();

    // 2. Fix students (CC -> CY, or UNASSIGNED with CC/CY regNo -> CY) & re-derive branch/batch/status
    this.students.forEach((s) => {
      const curBranchUpper = String(s.branchCode || '').trim().toUpperCase();
      const cyberByReg = this.isCyberRegNo(s.registerNumber);
      const needsBranchFix =
        this.isCcOrCyberToken(curBranchUpper) ||
        ((!curBranchUpper || curBranchUpper === 'UNASSIGNED') && cyberByReg);

      if (needsBranchFix) {
        s.branchCode = 'CY';
        const derivedBatch = detectBatchFromRegNo(s.registerNumber);
        if (derivedBatch) {
          s.batchName = derivedBatch;
          if (!this.batches.some((b) => b.name === derivedBatch)) {
            const parts = derivedBatch.split('-');
            const admYr = parseInt(parts[0], 10) || 2023;
            const gradYr = parseInt(parts[1], 10) || admYr + 4;
            this.batches.push({
              id: `batch_${derivedBatch.replace(/[^a-zA-Z0-9]/g, '_')}`,
              name: derivedBatch,
              admissionYear: admYr,
              graduationYear: gradYr,
              regulationScheme: admYr >= 2024 ? '2024' : admYr >= 2019 ? '2019' : '2015',
            });
          }
        }
        if (s.status !== 'inactive') {
          s.status = this.inferStudentStatus(s.batchName, s);
        }
        if (String(s.registerNumber || '').trim().toUpperCase().startsWith('L')) {
          s.admissionType = 'lateral_entry';
        }
        movedCount++;
        fixedRecordsCount++;
        if (s.registerNumber) movedRegNosSet.add(s.registerNumber);
        affectedStudentIds.add(s.id);
      }
    });

    // 3. Merge duplicate CY/CC student records by registerNumber, preserving ALL results
    const attemptCountByStu = new Map<string, number>();
    this.attempts.forEach((a) => {
      attemptCountByStu.set(a.studentId, (attemptCountByStu.get(a.studentId) || 0) + 1);
    });

    const cyberGroups = new Map<string, Student[]>();
    this.students.forEach((s) => {
      const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!regUpper || PENDING_REG_REGEX.test(regUpper)) return;
      if (s.branchCode === 'CY' || this.isCyberRegNo(regUpper)) {
        const list = cyberGroups.get(regUpper) || [];
        list.push(s);
        cyberGroups.set(regUpper, list);
      }
    });

    const removedStudentIds = new Set<string>();
    let mergedCount = 0;

    cyberGroups.forEach((members) => {
      if (members.length <= 1) return;
      const ranked = [...members].sort((a, b) => {
        const aRealName = a.name && !isPlaceholderStudentName(a.name) ? 1 : 0;
        const bRealName = b.name && !isPlaceholderStudentName(b.name) ? 1 : 0;
        if (aRealName !== bRealName) return bRealName - aRealName;
        const aHasAdm = a.admissionNumber && a.admissionNumber.trim() ? 1 : 0;
        const bHasAdm = b.admissionNumber && b.admissionNumber.trim() ? 1 : 0;
        if (aHasAdm !== bHasAdm) return bHasAdm - aHasAdm;
        const aAtt = attemptCountByStu.get(a.id) || 0;
        const bAtt = attemptCountByStu.get(b.id) || 0;
        if (aAtt !== bAtt) return bAtt - aAtt;
        const aActive = a.status === 'active' ? 1 : 0;
        const bActive = b.status === 'active' ? 1 : 0;
        return bActive - aActive;
      });

      const keeper = ranked[0];
      keeper.branchCode = 'CY';
      const derivedBatch = detectBatchFromRegNo(keeper.registerNumber);
      if (derivedBatch) keeper.batchName = derivedBatch;
      if (keeper.status !== 'inactive') {
        keeper.status = this.inferStudentStatus(keeper.batchName, keeper);
      }

      const keeperAttemptKeys = new Set(
        this.attempts
          .filter((a) => a.studentId === keeper.id)
          .map((a) => `${a.subjectCode}|${a.semester}|${a.academicYear}|${a.examMonthYear}|${a.attemptType}|${a.grade}`)
      );

      for (let i = 1; i < ranked.length; i++) {
        const dup = ranked[i];
        if ((!keeper.name || isPlaceholderStudentName(keeper.name)) && dup.name && !isPlaceholderStudentName(dup.name)) {
          keeper.name = dup.name;
        }
        if (!keeper.admissionNumber && dup.admissionNumber) {
          keeper.admissionNumber = dup.admissionNumber;
        }
        if (!keeper.division && dup.division) {
          keeper.division = dup.division;
        }

        // Re-point every result attempt to keeper (never drop a result)
        this.attempts.forEach((a) => {
          if (a.studentId === dup.id) {
            a.studentId = keeper.id;
            a.registerNumber = keeper.registerNumber;
          }
        });

        // Deduplicate identical attempts on keeper safely
        const dedupedForKeeper: ResultAttempt[] = [];
        const seenKeys = new Set<string>();
        this.attempts.forEach((a) => {
          if (a.studentId !== keeper.id) {
            dedupedForKeeper.push(a);
            return;
          }
          const k = `${a.subjectCode}|${a.semester}|${a.academicYear}|${a.examMonthYear}|${a.attemptType}|${a.grade}`;
          if (!seenKeys.has(k) || !keeperAttemptKeys.has(k)) {
            seenKeys.add(k);
            keeperAttemptKeys.add(k);
            dedupedForKeeper.push(a);
          }
        });
        this.attempts = dedupedForKeeper;

        // Re-point any review queue references
        this.pdfReviewQueue.forEach((q) => {
          if (q.resolvedStudentId === dup.id) q.resolvedStudentId = keeper.id;
          q.candidates?.forEach((c) => {
            if (c.studentId === dup.id) c.studentId = keeper.id;
          });
        });

        // Remove duplicate only after zero attempts remain under dup.id
        if (!this.attempts.some((a) => a.studentId === dup.id)) {
          removedStudentIds.add(dup.id);
          mergedCount++;
        }
      }
      affectedStudentIds.add(keeper.id);
    });

    if (removedStudentIds.size > 0) {
      this.students = this.students.filter((s) => !removedStudentIds.has(s.id));
      this.semesterSummaries = this.semesterSummaries.filter((sum) => !removedStudentIds.has(sum.studentId));
      this.effectiveCourses = this.effectiveCourses.filter((eff) => !removedStudentIds.has(eff.studentId));
    }

    affectedStudentIds.forEach((sid) => {
      if (this.students.some((s) => s.id === sid)) {
        this.recalculateStudentStanding(sid, true);
      }
    });

    // 4. Fix subjects, allocations, teachers, review queue, and uploadedFiles metadata
    this.subjects.forEach((sub) => {
      if (this.isCcOrCyberToken(sub.branchCode)) {
        sub.branchCode = 'CY';
        fixedRecordsCount++;
      }
    });

    this.allocations.forEach((a) => {
      if (this.isCcOrCyberToken(a.branchCode)) {
        a.branchCode = 'CY';
        fixedRecordsCount++;
      }
    });

    this.teachers.forEach((t) => {
      if (this.isCcOrCyberToken(t.departmentCode)) {
        t.departmentCode = 'CY';
        fixedRecordsCount++;
      }
    });

    this.pdfReviewQueue.forEach((q) => {
      if (
        this.isCcOrCyberToken(q.detectedBranch) ||
        ((!q.detectedBranch || q.detectedBranch === 'UNASSIGNED') && this.isCyberRegNo(q.registerNumber))
      ) {
        q.detectedBranch = 'CY';
        fixedRecordsCount++;
      }
      q.candidates?.forEach((c) => {
        if (this.isCcOrCyberToken(c.branchCode)) {
          c.branchCode = 'CY';
          fixedRecordsCount++;
        }
      });
    });

    this.uploadedFiles.forEach((f) => {
      const extra = f as unknown as Record<string, unknown>;
      if (this.isCcOrCyberToken(extra.branchCode)) {
        extra.branchCode = 'CY';
        fixedRecordsCount++;
      }
      if (this.isCcOrCyberToken(extra.branch)) {
        extra.branch = 'CY';
        fixedRecordsCount++;
      }
      if (this.isCcOrCyberToken(extra.detectedBranch)) {
        extra.detectedBranch = 'CY';
        fixedRecordsCount++;
      }
    });

    const afterCounts = countStats();
    const movedRegisterNumbers = Array.from(movedRegNosSet).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );

    try {
      localStorage.setItem(CYBER_MIGRATION_DONE_KEY, 'true');
    } catch {
      // ignore
    }

    this.auditLogs.push({
      id: 'log_' + Date.now() + '_cyber_cy',
      userId: 'system_migration',
      userName: 'Automatic Cyber Security Migration',
      action: 'UPDATE',
      tableName: 'students',
      recordId: 'cyber_cc_to_cy_v1',
      timestamp: new Date().toISOString(),
      notes: `Auto-migration (${trigger}): Cyber Security CC -> CY fixed ${movedCount} student(s), ${fixedRecordsCount} total record(s), merged ${mergedCount} duplicate(s) [CC ${beforeCounts.cc}->${afterCounts.cc}, CY ${beforeCounts.cy}->${afterCounts.cy}, Unassigned ${beforeCounts.unassigned}->${afterCounts.unassigned}] [backup: ${backupFile}]`,
    });

    this.cyberMigrationNotice = {
      movedCount,
      fixedRecordsCount,
      mergedCount,
      movedRegisterNumbers,
      beforeCounts,
      afterCounts,
      completedAt: new Date().toISOString(),
    };

    this.saveToStorage();
  }

  private runAutomaticTeacherMigrationIfNeeded(trigger: 'load' | 'idb_hydrate' | 'ingest' | 'restore') {
    if (this.teachers.length === 0) return;

    let migrationDone = false;
    try {
      migrationDone = localStorage.getItem(TEACHER_MIGRATION_DONE_KEY) === 'true';
    } catch {
      migrationDone = false;
    }

    const hasCorrupted = this.teachers.some((t) => isCorruptedTeacherName(t.name));
    if (migrationDone && !hasCorrupted) return;

    // Preview if anything actually needs fixing or merging
    const hasNameFix = this.teachers.some((t) => {
      const cleaned = cleanCorruptedFacultyName(t.name);
      return Boolean(cleaned && cleaned !== t.name);
    });

    const previewNormGroups = new Map<string, number>();
    this.teachers.forEach((t) => {
      const cleaned = cleanCorruptedFacultyName(t.name) || t.name;
      const norm = normalizePersonName(cleaned);
      if (norm) previewNormGroups.set(norm, (previewNormGroups.get(norm) || 0) + 1);
    });
    const hasDuplicates = Array.from(previewNormGroups.values()).some((c) => c > 1);

    if (!hasNameFix && !hasDuplicates) {
      try {
        localStorage.setItem(TEACHER_MIGRATION_DONE_KEY, 'true');
      } catch {
        // ignore storage quota issue
      }
      return;
    }

    // 1. Save backup copy in IndexedDB AND download .json backup BEFORE modifying anything
    const preBackupJson = this.exportFullBackupJson();
    this.lastPreMigrationBackup = { key: 'ktu_pre_teacher_migration_backup', json: preBackupJson };
    void writeBackupToIndexedDB('ktu_pre_teacher_migration_backup', preBackupJson);
    const backupFile = this.downloadBackupFile('ktu_pre_teacher_migration_backup');

    // 2. Clean every teacher name while preserving KTU IDs
    let fixedCount = 0;
    const sampleSet = new Set<string>();
    this.teachers.forEach((t) => {
      const cleaned = cleanCorruptedFacultyName(t.name);
      if (cleaned && cleaned !== t.name) {
        t.name = cleaned;
        fixedCount++;
        if (sampleSet.size < 5) sampleSet.add(cleaned);
      }
    });

    // 3. Merge duplicate teachers (ignoring Mr, Ms, Mrs, Dr, Prof, dots, extra spaces)
    const allocCountByTeacher = new Map<string, number>();
    this.allocations.forEach((a) => {
      allocCountByTeacher.set(a.teacherId, (allocCountByTeacher.get(a.teacherId) || 0) + 1);
    });

    const groups = new Map<string, Teacher[]>();
    this.teachers.forEach((t) => {
      const norm = normalizePersonName(t.name);
      if (!norm) return;
      const list = groups.get(norm) || [];
      list.push(t);
      groups.set(norm, list);
    });

    const removedTeacherIds = new Set<string>();
    let mergedCount = 0;

    groups.forEach((members) => {
      if (members.length <= 1) return;
      const ranked = [...members].sort((a, b) => {
        const aRealKtu = a.ktuFacultyId && !a.ktuFacultyId.startsWith('NO-ID') ? 1 : 0;
        const bRealKtu = b.ktuFacultyId && !b.ktuFacultyId.startsWith('NO-ID') ? 1 : 0;
        if (aRealKtu !== bRealKtu) return bRealKtu - aRealKtu;
        const aAlloc = allocCountByTeacher.get(a.id) || 0;
        const bAlloc = allocCountByTeacher.get(b.id) || 0;
        if (aAlloc !== bAlloc) return bAlloc - aAlloc;
        const aMeta = (a.email ? 1 : 0) + (a.contactNumber ? 1 : 0);
        const bMeta = (b.email ? 1 : 0) + (b.contactNumber ? 1 : 0);
        return bMeta - aMeta;
      });

      const keeper = ranked[0];
      if (sampleSet.size < 5) sampleSet.add(keeper.name);

      for (let i = 1; i < ranked.length; i++) {
        const dup = ranked[i];
        if (
          (!keeper.ktuFacultyId || keeper.ktuFacultyId.startsWith('NO-ID')) &&
          dup.ktuFacultyId &&
          !dup.ktuFacultyId.startsWith('NO-ID')
        ) {
          keeper.ktuFacultyId = dup.ktuFacultyId;
        }
        if (!keeper.email && dup.email) keeper.email = dup.email;
        if (!keeper.contactNumber && dup.contactNumber) keeper.contactNumber = dup.contactNumber;
        if (
          (!keeper.departmentCode || keeper.departmentCode === 'UNASSIGNED') &&
          dup.departmentCode &&
          dup.departmentCode !== 'UNASSIGNED'
        ) {
          keeper.departmentCode = dup.departmentCode;
        }

        this.allocations.forEach((a) => {
          if (a.teacherId === dup.id) a.teacherId = keeper.id;
        });
        removedTeacherIds.add(dup.id);
        mergedCount++;
      }
    });

    if (removedTeacherIds.size > 0) {
      this.teachers = this.teachers.filter((t) => !removedTeacherIds.has(t.id));
    }

    // Deduplicate identical allocations after re-pointing
    const dedupedAllocs = new Map<string, TeacherAllocation>();
    this.allocations.forEach((a) => {
      const key = `${a.teacherId}|${a.subjectCode}|${a.branchCode}|${a.batchName}|${a.semester}|${a.academicYear}`;
      const prev = dedupedAllocs.get(key);
      if (!prev) {
        dedupedAllocs.set(key, a);
      } else {
        prev.isMainFaculty = prev.isMainFaculty || a.isMainFaculty;
        prev.isQpSetter = prev.isQpSetter || a.isQpSetter;
        if ((!prev.subjectName || prev.subjectName.toUpperCase() === prev.subjectCode.toUpperCase()) && a.subjectName) {
          prev.subjectName = a.subjectName;
        }
      }
    });
    this.allocations = Array.from(dedupedAllocs.values());

    try {
      localStorage.setItem(TEACHER_MIGRATION_DONE_KEY, 'true');
    } catch {
      // ignore
    }

    this.auditLogs.push({
      id: 'log_' + Date.now() + '_tclean',
      userId: 'system_migration',
      userName: 'Automatic Teacher Migration',
      action: 'UPDATE',
      tableName: 'teachers',
      recordId: 'auto_migration_v1',
      timestamp: new Date().toISOString(),
      notes: `Auto-migration (${trigger}): Teacher names cleaned (${fixedCount} fixed, ${mergedCount} merged) [backup: ${backupFile}]`,
    });

    this.teacherMigrationNotice = {
      fixedCount,
      mergedCount,
      samples: Array.from(sampleSet).slice(0, 5),
      completedAt: new Date().toISOString(),
    };

    this.saveToStorage();
  }

  private inferTeacherDepartmentFromAllocations(
    teacherId: string,
    fallbackDept: StudentBranchCode
  ): StudentBranchCode {
    const allocs = this.allocations.filter((a) => a.teacherId === teacherId);
    if (allocs.length === 0) return fallbackDept;

    const specificCounts = new Map<BranchCode, number>();
    allocs.forEach((a) => {
      const br = inferBranchFromCourseCode(a.subjectCode);
      if (br && br !== 'COMMON') {
        specificCounts.set(br, (specificCounts.get(br) || 0) + 1);
      }
    });
    if (specificCounts.size > 0) {
      const top = Array.from(specificCounts.entries()).sort((a, b) => b[1] - a[1])[0];
      if (top) return top[0];
    }

    if (!fallbackDept || fallbackDept === 'UNASSIGNED') {
      const allocBranches = new Set(
        allocs.map((a) => normalizeStoredBranchCode(a.branchCode)).filter((b) => b !== 'UNASSIGNED' && b !== 'COMMON')
      );
      if (allocBranches.size === 1) {
        return Array.from(allocBranches)[0];
      }
    }
    return fallbackDept;
  }

  public inspectCrossBatchMismatchEvidence(): CrossBatchMismatchEvidence[] {
    const fileNameById = new Map<string, string>();
    this.uploadedFiles.forEach((f) => fileNameById.set(f.id, f.fileName));

    const results: CrossBatchMismatchEvidence[] = [];
    for (const s of this.students) {
      const regUpper = String(s.registerNumber || '').trim().toUpperCase();
      if (!regUpper || PENDING_REG_REGEX.test(regUpper)) continue;
      const regBatch = detectBatchFromRegNo(regUpper);
      const regBranch = detectBranchFromRegNo(regUpper);
      const storedBatch = normalizeFullBatchName(s.batchName);
      if (!regBatch || storedBatch === 'Unassigned' || storedBatch === regBatch) continue;

      const stuAttempts = this.attempts.filter((a) => a.studentId === s.id);
      const examSessions = Array.from(new Set(stuAttempts.map((a) => a.examMonthYear).filter(Boolean)));
      const sourceFiles = Array.from(
        new Set(
          stuAttempts
            .map((a) => (a.sourceFileId ? fileNameById.get(a.sourceFileId) || a.sourceFileId : ''))
            .filter(Boolean)
        )
      );
      const attemptBatches = Array.from(
        new Set(
          stuAttempts
            .map((a) => computeAcademicYearForBatchSem(storedBatch, isNumericSemester(a.semester) ? a.semester : null))
            .filter((x): x is string => Boolean(x))
        )
      );
      const auditNotes = this.auditLogs
        .filter((l) => l.recordId === s.id || (l.notes && l.notes.includes(regUpper)))
        .slice(-5)
        .map((l) => `${l.timestamp.slice(0, 10)}: ${l.notes || l.action}`);

      const isSupplementaryInLaterSession =
        stuAttempts.length > 0 && stuAttempts.every((a) => a.attemptType === 'supplementary');
      const likelyCause = auditNotes.some((n) => /excel|student_list_import|batch/i.test(n))
        ? `Linked/updated with Excel row bearing ${storedBatch} while Reg No ${regUpper} indicates admission cohort ${regBatch}.`
        : isSupplementaryInLaterSession
        ? `Older ${regBatch} student appeared in supplementary exam session(s) (${examSessions.join(', ') || 'later session'}) and received batch ${storedBatch}.`
        : `Register number prefix indicates admission cohort ${regBatch}, whereas stored student record lists batch ${storedBatch}.`;

      results.push({
        studentId: s.id,
        registerNumber: regUpper,
        name: s.name,
        storedBatchName: storedBatch,
        regDerivedBatchName: regBatch,
        storedBranchCode: s.branchCode,
        regDerivedBranchCode: regBranch || s.branchCode,
        attemptsCount: stuAttempts.length,
        attemptBatches,
        examSessions,
        sourceFiles,
        auditNotes,
        likelyCause,
      });
    }
    return results;
  }

  private isRegularAttempt(att: Pick<ResultAttempt, 'attemptType'>): boolean {
    const t = String(att.attemptType || '').trim().toLowerCase();
    return t === '' || t === 'regular';
  }

  private isAttemptPass(att: Pick<ResultAttempt, 'grade' | 'isPass'>): boolean {
    const clean = String(att.grade || '').trim();
    if (!clean) return Boolean(att.isPass);
    const direct = KTU_SCHEME_2019.grades[clean as GradeLetter];
    if (direct) return direct.isPass;
    const upper = clean.toUpperCase();
    if (upper === 'AB' || upper === 'ABSENT') return false;
    const matched = (KTU_SCHEME_2019.grades as Record<string, { points: number; isPass: boolean }>)[upper];
    if (matched) return matched.isPass;
    return Boolean(att.isPass);
  }

  private isGroupASwappable1xxCourse(code: string): boolean {
    return new Set([
      'PHT100',
      'PHT110',
      'CYT100',
      'EST100',
      'EST110',
      'EST120',
      'EST130',
      'PHL120',
      'CYL120',
      'ESL120',
      'ESL130',
    ]).has(code.toUpperCase());
  }

  private buildRegularAttemptMaps() {
    const stuById = new Map(this.students.map((s) => [s.id, s]));
    const stuSemByIdCode = new Map<string, number>();
    const stuSemByRegCode = new Map<string, number>();
    const batchBranchSemCounts = new Map<string, Map<number, number>>();
    const branchSemCounts = new Map<string, Map<number, number>>();
    const batchSemCounts = new Map<string, Map<number, number>>();
    const globalSemCounts = new Map<string, Map<number, number>>();

    const bump = (outer: Map<string, Map<number, number>>, key: string, sem: number) => {
      const m = outer.get(key) || new Map<number, number>();
      m.set(sem, (m.get(sem) || 0) + 1);
      outer.set(key, m);
    };

    for (const att of this.attempts) {
      if (!this.isRegularAttempt(att)) continue;
      const sem = parseNumericSemester(att.semester);
      if (sem === null || sem < 1 || sem > 8) continue;
      const code = String(att.subjectCode || '').trim().toUpperCase();
      if (!code) continue;

      if (att.studentId) {
        stuSemByIdCode.set(`${att.studentId}|${code}`, sem);
      }
      const stu = att.studentId ? stuById.get(att.studentId) : undefined;
      const regUpper = String(att.registerNumber || stu?.registerNumber || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
      if (regUpper && !PENDING_REG_REGEX.test(regUpper)) {
        stuSemByRegCode.set(`${regUpper}|${code}`, sem);
      }

      const batch = normalizeFullBatchName(detectBatchFromRegNo(regUpper) || stu?.batchName);
      const branch =
        detectBranchFromRegNo(regUpper) ||
        (stu?.branchCode && stu.branchCode !== 'UNASSIGNED' ? stu.branchCode : 'UNASSIGNED');

      if (branch && branch !== 'UNASSIGNED' && branch !== 'COMMON') {
        bump(branchSemCounts, `${branch}|${code}`, sem);
      }
      if (batch && batch !== 'Unassigned') {
        if (branch && branch !== 'UNASSIGNED') {
          bump(batchBranchSemCounts, `${batch}|${branch}|${code}`, sem);
        }
        bump(batchSemCounts, `${batch}|${code}`, sem);
      }
      bump(globalSemCounts, code, sem);
    }

    const pickMode = (counts: Map<number, number> | undefined): number | null => {
      if (!counts || counts.size === 0) return null;
      const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      return sorted[0]?.[0] ?? null;
    };

    return {
      stuById,
      stuSemByIdCode,
      stuSemByRegCode,
      batchBranchSemCounts,
      branchSemCounts,
      batchSemCounts,
      globalSemCounts,
      pickMode,
    };
  }

  private buildQueuedRegularSemMaps() {
    const branchSemCounts = new Map<string, Map<number, number>>();
    const globalSemCounts = new Map<string, Map<number, number>>();
    const bump = (outer: Map<string, Map<number, number>>, key: string, sem: number) => {
      const m = outer.get(key) || new Map<number, number>();
      m.set(sem, (m.get(sem) || 0) + 1);
      outer.set(key, m);
    };

    for (const q of this.pdfReviewQueue) {
      if (q.status !== 'pending') continue;
      for (const att of q.attempts || []) {
        if (!this.isRegularAttempt(att)) continue;
        const sem = parseNumericSemester(att.semester) ?? parseNumericSemester(q.semester);
        if (sem === null || sem < 1 || sem > 8) continue;
        const code = String(att.subjectCode || '').trim().toUpperCase();
        if (!code) continue;
        const branch =
          detectBranchFromRegNo(q.registerNumber) ||
          (q.detectedBranch && q.detectedBranch !== 'UNASSIGNED' && q.detectedBranch !== 'COMMON'
            ? q.detectedBranch
            : 'UNASSIGNED');
        if (branch !== 'UNASSIGNED') {
          bump(branchSemCounts, `${branch}|${code}`, sem);
        }
        bump(globalSemCounts, code, sem);
      }
    }

    const pickMode = (counts: Map<number, number> | undefined): number | null => {
      if (!counts || counts.size === 0) return null;
      const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      return sorted[0]?.[0] ?? null;
    };

    return { branchSemCounts, globalSemCounts, pickMode };
  }

  private buildAllocSemByCode(): Map<string, number> {
    const counts = new Map<string, Map<number, number>>();
    for (const a of this.allocations) {
      const code = String(a.subjectCode || '').trim().toUpperCase();
      if (!isValidKtuCourseCode(code)) continue;
      const sem = parseNumericSemester(a.semester);
      if (sem === null) continue;
      const validPair = getValidSemesterPairForCourseCode(code);
      if (validPair && sem !== validPair[0] && sem !== validPair[1]) {
        continue; // ignore stale semester 1 defaults on 2xx/3xx/4xx allocations
      }
      const m = counts.get(code) || new Map<number, number>();
      m.set(sem, (m.get(sem) || 0) + 1);
      counts.set(code, m);
    }
    const modeMap = new Map<string, number>();
    counts.forEach((m, code) => {
      const top = Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
      if (top) modeMap.set(code, top[0]);
    });
    return modeMap;
  }

  private buildAllocSemByBranchCode(): Map<string, number> {
    const counts = new Map<string, Map<number, number>>();
    for (const a of this.allocations) {
      const code = String(a.subjectCode || '').trim().toUpperCase();
      if (!isValidKtuCourseCode(code)) continue;
      const br = this.resolveAllocationBranch(a);
      if (!br || br === 'UNASSIGNED' || br === 'COMMON') continue;
      const sem = parseNumericSemester(a.semester);
      if (sem === null) continue;
      const validPair = getValidSemesterPairForCourseCode(code);
      if (validPair && sem !== validPair[0] && sem !== validPair[1]) {
        continue;
      }
      const key = `${br}|${code}`;
      const m = counts.get(key) || new Map<number, number>();
      m.set(sem, (m.get(sem) || 0) + 1);
      counts.set(key, m);
    }
    const modeMap = new Map<string, number>();
    counts.forEach((m, key) => {
      const top = Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
      if (top) modeMap.set(key, top[0]);
    });
    return modeMap;
  }

  private getConcreteCollegeBranchCodes(): BranchCode[] {
    const codes = this.branches
      .map((b) => String(b.code || '').trim().toUpperCase())
      .filter((c) => c && c !== 'UNASSIGNED' && c !== 'COMMON') as BranchCode[];
    return codes.length > 0 ? Array.from(new Set(codes)) : BRANCHES_LIST.map((b) => b.code);
  }

  private resolveBestSubjectName(
    sub: Subject,
    allocsByCode?: Map<string, TeacherAllocation[]>
  ): { name: string; source: string } | null {
    const codeUpper = String(sub.code || '').trim().toUpperCase();
    const curClean = cleanCourseNameNoise(sub.name, codeUpper);
    const needsFix = !curClean || curClean.toUpperCase() === codeUpper;
    if (!needsFix) {
      if (curClean !== sub.name) {
        return { name: curClean, source: 'Cleaned Course Title' };
      }
      return null;
    }

    const matchingAllocs = allocsByCode
      ? allocsByCode.get(codeUpper) || []
      : this.allocations.filter((a) => String(a.subjectCode || '').trim().toUpperCase() === codeUpper);

    const branchAlloc = matchingAllocs.find(
      (a) =>
        (!sub.branchCode || sub.branchCode === 'UNASSIGNED' || a.branchCode === sub.branchCode) &&
        a.subjectName &&
        cleanCourseNameNoise(a.subjectName, codeUpper).toUpperCase() !== codeUpper
    );
    const anyAlloc =
      branchAlloc ||
      matchingAllocs.find(
        (a) => a.subjectName && cleanCourseNameNoise(a.subjectName, codeUpper).toUpperCase() !== codeUpper
      );
    if (anyAlloc) {
      const cleaned = cleanCourseNameNoise(anyAlloc.subjectName, codeUpper);
      if (cleaned && cleaned.toUpperCase() !== codeUpper) {
        return { name: cleaned, source: 'Course Book Allocation' };
      }
    }

    const sibling = this.subjects.find(
      (other) =>
        other.id !== sub.id &&
        other.code.trim().toUpperCase() === codeUpper &&
        other.name &&
        cleanCourseNameNoise(other.name, codeUpper).toUpperCase() !== codeUpper
    );
    if (sibling) {
      return { name: cleanCourseNameNoise(sibling.name, codeUpper), source: 'Same Course Code' };
    }

    if (KTU_STANDARD_SUBJECT_NAMES[codeUpper]) {
      return { name: KTU_STANDARD_SUBJECT_NAMES[codeUpper], source: 'KTU Syllabus Standard' };
    }

    return null;
  }

  private resolveSupplementaryAttemptSemesterDetailed(
    att: ResultAttempt,
    stu: Student | undefined,
    maps: ReturnType<ResultDatabaseService['buildRegularAttemptMaps']>,
    allocSemByCode?: Map<string, number>
  ): { semester: SemesterValue; source: SupplementarySemesterSource } {
    const code = String(att.subjectCode || '').trim().toUpperCase();
    if (!code) return { semester: 'Unknown', source: 'unknown' };

    // a) Same student's regular attempt of the same course code
    if (att.studentId) {
      const hitById = maps.stuSemByIdCode.get(`${att.studentId}|${code}`);
      if (hitById !== undefined) return { semester: hitById, source: 'regular_attempt' };
    }
    const regUpper = String(att.registerNumber || stu?.registerNumber || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    if (regUpper && !PENDING_REG_REGEX.test(regUpper)) {
      const hitByReg = maps.stuSemByRegCode.get(`${regUpper}|${code}`);
      if (hitByReg !== undefined) return { semester: hitByReg, source: 'regular_attempt' };
    }

    // b) Most common semester of that course code among regular attempts in the same batch
    const rawBatch = detectBatchFromRegNo(regUpper) || stu?.batchName;
    const batch = normalizeFullBatchName(rawBatch);
    const branch =
      detectBranchFromRegNo(regUpper) ||
      (stu?.branchCode && stu.branchCode !== 'UNASSIGNED' ? stu.branchCode : 'UNASSIGNED');

    if (batch && batch !== 'Unassigned') {
      if (branch && branch !== 'UNASSIGNED') {
        const bbMode = maps.pickMode(maps.batchBranchSemCounts.get(`${batch}|${branch}|${code}`));
        if (bbMode !== null) return { semester: bbMode, source: 'batch_mode' };
      }
      const bMode = maps.pickMode(maps.batchSemCounts.get(`${batch}|${code}`));
      if (bMode !== null) return { semester: bMode, source: 'batch_mode' };
    }

    // Common first-year codes ending in 0 can be S1 or S2 -> use a) or b) ONLY
    if (isCommonFirstYearSwappableCode(code)) {
      return { semester: 'Unknown', source: 'unknown' };
    }

    // c) Semester of that course code in Course Book allocations
    const allocSem = allocSemByCode
      ? allocSemByCode.get(code)
      : this.buildAllocSemByCode().get(code);
    if (allocSem !== undefined && allocSem >= 1 && allocSem <= 8) {
      return { semester: allocSem, source: 'course_book' };
    }

    // d) KTU 2019 course code pattern (1=S1/2, 2=S3/4, 3=S5/6, 4=S7/8; odd=first, even=second)
    const patternSem = inferSemesterFromKtu2019Pattern(code);
    if (patternSem !== null) {
      return { semester: patternSem, source: 'ktu_code_pattern' };
    }

    // Fallback: remain 'Unknown' (never default to S1)
    return { semester: 'Unknown', source: 'unknown' };
  }

  private resolveSupplementaryAttemptSemester(
    att: ResultAttempt,
    stu: Student | undefined,
    maps: ReturnType<ResultDatabaseService['buildRegularAttemptMaps']>,
    allocSemByCode?: Map<string, number>
  ): SemesterValue {
    return this.resolveSupplementaryAttemptSemesterDetailed(att, stu, maps, allocSemByCode).semester;
  }

  public getSupplementaryResolutionSummary(): SupplementaryResolutionSummary {
    const stuById = new Map(this.students.map((s) => [s.id, s]));
    const maps = this.buildRegularAttemptMaps();
    const allocSemByCode = this.buildAllocSemByCode();

    const bySource: Record<SupplementarySemesterSource, number> = {
      regular_attempt: 0,
      batch_mode: 0,
      course_book: 0,
      ktu_code_pattern: 0,
      unknown: 0,
    };
    const ruleDItems: SupplementaryRuleDReviewItem[] = [];
    const unknownSamples: UnresolvedSupplementaryItem[] = [];
    let totalSupplementary = 0;

    for (const att of this.attempts) {
      if (this.isRegularAttempt(att)) continue;
      totalSupplementary++;
      const stu = stuById.get(att.studentId);
      const res = att.semesterSource
        ? {
            semester: parseNumericSemester(att.semester) ?? ('Unknown' as const),
            source: att.semesterSource,
          }
        : this.resolveSupplementaryAttemptSemesterDetailed(att, stu, maps, allocSemByCode);

      bySource[res.source] = (bySource[res.source] || 0) + 1;
      const regNo = stu?.registerNumber || att.registerNumber;
      const studentName = stu?.name || '—';
      const batchName = stu?.batchName || detectBatchFromRegNo(regNo) || 'Unassigned';
      const branchCode = stu?.branchCode || detectBranchFromRegNo(regNo) || 'UNASSIGNED';

      if (res.source === 'ktu_code_pattern' && typeof res.semester === 'number') {
        ruleDItems.push({
          attemptId: att.id,
          registerNumber: regNo,
          studentName,
          batchName,
          branchCode,
          subjectCode: att.subjectCode,
          resolvedSemester: res.semester,
          examMonthYear: att.examMonthYear,
          grade: att.grade,
        });
      } else if (res.source === 'unknown' || parseNumericSemester(res.semester) === null) {
        unknownSamples.push({
          attemptId: att.id,
          registerNumber: regNo,
          studentName,
          batchName,
          branchCode,
          subjectCode: att.subjectCode,
          examMonthYear: att.examMonthYear,
          academicYear: att.academicYear,
          grade: att.grade,
        });
      }
    }

    ruleDItems.sort(
      (a, b) =>
        a.subjectCode.localeCompare(b.subjectCode) ||
        a.registerNumber.localeCompare(b.registerNumber)
    );
    unknownSamples.sort(
      (a, b) =>
        a.batchName.localeCompare(b.batchName) ||
        a.registerNumber.localeCompare(b.registerNumber) ||
        a.subjectCode.localeCompare(b.subjectCode)
    );

    return {
      totalSupplementary,
      bySource,
      ruleDItems,
      unknownCount: unknownSamples.length,
      unknownSamples,
    };
  }

  private resolveAllocationBranch(alloc: TeacherAllocation): StudentBranchCode {
    const codeUpper = String(alloc.subjectCode || '').trim().toUpperCase();
    const inferred = inferBranchFromCourseCode(codeUpper);
    if (inferred && inferred !== 'COMMON') {
      return inferred;
    }
    const normCur = normalizeStoredBranchCode(alloc.branchCode);
    if (normCur && normCur !== 'UNASSIGNED' && normCur !== 'COMMON') {
      return normCur;
    }
    return 'UNASSIGNED';
  }

  private captureAuditStats(): DataAuditBeforeAfterStats {
    const t3 = this.getProgramSemesterWise('2025-26');
    let t3S7S8RegCount = 0;
    t3.programBlocks.forEach((b) => {
      b.rows.forEach((r) => {
        if (r.semester === 'S7' || r.semester === 'S8') {
          t3S7S8RegCount += r.registered;
        }
      });
    });

    const t4 = this.getGraduationStatistics();
    const t4Batch2022 = t4.find((b) => b.batch === '2022-2026');
    const t4S8RegCount = t4Batch2022?.batchTotal.registeredS8 ?? 0;

    const t2SuppBySem: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };
    let t2UnknownBacklogs = 0;
    const { canonicalStudents, getLiveBacklogSummary } = this.getCanonicalReportContext();
    canonicalStudents.forEach((s) => {
      const live = getLiveBacklogSummary(s);
      for (let sem = 1; sem <= 8; sem++) {
        t2SuppBySem[sem] += live.backlogsBySemester?.[sem] || 0;
      }
      t2UnknownBacklogs += live.unknownBacklogs || 0;
    });

    const unknownSuppCount = this.attempts.filter(
      (a) => !this.isRegularAttempt(a) && parseNumericSemester(a.semester) === null
    ).length;

    const subjectsAtS1Count = this.subjects.filter(
      (s) => parseNumericSemester(s.semester) === 1
    ).length;

    const missingSubjectNamesCount = this.subjects.filter((s) => {
      const code = String(s.code || '').trim().toUpperCase();
      const name = String(s.name || '').trim().toUpperCase();
      return !name || name === code;
    }).length;

    const junkCourseCount =
      this.subjects.filter((s) => !isValidKtuCourseCode(s.code)).length +
      this.attempts.filter((a) => !isValidKtuCourseCode(a.subjectCode)).length +
      this.allocations.filter((a) => !isValidKtuCourseCode(a.subjectCode)).length;

    return {
      t3S7S8RegCount,
      t4S8RegCount,
      t2SuppBySem,
      t2UnknownBacklogs,
      unknownSuppCount,
      subjectsAtS1Count,
      missingSubjectNamesCount,
      junkCourseCount,
    };
  }

  public getUnresolvedSupplementaryAttempts(): UnresolvedSupplementaryItem[] {
    const stuById = new Map(this.students.map((s) => [s.id, s]));
    return this.attempts
      .filter((a) => !this.isRegularAttempt(a) && parseNumericSemester(a.semester) === null)
      .map((a) => {
        const stu = stuById.get(a.studentId);
        const regNo = stu?.registerNumber || a.registerNumber;
        return {
          attemptId: a.id,
          registerNumber: regNo,
          studentName: stu?.name || '—',
          batchName: stu?.batchName || detectBatchFromRegNo(regNo) || 'Unassigned',
          branchCode: stu?.branchCode || detectBranchFromRegNo(regNo) || 'UNASSIGNED',
          subjectCode: a.subjectCode,
          examMonthYear: a.examMonthYear,
          academicYear: a.academicYear,
          grade: a.grade,
        };
      })
      .sort(
        (a, b) =>
          a.batchName.localeCompare(b.batchName) ||
          a.registerNumber.localeCompare(b.registerNumber) ||
          a.subjectCode.localeCompare(b.subjectCode)
      );
  }

  private hasDataAuditMigrationIssues(): boolean {
    const seenNormalizedRegs = new Map<string, string>();
    for (const s of this.students) {
      const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (regUpper && !PENDING_REG_REGEX.test(regUpper)) {
        if (s.registerNumber !== regUpper) {
          return true;
        }
        if (seenNormalizedRegs.has(regUpper)) {
          return true;
        }
        seenNormalizedRegs.set(regUpper, s.id);
      }
      const cleaned = stripTrailingGradesFromStudentName(s.name);
      if (cleaned && cleaned !== String(s.name || '').replace(/\s+/g, ' ').trim()) {
        return true;
      }
      const detectedBranch = detectBranchFromRegNo(s.registerNumber);
      if (detectedBranch && s.branchCode !== detectedBranch) {
        return true;
      }
      if (normalizeFullBatchName(s.batchName) === 'Unassigned' && detectBatchFromRegNo(s.registerNumber)) {
        return true;
      }
    }

    if (
      this.subjects.some((s) => !isValidKtuCourseCode(s.code)) ||
      this.attempts.some((a) => !isValidKtuCourseCode(a.subjectCode)) ||
      this.allocations.some((a) => !isValidKtuCourseCode(a.subjectCode)) ||
      this.effectiveCourses.some((e) => !isValidKtuCourseCode(e.subjectCode))
    ) {
      return true;
    }

    const maps = this.buildRegularAttemptMaps();
    const allocSemByCode = this.buildAllocSemByCode();
    const allocsByCode = new Map<string, TeacherAllocation[]>();
    this.allocations.forEach((a) => {
      const code = String(a.subjectCode || '').trim().toUpperCase();
      const list = allocsByCode.get(code) || [];
      list.push(a);
      allocsByCode.set(code, list);
    });

    const allocSemByBranchCode = this.buildAllocSemByBranchCode();
    const suppSemCounts = new Map<string, Map<number, number>>();
    const suppBranchSemCounts = new Map<string, Map<number, number>>();
    for (const att of this.attempts) {
      const code = String(att.subjectCode || '').trim().toUpperCase();
      const attRegUpper = String(att.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (attRegUpper && !PENDING_REG_REGEX.test(attRegUpper)) {
        const expectedOwnerId = seenNormalizedRegs.get(attRegUpper);
        if (expectedOwnerId && expectedOwnerId !== att.studentId) {
          return true;
        }
      }
      const stu = maps.stuById.get(att.studentId);
      const schemeInfo = this.getGradePointsForScheme(att.grade, '2019');
      if (att.gradePoint !== schemeInfo.points || att.isPass !== schemeInfo.isPass) {
        return true;
      }

      const normAy = normalizeAcademicYearFull(att.academicYear);
      if (normAy !== att.academicYear) return true;

      if (this.isRegularAttempt(att)) {
        const semNum = parseNumericSemester(att.semester);
        const normSem: SemesterValue = semNum ?? 'Unknown';
        if (normSem !== att.semester) return true;
        if (semNum !== null) {
          const batch = detectBatchFromRegNo(att.registerNumber) || stu?.batchName;
          const expectedAy = computeAcademicYearForBatchSem(batch, semNum);
          if (expectedAy && !academicYearsEqual(att.academicYear, expectedAy)) {
            return true;
          }
        }
      } else {
        const curSemNorm: SemesterValue = parseNumericSemester(att.semester) ?? 'Unknown';
        const resolved = this.resolveSupplementaryAttemptSemesterDetailed(att, stu, maps, allocSemByCode);
        if (resolved.semester !== curSemNorm || att.semesterSource !== resolved.source) return true;
        if (typeof resolved.semester === 'number') {
          const sm = suppSemCounts.get(code) || new Map<number, number>();
          sm.set(resolved.semester, (sm.get(resolved.semester) || 0) + 1);
          suppSemCounts.set(code, sm);
          const stuBranch = detectBranchFromRegNo(att.registerNumber) || stu?.branchCode || 'UNASSIGNED';
          if (stuBranch !== 'UNASSIGNED' && stuBranch !== 'COMMON') {
            const bsm = suppBranchSemCounts.get(`${stuBranch}|${code}`) || new Map<number, number>();
            bsm.set(resolved.semester, (bsm.get(resolved.semester) || 0) + 1);
            suppBranchSemCounts.set(`${stuBranch}|${code}`, bsm);
          }
        }
        if (normAy === 'Unassigned') {
          const derived =
            deriveAcademicYearFromExamSession(att.examMonthYear) ||
            computeAcademicYearForBatchSem(
              detectBatchFromRegNo(att.registerNumber) || stu?.batchName,
              parseNumericSemester(resolved.semester)
            );
          if (derived) return true;
        }
      }
    }

    const queuedRegMaps = this.buildQueuedRegularSemMaps();
    const seenSubKeys = new Set<string>();
    const subjectByCode = new Map<string, Subject>();
    const subjectByCodeBranch = new Map<string, Subject>();
    for (const sub of this.subjects) {
      const code = String(sub.code || '').trim().toUpperCase();
      const subBranch = normalizeStoredBranchCode(sub.branchCode);
      if (subBranch === 'COMMON' || !sub.branchCode) return true;
      if (subBranch === 'UNASSIGNED' && isSharedCommonCourse(code)) return true;

      const dedupKey = `${code}|${subBranch}|${sub.scheme || '2019'}`;
      if (seenSubKeys.has(dedupKey)) return true;
      seenSubKeys.add(dedupKey);

      if (!subjectByCode.has(code)) subjectByCode.set(code, sub);
      subjectByCodeBranch.set(`${code}|${subBranch}`, sub);

      if (this.resolveBestSubjectName(sub, allocsByCode)) {
        return true;
      }
      const knownCr = getCanonicalKnownCredits(code);
      if (knownCr !== null && knownCr !== 4 && Number(sub.credits) === 4) {
        return true;
      }
      const regMode =
        maps.pickMode(maps.branchSemCounts.get(`${subBranch}|${code}`)) ??
        maps.pickMode(maps.globalSemCounts.get(code)) ??
        queuedRegMaps.pickMode(queuedRegMaps.branchSemCounts.get(`${subBranch}|${code}`)) ??
        queuedRegMaps.pickMode(queuedRegMaps.globalSemCounts.get(code));
      const suppMode =
        maps.pickMode(suppBranchSemCounts.get(`${subBranch}|${code}`)) ??
        maps.pickMode(suppSemCounts.get(code));
      const allocSem =
        allocSemByBranchCode.get(`${subBranch}|${code}`) ?? allocSemByCode.get(code);
      const curSemInput: SemesterValue | undefined =
        regMode === null &&
        suppMode === null &&
        allocSem === undefined &&
        isCommonFirstYearSwappableCode(code) &&
        parseNumericSemester(sub.semester) === 1
          ? 'Unknown'
          : sub.semester;

      const resolved = resolveSubjectSemesterAndBranch(code, {
        regularModeSemester: regMode ?? suppMode ?? undefined,
        currentSemester: curSemInput,
        allocationSemester: allocSem ?? undefined,
        currentBranch: subBranch,
      });
      const curSubSemNorm = parseNumericSemester(sub.semester) ?? 'Unknown';
      if (resolved.semester !== curSubSemNorm || resolved.branchCode !== subBranch) {
        return true;
      }
    }

    for (const alloc of this.allocations) {
      const code = String(alloc.subjectCode || '').trim().toUpperCase();
      const targetBranch = this.resolveAllocationBranch(alloc);
      if (targetBranch !== alloc.branchCode) return true;

      const curSem = parseNumericSemester(alloc.semester);
      const validPair = getValidSemesterPairForCourseCode(code);
      const sub = subjectByCodeBranch.get(`${code}|${targetBranch}`) || subjectByCode.get(code);
      const subSem = sub ? parseNumericSemester(sub.semester) : null;
      let effectiveSem = curSem;
      if (
        subSem !== null &&
        (curSem === null || (validPair && curSem !== validPair[0] && curSem !== validPair[1]))
      ) {
        effectiveSem = subSem;
      }
      if (effectiveSem !== null && effectiveSem !== alloc.semester) return true;

      const normAy = normalizeAcademicYearFull(alloc.academicYear);
      if (normAy !== alloc.academicYear) return true;

      const normBatch = normalizeFullBatchName(alloc.batchName);
      if (normBatch !== 'Unassigned' && effectiveSem !== null) {
        const expectedAllocAy = computeAcademicYearForBatchSem(normBatch, effectiveSem);
        if (expectedAllocAy && !academicYearsEqual(alloc.academicYear, expectedAllocAy)) {
          return true;
        }
      }
    }

    for (const t of this.teachers) {
      const inferredDept = this.inferTeacherDepartmentFromAllocations(t.id, t.departmentCode);
      if (inferredDept && inferredDept !== t.departmentCode) {
        return true;
      }
    }

    return false;
  }

  public runAutomaticDataAuditMigrationIfNeeded(
    trigger: 'load' | 'idb_hydrate' | 'ingest' | 'restore'
  ): DataAuditMigrationNotice | null {
    const hasData =
      this.students.length > 0 ||
      this.subjects.length > 0 ||
      this.teachers.length > 0 ||
      this.attempts.length > 0 ||
      this.allocations.length > 0;
    if (!hasData) return null;

    let migrationDone = false;
    try {
      migrationDone = localStorage.getItem(DATA_AUDIT_MIGRATION_DONE_KEY) === 'true';
    } catch {
      migrationDone = false;
    }

    const hasIssues = this.hasDataAuditMigrationIssues();
    if (migrationDone && !hasIssues) return null;

    if (!hasIssues && !migrationDone) {
      try {
        localStorage.setItem(DATA_AUDIT_MIGRATION_DONE_KEY, 'true');
      } catch {
        // ignore quota errors
      }
      return null;
    }

    // Capture BEFORE report totals
    const beforeStats = this.captureAuditStats();

    // 1. Save full pre-migration snapshot in IndexedDB (never bloat localStorage) AND download .json backup FIRST
    cleanupLegacyLocalStorageBackups();
    const preBackupJson = this.exportFullBackupJson();
    this.lastPreMigrationBackup = { key: 'ktu_pre_data_audit_v5_backup', json: preBackupJson };
    void writeBackupToIndexedDB('ktu_pre_data_audit_v5_backup', preBackupJson);
    const backupFile = this.downloadBackupFile('ktu_pre_data_audit_v5_backup');

    // 2. Purge junk/placeholder course codes (e.g. SUB9 failing /^[A-Z]{3}[0-9]{3}$/)
    const junkCodesSet = new Set<string>();
    this.subjects.forEach((s) => {
      if (!isValidKtuCourseCode(s.code)) junkCodesSet.add(String(s.code || '').trim());
    });
    this.attempts.forEach((a) => {
      if (!isValidKtuCourseCode(a.subjectCode)) junkCodesSet.add(String(a.subjectCode || '').trim());
    });
    this.allocations.forEach((a) => {
      if (!isValidKtuCourseCode(a.subjectCode)) junkCodesSet.add(String(a.subjectCode || '').trim());
    });
    const removedJunkCourses = Array.from(junkCodesSet).filter(Boolean).sort();
    if (removedJunkCourses.length > 0) {
      this.subjects = this.subjects.filter((s) => isValidKtuCourseCode(s.code));
      this.attempts = this.attempts.filter((a) => isValidKtuCourseCode(a.subjectCode));
      this.allocations = this.allocations.filter((a) => isValidKtuCourseCode(a.subjectCode));
      this.effectiveCourses = this.effectiveCourses.filter((e) => isValidKtuCourseCode(e.subjectCode));
    }

    // 3. Clean student names & sync branchCode from register number (NEVER changing NIE19MC003/NIE21MC001.batchName)
    let cleanedNamesCount = 0;
    const cleanedNameSamples: Array<{ registerNumber: string; before: string; after: string }> = [];
    this.students.forEach((s) => {
      const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (regUpper && !PENDING_REG_REGEX.test(regUpper)) {
        s.registerNumber = regUpper;
      }
      const before = s.name;
      const after = stripTrailingGradesFromStudentName(before);
      if (after && after !== before) {
        s.name = after;
        cleanedNamesCount++;
        if (sampleOrAdd(cleanedNameSamples)) {
          cleanedNameSamples.push({ registerNumber: s.registerNumber, before, after });
        }
      }
      const detectedBranch = detectBranchFromRegNo(s.registerNumber);
      if (detectedBranch && s.branchCode !== detectedBranch) {
        s.branchCode = detectedBranch;
      }
      if (normalizeFullBatchName(s.batchName) === 'Unassigned') {
        const detectedBatch = detectBatchFromRegNo(s.registerNumber);
        if (detectedBatch) {
          s.batchName = detectedBatch;
        }
      }
    });
    function sampleOrAdd(list: Array<{ registerNumber: string; before: string; after: string }>) {
      return list.length < 15;
    }

    // 3b. Enforce registerNumber as primary key: consolidate any duplicate non-PENDING registerNumber student rows
    // and re-point any mismatched studentId links on attempts/summaries by normalized registerNumber.
    const attemptCountBySidPre = new Map<string, number>();
    this.attempts.forEach((a) => {
      attemptCountBySidPre.set(a.studentId, (attemptCountBySidPre.get(a.studentId) || 0) + 1);
    });
    const studentsByNormReg = new Map<string, Student[]>();
    this.students.forEach((s) => {
      const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!regUpper || PENDING_REG_REGEX.test(regUpper)) return;
      const list = studentsByNormReg.get(regUpper) || [];
      list.push(s);
      studentsByNormReg.set(regUpper, list);
    });
    const consolidatedDupStudentIds = new Set<string>();
    const canonicalStudentByReg = new Map<string, Student>();
    const idRemapByReg = new Map<string, Student>();

    studentsByNormReg.forEach((members, regUpper) => {
      if (members.length === 1) {
        canonicalStudentByReg.set(regUpper, members[0]);
        return;
      }
      const ranked = [...members].sort((a, b) => {
        const aReal = a.name && !isPlaceholderStudentName(a.name) ? 1 : 0;
        const bReal = b.name && !isPlaceholderStudentName(b.name) ? 1 : 0;
        if (aReal !== bReal) return bReal - aReal;
        const aAtt = attemptCountBySidPre.get(a.id) || 0;
        const bAtt = attemptCountBySidPre.get(b.id) || 0;
        if (aAtt !== bAtt) return bAtt - aAtt;
        const aMeta = (a.branchCode !== 'UNASSIGNED' ? 1 : 0) + (a.batchName !== 'Unassigned' ? 1 : 0);
        const bMeta = (b.branchCode !== 'UNASSIGNED' ? 1 : 0) + (b.batchName !== 'Unassigned' ? 1 : 0);
        if (aMeta !== bMeta) return bMeta - aMeta;
        return (a.status === 'active' ? 1 : 0) < (b.status === 'active' ? 1 : 0) ? 1 : -1;
      });
      const keeper = ranked[0];
      keeper.registerNumber = regUpper;
      canonicalStudentByReg.set(regUpper, keeper);

      for (let i = 1; i < ranked.length; i++) {
        const dup = ranked[i];
        if ((!keeper.name || isPlaceholderStudentName(keeper.name)) && dup.name && !isPlaceholderStudentName(dup.name)) {
          keeper.name = dup.name;
        }
        if ((!keeper.branchCode || keeper.branchCode === 'UNASSIGNED') && dup.branchCode && dup.branchCode !== 'UNASSIGNED') {
          keeper.branchCode = dup.branchCode;
        }
        if ((!keeper.batchName || keeper.batchName === 'Unassigned') && dup.batchName && dup.batchName !== 'Unassigned') {
          keeper.batchName = dup.batchName;
        }
        if (!keeper.admissionNumber && dup.admissionNumber) keeper.admissionNumber = dup.admissionNumber;
        if (!keeper.division && dup.division) keeper.division = dup.division;
        if (!keeper.createdByFileName && dup.createdByFileName) keeper.createdByFileName = dup.createdByFileName;
        idRemapByReg.set(dup.id, keeper);
        consolidatedDupStudentIds.add(dup.id);
      }
    });

    if (idRemapByReg.size > 0 || canonicalStudentByReg.size > 0) {
      this.attempts.forEach((att) => {
        const remapped = idRemapByReg.get(att.studentId);
        if (remapped) {
          att.studentId = remapped.id;
          att.registerNumber = remapped.registerNumber;
          return;
        }
        const attRegUpper = String(att.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
        if (attRegUpper && !PENDING_REG_REGEX.test(attRegUpper)) {
          const owner = canonicalStudentByReg.get(attRegUpper);
          if (owner && owner.id !== att.studentId) {
            att.studentId = owner.id;
            att.registerNumber = owner.registerNumber;
          }
        }
      });

      // Deduplicate identical attempts on the same canonical student
      const seenAttemptKeys = new Set<string>();
      this.attempts = this.attempts.filter((att) => {
        const key = `${att.studentId}|${String(att.subjectCode || '').trim().toUpperCase()}|${String(att.semester ?? 'Unknown').trim().toUpperCase()}|${att.attemptType}|${String(att.examMonthYear || '').trim().toLowerCase()}|${att.grade}`;
        if (seenAttemptKeys.has(key)) return false;
        seenAttemptKeys.add(key);
        return true;
      });
    }

    if (consolidatedDupStudentIds.size > 0) {
      this.pdfReviewQueue.forEach((q) => {
        if (q.resolvedStudentId && idRemapByReg.has(q.resolvedStudentId)) {
          q.resolvedStudentId = idRemapByReg.get(q.resolvedStudentId)!.id;
        }
        q.candidates?.forEach((c) => {
          if (idRemapByReg.has(c.studentId)) {
            const k = idRemapByReg.get(c.studentId)!;
            c.studentId = k.id;
            c.registerNumber = k.registerNumber;
          }
        });
      });
      this.students = this.students.filter((s) => !consolidatedDupStudentIds.has(s.id));
      this.semesterSummaries = this.semesterSummaries.filter((sum) => !consolidatedDupStudentIds.has(sum.studentId));
      this.effectiveCourses = this.effectiveCourses.filter((eff) => !consolidatedDupStudentIds.has(eff.studentId));
    }

    this.pdfReviewQueue.forEach((q) => {
      if (q.studentName && !isPlaceholderStudentName(q.studentName)) {
        const cleaned = stripTrailingGradesFromStudentName(q.studentName);
        if (cleaned) q.studentName = cleaned;
      }
    });

    // 4. First normalize regular attempts (preserve 1..8 Grade Card semester!) + fix gradePoint/isPass + fix regular AY
    const stuById = new Map(this.students.map((s) => [s.id, s]));
    let fixedGradePointsCount = 0;
    let fixedAttemptsSemCount = 0;
    let fixedAttemptsAyCount = 0;

    this.attempts.forEach((att) => {
      att.subjectCode = String(att.subjectCode || '').trim().toUpperCase();
      att.registerNumber = String(att.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      const schemeInfo = this.getGradePointsForScheme(att.grade, '2019');
      if (att.gradePoint !== schemeInfo.points || att.isPass !== schemeInfo.isPass) {
        att.gradePoint = schemeInfo.points;
        att.isPass = schemeInfo.isPass;
        fixedGradePointsCount++;
      }

      if (this.isRegularAttempt(att)) {
        const parsedSem = parseNumericSemester(att.semester);
        const normSem: SemesterValue = parsedSem ?? 'Unknown';
        if (normSem !== att.semester) {
          att.semester = normSem;
          fixedAttemptsSemCount++;
        }
        const prevAy = att.academicYear;
        let nextAy = normalizeAcademicYearFull(prevAy);
        if (parsedSem !== null) {
          const stu = stuById.get(att.studentId);
          const batch = detectBatchFromRegNo(att.registerNumber) || stu?.batchName;
          const expectedAy = computeAcademicYearForBatchSem(batch, parsedSem);
          if (expectedAy) {
            nextAy = expectedAy;
          }
        }
        if (nextAy !== prevAy) {
          att.academicYear = nextAy;
          fixedAttemptsAyCount++;
        }
      }
    });

    // Build regular attempt maps & valid allocation semester lookup
    const regularMaps = this.buildRegularAttemptMaps();
    const allocSemByCode = this.buildAllocSemByCode();

    // 5. Re-resolve EVERY supplementary / revaluation attempt semester using:
    //    a) student regular attempt -> b) batch mode -> [swappable 1xx stop guard] -> c) course_book -> d) ktu_code_pattern -> unknown
    const suppBySourceAfter: Record<SupplementarySemesterSource, number> = {
      regular_attempt: 0,
      batch_mode: 0,
      course_book: 0,
      ktu_code_pattern: 0,
      unknown: 0,
    };
    const suppSemCounts = new Map<string, Map<number, number>>();
    const suppBranchSemCounts = new Map<string, Map<number, number>>();

    this.attempts.forEach((att) => {
      if (this.isRegularAttempt(att)) return;
      const stu = stuById.get(att.studentId);
      const curSemNorm: SemesterValue = parseNumericSemester(att.semester) ?? 'Unknown';
      const resolved = this.resolveSupplementaryAttemptSemesterDetailed(
        att,
        stu,
        regularMaps,
        allocSemByCode
      );
      if (resolved.semester !== att.semester || curSemNorm !== att.semester) {
        att.semester = resolved.semester;
        fixedAttemptsSemCount++;
      }
      att.semesterSource = resolved.source;
      suppBySourceAfter[resolved.source] = (suppBySourceAfter[resolved.source] || 0) + 1;
      if (typeof resolved.semester === 'number') {
        const sm = suppSemCounts.get(att.subjectCode) || new Map<number, number>();
        sm.set(resolved.semester, (sm.get(resolved.semester) || 0) + 1);
        suppSemCounts.set(att.subjectCode, sm);
        const stuBranch = detectBranchFromRegNo(att.registerNumber) || stu?.branchCode || 'UNASSIGNED';
        if (stuBranch !== 'UNASSIGNED' && stuBranch !== 'COMMON') {
          const bsm = suppBranchSemCounts.get(`${stuBranch}|${att.subjectCode}`) || new Map<number, number>();
          bsm.set(resolved.semester, (bsm.get(resolved.semester) || 0) + 1);
          suppBranchSemCounts.set(`${stuBranch}|${att.subjectCode}`, bsm);
        }
      }

      const prevAy = att.academicYear;
      let nextAy = normalizeAcademicYearFull(prevAy);
      if (nextAy === 'Unassigned') {
        nextAy =
          deriveAcademicYearFromExamSession(att.examMonthYear) ||
          computeAcademicYearForBatchSem(
            detectBatchFromRegNo(att.registerNumber) || stu?.batchName,
            parseNumericSemester(resolved.semester)
          ) ||
          'Unassigned';
      }
      if (nextAy !== prevAy) {
        att.academicYear = nextAy;
        fixedAttemptsAyCount++;
      }
    });

    // 6. Fix TeacherAllocation branches first so subject resolution reads clean allocation branches
    let fixedAllocationsCount = 0;
    const allocsByCode = new Map<string, TeacherAllocation[]>();
    this.allocations.forEach((alloc) => {
      const code = String(alloc.subjectCode || '').trim().toUpperCase();
      alloc.subjectCode = code;
      const targetBranch = this.resolveAllocationBranch(alloc);
      if (targetBranch !== alloc.branchCode) {
        alloc.branchCode = targetBranch;
        fixedAllocationsCount++;
      }
      const list = allocsByCode.get(code) || [];
      list.push(alloc);
      allocsByCode.set(code, list);
    });
    const allocSemByBranchCode = this.buildAllocSemByBranchCode();

    // 7. Remove COMMON subjects & add each individually on branches + resolve per-branch semester + fill missing subject names
    let fixedSubjectsCount = 0;
    let commonSubjectsCount = 0;
    let filledSubjectNamesCount = 0;
    const subjectByCode = new Map<string, Subject>();
    const subjectByCodeBranch = new Map<string, Subject>();
    const activeBranchCodes = this.getConcreteCollegeBranchCodes();

    // First separate concrete subjects vs COMMON/shared-UNASSIGNED subjects that need expansion onto branches
    const nextSubjectsByKey = new Map<string, Subject>();
    const usedIds = new Set<string>();
    const pendingExpand: Subject[] = [];

    const makeUniqueSubjectId = (preferred: string, code: string, br: string): string => {
      if (preferred && !usedIds.has(preferred)) {
        usedIds.add(preferred);
        return preferred;
      }
      const base = `sub_${code}_${br}`;
      if (!usedIds.has(base)) {
        usedIds.add(base);
        return base;
      }
      let i = 2;
      while (usedIds.has(`${base}_${i}`)) i++;
      const out = `${base}_${i}`;
      usedIds.add(out);
      return out;
    };

    const queuedRegMaps = this.buildQueuedRegularSemMaps();

    const resolveSubjectRow = (sub: Subject, targetBranchInput: StudentBranchCode) => {
      const code = String(sub.code || '').trim().toUpperCase();
      const scheme = (sub.scheme || '2019') as Subject['scheme'];
      const regMode =
        regularMaps.pickMode(regularMaps.branchSemCounts.get(`${targetBranchInput}|${code}`)) ??
        regularMaps.pickMode(regularMaps.globalSemCounts.get(code)) ??
        queuedRegMaps.pickMode(queuedRegMaps.branchSemCounts.get(`${targetBranchInput}|${code}`)) ??
        queuedRegMaps.pickMode(queuedRegMaps.globalSemCounts.get(code));
      const suppMode =
        regularMaps.pickMode(suppBranchSemCounts.get(`${targetBranchInput}|${code}`)) ??
        regularMaps.pickMode(suppSemCounts.get(code));
      const allocSem =
        allocSemByBranchCode.get(`${targetBranchInput}|${code}`) ?? allocSemByCode.get(code);

      const curSemInput: SemesterValue | undefined =
        regMode === null &&
        suppMode === null &&
        allocSem === undefined &&
        isCommonFirstYearSwappableCode(code) &&
        parseNumericSemester(sub.semester) === 1
          ? 'Unknown'
          : sub.semester;

      const resolved = resolveSubjectSemesterAndBranch(code, {
        regularModeSemester: regMode ?? suppMode ?? undefined,
        currentSemester: curSemInput,
        allocationSemester: allocSem ?? undefined,
        currentBranch: targetBranchInput,
      });

      const bestName = this.resolveBestSubjectName(
        { ...sub, code, branchCode: resolved.branchCode },
        allocsByCode
      );
      const nextName = bestName ? bestName.name : sub.name;
      const wasMissing = !sub.name || sub.name.trim().toUpperCase() === code;
      if (bestName && wasMissing && nextName.toUpperCase() !== code) {
        filledSubjectNamesCount++;
      }

      const knownCr = getCanonicalKnownCredits(code);
      const nextCredits =
        knownCr !== null && knownCr !== 4 && Number(sub.credits) === 4
          ? knownCr
          : typeof sub.credits === 'number'
          ? sub.credits
          : getDefaultKtuCourseCredits(code);

      return {
        ...sub,
        code,
        scheme,
        name: nextName,
        credits: nextCredits,
        semester: resolved.semester,
        branchCode: resolved.branchCode,
      };
    };

    // Pass 7a: Keep/resolve subjects that already belong to a concrete (non-COMMON) branch
    this.subjects.forEach((sub) => {
      const code = String(sub.code || '').trim().toUpperCase();
      sub.code = code;
      const rawBr = normalizeStoredBranchCode(sub.branchCode);
      const inferred = inferBranchFromCourseCode(code);

      if (
        rawBr === 'COMMON' ||
        !sub.branchCode ||
        (rawBr === 'UNASSIGNED' && isSharedCommonCourse(code))
      ) {
        pendingExpand.push(sub);
        return;
      }

      const resolvedRow = resolveSubjectRow(
        sub,
        inferred && inferred !== 'COMMON' ? inferred : rawBr
      );
      const key = `${resolvedRow.code}|${resolvedRow.branchCode}|${resolvedRow.scheme}`;
      if (nextSubjectsByKey.has(key)) {
        fixedSubjectsCount++;
        return;
      }

      const changed =
        resolvedRow.semester !== sub.semester ||
        resolvedRow.branchCode !== sub.branchCode ||
        resolvedRow.name !== sub.name ||
        resolvedRow.credits !== sub.credits;
      if (changed) fixedSubjectsCount++;

      const id = makeUniqueSubjectId(sub.id, resolvedRow.code, String(resolvedRow.branchCode || 'UNASSIGNED'));
      const finalRow: Subject = { ...resolvedRow, id };
      nextSubjectsByKey.set(key, finalRow);
    });

    // Pass 7b: Expand every COMMON / unbranched shared subject individually onto concrete branches
    pendingExpand.forEach((sub) => {
      const code = String(sub.code || '').trim().toUpperCase();
      const scheme = (sub.scheme || '2019') as Subject['scheme'];
      commonSubjectsCount++;
      fixedSubjectsCount++;

      activeBranchCodes.forEach((br) => {
        const key = `${code}|${br}|${scheme}`;
        if (nextSubjectsByKey.has(key)) return;
        const resolvedRow = resolveSubjectRow(sub, br);
        const preferredId = !usedIds.has(sub.id) ? sub.id : `sub_${code}_${br}`;
        const id = makeUniqueSubjectId(preferredId, code, br);
        nextSubjectsByKey.set(key, {
          ...resolvedRow,
          id,
          credits:
            typeof resolvedRow.credits === 'number'
              ? resolvedRow.credits
              : getDefaultKtuCourseCredits(code),
          isLab: sub.isLab ?? code.includes('L'),
        });
      });
    });

    this.subjects = Array.from(nextSubjectsByKey.values());
    this.subjects.forEach((s) => {
      const code = s.code.toUpperCase();
      if (!subjectByCode.has(code)) subjectByCode.set(code, s);
      if (s.branchCode) subjectByCodeBranch.set(`${code}|${s.branchCode}`, s);
    });

    // 8. Sync allocation semesters & academic years
    let fixedAllocationsAyCount = 0;
    this.allocations.forEach((alloc) => {
      const code = alloc.subjectCode.toUpperCase();
      const validPair = getValidSemesterPairForCourseCode(code);
      const sub = subjectByCodeBranch.get(`${code}|${alloc.branchCode}`) || subjectByCode.get(code);
      const subSem = sub ? parseNumericSemester(sub.semester) : null;
      const curSem = parseNumericSemester(alloc.semester);
      if (
        subSem !== null &&
        (curSem === null || (validPair && curSem !== validPair[0] && curSem !== validPair[1]))
      ) {
        alloc.semester = subSem;
        fixedAllocationsCount++;
      } else if (curSem !== null && curSem !== alloc.semester) {
        alloc.semester = curSem;
        fixedAllocationsCount++;
      }

      const finalSem = parseNumericSemester(alloc.semester);
      const prevAy = alloc.academicYear;
      let nextAy = normalizeAcademicYearFull(prevAy);
      const normBatch = normalizeFullBatchName(alloc.batchName);
      if (normBatch !== 'Unassigned' && finalSem !== null) {
        nextAy = computeAcademicYearForBatchSem(normBatch, finalSem) || nextAy;
      }
      if (nextAy !== prevAy) {
        alloc.academicYear = nextAy;
        fixedAllocationsAyCount++;
      }
    });

    // 9. Re-derive teacher departmentCode from courses taught
    let fixedTeacherDeptCount = 0;
    this.teachers.forEach((t) => {
      const inferredDept = this.inferTeacherDepartmentFromAllocations(t.id, t.departmentCode);
      if (inferredDept && inferredDept !== t.departmentCode) {
        t.departmentCode = inferredDept;
        fixedTeacherDeptCount++;
      }
    });

    // 10. Sync canonical attempt earnedCredits & recalculate standing for ALL students cleanly
    this.attempts.forEach((att) => {
      const knownCr = getCanonicalKnownCredits(att.subjectCode);
      if (knownCr !== null && knownCr !== 4 && att.isPass && att.earnedCredits === 4) {
        att.earnedCredits = knownCr;
      }
    });
    this.students.forEach((s) => {
      this.recalculateStudentStanding(s.id, true);
    });

    // Capture AFTER report totals
    const afterStats = this.captureAuditStats();
    const unresolvedSupplementaryCount = this.getUnresolvedSupplementaryAttempts().length;

    // 11. Collect non-destructive evidence on cross-batch mismatches & lateral placeholders
    const crossBatchEvidence = this.inspectCrossBatchMismatchEvidence();
    const lateralPlaceholderCount = this.students.filter(
      (s) => /^LNIE/i.test(s.registerNumber) && isPlaceholderStudentName(s.name)
    ).length;

    try {
      localStorage.setItem(DATA_AUDIT_MIGRATION_DONE_KEY, 'true');
    } catch {
      // ignore quota errors
    }

    this.auditLogs.push({
      id: 'log_' + Date.now() + '_data_audit_v5',
      userId: 'system_migration',
      userName: 'Automatic Data Audit Migration V5',
      action: 'UPDATE',
      tableName: 'students',
      recordId: 'data_audit_v5',
      timestamp: new Date().toISOString(),
      notes: `Auto-audit V5 (${trigger}): cleaned ${cleanedNamesCount} names, fixed ${fixedSubjectsCount} subjects (${commonSubjectsCount} split to branches, ${filledSubjectNamesCount} names filled), fixed ${fixedAttemptsSemCount} attempt sems (Unknown ${beforeStats.unknownSuppCount}->${unresolvedSupplementaryCount}; sources: reg=${suppBySourceAfter.regular_attempt}, batch=${suppBySourceAfter.batch_mode}, book=${suppBySourceAfter.course_book}, code=${suppBySourceAfter.ktu_code_pattern}), T3 S7/S8 reg ${beforeStats.t3S7S8RegCount}->${afterStats.t3S7S8RegCount}, T4 S8 reg ${beforeStats.t4S8RegCount}->${afterStats.t4S8RegCount} [backup: ${backupFile}]`,
    });

    const notice: DataAuditMigrationNotice = {
      backupFile,
      cleanedNamesCount,
      cleanedNameSamples,
      fixedSubjectsCount,
      commonSubjectsCount,
      filledSubjectNamesCount,
      fixedAttemptsSemCount,
      fixedAttemptsAyCount,
      fixedGradePointsCount,
      fixedAllocationsCount,
      fixedAllocationsAyCount,
      fixedTeacherDeptCount,
      removedJunkCourses,
      unresolvedSupplementaryCount,
      suppBySourceAfter,
      beforeStats,
      afterStats,
      crossBatchEvidence,
      lateralPlaceholderCount,
      completedAt: new Date().toISOString(),
    };
    this.dataAuditMigrationNotice = notice;
    this.saveToStorage();
    return notice;
  }

  public getLastSaveError(): string | null {
    return this.lastSaveError;
  }

  public getLastPreMigrationBackup(): { key: string; json: string } | null {
    return this.lastPreMigrationBackup;
  }

  private saveToStorage() {
    const payload = this.serializeCurrentState();
    if (this.serverPersistHandler) {
      try {
        this.serverPersistHandler(payload);
        this.lastSaveError = null;
      } catch (err) {
        this.lastSaveError = err instanceof Error ? err.message : 'Failed to persist server database.';
      }
      this.notify();
      return;
    }

    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      void persistSnapshot(payload, () => this.notify()).then((res) => {
        if (!res.ok) {
          const msg = res.error || 'Failed to save database changes to backend server.';
          if (this.lastSaveError !== msg) {
            this.lastSaveError = msg;
            this.notify();
          }
        } else {
          if (typeof res.revision === 'number' && res.revision > this.lastKnownServerRevision) {
            this.lastKnownServerRevision = res.revision;
          }
          if (this.lastSaveError !== null) {
            this.lastSaveError = null;
            this.notify();
          }
        }
      });
    }
    this.notify();
  }

  public getStorageStats(): StorageStats {
    return computeStorageStats(this.serializeCurrentState());
  }

  public async getAsyncStorageStats(): Promise<StorageStats> {
    return computeAsyncStorageStats(this.serializeCurrentState());
  }

  public async migrateToIndexedDB(): Promise<boolean> {
    const ok = await migrateLocalStorageToIndexedDB(this.serializeCurrentState());
    if (ok) {
      this.lastSaveError = null;
      this.notify();
    }
    return ok;
  }

  public subscribe(listener: () => void) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notify() {
    this.listeners.forEach((l) => l());
  }

  public resetToDefault() {
    this.clearAllData();
  }

  public clearAllData() {
    clearLegacyBrowserDatabaseStorage();
    this.resetMemoryCollectionsToEmpty();
    this.lastSaveError = null;
    this.saveToStorage();
  }

  // --- Getters ---
  public getBatches(): Batch[] {
    return [...this.batches];
  }

  public getBranches(): Branch[] {
    return [...this.branches];
  }

  public getStudents(): Student[] {
    return [...this.students];
  }

  public getSubjects(): Subject[] {
    return [...this.subjects];
  }

  public getTeachers(): Teacher[] {
    return [...this.teachers].sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })
    );
  }

  public getAllocations(): TeacherAllocation[] {
    return [...this.allocations];
  }

  public getAttempts(): ResultAttempt[] {
    return [...this.attempts];
  }

  public getSemesterSummaries(): StudentSemesterSummary[] {
    return [...this.semesterSummaries];
  }

  public getEffectiveCourses(): StudentEffectiveCourse[] {
    return [...this.effectiveCourses];
  }

  public getUsers(): ManagedUser[] {
    return [...this.users];
  }

  public getAuditLogs(): AuditLog[] {
    return [...this.auditLogs].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }

  public getUploadedFiles(): UploadedFile[] {
    return [...this.uploadedFiles];
  }

  public getCurrentBatches(): string[] {
    return [...this.currentBatches];
  }

  public inferStudentStatus(
    batchName: string,
    student?: Pick<Student, 'id' | 'name' | 'registerNumber' | 'admissionNumber' | 'createdByFileName'>,
    excelAuditIdSet?: Set<string>
  ): 'active' | 'graduated' {
    const normalized = normalizeFullBatchName(batchName);
    if (!normalized || normalized === 'Unassigned') return 'active';
    const currentSet = new Set(this.currentBatches.map((b) => normalizeFullBatchName(b)));
    if (currentSet.has(normalized)) return 'active';
    if (
      student &&
      this.isExcelUploadedStudent(student, excelAuditIdSet) &&
      this.isWithin2020To2026OrCurrent(normalized, currentSet)
    ) {
      return 'active';
    }
    return 'graduated';
  }

  public setCurrentBatches(
    nextCurrentBatches: string[],
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ updatedStudents: number }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    this.pushUndoSnapshot('Update Current Batches & Sync Student Statuses');
    const unique = Array.from(new Set(nextCurrentBatches.map((b) => b.trim()).filter(Boolean)));
    this.currentBatches = unique;

    const excelIds = this.getExcelImportedStudentIdSet();
    let updatedStudents = 0;
    this.students.forEach((s) => {
      if (s.status === 'inactive') return; // preserve manual inactive
      const expected = this.inferStudentStatus(s.batchName, s, excelIds);
      if (s.status !== expected) {
        s.status = expected;
        updatedStudents++;
      }
    });

    this.appendAudit(
      adminUser,
      'UPDATE',
      'students',
      'current_batches',
      undefined,
      undefined,
      unique.join(', '),
      `Updated current batches (${unique.join(', ')}) and synced status for ${updatedStudents} student(s)`
    );
    this.saveToStorage();
    return { ok: true, data: { updatedStudents } };
  }

  // --- Full JSON Backup & Restore ---
  public exportFullBackupJson(): string {
    const stats = this.getStorageStats();
    return JSON.stringify(
      {
        format: 'ktu-result-backup-v1',
        exportedAt: new Date().toISOString(),
        storageBackend: stats.backend,
        currentBatches: this.currentBatches,
        batches: this.batches,
        branches: this.branches,
        students: this.students,
        subjects: this.subjects,
        teachers: this.teachers,
        allocations: this.allocations,
        attempts: this.attempts,
        semesterSummaries: this.semesterSummaries,
        effectiveCourses: this.effectiveCourses,
        uploadedFiles: this.uploadedFiles,
        pdfReviewQueue: this.pdfReviewQueue,
        users: this.users,
        auditLogs: this.auditLogs,
      },
      null,
      2
    );
  }

  public downloadBackupFile(prefix = 'ktu_result_backup'): string {
    if (this.pendingServerBackupFilename) {
      const savedName = this.pendingServerBackupFilename;
      this.pendingServerBackupFilename = null;
      return savedName;
    }
    const json = this.exportFullBackupJson();
    if (this.serverBackupHandler) {
      return this.serverBackupHandler(prefix, json);
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `${prefix}_${stamp}.json`;
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // ignore if DOM download unavailable
    }
    return filename;
  }

  public restoreFromBackupJson(
    jsonText: string,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ students: number; teachers: number; attempts: number }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      return { ok: false, error: 'Invalid JSON backup file.' };
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.students)) {
      return { ok: false, error: 'Backup JSON is missing required collections (students).' };
    }

    this.pushUndoSnapshot('Restore from JSON backup');
    this.applyParsedDbPayload(parsed);
    this.appendAudit(
      adminUser,
      'BULK_INGEST',
      'system_restore',
      'backup_restore',
      undefined,
      undefined,
      undefined,
      `Restored database backup (${this.students.length} students, ${this.teachers.length} teachers, ${this.attempts.length} result attempts)`
    );
    this.runAutomaticTeacherMigrationIfNeeded('restore');
    this.runAutomaticCyberMigrationIfNeeded('restore');
    this.runAutomaticXlsxStudentStatusMigrationIfNeeded('restore');
    this.runAutomaticDataAuditMigrationIfNeeded('restore');
    this.saveToStorage();
    return {
      ok: true,
      data: {
        students: this.students.length,
        teachers: this.teachers.length,
        attempts: this.attempts.length,
      },
    };
  }

  // --- Subject-Faculty Allocation Helper ---
  public getPrimaryAllocationForSubject(subjectCode: string, branchCode?: string): TeacherAllocation | undefined {
    const codeUpper = String(subjectCode || '').trim().toUpperCase();
    const normTargetBranch = branchCode ? normalizeStoredBranchCode(branchCode) : '';
    const hasSpecificBranch =
      Boolean(normTargetBranch) && normTargetBranch !== 'UNASSIGNED' && normTargetBranch !== 'COMMON';

    const matches = this.allocations.filter((a) => {
      if (String(a.subjectCode || '').trim().toUpperCase() !== codeUpper) return false;
      if (!hasSpecificBranch) return true;
      return normalizeStoredBranchCode(a.branchCode) === normTargetBranch;
    });

    if (matches.length === 0) {
      if (hasSpecificBranch) return undefined;
      return this.allocations.find((a) => String(a.subjectCode || '').trim().toUpperCase() === codeUpper);
    }

    const currentSet = new Set(this.currentBatches.map((b) => normalizeFullBatchName(b)));
    return (
      matches.find((a) => currentSet.has(normalizeFullBatchName(a.batchName)) && a.isMainFaculty) ||
      matches.find((a) => currentSet.has(normalizeFullBatchName(a.batchName))) ||
      matches.find((a) => a.isMainFaculty) ||
      matches[0]
    );
  }

  public getPdfReviewQueue(includeResolved: boolean = false): PdfReviewItem[] {
    if (includeResolved) return [...this.pdfReviewQueue];
    return this.pdfReviewQueue.filter((item) => item.status === 'pending');
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public getUndoLabel(): string | null {
    if (this.undoStack.length === 0) return null;
    return this.undoStack[this.undoStack.length - 1].label;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public getRedoLabel(): string | null {
    if (this.redoStack.length === 0) return null;
    return this.redoStack[this.redoStack.length - 1].label;
  }

  // --- Branch Detection & Auto-Fix ---
  public previewStudentBranchFixes(): StudentBranchFixPreview[] {
    const fixes: StudentBranchFixPreview[] = [];
    for (const st of this.students) {
      const detected = detectBranchFromRegNo(st.registerNumber);
      if (detected && st.branchCode !== detected) {
        fixes.push({
          studentId: st.id,
          registerNumber: st.registerNumber,
          admissionNumber: st.admissionNumber,
          name: st.name,
          oldBranch: st.branchCode || '(Missing)',
          newBranch: detected,
        });
      }
    }
    return fixes.sort((a, b) => a.registerNumber.localeCompare(b.registerNumber));
  }

  public applyStudentBranchFixes(
    studentIds: string[] | null,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ updatedCount: number; items: StudentBranchFixPreview[]; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const candidates = this.previewStudentBranchFixes();
    const chosen = studentIds ? candidates.filter((c) => studentIds.includes(c.studentId)) : candidates;
    if (chosen.length === 0) {
      return { ok: true, data: { updatedCount: 0, items: [], backupFile: '' } };
    }

    const backupFile = this.downloadBackupFile('ktu_pre_branch_fix');
    this.pushUndoSnapshot(`Auto-fix branch for ${chosen.length} student(s)`);
    for (const fix of chosen) {
      const stu = this.students.find((s) => s.id === fix.studentId);
      if (!stu) continue;
      const oldBranch = stu.branchCode || '';
      stu.branchCode = fix.newBranch;
      this.appendAudit(
        adminUser,
        'UPDATE',
        'students',
        stu.id,
        'branchCode',
        oldBranch,
        fix.newBranch,
        `Auto-fixed branch from register number ${stu.registerNumber}: ${oldBranch || 'Missing'} -> ${fix.newBranch}`
      );
    }
    this.saveToStorage();
    return { ok: true, data: { updatedCount: chosen.length, items: chosen, backupFile } };
  }

  // --- Live Standing Calculation (pure, usable for unsaved spreadsheet previews) ---
  public computeLiveStudentStanding(
    attemptsForStudent: ResultAttempt[],
    batchName?: string
  ): LiveStudentStanding {
    const batch = batchName ? this.batches.find((b) => b.name === batchName) : undefined;
    const scheme = batch?.regulationScheme || '2019';
    const sorted = [...attemptsForStudent].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );

    const subjectMap: Record<string, ResultAttempt[]> = {};
    sorted.forEach((att) => {
      const code = String(att.subjectCode || '').trim().toUpperCase();
      if (!code) return;
      if (!subjectMap[code]) subjectMap[code] = [];
      subjectMap[code].push(att);
    });

    const semStats: Record<
      number,
      {
        registered: number;
        passed: number;
        backlogs: number;
        regPoints: number;
        regCredits: number;
        effPoints: number;
        effCredits: number;
      }
    > = {};
    for (let sem = 1; sem <= 8; sem++) {
      semStats[sem] = {
        registered: 0,
        passed: 0,
        backlogs: 0,
        regPoints: 0,
        regCredits: 0,
        effPoints: 0,
        effCredits: 0,
      };
    }

    let totalPoints = 0;
    let totalCredits = 0;
    let activeBacklogsTotal = 0;

    const inferredBranch =
      detectBranchFromRegNo(attemptsForStudent[0]?.registerNumber) || undefined;

    Object.keys(subjectMap).forEach((code) => {
      const subAttempts = subjectMap[code];
      const subject =
        (inferredBranch
          ? this.subjects.find((s) => s.code.toUpperCase() === code && s.branchCode === inferredBranch && s.scheme === scheme) ||
            this.subjects.find((s) => s.code.toUpperCase() === code && s.branchCode === inferredBranch)
          : undefined) ||
        this.subjects.find((s) => s.code.toUpperCase() === code && s.scheme === scheme) ||
        this.subjects.find((s) => s.code.toUpperCase() === code);
      const credits = subject ? Number(subject.credits) : getDefaultKtuCourseCredits(code);
      const regularSem = subAttempts
        .filter((a) => this.isRegularAttempt(a))
        .map((a) => parseNumericSemester(a.semester))
        .find((s): s is number => s !== null);
      const anyAttemptSem = subAttempts
        .map((a) => parseNumericSemester(a.semester))
        .find((s): s is number => s !== null);
      const numericSem: number | null = regularSem ?? anyAttemptSem ?? null;
      const semBucket = numericSem !== null ? semStats[numericSem] : null;

      if (semBucket) {
        semBucket.registered += 1;
        semBucket.effCredits += credits;
      }

      const resolved = subAttempts.map((att) => {
        const info = this.getGradePointsForScheme(att.grade, scheme);
        return { att, points: info.points, isPass: info.isPass };
      });

      const passed = resolved.filter((r) => r.isPass);
      const bestPass =
        passed.length > 0
          ? passed.reduce((best, curr) => (curr.points >= best.points ? curr : best))
          : null;

      const regularAttempt = resolved.find((r) => this.isRegularAttempt(r.att));
      if (regularAttempt && semBucket) {
        semBucket.regCredits += credits;
        if (regularAttempt.isPass) {
          semBucket.regPoints += regularAttempt.points * credits;
        }
      }

      if (bestPass) {
        totalPoints += bestPass.points * credits;
        totalCredits += credits;
        if (semBucket) {
          semBucket.passed += 1;
          semBucket.effPoints += bestPass.points * credits;
        }
      } else {
        activeBacklogsTotal++;
        totalCredits += credits;
        if (semBucket) {
          semBucket.backlogs += 1;
        }
      }
    });

    const semesters: LiveSemesterStanding[] = [];
    let cumPoints = 0;
    let cumCredits = 0;
    for (let sem = 1; sem <= 8; sem++) {
      const bucket = semStats[sem];
      if (bucket.registered > 0) {
        cumPoints += bucket.effPoints;
        cumCredits += bucket.effCredits;
        semesters.push({
          semester: sem,
          regularSgpa: bucket.regCredits > 0 ? Number((bucket.regPoints / bucket.regCredits).toFixed(2)) : 0,
          effectiveSgpa: bucket.effCredits > 0 ? Number((bucket.effPoints / bucket.effCredits).toFixed(2)) : 0,
          cgpa: cumCredits > 0 ? Number((cumPoints / cumCredits).toFixed(2)) : 0,
          totalRegistered: bucket.registered,
          totalPassed: bucket.passed,
          activeBacklogs: bucket.backlogs,
        });
      }
    }

    return {
      cgpa: totalCredits > 0 ? Number((totalPoints / totalCredits).toFixed(2)) : 0,
      totalBacklogs: activeBacklogsTotal,
      totalCourses: Object.keys(subjectMap).length,
      semesters,
    };
  }

  private getGradePointsForScheme(grade: GradeLetter, _scheme: string): { points: number; isPass: boolean } {
    const info = KTU_SCHEME_2019.grades[grade];
    if (info) {
      return { points: info.points, isPass: info.isPass };
    }
    const clean = String(grade || '').trim().toUpperCase();
    if (clean === 'AB' || clean === 'ABSENT') return { points: 0, isPass: false };
    const matched = (KTU_SCHEME_2019.grades as Record<string, { points: number; isPass: boolean }>)[clean];
    if (matched) {
      return { points: matched.points, isPass: matched.isPass };
    }
    return { points: 0, isPass: false };
  }

  // --- Recalculate Student Effective Standing, Course Standing & Semester Summaries ---
  public recalculateStudentStanding(studentId: string, skipSave: boolean = false) {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) return;

    const batch = this.batches.find((b) => b.name === student.batchName);
    const scheme = batch?.regulationScheme || '2019';

    const studentAttempts = this.attempts
      .filter((a) => a.studentId === studentId)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    // Group attempts by subjectCode
    const subjectMap: Record<string, ResultAttempt[]> = {};
    studentAttempts.forEach((att) => {
      const code = String(att.subjectCode || '').trim().toUpperCase();
      if (!code) return;
      if (!subjectMap[code]) subjectMap[code] = [];
      subjectMap[code].push(att);
    });

    // Clear old effective courses & semester summaries for this student before rebuilding
    this.effectiveCourses = this.effectiveCourses.filter((e) => e.studentId !== studentId);
    this.semesterSummaries = this.semesterSummaries.filter((sum) => sum.studentId !== studentId);

    let totalPoints = 0;
    let totalCredits = 0;
    const backlogsBySem: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };
    let activeBacklogsTotal = 0;

    const semStats: Record<
      number,
      {
        registered: number;
        passed: number;
        backlogs: number;
        regPoints: number;
        regCredits: number;
        effPoints: number;
        effCredits: number;
      }
    > = {};

    for (let sem = 1; sem <= 8; sem++) {
      semStats[sem] = {
        registered: 0,
        passed: 0,
        backlogs: 0,
        regPoints: 0,
        regCredits: 0,
        effPoints: 0,
        effCredits: 0,
      };
    }

    Object.keys(subjectMap).forEach((code) => {
      const subAttempts = subjectMap[code];
      const subject =
        this.subjects.find((s) => s.code.toUpperCase() === code && s.branchCode === student.branchCode && s.scheme === scheme) ||
        this.subjects.find((s) => s.code.toUpperCase() === code && s.branchCode === student.branchCode) ||
        this.subjects.find((s) => s.code.toUpperCase() === code && s.scheme === scheme) ||
        this.subjects.find((s) => s.code.toUpperCase() === code);
      const credits = subject ? Number(subject.credits) : getDefaultKtuCourseCredits(code);
      const regularSem = subAttempts
        .filter((a) => this.isRegularAttempt(a))
        .map((a) => parseNumericSemester(a.semester))
        .find((s): s is number => s !== null);
      const anyAttemptSem = subAttempts
        .map((a) => parseNumericSemester(a.semester))
        .find((s): s is number => s !== null);
      const numericSem: number | null = regularSem ?? anyAttemptSem ?? null;
      const semBucket = numericSem !== null ? semStats[numericSem] : null;

      if (semBucket) {
        semBucket.registered += 1;
        semBucket.effCredits += credits;
      }

      const resolved = subAttempts.map((att) => {
        const info = this.getGradePointsForScheme(att.grade, scheme);
        return { att, points: info.points, isPass: info.isPass };
      });

      const latestAttempt = resolved[resolved.length - 1];
      const passedAttempts = resolved.filter((r) => r.isPass);
      const bestPassAttempt =
        passedAttempts.length > 0
          ? passedAttempts.reduce((best, curr) => (curr.points >= best.points ? curr : best))
          : null;

      // Regular sitting SGPA contribution
      const regularAttempt = resolved.find((r) => this.isRegularAttempt(r.att));
      if (regularAttempt && semBucket) {
        semBucket.regCredits += credits;
        if (regularAttempt.isPass) {
          semBucket.regPoints += regularAttempt.points * credits;
        }
      }

      if (bestPassAttempt) {
        totalPoints += bestPassAttempt.points * credits;
        totalCredits += credits;
        if (semBucket) {
          semBucket.passed += 1;
          semBucket.effPoints += bestPassAttempt.points * credits;
        }

        this.effectiveCourses.push({
          studentId,
          subjectCode: code,
          latestAttemptId: latestAttempt.att.id,
          bestGrade: bestPassAttempt.att.grade,
          isCleared: true,
          attemptsCount: subAttempts.length,
        });
      } else {
        if (numericSem !== null) {
          backlogsBySem[numericSem] = (backlogsBySem[numericSem] || 0) + 1;
        }
        activeBacklogsTotal++;
        totalCredits += credits;
        if (semBucket) {
          semBucket.backlogs += 1;
        }

        this.effectiveCourses.push({
          studentId,
          subjectCode: code,
          latestAttemptId: latestAttempt.att.id,
          bestGrade: latestAttempt.att.grade,
          isCleared: false,
          attemptsCount: subAttempts.length,
        });
      }
    });

    student.totalBacklogs = activeBacklogsTotal;
    student.backlogsBySemester = backlogsBySem;
    student.totalCoursesRegistered = Object.keys(subjectMap).length;
    student.currentCgpa = totalCredits > 0 ? Number((totalPoints / totalCredits).toFixed(2)) : 0.0;

    // Build cumulative semester summaries
    let cumPoints = 0;
    let cumCredits = 0;
    for (let sem = 1; sem <= 8; sem++) {
      const bucket = semStats[sem];
      if (bucket.registered > 0) {
        cumPoints += bucket.effPoints;
        cumCredits += bucket.effCredits;
        const regSgpa = bucket.regCredits > 0 ? Number((bucket.regPoints / bucket.regCredits).toFixed(2)) : 0;
        const effSgpa = bucket.effCredits > 0 ? Number((bucket.effPoints / bucket.effCredits).toFixed(2)) : 0;
        const cumCgpa = cumCredits > 0 ? Number((cumPoints / cumCredits).toFixed(2)) : 0;

        this.semesterSummaries.push({
          id: `${studentId}_S${sem}`,
          studentId,
          registerNumber: student.registerNumber,
          semester: sem,
          regularSgpa: regSgpa,
          effectiveSgpa: effSgpa,
          cgpa: cumCgpa,
          totalRegistered: bucket.registered,
          totalPassed: bucket.passed,
          activeBacklogs: bucket.backlogs,
          hasAllPass: bucket.backlogs === 0,
        });
      }
    }

    if (!skipSave) {
      this.saveToStorage();
    }
  }

  // --- Manual Edits (Admin) ---
  public updateStudentGrade(
    attemptId: string,
    newGrade: GradeLetter,
    adminUser: { id: string; name: string }
  ) {
    const attempt = this.attempts.find((a) => a.id === attemptId);
    if (!attempt) return;

    const oldGrade = attempt.grade;
    const schemeInfo = KTU_SCHEME_2019.grades[newGrade] || { points: 0, isPass: false };

    attempt.grade = newGrade;
    attempt.gradePoint = schemeInfo.points;
    attempt.isPass = schemeInfo.isPass;
    const stu = this.students.find((s) => s.id === attempt.studentId);
    const subject =
      this.subjects.find((s) => s.code === attempt.subjectCode && stu && s.branchCode === stu.branchCode) ||
      this.subjects.find((s) => s.code === attempt.subjectCode);
    attempt.earnedCredits = schemeInfo.isPass
      ? subject
        ? subject.credits
        : getDefaultKtuCourseCredits(attempt.subjectCode)
      : 0;

    // Log to audit trail
    this.auditLogs.push({
      id: 'log_' + Date.now(),
      userId: adminUser.id,
      userName: adminUser.name,
      action: 'UPDATE',
      tableName: 'result_attempts',
      recordId: attemptId,
      field: 'grade',
      oldValue: oldGrade,
      newValue: newGrade,
      timestamp: new Date().toISOString(),
      notes: `Updated grade for student ${attempt.registerNumber} in ${attempt.subjectCode} from ${oldGrade} to ${newGrade}`,
    });

    this.recalculateStudentStanding(attempt.studentId);
    this.saveToStorage();
  }

  public updateStudentDetails(
    studentId: string,
    updates: Partial<Pick<Student, 'name' | 'admissionNumber' | 'branchCode' | 'batchName' | 'status' | 'division'>>,
    adminUser: { id: string; name: string }
  ) {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) return;

    const changes: string[] = [];
    if (updates.name !== undefined && updates.name !== student.name) {
      changes.push(`Name: ${student.name} -> ${updates.name}`);
      student.name = updates.name;
    }
    if (updates.admissionNumber !== undefined && updates.admissionNumber !== student.admissionNumber) {
      changes.push(`Admission No: ${student.admissionNumber || '—'} -> ${updates.admissionNumber}`);
      student.admissionNumber = updates.admissionNumber;
    }
    if (updates.branchCode && updates.branchCode !== student.branchCode) {
      changes.push(`Branch: ${student.branchCode} -> ${updates.branchCode}`);
      student.branchCode = updates.branchCode;
    }
    if (updates.status && updates.status !== student.status) {
      changes.push(`Status: ${student.status} -> ${updates.status}`);
      student.status = updates.status;
    }
    if (updates.division !== undefined && updates.division !== student.division) {
      changes.push(`Division: ${student.division || '—'} -> ${updates.division}`);
      student.division = updates.division;
    }

    if (changes.length > 0) {
      this.auditLogs.push({
        id: 'log_' + Date.now(),
        userId: adminUser.id,
        userName: adminUser.name,
        action: 'UPDATE',
        tableName: 'students',
        recordId: studentId,
        timestamp: new Date().toISOString(),
        notes: changes.join(', '),
      });
      this.saveToStorage();
    }
  }

  public assignRegisterNumber(
    studentId: string,
    newRegNo: string,
    adminUser: { id: string; name: string }
  ): { merged: boolean; message: string } {
    const cleanReg = newRegNo.trim().toUpperCase();
    const student = this.students.find((s) => s.id === studentId);
    if (!student) {
      return { merged: false, message: 'Student record not found' };
    }
    if (!REG_NO_REGEX.test(cleanReg)) {
      return { merged: false, message: 'Invalid format (expected e.g. NIE22CS001 or LNIE22CS001)' };
    }

    const existingOwner = this.students.find(
      (s) => s.id !== studentId && s.registerNumber.toUpperCase() === cleanReg
    );

    const now = new Date().toISOString();
    if (existingOwner) {
      // Merge pending Excel record into PDF-ingested owner while preserving all marks & attempts
      const oldAdm = existingOwner.admissionNumber || '—';
      if (student.admissionNumber && !existingOwner.admissionNumber) {
        existingOwner.admissionNumber = student.admissionNumber;
      }
      this.attempts.forEach((att) => {
        if (att.studentId === student.id) {
          att.studentId = existingOwner.id;
          att.registerNumber = existingOwner.registerNumber;
        }
      });
      this.students = this.students.filter((s) => s.id !== student.id);
      this.auditLogs.push({
        id: 'log_' + Date.now(),
        userId: adminUser.id,
        userName: adminUser.name,
        action: 'UPDATE',
        tableName: 'students',
        recordId: existingOwner.id,
        field: 'verification_merge',
        oldValue: oldAdm,
        newValue: existingOwner.admissionNumber || cleanReg,
        timestamp: now,
        notes: `Verified & linked pending record "${student.name}" (${student.admissionNumber || '—'}) into ${existingOwner.registerNumber}`,
      });
      this.recalculateStudentStanding(existingOwner.id);
      this.saveToStorage();
      return { merged: true, message: `Linked to existing student ${existingOwner.registerNumber}` };
    }

    const oldReg = student.registerNumber;
    student.registerNumber = cleanReg;
    this.attempts.forEach((att) => {
      if (att.studentId === student.id) {
        att.registerNumber = cleanReg;
      }
    });
    this.auditLogs.push({
      id: 'log_' + Date.now(),
      userId: adminUser.id,
      userName: adminUser.name,
      action: 'UPDATE',
      tableName: 'students',
      recordId: student.id,
      field: 'registerNumber',
      oldValue: oldReg,
      newValue: cleanReg,
      timestamp: now,
      notes: `Verified Register Number for ${student.name}: ${oldReg} -> ${cleanReg}`,
    });
    this.saveToStorage();
    return { merged: false, message: `Assigned ${cleanReg} to ${student.name}` };
  }

  public recalculateAllStandings(adminUser: { id: string; name: string }): number {
    this.students.forEach((s) => {
      this.recalculateStudentStanding(s.id);
    });
    this.auditLogs.push({
      id: 'log_' + Date.now(),
      userId: adminUser.id,
      userName: adminUser.name,
      action: 'UPDATE',
      tableName: 'students',
      recordId: 'all',
      timestamp: new Date().toISOString(),
      notes: `Verified and recalculated CGPA/backlog standing for ${this.students.length} students`,
    });
    this.saveToStorage();
    return this.students.length;
  }

  public updateTeacherDetails(
    teacherId: string,
    updates: Partial<Pick<Teacher, 'name' | 'contactNumber' | 'email' | 'departmentCode'>>,
    adminUser: { id: string; name: string }
  ) {
    const teacher = this.teachers.find((t) => t.id === teacherId);
    if (!teacher) return;

    if (updates.name) teacher.name = updates.name;
    if (updates.contactNumber) teacher.contactNumber = updates.contactNumber;
    if (updates.email) teacher.email = updates.email;
    if (updates.departmentCode) teacher.departmentCode = updates.departmentCode;

    this.auditLogs.push({
      id: 'log_' + Date.now(),
      userId: adminUser.id,
      userName: adminUser.name,
      action: 'UPDATE',
      tableName: 'teachers',
      recordId: teacherId,
      timestamp: new Date().toISOString(),
      notes: `Updated teacher record for ${teacher.name} (${teacher.ktuFacultyId})`,
    });
    this.saveToStorage();
  }

  private upsertIngestedSubjects(incoming: Subject[]) {
    const usedIds = new Set(this.subjects.map((s) => s.id));
    const concreteBranches = this.getConcreteCollegeBranchCodes();

    const makeUniqueId = (preferred: string, code: string, branch: string): string => {
      if (preferred && !usedIds.has(preferred)) {
        usedIds.add(preferred);
        return preferred;
      }
      const base = branch !== 'UNASSIGNED' ? `sub_${code}_${branch}` : `sub_${code}`;
      if (!usedIds.has(base)) {
        usedIds.add(base);
        return base;
      }
      let idx = 2;
      while (usedIds.has(`${base}_${idx}`)) idx++;
      const out = `${base}_${idx}`;
      usedIds.add(out);
      return out;
    };

    incoming
      .filter((sub) => isValidKtuCourseCode(sub.code))
      .forEach((sub) => {
        const codeUpper = sub.code.trim().toUpperCase();
        const rawNormBranch = normalizeStoredBranchCode(sub.branchCode);
        const cleanSubName = cleanCourseNameNoise(sub.name, codeUpper);
        const richerName =
          (cleanSubName && cleanSubName.toUpperCase() !== codeUpper ? cleanSubName : '') ||
          this.allocations.find(
            (a) =>
              a.subjectCode === codeUpper &&
              a.subjectName &&
              a.subjectName.toUpperCase() !== codeUpper
          )?.subjectName ||
          this.subjects.find(
            (e) => e.code === codeUpper && e.name && e.name.toUpperCase() !== codeUpper
          )?.name ||
          cleanSubName ||
          sub.name;

        // Backfill real course names across any existing placeholder subjects/allocations of the same code
        if (richerName && richerName.toUpperCase() !== codeUpper) {
          this.subjects.forEach((e) => {
            if (e.code === codeUpper && (!e.name || e.name.trim().toUpperCase() === e.code.toUpperCase())) {
              e.name = richerName;
            }
          });
          this.allocations.forEach((a) => {
            if (a.subjectCode === codeUpper && (!a.subjectName || a.subjectName.trim().toUpperCase() === a.subjectCode.toUpperCase())) {
              a.subjectName = richerName;
            }
          });
        }

        const parsedSem = parseNumericSemester(sub.semester);
        const targetBranches: StudentBranchCode[] =
          rawNormBranch === 'COMMON' || (rawNormBranch === 'UNASSIGNED' && isSharedCommonCourse(codeUpper))
            ? concreteBranches
            : [rawNormBranch];

        targetBranches.forEach((targetBranch) => {
          const scheme = (sub.scheme || '2019') as Subject['scheme'];
          const exact = this.subjects.find(
            (e) =>
              e.code === codeUpper &&
              e.scheme === scheme &&
              normalizeStoredBranchCode(e.branchCode) === targetBranch
          );
          if (exact) {
            if ((!exact.name || exact.name.toUpperCase() === exact.code.toUpperCase()) && richerName && richerName.toUpperCase() !== exact.code.toUpperCase()) {
              exact.name = richerName;
            }
            if (!isNumericSemester(parseNumericSemester(exact.semester)) && isNumericSemester(parsedSem)) {
              exact.semester = parsedSem!;
            }
            return;
          }

          if (targetBranch !== 'UNASSIGNED') {
            const unassignedPlaceholder = this.subjects.find(
              (e) =>
                e.code === codeUpper &&
                e.scheme === scheme &&
                normalizeStoredBranchCode(e.branchCode) === 'UNASSIGNED'
            );
            if (unassignedPlaceholder) {
              unassignedPlaceholder.branchCode = targetBranch;
              if ((!unassignedPlaceholder.name || unassignedPlaceholder.name.toUpperCase() === codeUpper) && richerName) {
                unassignedPlaceholder.name = richerName;
              }
              if (!isNumericSemester(parseNumericSemester(unassignedPlaceholder.semester)) && isNumericSemester(parsedSem)) {
                unassignedPlaceholder.semester = parsedSem!;
              }
              return;
            }
          }

          const uniqueId = makeUniqueId(sub.id, codeUpper, targetBranch);
          this.subjects.push({
            ...sub,
            id: uniqueId,
            code: codeUpper,
            scheme,
            semester: parsedSem ?? sub.semester,
            branchCode: targetBranch,
            name: richerName,
          });
        });
      });
  }

  public findUploadedFileByHash(fileHash: string): UploadedFile | undefined {
    const target = String(fileHash || '').trim().toLowerCase();
    if (!target) return undefined;
    return this.uploadedFiles.find(
      (f) =>
        String(f.fileHash || '').toLowerCase() === target &&
        (f.recordsParsed || 0) > 0 &&
        (f.status === 'success' || (f.status as string) === 'Ingested')
    );
  }

  private upsertIdempotentAttempt(
    att: ResultAttempt,
    sourceFileId?: string
  ): 'added' | 'updated' | 'skipped' {
    const normCode = String(att.subjectCode || '').trim().toUpperCase();
    const normSem = String(att.semester ?? 'Unknown').trim().toUpperCase();
    const normSession = String(att.examMonthYear || 'Unknown Session').trim().toLowerCase();
    const normReg = String(att.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');

    const existing = this.attempts.find((e) => {
      const eReg = String(e.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      const sameStudent =
        e.studentId === att.studentId ||
        (normReg !== '' && !PENDING_REG_REGEX.test(normReg) && eReg === normReg);
      if (!sameStudent) return false;
      if (String(e.subjectCode || '').trim().toUpperCase() !== normCode) return false;
      if (String(e.semester ?? 'Unknown').trim().toUpperCase() !== normSem) return false;
      if (e.attemptType !== att.attemptType) return false;
      if (att.attemptType === 'regular') return true;
      const eSession = String(e.examMonthYear || 'Unknown Session').trim().toLowerCase();
      return (
        eSession === normSession ||
        eSession === 'unknown session' ||
        normSession === 'unknown session'
      );
    });

    if (existing) {
      if (att.studentId && existing.studentId !== att.studentId && this.students.some((s) => s.id === att.studentId)) {
        existing.studentId = att.studentId;
      }
      if (normReg && !PENDING_REG_REGEX.test(normReg)) {
        existing.registerNumber = normReg;
      }
      const nextAy =
        (!existing.academicYear || existing.academicYear === 'Unassigned') &&
        att.academicYear &&
        att.academicYear !== 'Unassigned'
          ? att.academicYear
          : existing.academicYear;
      const nextSession =
        (!existing.examMonthYear || existing.examMonthYear === 'Unknown Session') &&
        att.examMonthYear &&
        att.examMonthYear !== 'Unknown Session'
          ? att.examMonthYear
          : existing.examMonthYear;

      const changed =
        existing.grade !== att.grade ||
        existing.gradePoint !== att.gradePoint ||
        existing.isPass !== att.isPass ||
        existing.earnedCredits !== att.earnedCredits ||
        nextAy !== existing.academicYear ||
        nextSession !== existing.examMonthYear;

      if (!changed) {
        return 'skipped';
      }

      existing.grade = att.grade;
      existing.gradePoint = att.gradePoint;
      existing.isPass = att.isPass;
      existing.earnedCredits = att.earnedCredits;
      existing.academicYear = nextAy;
      existing.examMonthYear = nextSession;
      if (att.semesterSource) existing.semesterSource = att.semesterSource;
      existing.timestamp = att.timestamp || existing.timestamp;
      if (sourceFileId) existing.sourceFileId = sourceFileId;
      return 'updated';
    }

    this.attempts.push({
      ...att,
      registerNumber: normReg || att.registerNumber,
      subjectCode: normCode,
      sourceFileId: att.sourceFileId || sourceFileId,
    });
    return 'added';
  }

  // --- Ingestion Record Adders ---
  public addIngestedData(data: {
    students?: Student[];
    subjects?: Subject[];
    teachers?: Teacher[];
    allocations?: TeacherAllocation[];
    attempts?: ResultAttempt[];
    file: UploadedFile;
    adminUser: { id: string; name: string };
    forceReingest?: boolean;
  }): {
    duplicateHandled: boolean;
    attemptsAdded: number;
    attemptsUpdated: number;
    attemptsSkipped: number;
    message?: string;
  } {
    const duplicateFile = !data.forceReingest ? this.findUploadedFileByHash(data.file.fileHash) : undefined;
    if (duplicateFile) {
      return {
        duplicateHandled: true,
        attemptsAdded: 0,
        attemptsUpdated: 0,
        attemptsSkipped: data.attempts?.length || duplicateFile.recordsParsed || 0,
        message: `Duplicate file "${data.file.fileName}" matches previously ingested "${duplicateFile.fileName}". Insertion skipped.`,
      };
    }

    const studentIdRemap = new Map<string, string>();
    if (data.students) {
      data.students.forEach((s) => {
        const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
        const normalizedBranch = normalizeStoredBranchCode(s.branchCode, regUpper);
        const existingIdx = this.students.findIndex(
          (e) => e.registerNumber.toUpperCase() === regUpper
        );
        if (existingIdx >= 0) {
          const cur = this.students[existingIdx];
          studentIdRemap.set(s.id, cur.id);
          const curBranch = normalizeStoredBranchCode(cur.branchCode, cur.registerNumber);
          // Merge ONLY empty/placeholder fields; never overwrite real name or admission number with blanks/placeholders
          const nextName =
            (!cur.name || isPlaceholderStudentName(cur.name)) && s.name && !isPlaceholderStudentName(s.name)
              ? s.name
              : cur.name;
          const nextAdm = cur.admissionNumber || s.admissionNumber || undefined;
          const nextBranch =
            (!curBranch || curBranch === 'UNASSIGNED') && normalizedBranch && normalizedBranch !== 'UNASSIGNED'
              ? normalizedBranch
              : curBranch;
          const nextBatch =
            (!cur.batchName || cur.batchName === 'Unassigned') && s.batchName && s.batchName !== 'Unassigned'
              ? s.batchName
              : cur.batchName;
          this.students[existingIdx] = {
            ...cur,
            registerNumber: regUpper || cur.registerNumber,
            name: nextName,
            admissionNumber: nextAdm,
            branchCode: nextBranch,
            batchName: nextBatch,
          };
        } else {
          const newStu: Student = {
            ...s,
            registerNumber: regUpper || s.registerNumber,
            branchCode: normalizedBranch,
            status: s.status || this.inferStudentStatus(s.batchName, s),
          };
          this.students.push(newStu);
          studentIdRemap.set(s.id, newStu.id);
        }
      });
    }

    if (data.subjects) {
      this.upsertIngestedSubjects(data.subjects);
    }

    // Track teacher id remapping when matched by normalized name
    const teacherIdRemap = new Map<string, string>();
    if (data.teachers) {
      data.teachers.forEach((t) => {
        const normalizedDept = normalizeStoredBranchCode(t.departmentCode);
        const cleanName = cleanCorruptedFacultyName(t.name) || t.name;
        const cleanKtu = String(t.ktuFacultyId || '').trim().toUpperCase();
        const normName = normalizePersonName(cleanName);
        let existing =
          cleanKtu && !cleanKtu.startsWith('NO-ID')
            ? this.teachers.find((e) => e.ktuFacultyId.toUpperCase() === cleanKtu)
            : undefined;
        if (!existing && normName) {
          existing = this.teachers.find((e) => normalizePersonName(e.name) === normName);
        }

        if (existing) {
          teacherIdRemap.set(t.id, existing.id);
          if (isCorruptedTeacherName(existing.name)) {
            existing.name = cleanCorruptedFacultyName(existing.name) || cleanName;
          }
          if ((!existing.ktuFacultyId || existing.ktuFacultyId.startsWith('NO-ID')) && cleanKtu && !cleanKtu.startsWith('NO-ID')) {
            existing.ktuFacultyId = cleanKtu;
          }
          if ((!existing.departmentCode || existing.departmentCode === 'UNASSIGNED') && normalizedDept && normalizedDept !== 'UNASSIGNED') {
            existing.departmentCode = normalizedDept;
          }
          if (!existing.contactNumber && t.contactNumber) existing.contactNumber = t.contactNumber;
          if (t.email && (!existing.email || /\.[a-z]{2,4}\d+$/i.test(existing.email))) {
            existing.email = t.email;
          }
        } else {
          this.teachers.push({ ...t, departmentCode: normalizedDept, name: cleanName });
          teacherIdRemap.set(t.id, t.id);
        }
      });
    }

    if (data.allocations) {
      data.allocations
        .filter((alloc) => isValidKtuCourseCode(alloc.subjectCode))
        .forEach((alloc) => {
          const codeUpper = alloc.subjectCode.trim().toUpperCase();
          const normalizedAllocBranch = normalizeStoredBranchCode(alloc.branchCode);
          const mappedTeacherId = teacherIdRemap.get(alloc.teacherId) || alloc.teacherId;
          const cleanedAllocName = cleanCourseNameNoise(alloc.subjectName, codeUpper);
          const existing = this.allocations.find(
            (a) =>
              a.teacherId === mappedTeacherId &&
              a.subjectCode === codeUpper &&
              a.branchCode === normalizedAllocBranch &&
              a.batchName === alloc.batchName &&
              a.semester === alloc.semester &&
              a.academicYear === alloc.academicYear
          );
          if (existing) {
            Object.assign(existing, {
              ...alloc,
              subjectCode: codeUpper,
              branchCode: normalizedAllocBranch,
              subjectName: cleanedAllocName,
              id: existing.id,
              teacherId: mappedTeacherId,
            });
          } else {
            this.allocations.push({
              ...alloc,
              subjectCode: codeUpper,
              branchCode: normalizedAllocBranch,
              subjectName: cleanedAllocName,
              teacherId: mappedTeacherId,
            });
          }
        });
    }

    let attemptsAdded = 0;
    let attemptsUpdated = 0;
    let attemptsSkipped = 0;
    if (data.attempts) {
      const affectedStudents = new Set<string>();
      const regularMaps = this.buildRegularAttemptMaps();
      const allocSemByCode = this.buildAllocSemByCode();
      const stuById = regularMaps.stuById;
      const stuByReg = new Map<string, Student>();
      this.students.forEach((s) => {
        const r = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
        if (r && !stuByReg.has(r)) stuByReg.set(r, s);
      });

      data.attempts
        .filter((att) => isValidKtuCourseCode(att.subjectCode))
        .forEach((att) => {
          const codeUpper = att.subjectCode.trim().toUpperCase();
          const regUpper = String(att.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
          const mappedId = studentIdRemap.get(att.studentId) || att.studentId;
          const stu =
            stuById.get(mappedId) ||
            (regUpper ? stuByReg.get(regUpper) : undefined);
          const resolvedStudentId = stu ? stu.id : mappedId;
          const resolvedRegNo = stu ? stu.registerNumber : (regUpper || att.registerNumber);

          let resolvedSem: SemesterValue = parseNumericSemester(att.semester) ?? 'Unknown';
          let semesterSource: SupplementarySemesterSource | undefined = att.semesterSource;
          if (!this.isRegularAttempt(att) && !isNumericSemester(parseNumericSemester(resolvedSem))) {
            const det = this.resolveSupplementaryAttemptSemesterDetailed(
              { ...att, studentId: resolvedStudentId, registerNumber: resolvedRegNo, subjectCode: codeUpper },
              stu,
              regularMaps,
              allocSemByCode
            );
            resolvedSem = det.semester;
            semesterSource = det.source;
          }
          const schemeInfo = this.getGradePointsForScheme(att.grade, '2019');
          const op = this.upsertIdempotentAttempt(
            {
              ...att,
              studentId: resolvedStudentId,
              registerNumber: resolvedRegNo,
              subjectCode: codeUpper,
              semester: resolvedSem,
              semesterSource,
              gradePoint: schemeInfo.points,
              isPass: schemeInfo.isPass,
            },
            att.sourceFileId || data.file.id
          );
          if (op === 'added') attemptsAdded++;
          else if (op === 'updated') attemptsUpdated++;
          else attemptsSkipped++;
          affectedStudents.add(resolvedStudentId);
        });
      affectedStudents.forEach((sid) => this.recalculateStudentStanding(sid, true));
    }

    // Remove any previous entry for this hash if re-ingesting
    this.uploadedFiles = this.uploadedFiles.filter((f) => f.fileHash !== data.file.fileHash);
    this.uploadedFiles.push(data.file);

    this.auditLogs.push({
      id: 'log_' + Date.now(),
      userId: data.adminUser.id,
      userName: data.adminUser.name,
      action: 'BULK_INGEST',
      tableName: 'uploaded_files',
      recordId: data.file.id,
      timestamp: new Date().toISOString(),
      notes: `Ingested ${data.file.fileName} (${data.file.recordsParsed} records parsed)`,
    });

    if (this.teachers.some((t) => isCorruptedTeacherName(t.name))) {
      this.runAutomaticTeacherMigrationIfNeeded('ingest');
    }
    if (this.hasCyberMigrationIssues()) {
      this.runAutomaticCyberMigrationIfNeeded('ingest');
    }
    if (this.hasDataAuditMigrationIssues()) {
      this.runAutomaticDataAuditMigrationIfNeeded('ingest');
    } else {
      this.saveToStorage();
    }

    return {
      duplicateHandled: false,
      attemptsAdded,
      attemptsUpdated,
      attemptsSkipped,
    };
  }

  public ingestPdfResultsWithMatching(data: {
    sourceType: 'semester_grade_card' | 'university_result';
    subjects: Subject[];
    parsedStudents: Array<{
      registerNumber: string;
      studentName: string;
      branchCode: StudentBranchCode;
      batchName: string;
      semester: SemesterValue;
      academicYear: string;
      examMonthYear: string;
      admissionType: 'regular' | 'lateral_entry';
      attempts: ResultAttempt[];
    }>;
    file: UploadedFile;
    adminUser: { id: string; name: string };
    forceReingest?: boolean;
  }): {
    autoLinked: number;
    matchedExisting: number;
    queuedForReview: number;
    attemptsAdded: number;
    attemptsUpdated: number;
    attemptsSkippedDuplicate: number;
    duplicateHandled: boolean;
    message?: string;
  } {
    const duplicateFile = !data.forceReingest ? this.findUploadedFileByHash(data.file.fileHash) : undefined;
    if (duplicateFile) {
      const skippedTotal =
        data.parsedStudents.reduce((acc, ps) => acc + ps.attempts.length, 0) ||
        duplicateFile.recordsParsed ||
        0;
      return {
        autoLinked: 0,
        matchedExisting: 0,
        queuedForReview: 0,
        attemptsAdded: 0,
        attemptsUpdated: 0,
        attemptsSkippedDuplicate: skippedTotal,
        duplicateHandled: true,
        message: `Duplicate PDF "${data.file.fileName}" already ingested as "${duplicateFile.fileName}". Skipped ${skippedTotal} record(s).`,
      };
    }

    let autoLinked = 0;
    let matchedExisting = 0;
    let queuedForReview = 0;
    let attemptsAdded = 0;
    let attemptsUpdated = 0;
    let attemptsSkippedDuplicate = 0;
    const affectedStudentIds = new Set<string>();

    // Ensure valid subjects exist without overwriting richer titles (keyed per code + branchCode + scheme)
    this.upsertIngestedSubjects(data.subjects);

    const pendingExcelStudents = () =>
      this.students.filter((s) => PENDING_REG_REGEX.test(s.registerNumber));

    data.parsedStudents.forEach((ps, idx) => {
      const regUpper = ps.registerNumber.trim().toUpperCase();
      const detectedBranch = normalizeStoredBranchCode(ps.branchCode, regUpper);
      const detectedBatch = detectBatchFromRegNo(regUpper) || ps.batchName || 'Unassigned';
      const hasRealPdfName = Boolean(ps.studentName) && !isPlaceholderStudentName(ps.studentName);

      // Ensure batch exists if detected
      if (detectedBatch !== 'Unassigned' && !this.batches.some((b) => b.name === detectedBatch)) {
        const parts = detectedBatch.split('-');
        const admYr = parseInt(parts[0], 10) || 2023;
        const gradYr = parseInt(parts[1], 10) || admYr + 4;
        this.batches.push({
          id: `batch_${detectedBatch.replace(/[^a-zA-Z0-9]/g, '_')}`,
          name: detectedBatch,
          admissionYear: admYr,
          graduationYear: gradYr,
          regulationScheme: admYr >= 2024 ? '2024' : admYr >= 2019 ? '2019' : '2015',
        });
      }

      // 1. Direct match by registerNumber
      const existingByReg = this.students.find((s) => s.registerNumber.toUpperCase() === regUpper);
      if (existingByReg) {
        // Merge ONLY empty/placeholder fields — never overwrite real name/admissionNumber/branch/batch
        if ((!existingByReg.name || isPlaceholderStudentName(existingByReg.name)) && hasRealPdfName) {
          existingByReg.name = ps.studentName;
        }
        if ((!existingByReg.branchCode || existingByReg.branchCode === 'UNASSIGNED') && detectedBranch !== 'UNASSIGNED') {
          existingByReg.branchCode = detectedBranch;
        }
        if ((!existingByReg.batchName || existingByReg.batchName === 'Unassigned') && detectedBatch !== 'Unassigned') {
          existingByReg.batchName = detectedBatch;
          if (existingByReg.status !== 'inactive') {
            existingByReg.status = this.inferStudentStatus(detectedBatch, existingByReg);
          }
        }
        const regularMaps = this.buildRegularAttemptMaps();
        const allocSemByCode = this.buildAllocSemByCode();
        ps.attempts
          .filter((att) => isValidKtuCourseCode(att.subjectCode))
          .forEach((att) => {
            const codeUpper = att.subjectCode.trim().toUpperCase();
            let attSem: SemesterValue = parseNumericSemester(att.semester) ?? 'Unknown';
            let semesterSource: SupplementarySemesterSource | undefined = att.semesterSource;
            if (!this.isRegularAttempt(att) && !isNumericSemester(parseNumericSemester(attSem))) {
              const det = this.resolveSupplementaryAttemptSemesterDetailed(
                { ...att, subjectCode: codeUpper, studentId: existingByReg.id, registerNumber: existingByReg.registerNumber },
                existingByReg,
                regularMaps,
                allocSemByCode
              );
              attSem = det.semester;
              semesterSource = det.source;
            }
            const op = this.upsertIdempotentAttempt(
              {
                ...att,
                subjectCode: codeUpper,
                semester: attSem,
                semesterSource,
                studentId: existingByReg.id,
                registerNumber: existingByReg.registerNumber,
              },
              data.file.id
            );
            if (op === 'added') attemptsAdded++;
            else if (op === 'updated') attemptsUpdated++;
            else attemptsSkippedDuplicate++;
          });
        affectedStudentIds.add(existingByReg.id);
        matchedExisting++;
        return;
      }

      // 2. Evaluate PENDING-* Excel students: exact unambiguous normalized name auto-links;
      // prefix, fuzzy >= 80%, or branch+seq number matches go to Match Review as suggestions!
      const pendingPool = pendingExcelStudents();
      if (pendingPool.length > 0) {
        const evaluated = pendingPool
          .map((p) => ({
            student: p,
            eval: evaluateExcelToPdfStudentMatch(p, {
              registerNumber: regUpper,
              name: ps.studentName,
              branchCode: detectedBranch,
              batchName: detectedBatch,
            }),
          }))
          .sort((a, b) => b.eval.score - a.eval.score);

        // Only auto-link if unambiguous exact normalized name match
        const exactNormMatches = hasRealPdfName
          ? evaluated.filter((e) => e.eval.matchType === 'exact_name' || (e.eval.matchType === 'number_and_name' && e.eval.score >= 0.99))
          : [];

        if (exactNormMatches.length === 1) {
          const matched = exactNormMatches[0].student;
          const oldReg = matched.registerNumber;
          matched.registerNumber = regUpper;
          if ((!matched.branchCode || matched.branchCode === 'UNASSIGNED') && detectedBranch !== 'UNASSIGNED') {
            matched.branchCode = detectedBranch;
          }
          if ((!matched.batchName || matched.batchName === 'Unassigned') && detectedBatch !== 'Unassigned') {
            matched.batchName = detectedBatch;
          }
          matched.admissionType = ps.admissionType;
          if (matched.status !== 'inactive') {
            matched.status = this.inferStudentStatus(matched.batchName, matched);
          }

          ps.attempts.forEach((att) => {
            const op = this.upsertIdempotentAttempt(
              {
                ...att,
                studentId: matched.id,
                registerNumber: matched.registerNumber,
              },
              data.file.id
            );
            if (op === 'added') attemptsAdded++;
            else if (op === 'updated') attemptsUpdated++;
            else attemptsSkippedDuplicate++;
          });
          affectedStudentIds.add(matched.id);

          this.appendAudit(
            data.adminUser,
            'UPDATE',
            'students',
            matched.id,
            'registerNumber',
            oldReg,
            regUpper,
            `Auto-linked Excel student "${matched.name}" (Adm: ${matched.admissionNumber || '—'}) to PDF register number ${regUpper}`
          );
          autoLinked++;
          return;
        }

        // Send all prefix/fuzzy/number-only/multi-exact matches to Match Review as ranked suggestions
        const strongCandidates = evaluated.filter((e) => e.eval.matched || e.eval.score >= 0.48);
        const branchFallback =
          strongCandidates.length > 0
            ? strongCandidates
            : evaluated.filter(
                (e) =>
                  detectedBranch === 'UNASSIGNED' ||
                  e.student.branchCode === 'UNASSIGNED' ||
                  e.student.branchCode === detectedBranch
              );

        const candidates: PdfReviewMatchCandidate[] = branchFallback.slice(0, 6).map((e) => ({
          studentId: e.student.id,
          name: e.student.name,
          admissionNumber: e.student.admissionNumber,
          registerNumber: e.student.registerNumber,
          branchCode: e.student.branchCode,
          batchName: e.student.batchName,
          score: e.eval.matched ? e.eval.score : Math.max(0.3, e.eval.score),
          reason: e.eval.matched
            ? `${e.eval.confidencePct}% · ${e.eval.reason}${e.eval.warning ? ` (${e.eval.warning})` : ''}`
            : `Needs manual review — ${e.student.branchCode} (${e.student.batchName})`,
        }));

        this.pdfReviewQueue = this.pdfReviewQueue.filter(
          (r) => !(r.status === 'pending' && r.registerNumber === regUpper && r.semester === ps.semester && r.sourceFileName === data.file.fileName)
        );
        this.pdfReviewQueue.push({
          id: `rev_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          sourceFileId: data.file.id,
          sourceFileName: data.file.fileName,
          sourceType: data.sourceType,
          registerNumber: regUpper,
          studentName: ps.studentName || `Student (${regUpper})`,
          detectedBranch,
          detectedBatch,
          semester: ps.semester,
          academicYear: ps.academicYear,
          examMonthYear: ps.examMonthYear,
          admissionType: ps.admissionType,
          attempts: ps.attempts.map((a) => ({ ...a, sourceFileId: data.file.id })),
          candidates,
          status: 'pending',
          createdAt: new Date().toISOString(),
        });
        queuedForReview++;
        return;
      }

      // 3. Unknown register number when no PENDING Excel students exist -> Queue for Review!
      this.pdfReviewQueue = this.pdfReviewQueue.filter(
        (r) => !(r.status === 'pending' && r.registerNumber === regUpper && r.semester === ps.semester && r.sourceFileName === data.file.fileName)
      );
      this.pdfReviewQueue.push({
        id: `rev_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        sourceFileId: data.file.id,
        sourceFileName: data.file.fileName,
        sourceType: data.sourceType,
        registerNumber: regUpper,
        studentName: ps.studentName || `Student (${regUpper})`,
        detectedBranch,
        detectedBatch,
        semester: ps.semester,
        academicYear: ps.academicYear,
        examMonthYear: ps.examMonthYear,
        admissionType: ps.admissionType,
        attempts: ps.attempts.map((a) => ({ ...a, sourceFileId: data.file.id })),
        candidates: [],
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      queuedForReview++;
    });

    affectedStudentIds.forEach((sid) => this.recalculateStudentStanding(sid, true));

    this.uploadedFiles = this.uploadedFiles.filter((f) => f.fileHash !== data.file.fileHash);
    this.uploadedFiles.push(data.file);

    this.appendAudit(
      data.adminUser,
      'BULK_INGEST',
      'uploaded_files',
      data.file.id,
      undefined,
      undefined,
      undefined,
      `Ingested ${data.file.fileName}: ${matchedExisting} existing, ${autoLinked} auto-linked, ${queuedForReview} sent to Match Review`
    );

    if (this.hasCyberMigrationIssues()) {
      this.runAutomaticCyberMigrationIfNeeded('ingest');
    }
    if (this.hasDataAuditMigrationIssues()) {
      this.runAutomaticDataAuditMigrationIfNeeded('ingest');
    } else {
      this.saveToStorage();
    }
    return {
      autoLinked,
      matchedExisting,
      queuedForReview,
      attemptsAdded,
      attemptsUpdated,
      attemptsSkippedDuplicate,
      duplicateHandled: false,
    };
  }

  public resolvePdfReviewLink(
    reviewId: string,
    targetStudentId: string,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ linkedRegNo: string; attemptsAttached: number }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const item = this.pdfReviewQueue.find((r) => r.id === reviewId && r.status === 'pending');
    if (!item) return { ok: false, error: 'Review item not found or already resolved.' };
    const student = this.students.find((s) => s.id === targetStudentId);
    if (!student) return { ok: false, error: 'Selected student not found.' };

    const regUpper = item.registerNumber.toUpperCase();
    if (
      student.registerNumber &&
      !PENDING_REG_REGEX.test(student.registerNumber) &&
      !PENDING_REG_REGEX.test(regUpper) &&
      student.registerNumber.toUpperCase() !== regUpper
    ) {
      return {
        ok: false,
        error: `Register number ${regUpper} does not match ${student.registerNumber}. Use "Approve New" to create a new student.`,
      };
    }
    if (!PENDING_REG_REGEX.test(regUpper)) {
      const conflict = this.students.find(
        (s) => s.id !== student.id && s.registerNumber.toUpperCase() === regUpper
      );
      if (conflict) {
        return { ok: false, error: `Register number ${regUpper} is already assigned to ${conflict.name}.` };
      }
    }

    this.pushUndoSnapshot(`Link PDF ${regUpper} -> ${student.name}`);
    const oldReg = student.registerNumber;
    if ((!student.registerNumber || PENDING_REG_REGEX.test(student.registerNumber)) && !PENDING_REG_REGEX.test(regUpper)) {
      student.registerNumber = regUpper;
    }
    if ((!student.name || isPlaceholderStudentName(student.name)) && !isPlaceholderStudentName(item.studentName)) {
      student.name = item.studentName;
    }
    if ((!student.branchCode || student.branchCode === 'UNASSIGNED') && item.detectedBranch !== 'UNASSIGNED') {
      student.branchCode = item.detectedBranch;
    }
    if ((!student.batchName || student.batchName === 'Unassigned') && item.detectedBatch !== 'Unassigned') {
      student.batchName = item.detectedBatch;
    }
    if (student.status !== 'inactive') {
      student.status = this.inferStudentStatus(student.batchName, student);
    }

    // Re-point any attempts previously keyed on old studentId/regNo
    this.attempts.forEach((a) => {
      if (a.studentId === student.id) a.registerNumber = student.registerNumber;
    });

    const existingAttemptKeys = new Set(
      this.attempts
        .filter((a) => a.studentId === student.id)
        .map((a) => `${a.subjectCode}|${a.semester}|${a.examMonthYear}|${a.attemptType}|${a.grade}`)
    );

    item.attempts.forEach((att) => {
      const k = `${att.subjectCode}|${att.semester}|${att.examMonthYear}|${att.attemptType}|${att.grade}`;
      if (existingAttemptKeys.has(k)) return;
      existingAttemptKeys.add(k);
      this.attempts.push({
        ...att,
        studentId: student.id,
        registerNumber: student.registerNumber,
      });
    });

    item.status = 'linked';
    item.resolvedStudentId = student.id;
    this.recalculateStudentStanding(student.id, true);

    this.appendAudit(
      adminUser,
      'UPDATE',
      'students',
      student.id,
      'pdf_match_review',
      oldReg,
      student.registerNumber,
      `Match Review confirmed: linked PDF ${regUpper} (${item.studentName}) to Excel student "${student.name}" (Adm: ${student.admissionNumber || '—'}) with ${item.attempts.length} result attempt(s)`
    );
    this.saveToStorage();
    return { ok: true, data: { linkedRegNo: student.registerNumber, attemptsAttached: item.attempts.length } };
  }

  public resolvePdfReviewApproveNew(
    reviewId: string,
    adminUser: { id: string; name: string; role?: UserRole },
    overrideName?: string,
    overrideBranch?: StudentBranchCode,
    overrideBatch?: string
  ): CrudResult<{ studentId: string; attemptsAttached: number }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const item = this.pdfReviewQueue.find((r) => r.id === reviewId && r.status === 'pending');
    if (!item) return { ok: false, error: 'Review item not found or already resolved.' };

    const regUpper = item.registerNumber.toUpperCase();
    const existing = this.students.find((s) => s.registerNumber.toUpperCase() === regUpper);
    if (existing) {
      const linkRes = this.resolvePdfReviewLink(reviewId, existing.id, adminUser);
      return {
        ok: linkRes.ok,
        error: linkRes.error,
        data: linkRes.data
          ? { studentId: existing.id, attemptsAttached: linkRes.data.attemptsAttached }
          : undefined,
      };
    }

    this.pushUndoSnapshot(`Approve new student ${regUpper}`);
    const branchCode = overrideBranch || item.detectedBranch || 'UNASSIGNED';
    const batchName = overrideBatch || item.detectedBatch || 'Unassigned';
    const name = (overrideName || item.studentName || `Student (${regUpper})`).trim();
    const studentId = `s_${regUpper}`;

    const newStudent: Student = {
      id: studentId,
      registerNumber: regUpper,
      name,
      branchCode,
      batchName,
      admissionType: item.admissionType,
      status: batchName === 'Unassigned' ? 'active' : this.inferStudentStatus(batchName),
      currentCgpa: 0,
      totalBacklogs: 0,
      backlogsBySemester: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 },
      totalCoursesRegistered: 0,
    };

    this.students.push(newStudent);
    item.attempts.forEach((att) => {
      this.attempts.push({
        ...att,
        studentId,
        registerNumber: regUpper,
      });
    });

    item.status = 'approved';
    item.resolvedStudentId = studentId;
    this.recalculateStudentStanding(studentId, true);

    this.appendAudit(
      adminUser,
      'INSERT',
      'students',
      studentId,
      'pdf_review_approve',
      '',
      regUpper,
      `Approved new student ${regUpper} (${name}) from PDF Match Review with ${item.attempts.length} result attempt(s)`
    );
    this.saveToStorage();
    return { ok: true, data: { studentId, attemptsAttached: item.attempts.length } };
  }

  public resolvePdfReviewReject(
    reviewId: string,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const item = this.pdfReviewQueue.find((r) => r.id === reviewId && r.status === 'pending');
    if (!item) return { ok: false, error: 'Review item not found or already resolved.' };

    this.pushUndoSnapshot(`Reject PDF review ${item.registerNumber}`);
    item.status = 'rejected';
    this.appendAudit(
      adminUser,
      'DELETE',
      'pdf_review_queue',
      reviewId,
      'status',
      'pending',
      'rejected',
      `Rejected unknown PDF entry ${item.registerNumber} (${item.studentName}) from ${item.sourceFileName}`
    );
    this.saveToStorage();
    return { ok: true };
  }

  public commitStudentListImport(data: {
    fileName: string;
    fileHash: string;
    fileSize: number;
    operations: Array<{
      type: 'create' | 'update';
      targetStudentId?: string;
      admissionNumber?: string;
      name: string;
      registerNumber?: string;
      branchCode: Student['branchCode'];
      batchName: string;
    }>;
    adminUser: { id: string; name: string };
  }): { created: number; updated: number } {
    const now = new Date().toISOString();
    let created = 0;
    let updated = 0;

    data.operations.forEach((op, idx) => {
      const cleanReg = String(op.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      const cleanAdm = String(op.admissionNumber || '').trim();
      const normalizedOpBranch = normalizeStoredBranchCode(op.branchCode, cleanReg || undefined);

      // Register Number is canonical primary key: if register number is provided and doesn't match an existing student, treat as new student creation.
      const existingTarget =
        (op.targetStudentId ? this.students.find((s) => s.id === op.targetStudentId) : undefined) ||
        (cleanReg && !PENDING_REG_REGEX.test(cleanReg)
          ? this.students.find((s) => s.registerNumber.toUpperCase() === cleanReg)
          : undefined);

      if ((op.type === 'update' && existingTarget) || (op.type === 'create' && existingTarget && (!cleanReg || existingTarget.registerNumber.toUpperCase() === cleanReg))) {
        const existing = existingTarget;
        const oldSnapshot = JSON.stringify({
          admissionNumber: existing.admissionNumber || null,
          name: existing.name,
          registerNumber: existing.registerNumber,
          branchCode: existing.branchCode,
          batchName: existing.batchName,
        });

        // Update student fields while preserving all marks, attempts, CGPA, and backlogs
        existing.name = op.name;
        if (cleanAdm) {
          existing.admissionNumber = cleanAdm;
        }
        if (cleanReg && (!existing.registerNumber || PENDING_REG_REGEX.test(existing.registerNumber))) {
          existing.registerNumber = cleanReg;
          this.attempts.forEach((a) => {
            if (a.studentId === existing.id) a.registerNumber = cleanReg;
          });
          this.semesterSummaries.forEach((s) => {
            if (s.studentId === existing.id) s.registerNumber = cleanReg;
          });
        }
        if (normalizedOpBranch && normalizedOpBranch !== 'UNASSIGNED') existing.branchCode = normalizedOpBranch;
        if (op.batchName && op.batchName !== 'Unassigned') existing.batchName = op.batchName;
        if (!existing.createdByFileName && data.fileName) existing.createdByFileName = data.fileName;
        if (existing.status !== 'inactive') {
          existing.status = this.inferStudentStatus(existing.batchName, existing);
        }

        const newSnapshot = JSON.stringify({
          admissionNumber: existing.admissionNumber || null,
          name: existing.name,
          registerNumber: existing.registerNumber,
          branchCode: existing.branchCode,
          batchName: existing.batchName,
        });

        this.auditLogs.push({
          id: `log_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
          userId: data.adminUser.id,
          userName: data.adminUser.name,
          action: 'UPDATE',
          tableName: 'students',
          recordId: existing.id,
          field: 'student_list_import',
          oldValue: oldSnapshot,
          newValue: newSnapshot,
          timestamp: now,
          notes: `[Excel: ${data.fileName}] Updated student ${existing.registerNumber} (${existing.name}${existing.admissionNumber ? `, Adm: ${existing.admissionNumber}` : ''})`,
        });
        updated++;
      } else if (op.type === 'create') {
        let effectiveRegNo = cleanReg || `PENDING-${cleanAdm || `${Date.now()}-${idx}`}`;
        if (!cleanReg && this.students.some((s) => s.registerNumber.toUpperCase() === effectiveRegNo.toUpperCase())) {
          effectiveRegNo = `PENDING-${cleanAdm || 'ROW'}-${idx + 1}`;
        }
        let studentId = cleanReg
          ? `s_${cleanReg}`
          : `s_adm_${cleanAdm.replace(/[^a-zA-Z0-9]/g, '') || 'row'}_${Date.now()}_${idx}`;
        if (this.students.some((s) => s.id === studentId)) {
          studentId = `${studentId}_${Date.now()}_${idx}`;
        }

        const newStudent: Student = {
          id: studentId,
          registerNumber: effectiveRegNo,
          admissionNumber: cleanAdm || undefined,
          name: op.name,
          branchCode: normalizedOpBranch,
          batchName: op.batchName,
          admissionType: effectiveRegNo.startsWith('L') ? 'lateral_entry' : 'regular',
          status:
            op.batchName === 'Unassigned'
              ? 'active'
              : this.inferStudentStatus(op.batchName, {
                  id: studentId,
                  name: op.name,
                  registerNumber: effectiveRegNo,
                  admissionNumber: cleanAdm || undefined,
                  createdByFileName: data.fileName,
                }),
          currentCgpa: 0.0,
          totalBacklogs: 0,
          backlogsBySemester: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 },
          totalCoursesRegistered: 0,
          createdByFileName: data.fileName,
        };

        this.students.push(newStudent);

        this.auditLogs.push({
          id: `log_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
          userId: data.adminUser.id,
          userName: data.adminUser.name,
          action: 'INSERT',
          tableName: 'students',
          recordId: newStudent.id,
          field: 'student_list_import',
          oldValue: '',
          newValue: JSON.stringify({
            registerNumber: newStudent.registerNumber,
            admissionNumber: newStudent.admissionNumber,
            name: newStudent.name,
            branchCode: newStudent.branchCode,
            batchName: newStudent.batchName,
          }),
          timestamp: now,
          notes: `[Excel: ${data.fileName}] Created student ${newStudent.name} (Reg: ${newStudent.registerNumber}${newStudent.admissionNumber ? `, Adm: ${newStudent.admissionNumber}` : ''})`,
        });
        created++;
      }

      if (op.batchName && !this.batches.some((b) => b.name === op.batchName)) {
        const parts = op.batchName.split('-');
        const admYr = parseInt(parts[0], 10) || 2022;
        const gradYr = parseInt(parts[1], 10) || admYr + 4;
        const regulationScheme: '2015' | '2019' | '2024' = admYr >= 2024 ? '2024' : admYr >= 2019 ? '2019' : '2015';
        this.batches.push({
          id: `batch_${op.batchName.replace(/[^a-zA-Z0-9]/g, '_')}`,
          name: op.batchName,
          admissionYear: admYr,
          graduationYear: gradYr,
          regulationScheme,
        });
      }
    });

    const totalCommitted = created + updated;
    if (totalCommitted > 0) {
      const fileRecord: UploadedFile = {
        id: 'f_' + Date.now(),
        fileName: data.fileName,
        fileHash: data.fileHash,
        fileType: 'student_list',
        sizeBytes: data.fileSize,
        recordsParsed: totalCommitted,
        status: 'success',
        uploadedAt: now,
      };
      this.uploadedFiles = this.uploadedFiles.filter((f) => f.fileHash !== data.fileHash);
      this.uploadedFiles.push(fileRecord);

      this.auditLogs.push({
        id: 'log_' + Date.now() + '_batch',
        userId: data.adminUser.id,
        userName: data.adminUser.name,
        action: 'BULK_INGEST',
        tableName: 'uploaded_files',
        recordId: fileRecord.id,
        timestamp: now,
        notes: `Imported student list ${data.fileName} (${created} created, ${updated} updated)`,
      });
    }

    if (this.hasCyberMigrationIssues()) {
      this.runAutomaticCyberMigrationIfNeeded('ingest');
    } else {
      this.saveToStorage();
    }
    return { created, updated };
  }

  public clearIngestionHistory(adminUser?: { id: string; name: string }) {
    this.uploadedFiles = [];
    if (adminUser) {
      this.auditLogs.push({
        id: 'log_' + Date.now(),
        userId: adminUser.id,
        userName: adminUser.name,
        action: 'DELETE',
        tableName: 'uploaded_files',
        recordId: 'all',
        timestamp: new Date().toISOString(),
        notes: 'Cleared all ingestion history and hash records',
      });
    }
    this.saveToStorage();
  }

  // --- Live Diagnostic Engine (Strictly Read-Only) ---
  public getLiveDiagnosticReport(): LiveDiagnosticReport {
    const attemptCountByStudent = new Map<string, number>();
    this.attempts.forEach((a) => {
      attemptCountByStudent.set(a.studentId, (attemptCountByStudent.get(a.studentId) || 0) + 1);
    });

    const allocCountByTeacher = new Map<string, TeacherAllocation[]>();
    this.allocations.forEach((a) => {
      const list = allocCountByTeacher.get(a.teacherId) || [];
      list.push(a);
      allocCountByTeacher.set(a.teacherId, list);
    });

    const SEED_REG_SET = new Set([
      'NIE22ME004', 'NIE22ME005', 'NIE22ME006', 'NIE22ME002', 'NIE21ME003',
      'NIE22ME003', 'NIE22CS010', 'NIE22CS015', 'NIE22CS032', 'NIE23CS029',
      'NIE23AD001', 'NIE23CC002', 'NIE20CE004', 'NIE19MC006',
    ]);

    const excelIds = this.getExcelImportedStudentIdSet();
    const classifyStudent = (s: Student): string => {
      if (/^s\d{1,2}$/.test(s.id) && SEED_REG_SET.has(s.registerNumber.toUpperCase())) return 'seed';
      if (PENDING_REG_REGEX.test(s.registerNumber)) return 'pending_excel';
      if (isPlaceholderStudentName(s.name)) return 'pdf_placeholder';
      if (
        excelIds.has(s.id) ||
        (s.createdByFileName && /\.(?:xlsx?|csv)$/i.test(s.createdByFileName)) ||
        (s.admissionNumber && s.admissionNumber.trim() !== '')
      ) {
        return 'excel_list';
      }
      return 'other_pdf';
    };

    const toSample = (s: Student, origin: string): DiagnosticStudentSample => ({
      id: s.id,
      registerNumber: s.registerNumber,
      admissionNumber: s.admissionNumber || '',
      name: s.name,
      branchCode: s.branchCode,
      batchName: s.batchName,
      status: s.status,
      attemptCount: attemptCountByStudent.get(s.id) || 0,
      origin,
    });

    const excelSamples: DiagnosticStudentSample[] = [];
    const pendingSamples: DiagnosticStudentSample[] = [];
    const placeholderSamples: DiagnosticStudentSample[] = [];
    const seedSamples: DiagnosticStudentSample[] = [];
    const otherPdfSamples: DiagnosticStudentSample[] = [];

    const missingAdmSamples: DiagnosticStudentSample[] = [];
    const zeroResultSamples: DiagnosticStudentSample[] = [];
    const unassignedSamples: DiagnosticStudentSample[] = [];

    const batchCounts = new Map<string, { total: number; active: number; graduated: number; inactive: number }>();

    this.students.forEach((s) => {
      const origin = classifyStudent(s);
      const sample = toSample(s, origin);

      if (origin === 'excel_list') excelSamples.push(sample);
      else if (origin === 'pending_excel') pendingSamples.push(sample);
      else if (origin === 'pdf_placeholder') placeholderSamples.push(sample);
      else if (origin === 'seed') seedSamples.push(sample);
      else otherPdfSamples.push(sample);

      if (!s.admissionNumber || s.admissionNumber.trim() === '') missingAdmSamples.push(sample);
      if ((attemptCountByStudent.get(s.id) || 0) === 0) zeroResultSamples.push(sample);
      if (s.branchCode === 'UNASSIGNED' || s.batchName === 'Unassigned' || !s.branchCode || !s.batchName) {
        unassignedSamples.push(sample);
      }

      const bKey = s.batchName || 'Unassigned';
      const bc = batchCounts.get(bKey) || { total: 0, active: 0, graduated: 0, inactive: 0 };
      bc.total++;
      if (s.status === 'active') bc.active++;
      else if (s.status === 'graduated') bc.graduated++;
      else bc.inactive++;
      batchCounts.set(bKey, bc);
    });

    // Zero-result student provenance: resolve originating filename from auditLogs or uploadedFiles
    const creatorFileByStudentId = new Map<string, string>();
    for (const log of this.auditLogs) {
      if (log.tableName !== 'students' || !log.recordId) continue;
      const m = /\[(?:Excel|PDF):\s*([^\]]+)\]/i.exec(String(log.notes || ''));
      if (m && (log.action === 'INSERT' || !creatorFileByStudentId.has(log.recordId))) {
        creatorFileByStudentId.set(log.recordId, m[1].trim());
      }
    }
    const latestExcelFile = this.uploadedFiles.find((f) => f.fileType === 'student_list')?.fileName;
    const latestPdfFile = this.uploadedFiles.find(
      (f) => f.fileType === 'semester_grade_card' || f.fileType === 'university_result'
    )?.fileName;

    const zeroResultGroupsMap = new Map<string, DiagnosticZeroResultGroup>();
    this.students.forEach((s) => {
      if ((attemptCountByStudent.get(s.id) || 0) !== 0) return;
      const origin = classifyStudent(s);
      const sample = toSample(s, origin);
      const batchName = s.batchName || 'Unassigned';
      const branchCode = s.branchCode || 'UNASSIGNED';
      const createdByFileName =
        s.createdByFileName ||
        creatorFileByStudentId.get(s.id) ||
        (PENDING_REG_REGEX.test(s.registerNumber) || excelIds.has(s.id) || s.admissionNumber
          ? latestExcelFile || 'Excel Student Import'
          : latestPdfFile || 'Manual / PDF Entry');
      const gKey = `${batchName}|${branchCode}|${createdByFileName}`;
      const grp = zeroResultGroupsMap.get(gKey) || {
        key: gKey,
        batchName,
        branchCode,
        createdByFileName,
        count: 0,
        samples: [],
      };
      grp.count++;
      grp.samples.push(sample);
      zeroResultGroupsMap.set(gKey, grp);
    });
    const zeroResultGroups = Array.from(zeroResultGroupsMap.values()).sort(
      (a, b) =>
        b.batchName.localeCompare(a.batchName) ||
        a.branchCode.localeCompare(b.branchCode) ||
        b.count - a.count
    );

    // Strict 1-PENDING + 1-unlinked-PDF pairing for Match Review & Preview 2
    // Rule: never pair two PDF students together, never match an Excel-imported student
    const pendingMatchPool = this.students.filter(
      (s) => PENDING_REG_REGEX.test(s.registerNumber) && !isPlaceholderStudentName(s.name)
    );
    const unlinkedPdfPool = this.students.filter(
      (s) =>
        !PENDING_REG_REGEX.test(s.registerNumber) &&
        !excelIds.has(s.id) &&
        !(s.createdByFileName && /\.(?:xlsx?|csv)$/i.test(s.createdByFileName)) &&
        (!s.admissionNumber || s.admissionNumber.trim() === '')
    );

    interface PairCandidate {
      pendingStu: Student;
      pdfStu: Student;
      isSeqMatch: boolean;
      score: number;
      pdfAttempts: number;
      reason: string;
    }

    const candidatePairs: PairCandidate[] = [];
    for (const p of pendingMatchPool) {
      for (const u of unlinkedPdfPool) {
        if (p.id === u.id) continue;
        const evalRes = evaluateExcelToPdfStudentMatch(
          {
            name: p.name,
            admissionNumber: p.admissionNumber,
            branchCode: p.branchCode,
            batchName: p.batchName,
          },
          {
            registerNumber: u.registerNumber,
            name: u.name,
            branchCode: u.branchCode,
            batchName: u.batchName,
          }
        );

        const isSeqMatch =
          evalRes.matchType === 'number_and_name' || evalRes.matchType === 'number_only';
        let matched = evalRes.matched;
        let score = evalRes.score;
        let reason = evalRes.reason;

        if (!matched && !isPlaceholderStudentName(u.name)) {
          const pBranch = p.branchCode === 'UNASSIGNED' ? parseAdmissionNumberMeta(p.admissionNumber)?.branchCode || 'UNASSIGNED' : p.branchCode;
          const uBranch = u.branchCode === 'UNASSIGNED' ? detectBranchFromRegNo(u.registerNumber) || 'UNASSIGNED' : u.branchCode;
          const branchOk = pBranch === 'UNASSIGNED' || uBranch === 'UNASSIGNED' || pBranch === uBranch;
          const pBatch = normalizeFullBatchName(p.batchName);
          const uBatch = normalizeFullBatchName(u.batchName);
          const batchOk = pBatch === 'Unassigned' || uBatch === 'Unassigned' || pBatch === uBatch;
          if (branchOk && batchOk) {
            const sim = computeNameSimilarity(p.name, u.name);
            if (sim >= 0.72) {
              matched = true;
              score = Math.min(0.83, sim);
              reason = `PENDING-* fuzzy name match (${Math.round(sim * 100)}%) in ${uBranch}`;
            }
          }
        }

        if (matched) {
          candidatePairs.push({
            pendingStu: p,
            pdfStu: u,
            isSeqMatch,
            score,
            pdfAttempts: attemptCountByStudent.get(u.id) || 0,
            reason,
          });
        }
      }
    }

    candidatePairs.sort(
      (a, b) =>
        Number(b.isSeqMatch) - Number(a.isSeqMatch) ||
        b.score - a.score ||
        b.pdfAttempts - a.pdfAttempts ||
        a.pendingStu.name.localeCompare(b.pendingStu.name)
    );

    const usedPendingIds = new Set<string>();
    const usedPdfIds = new Set<string>();
    const duplicateStudentGroups: LiveDiagnosticReport['duplicateStudentGroups'] = [];

    for (const pair of candidatePairs) {
      if (usedPendingIds.has(pair.pendingStu.id) || usedPdfIds.has(pair.pdfStu.id)) continue;
      usedPendingIds.add(pair.pendingStu.id);
      usedPdfIds.add(pair.pdfStu.id);

      const pdfSample = toSample(pair.pdfStu, classifyStudent(pair.pdfStu));
      const pendingSample = toSample(pair.pendingStu, 'pending_excel');
      const cleanExcelName = stripTrailingGradesFromStudentName(pair.pendingStu.name) || pair.pendingStu.name;

      duplicateStudentGroups.push({
        key: `${pair.pdfStu.id}__${pair.pendingStu.id}`,
        reason: `${pair.reason} (Keeper: PDF ${pair.pdfStu.registerNumber}; Excel name wins)`,
        keeperId: pair.pdfStu.id,
        nameAfterMerge: cleanExcelName,
        admNoAfterMerge: pair.pendingStu.admissionNumber || '',
        students: [pdfSample, pendingSample],
      });
    }

    // Group Students waiting for names ("Student (NIE...)") by batch + branch
    const waitingGroupsMap = new Map<string, DiagnosticBatchBranchGroup>();
    // Group Real-Name students missing Admission Numbers by batch + branch
    const missingAdmRealMap = new Map<string, DiagnosticBatchBranchGroup>();

    this.students.forEach((s) => {
      const origin = classifyStudent(s);
      const sample = toSample(s, origin);
      const batchKey = s.batchName || 'Unassigned';
      const branchKey = s.branchCode || 'UNASSIGNED';
      const bbKey = `${batchKey}|${branchKey}`;

      if (isPlaceholderStudentName(s.name)) {
        const grp = waitingGroupsMap.get(bbKey) || {
          key: bbKey,
          batchName: batchKey,
          branchCode: branchKey,
          count: 0,
          withResultsCount: 0,
          zeroResultsCount: 0,
          samples: [],
        };
        grp.count++;
        if (sample.attemptCount > 0) grp.withResultsCount++;
        else grp.zeroResultsCount++;
        if (grp.samples.length < 10) grp.samples.push(sample);
        waitingGroupsMap.set(bbKey, grp);
      } else if (!s.admissionNumber || s.admissionNumber.trim() === '') {
        const grp = missingAdmRealMap.get(bbKey) || {
          key: bbKey,
          batchName: batchKey,
          branchCode: branchKey,
          count: 0,
          withResultsCount: 0,
          zeroResultsCount: 0,
          samples: [],
        };
        grp.count++;
        if (sample.attemptCount > 0) grp.withResultsCount++;
        else grp.zeroResultsCount++;
        if (grp.samples.length < 10) grp.samples.push(sample);
        missingAdmRealMap.set(bbKey, grp);
      }
    });

    const waitingByBatchBranch = Array.from(waitingGroupsMap.values()).sort(
      (a, b) => b.batchName.localeCompare(a.batchName) || b.count - a.count
    );
    const missingAdmRealNameByBatchBranch = Array.from(missingAdmRealMap.values()).sort(
      (a, b) => b.batchName.localeCompare(a.batchName) || b.count - a.count
    );

    // Teacher diagnostics
    const teachersByNormName = new Map<string, DiagnosticTeacherSample[]>();
    const unusedTeachers: DiagnosticTeacherSample[] = [];
    const missingKtuId: DiagnosticTeacherSample[] = [];
    const wrongDepartment: DiagnosticTeacherSample[] = [];

    this.teachers.forEach((t) => {
      const allocs = allocCountByTeacher.get(t.id) || [];
      const sample: DiagnosticTeacherSample = {
        id: t.id,
        ktuFacultyId: t.ktuFacultyId,
        name: t.name,
        departmentCode: t.departmentCode,
        allocationCount: allocs.length,
        issue: '',
      };

      const norm = normalizePersonName(t.name);
      if (norm) {
        const list = teachersByNormName.get(norm) || [];
        list.push({ ...sample, issue: 'Duplicate faculty name' });
        teachersByNormName.set(norm, list);
      }

      if (allocs.length === 0) {
        unusedTeachers.push({ ...sample, issue: '0 assigned courses' });
      }
      if (!t.ktuFacultyId || t.ktuFacultyId.startsWith('NO-ID') || !/^KTU-F\d+/i.test(t.ktuFacultyId)) {
        missingKtuId.push({ ...sample, issue: 'Missing or non-standard KTU ID' });
      }
      if (allocs.length > 0 && allocs.every((a) => a.branchCode !== 'UNASSIGNED' && a.branchCode !== t.departmentCode)) {
        wrongDepartment.push({
          ...sample,
          issue: `Dept ${t.departmentCode}, teaches in ${Array.from(new Set(allocs.map((a) => a.branchCode))).join('/')}`,
        });
      }
    });

    const duplicateTeacherGroups: LiveDiagnosticReport['teacherIssues']['duplicateGroups'] = [];
    teachersByNormName.forEach((list, norm) => {
      if (list.length > 1) {
        duplicateTeacherGroups.push({ normalizedName: norm, teachers: list.slice(0, 10) });
      }
    });

    // Courses With No Teacher Assigned: checked per (batchName, branchCode, subjectCode) offering;
    // COMMON courses allow one teacher per branch (a branch with matching allocation is satisfied, while another missing one is flagged).
    const stuByIdDiag = new Map(this.students.map((s) => [s.id, s]));
    const subjectByCodeDiag = new Map<string, Subject>();
    this.subjects.forEach((sub) => {
      const c = String(sub.code || '').trim().toUpperCase();
      if (c && !subjectByCodeDiag.has(c)) subjectByCodeDiag.set(c, sub);
    });

    const hasAllocationForOffering = (batchName: string, branchCode: string, subjectCode: string): boolean => {
      const targetBatch = normalizeFullBatchName(batchName);
      const targetBranch = String(branchCode || 'UNASSIGNED').trim().toUpperCase();
      return this.allocations.some((a) => {
        if (String(a.subjectCode || '').trim().toUpperCase() !== subjectCode) return false;
        const abatch = normalizeFullBatchName(a.batchName);
        if (abatch !== 'Unassigned' && targetBatch !== 'Unassigned' && abatch !== targetBatch) {
          return false;
        }
        const abranch = String(this.resolveAllocationBranch(a) || 'UNASSIGNED').trim().toUpperCase();
        if (targetBranch !== 'UNASSIGNED' && targetBranch !== 'COMMON') {
          return abranch === targetBranch || abranch === 'COMMON' || abranch === 'UNASSIGNED';
        }
        return true;
      });
    };

    const offeringsByKey = new Map<
      string,
      { id: string; code: string; name: string; semester: SemesterValue; branchCode: string; batchName: string }
    >();
    const offeredCodes = new Set<string>();

    for (const att of this.attempts) {
      if (!this.isRegularAttempt(att)) continue;
      const code = String(att.subjectCode || '').trim().toUpperCase();
      if (!isValidKtuCourseCode(code)) continue;
      const stu = stuByIdDiag.get(att.studentId);
      if (!stu || PENDING_REG_REGEX.test(stu.registerNumber)) continue;
      const batchName = normalizeFullBatchName(stu.batchName);
      if (batchName === 'Unassigned') continue;
      const branchCode = detectBranchFromRegNo(stu.registerNumber) || stu.branchCode || 'UNASSIGNED';
      if (branchCode === 'UNASSIGNED') continue;
      offeredCodes.add(code);
      const key = `${batchName}|${branchCode}|${code}`;
      if (!offeringsByKey.has(key)) {
        const sub = subjectByCodeDiag.get(code);
        const semVal = parseNumericSemester(att.semester) ?? sub?.semester ?? 'Unknown';
        offeringsByKey.set(key, {
          id: `off_${batchName}_${branchCode}_${code}`,
          code,
          name: sub?.name || KTU_STANDARD_SUBJECT_NAMES[code] || code,
          semester: semVal,
          branchCode,
          batchName,
        });
      }
    }

    const coursesWithNoTeacher: Array<{
      id: string;
      code: string;
      name: string;
      semester: SemesterValue;
      branchCode: string;
      batchName?: string;
    }> = [];

    offeringsByKey.forEach((off) => {
      if (!hasAllocationForOffering(off.batchName, off.branchCode, off.code)) {
        coursesWithNoTeacher.push(off);
      }
    });

    // Also include subject master rows with 0 offerings & 0 branch-matching allocations
    this.subjects.forEach((s) => {
      const code = String(s.code || '').trim().toUpperCase();
      if (!code || offeredCodes.has(code)) return;
      const sBranch = String(s.branchCode || 'UNASSIGNED').trim().toUpperCase();
      const hasAlloc = this.allocations.some((a) => {
        if (String(a.subjectCode || '').trim().toUpperCase() !== code) return false;
        if (sBranch === 'UNASSIGNED' || sBranch === 'COMMON') return true;
        const ab = String(this.resolveAllocationBranch(a) || 'UNASSIGNED').trim().toUpperCase();
        return ab === sBranch || ab === 'UNASSIGNED';
      });
      if (!hasAlloc) {
        coursesWithNoTeacher.push({
          id: s.id,
          code: s.code,
          name: s.name,
          semester: s.semester,
          branchCode: s.branchCode || 'UNASSIGNED',
        });
      }
    });

    coursesWithNoTeacher.sort(
      (a, b) =>
        String(b.batchName || '').localeCompare(String(a.batchName || '')) ||
        a.branchCode.localeCompare(b.branchCode) ||
        semesterSortKey(a.semester) - semesterSortKey(b.semester) ||
        a.code.localeCompare(b.code)
    );

    const normalizedCurrent = new Set(this.currentBatches.map((b) => normalizeFullBatchName(b)));
    const studentsByBatch = Array.from(batchCounts.entries())
      .map(([batchName, counts]) => ({
        batchName,
        ...counts,
        isCurrentBatch: normalizedCurrent.has(normalizeFullBatchName(batchName)),
      }))
      .sort((a, b) => b.batchName.localeCompare(a.batchName));

    const LEGACY_REMOVED_BRANCHES = new Set(['EEE', 'ECE']);
    const legacyStudents = this.students
      .filter((s) => LEGACY_REMOVED_BRANCHES.has(String(s.branchCode || '').toUpperCase()))
      .map((s) => toSample(s, classifyStudent(s)));
    const legacySubjects = this.subjects
      .filter((s) => LEGACY_REMOVED_BRANCHES.has(String(s.branchCode || '').toUpperCase()))
      .map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        semester: s.semester,
        branchCode: String(s.branchCode || ''),
      }));
    const legacyTeachers = this.teachers
      .filter((t) => LEGACY_REMOVED_BRANCHES.has(String(t.departmentCode || '').toUpperCase()))
      .map((t) => ({
        id: t.id,
        ktuFacultyId: t.ktuFacultyId,
        name: t.name,
        departmentCode: t.departmentCode,
        allocationCount: (allocCountByTeacher.get(t.id) || []).length,
        issue: `Legacy branch ${t.departmentCode} (preserved for review)`,
      }));

    return {
      generatedAt: new Date().toISOString(),
      totalStudents: this.students.length,
      totalTeachers: this.teachers.length,
      totalSubjects: this.subjects.length,
      totalAttempts: this.attempts.length,
      totalAllocations: this.allocations.length,
      pendingPdfReviews: this.pdfReviewQueue.filter((r) => r.status === 'pending').length,
      studentsByOrigin: {
        excelList: { count: excelSamples.length, samples: excelSamples.slice(0, 10) },
        pendingExcel: { count: pendingSamples.length, samples: pendingSamples.slice(0, 10) },
        pdfPlaceholders: { count: placeholderSamples.length, samples: placeholderSamples.slice(0, 10) },
        seedPattern: { count: seedSamples.length, samples: seedSamples.slice(0, 10) },
        otherPdf: { count: otherPdfSamples.length, samples: otherPdfSamples.slice(0, 10) },
      },
      studentsMissingAdmNo: { count: missingAdmSamples.length, samples: missingAdmSamples.slice(0, 10) },
      studentsWithZeroResults: { count: zeroResultSamples.length, samples: zeroResultSamples },
      zeroResultGroups,
      studentsUnassigned: { count: unassignedSamples.length, samples: unassignedSamples.slice(0, 10) },
      waitingByBatchBranch,
      missingAdmRealNameByBatchBranch,
      studentsByBatch,
      duplicateStudentGroups,
      teacherIssues: {
        duplicateGroups: duplicateTeacherGroups,
        unusedTeachers: { count: unusedTeachers.length, samples: unusedTeachers.slice(0, 10) },
        missingKtuId: { count: missingKtuId.length, samples: missingKtuId.slice(0, 10) },
        wrongDepartment: { count: wrongDepartment.length, samples: wrongDepartment.slice(0, 10) },
        coursesWithNoTeacher: { count: coursesWithNoTeacher.length, samples: coursesWithNoTeacher },
      },
      legacyBranchRecords: {
        students: legacyStudents,
        subjects: legacySubjects,
        teachers: legacyTeachers,
      },
    };
  }

  public getCleanupPreview(): CleanupPreviewData {
    const attemptCountByStudent = new Map<string, number>();
    this.attempts.forEach((a) => {
      attemptCountByStudent.set(a.studentId, (attemptCountByStudent.get(a.studentId) || 0) + 1);
    });

    const allocCountByTeacher = new Map<string, number>();
    this.allocations.forEach((a) => {
      allocCountByTeacher.set(a.teacherId, (allocCountByTeacher.get(a.teacherId) || 0) + 1);
    });

    const toSample = (s: Student, origin: string): DiagnosticStudentSample => ({
      id: s.id,
      registerNumber: s.registerNumber,
      admissionNumber: s.admissionNumber || '',
      name: s.name,
      branchCode: s.branchCode,
      batchName: s.batchName,
      status: s.status,
      attemptCount: attemptCountByStudent.get(s.id) || 0,
      origin,
    });

    const placeholderStudents = this.students
      .filter((s) => isPlaceholderStudentName(s.name) && (!s.admissionNumber || s.admissionNumber.trim() === ''))
      .map((s) => toSample(s, 'pdf_placeholder'));

    const diag = this.getLiveDiagnosticReport();
    const unusedTeachers = this.teachers
      .filter((t) => (allocCountByTeacher.get(t.id) || 0) === 0)
      .map((t) => ({
        id: t.id,
        ktuFacultyId: t.ktuFacultyId,
        name: t.name,
        departmentCode: t.departmentCode,
        allocationCount: 0,
        issue: '0 assigned courses',
      }));

    return {
      placeholderStudents,
      duplicateStudentGroups: diag.duplicateStudentGroups,
      unusedTeachers,
      duplicateTeacherGroups: diag.teacherIssues.duplicateGroups,
    };
  }

  private queueStudentRecordForReview(
    s: Student,
    preferredCandidates: Student[],
    reasonLabel: string
  ): boolean {
    const regUpper = s.registerNumber.toUpperCase();
    const studentAttempts = this.attempts.filter((a) => a.studentId === s.id);

    // Candidate matching: prioritize explicitly passed group members, then PENDING-* / Excel students
    const seenCandIds = new Set<string>();
    const candidates: PdfReviewMatchCandidate[] = [];

    preferredCandidates.forEach((cand) => {
      if (cand.id === s.id || seenCandIds.has(cand.id)) return;
      seenCandIds.add(cand.id);
      const sim = isPlaceholderStudentName(s.name) ? 0.5 : computeNameSimilarity(s.name, cand.name);
      candidates.push({
        studentId: cand.id,
        name: cand.name,
        admissionNumber: cand.admissionNumber,
        registerNumber: cand.registerNumber,
        branchCode: cand.branchCode,
        batchName: cand.batchName,
        score: Math.max(0.5, sim),
        reason: reasonLabel,
      });
    });

    if (candidates.length < 6) {
      const pool = this.students.filter(
        (other) =>
          other.id !== s.id &&
          !seenCandIds.has(other.id) &&
          (PENDING_REG_REGEX.test(other.registerNumber) || Boolean(other.admissionNumber))
      );
      const extra: PdfReviewMatchCandidate[] = [];
      pool.forEach((p) => {
        const sameBranch = s.branchCode === 'UNASSIGNED' || p.branchCode === 'UNASSIGNED' || p.branchCode === s.branchCode;
        const sim = isPlaceholderStudentName(s.name) ? (sameBranch ? 0.35 : 0.1) : computeNameSimilarity(s.name, p.name);
        if (sim >= 0.35 || (isPlaceholderStudentName(s.name) && sameBranch)) {
          extra.push({
            studentId: p.id,
            name: p.name,
            admissionNumber: p.admissionNumber,
            registerNumber: p.registerNumber,
            branchCode: p.branchCode,
            batchName: p.batchName,
            score: sim,
            reason: isPlaceholderStudentName(s.name)
              ? `Unlinked Excel student in ${p.branchCode} (${p.batchName})`
              : `Fuzzy name similarity (${Math.round(sim * 100)}%)`,
          });
        }
      });
      extra.sort((a, b) => b.score - a.score);
      extra.slice(0, 6 - candidates.length).forEach((c) => candidates.push(c));
    }

    const detectedBranch = detectBranchFromRegNo(regUpper) || s.branchCode || 'UNASSIGNED';
    const detectedBatch = detectBatchFromRegNo(regUpper) || s.batchName || 'Unassigned';
    const displayName = s.admissionNumber ? `${s.name} [Adm: ${s.admissionNumber}]` : s.name;
    const firstSem = studentAttempts[0]?.semester || 1;
    const firstAy = studentAttempts[0]?.academicYear || '2024-25';
    const firstMonthYr = studentAttempts[0]?.examMonthYear || 'Cleanup Review';

    // Remove previous duplicate pending item for same regNo from Cleanup Review
    this.pdfReviewQueue = this.pdfReviewQueue.filter(
      (r) => !(r.status === 'pending' && r.registerNumber === regUpper && r.sourceFileName === 'Diagnostic & Cleanup Review')
    );

    this.pdfReviewQueue.push({
      id: `rev_clean_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceFileId: studentAttempts[0]?.sourceFileId || 'cleanup_review',
      sourceFileName: 'Diagnostic & Cleanup Review',
      sourceType: studentAttempts.length > 0 ? 'semester_grade_card' : 'university_result',
      registerNumber: regUpper,
      studentName: displayName,
      detectedBranch,
      detectedBatch,
      semester: firstSem,
      academicYear: firstAy,
      examMonthYear: firstMonthYr,
      admissionType: s.admissionType || 'regular',
      attempts: studentAttempts.map((a) => ({ ...a })),
      candidates: candidates.slice(0, 6),
      status: 'pending',
      createdAt: new Date().toISOString(),
    });

    // Remove the queued shell from active students table so Match Review won't hit reg-no conflict
    this.students = this.students.filter((st) => st.id !== s.id);
    this.attempts = this.attempts.filter((a) => a.studentId !== s.id);
    this.effectiveCourses = this.effectiveCourses.filter((e) => e.studentId !== s.id);
    this.semesterSummaries = this.semesterSummaries.filter((sm) => sm.studentId !== s.id);
    return true;
  }

  public executeStudentCleanup(
    actions: Array<{ studentId: string; action: 'remove' | 'inactive' | 'review' | 'keep' }>,
    _confirmDeleteWithResults: boolean,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ removed: number; inactivated: number; sentToReview: number; kept: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const toRemove = actions.filter((a) => a.action === 'remove').map((a) => a.studentId);
    const toInactivate = actions.filter((a) => a.action === 'inactive').map((a) => a.studentId);
    const toReview = actions.filter((a) => a.action === 'review').map((a) => a.studentId);
    const kept = actions.filter((a) => a.action === 'keep').length;

    if (toRemove.length === 0 && toInactivate.length === 0 && toReview.length === 0) {
      return { ok: true, data: { removed: 0, inactivated: 0, sentToReview: 0, kept, backupFile: '' } };
    }

    // Unconditional rule: NEVER delete (or deactivate via placeholder cleanup) any student who has result_attempts
    const studentsWithResultsToDelete = toRemove.filter((sid) => this.attempts.some((a) => a.studentId === sid));
    if (studentsWithResultsToDelete.length > 0) {
      return {
        ok: false,
        error: `Blocked: ${studentsWithResultsToDelete.length} student(s) have existing exam result records and cannot be deleted.`,
      };
    }

    const studentsWithResultsToInactivate = toInactivate.filter((sid) => this.attempts.some((a) => a.studentId === sid));
    if (studentsWithResultsToInactivate.length > 0) {
      return {
        ok: false,
        error: `Blocked: ${studentsWithResultsToInactivate.length} student(s) have existing exam result records. Keep them or send to Review instead.`,
      };
    }

    const removeSet = new Set(toRemove);
    const backupFile = this.downloadBackupFile('ktu_pre_student_cleanup');
    this.pushUndoSnapshot(`Student cleanup (${toRemove.length} removed, ${toInactivate.length} inactivated, ${toReview.length} review)`);

    let removed = 0;
    if (removeSet.size > 0) {
      const prevLen = this.students.length;
      this.students = this.students.filter((s) => !removeSet.has(s.id));
      removed = prevLen - this.students.length;
      this.attempts = this.attempts.filter((a) => !removeSet.has(a.studentId));
      this.effectiveCourses = this.effectiveCourses.filter((e) => !removeSet.has(e.studentId));
      this.semesterSummaries = this.semesterSummaries.filter((s) => !removeSet.has(s.studentId));
    }

    let inactivated = 0;
    const inactiveSet = new Set(toInactivate);
    this.students.forEach((s) => {
      if (inactiveSet.has(s.id) && s.status !== 'inactive') {
        s.status = 'inactive';
        inactivated++;
      }
    });

    let sentToReview = 0;
    toReview.forEach((sid) => {
      const stu = this.students.find((s) => s.id === sid);
      if (stu && this.queueStudentRecordForReview(stu, [], 'Sent from Placeholder Cleanup')) {
        sentToReview++;
      }
    });

    this.appendAudit(
      adminUser,
      'DELETE',
      'students',
      'cleanup',
      undefined,
      undefined,
      undefined,
      `Student cleanup executed (auto-backup: ${backupFile}): ${removed} removed, ${inactivated} marked inactive, ${sentToReview} sent to Match Review, ${kept} kept`
    );
    this.saveToStorage();
    return { ok: true, data: { removed, inactivated, sentToReview, kept, backupFile } };
  }

  public sendDuplicateGroupToReview(
    keepStudentId: string,
    reviewStudentIds: string[],
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ sentToReview: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const keeper = this.students.find((s) => s.id === keepStudentId);
    if (!keeper) return { ok: false, error: 'Primary student record not found.' };

    // Always prefer keeping students that have an Admission No if one of the reviewStudentIds has it and keeper doesn't
    const candidates = reviewStudentIds
      .map((id) => this.students.find((s) => s.id === id))
      .filter((s): s is Student => Boolean(s));
    if (candidates.length === 0) {
      return { ok: true, data: { sentToReview: 0, backupFile: '' } };
    }

    const backupFile = this.downloadBackupFile('ktu_pre_student_review');
    this.pushUndoSnapshot(`Send ${candidates.length} duplicate record(s) to Match Review`);

    let sentToReview = 0;
    candidates.forEach((dup) => {
      if (this.queueStudentRecordForReview(dup, [keeper], 'Duplicate / PENDING-* sent to Match Review')) {
        sentToReview++;
      }
    });

    this.appendAudit(
      adminUser,
      'UPDATE',
      'pdf_review_queue',
      keeper.id,
      'send_to_review',
      candidates.map((c) => c.registerNumber).join(','),
      keeper.registerNumber,
      `Sent ${sentToReview} duplicate student record(s) to Match Review alongside ${keeper.name} (${keeper.registerNumber}) [backup: ${backupFile}]`
    );
    this.saveToStorage();
    return { ok: true, data: { sentToReview, backupFile } };
  }

  public mergeDuplicateStudents(
    keepStudentId: string,
    mergeStudentIds: string[],
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ mergedCount: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const keeper = this.students.find((s) => s.id === keepStudentId);
    if (!keeper) return { ok: false, error: 'Target student not found.' };
    const targets = mergeStudentIds.filter((id) => id !== keepStudentId);
    if (targets.length === 0) return { ok: true, data: { mergedCount: 0, backupFile: '' } };

    const backupFile = this.downloadBackupFile('ktu_pre_student_merge');
    this.pushUndoSnapshot(`Merge ${targets.length} duplicate student(s) into ${keeper.registerNumber}`);

    const mergeSet = new Set(targets);
    this.students.forEach((s) => {
      if (!mergeSet.has(s.id)) return;
      const sourceIsPendingExcel = PENDING_REG_REGEX.test(s.registerNumber);
      if (s.admissionNumber && (!keeper.admissionNumber || sourceIsPendingExcel)) {
        keeper.admissionNumber = s.admissionNumber;
      }
      if ((PENDING_REG_REGEX.test(keeper.registerNumber) || !keeper.registerNumber) && s.registerNumber && !PENDING_REG_REGEX.test(s.registerNumber)) {
        keeper.registerNumber = s.registerNumber;
      }
      if (s.name && !isPlaceholderStudentName(s.name) && (isPlaceholderStudentName(keeper.name) || sourceIsPendingExcel)) {
        const cleanedExcelName = stripTrailingGradesFromStudentName(s.name) || s.name;
        keeper.name = cleanedExcelName;
      }
      if (keeper.branchCode === 'UNASSIGNED' && s.branchCode !== 'UNASSIGNED') keeper.branchCode = s.branchCode;
      if (keeper.batchName === 'Unassigned' && s.batchName !== 'Unassigned') keeper.batchName = s.batchName;
    });

    this.attempts.forEach((a) => {
      if (mergeSet.has(a.studentId)) {
        a.studentId = keeper.id;
        a.registerNumber = keeper.registerNumber;
      }
    });

    this.students = this.students.filter((s) => !mergeSet.has(s.id));
    this.effectiveCourses = this.effectiveCourses.filter((e) => !mergeSet.has(e.studentId));
    this.semesterSummaries = this.semesterSummaries.filter((s) => !mergeSet.has(s.studentId));
    this.recalculateStudentStanding(keeper.id, true);

    this.appendAudit(
      adminUser,
      'UPDATE',
      'students',
      keeper.id,
      'merge_duplicates',
      targets.join(','),
      keeper.registerNumber,
      `Merged ${targets.length} duplicate student(s) into ${keeper.name} (${keeper.registerNumber}) [backup: ${backupFile}]`
    );
    this.saveToStorage();
    return { ok: true, data: { mergedCount: targets.length, backupFile } };
  }

  public executeTeacherCleanup(
    ops: {
      mergeGroups?: Array<{ keepTeacherId: string; mergeTeacherIds: string[] }>;
      removeTeacherIds?: string[];
    },
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ mergedTeachersRemoved: number; unusedRemoved: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }

    const mergeGroups = ops.mergeGroups || [];
    const removeIds = ops.removeTeacherIds || [];
    if (mergeGroups.length === 0 && removeIds.length === 0) {
      return { ok: true, data: { mergedTeachersRemoved: 0, unusedRemoved: 0, backupFile: '' } };
    }

    const backupFile = this.downloadBackupFile('ktu_pre_teacher_cleanup');
    this.pushUndoSnapshot('Teacher duplicate merge & unused cleanup');

    let mergedTeachersRemoved = 0;
    const removedSet = new Set<string>();

    mergeGroups.forEach((grp) => {
      const keeper = this.teachers.find((t) => t.id === grp.keepTeacherId);
      if (!keeper) return;
      grp.mergeTeacherIds.forEach((mid) => {
        if (mid === keeper.id) return;
        const src = this.teachers.find((t) => t.id === mid);
        if (!src) return;
        if ((!keeper.ktuFacultyId || keeper.ktuFacultyId.startsWith('NO-ID')) && src.ktuFacultyId && !src.ktuFacultyId.startsWith('NO-ID')) {
          keeper.ktuFacultyId = src.ktuFacultyId;
        }
        if (!keeper.email && src.email) keeper.email = src.email;
        if (!keeper.contactNumber && src.contactNumber) keeper.contactNumber = src.contactNumber;

        this.allocations.forEach((a) => {
          if (a.teacherId === mid) a.teacherId = keeper.id;
        });
        removedSet.add(mid);
        mergedTeachersRemoved++;
      });
    });

    // Deduplicate identical allocations after repointing
    const seenAllocKeys = new Set<string>();
    this.allocations = this.allocations.filter((a) => {
      const key = `${a.teacherId}|${a.subjectCode}|${a.branchCode}|${a.batchName}|${a.semester}|${a.academicYear}`;
      if (seenAllocKeys.has(key)) return false;
      seenAllocKeys.add(key);
      return true;
    });

    let unusedRemoved = 0;
    removeIds.forEach((tid) => {
      if (!removedSet.has(tid)) {
        // Only remove unused teachers that truly have 0 allocations
        const hasAlloc = this.allocations.some((a) => a.teacherId === tid);
        if (!hasAlloc) {
          removedSet.add(tid);
          unusedRemoved++;
        }
      }
    });

    this.teachers = this.teachers.filter((t) => !removedSet.has(t.id));

    this.appendAudit(
      adminUser,
      'DELETE',
      'teachers',
      'cleanup',
      undefined,
      undefined,
      undefined,
      `Teacher cleanup executed (auto-backup: ${backupFile}): ${mergedTeachersRemoved} duplicate(s) merged, ${unusedRemoved} unused removed`
    );
    this.saveToStorage();
    return { ok: true, data: { mergedTeachersRemoved, unusedRemoved, backupFile } };
  }

  // --- 1. Teacher Name Header-Noise Cleanup & Department Inference ---
  public previewTeacherNameAndDeptCleanup(): TeacherCleanupPreviewItem[] {
    const items: TeacherCleanupPreviewItem[] = [];
    this.teachers.forEach((t) => {
      const cleanedName = cleanCorruptedFacultyName(t.name) || t.name;
      const nameChanged = cleanedName !== t.name;

      const allocs = this.allocations.filter((a) => a.teacherId === t.id && a.branchCode !== 'UNASSIGNED');
      let inferredDept: StudentBranchCode = t.departmentCode;
      if (allocs.length > 0) {
        const counts = new Map<BranchCode, number>();
        allocs.forEach((a) => {
          const b = a.branchCode as BranchCode;
          counts.set(b, (counts.get(b) || 0) + 1);
        });
        const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
        if (sorted.length > 0) {
          const primaryAllocBranch = sorted[0][0];
          // Fix teachers whose dept was defaulted to CS or UNASSIGNED, or all allocations belong to another branch
          if (
            t.departmentCode === 'UNASSIGNED' ||
            (t.departmentCode === 'CS' && primaryAllocBranch !== 'CS' && !counts.has('CS')) ||
            !counts.has(t.departmentCode as BranchCode)
          ) {
            inferredDept = primaryAllocBranch;
          }
        }
      }

      const deptChanged = inferredDept !== t.departmentCode;
      if (nameChanged || deptChanged) {
        items.push({
          teacherId: t.id,
          ktuFacultyId: t.ktuFacultyId,
          oldName: t.name,
          newName: cleanedName,
          oldDept: t.departmentCode,
          newDept: inferredDept,
          courseCodes: Array.from(new Set(allocs.map((a) => a.subjectCode))),
          nameChanged,
          deptChanged,
        });
      }
    });
    return items;
  }

  public applyTeacherNameAndDeptCleanup(
    teacherIds: string[] | null,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ updatedCount: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const candidates = this.previewTeacherNameAndDeptCleanup();
    const chosen = teacherIds ? candidates.filter((c) => teacherIds.includes(c.teacherId)) : candidates;
    if (chosen.length === 0) {
      return { ok: true, data: { updatedCount: 0, backupFile: '' } };
    }

    const backupFile = this.downloadBackupFile('ktu_pre_teacher_name_fix');
    this.pushUndoSnapshot(`Clean ${chosen.length} teacher name(s) & department(s)`);

    let updatedCount = 0;
    chosen.forEach((item) => {
      const t = this.teachers.find((tr) => tr.id === item.teacherId);
      if (!t) return;
      if (item.nameChanged) {
        this.appendAudit(
          adminUser,
          'UPDATE',
          'teachers',
          t.id,
          'name',
          t.name,
          item.newName,
          `Stripped Course Book header text from faculty name (${t.ktuFacultyId})`
        );
        t.name = item.newName;
      }
      if (item.deptChanged) {
        this.appendAudit(
          adminUser,
          'UPDATE',
          'teachers',
          t.id,
          'departmentCode',
          t.departmentCode,
          item.newDept,
          `Updated faculty department from Course Book branch (${t.name})`
        );
        t.departmentCode = item.newDept;
      }
      updatedCount++;
    });

    this.saveToStorage();
    return { ok: true, data: { updatedCount, backupFile } };
  }

  // --- 2. Subject Name Backfill from Allocations / Existing Subjects / KTU Syllabus ---
  public previewSubjectNameBackfill(): SubjectBackfillPreviewItem[] {
    const allocsByCode = new Map<string, TeacherAllocation[]>();
    this.allocations.forEach((a) => {
      const code = String(a.subjectCode || '').trim().toUpperCase();
      const list = allocsByCode.get(code) || [];
      list.push(a);
      allocsByCode.set(code, list);
    });

    const items: SubjectBackfillPreviewItem[] = [];
    this.subjects.forEach((s) => {
      const resolved = this.resolveBestSubjectName(s, allocsByCode);
      if (!resolved) return;
      const codeUpper = s.code.trim().toUpperCase();
      if (resolved.name.toUpperCase() !== codeUpper) {
        items.push({
          subjectId: s.id,
          code: s.code,
          currentName: s.name || s.code,
          proposedName: resolved.name,
          source: resolved.source,
          semester: s.semester,
          branchCode: s.branchCode || 'UNASSIGNED',
        });
      }
    });
    return items.sort((a, b) => semesterSortKey(a.semester) - semesterSortKey(b.semester) || a.code.localeCompare(b.code));
  }

  public applySubjectNameBackfill(
    subjectIds: string[] | null,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ updatedCount: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const candidates = this.previewSubjectNameBackfill();
    const chosen = subjectIds ? candidates.filter((c) => subjectIds.includes(c.subjectId)) : candidates;
    if (chosen.length === 0) {
      return { ok: true, data: { updatedCount: 0, backupFile: '' } };
    }

    const backupFile = this.downloadBackupFile('ktu_pre_subject_names');
    this.pushUndoSnapshot(`Backfill ${chosen.length} subject name(s)`);

    let updatedCount = 0;
    chosen.forEach((item) => {
      const sub = this.subjects.find((s) => s.id === item.subjectId);
      if (!sub) return;
      const oldName = sub.name;
      sub.name = item.proposedName;
      this.allocations.forEach((a) => {
        if (a.subjectCode.toUpperCase() === sub.code.toUpperCase() && (!a.subjectName || a.subjectName.toUpperCase() === a.subjectCode.toUpperCase())) {
          a.subjectName = item.proposedName;
        }
      });
      this.appendAudit(
        adminUser,
        'UPDATE',
        'subjects',
        sub.id,
        'name',
        oldName,
        item.proposedName,
        `Filled course name for ${sub.code} from ${item.source}`
      );
      updatedCount++;
    });

    this.saveToStorage();
    return { ok: true, data: { updatedCount, backupFile } };
  }

  // --- 3. Student Status Sync From Current Batches ---
  public previewStatusSyncFromCurrentBatches(candidateCurrentBatches?: string[]): StatusSyncPreview {
    const activeBatches = candidateCurrentBatches || this.currentBatches;
    const currentSet = new Set(activeBatches.map((b) => normalizeFullBatchName(b)));

    let toActiveCount = 0;
    let toGraduatedCount = 0;
    let unchangedInactiveCount = 0;

    const batchMap = new Map<
      string,
      { batchName: string; total: number; currentlyActive: number; currentlyGraduated: number; targetStatus: 'active' | 'graduated'; affectedCount: number }
    >();

    const excelIds = this.getExcelImportedStudentIdSet();
    this.students.forEach((s) => {
      const bNorm = normalizeFullBatchName(s.batchName);
      if (s.status === 'inactive') {
        unchangedInactiveCount++;
        return;
      }
      const targetStatus: 'active' | 'graduated' =
        bNorm === 'Unassigned' ||
        currentSet.has(bNorm) ||
        (this.isExcelUploadedStudent(s, excelIds) && this.isWithin2020To2026OrCurrent(bNorm, currentSet))
          ? 'active'
          : 'graduated';

      const entry = batchMap.get(bNorm) || {
        batchName: bNorm,
        total: 0,
        currentlyActive: 0,
        currentlyGraduated: 0,
        targetStatus,
        affectedCount: 0,
      };
      entry.total++;
      if (s.status === 'active') entry.currentlyActive++;
      else if (s.status === 'graduated') entry.currentlyGraduated++;

      if (s.status !== targetStatus) {
        entry.affectedCount++;
        if (targetStatus === 'active') toActiveCount++;
        else toGraduatedCount++;
      }
      batchMap.set(bNorm, entry);
    });

    return {
      currentBatches: [...activeBatches],
      toActiveCount,
      toGraduatedCount,
      unchangedInactiveCount,
      byBatch: Array.from(batchMap.values()).sort((a, b) => b.batchName.localeCompare(a.batchName)),
    };
  }

  public applyStatusSyncFromCurrentBatches(
    adminUser: { id: string; name: string; role?: UserRole },
    nextCurrentBatches?: string[]
  ): CrudResult<{ updatedToActive: number; updatedToGraduated: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }

    const targetBatches = nextCurrentBatches
      ? Array.from(new Set(nextCurrentBatches.map((b) => normalizeFullBatchName(b)).filter((b) => b && b !== 'Unassigned')))
      : this.currentBatches;

    const backupFile = this.downloadBackupFile('ktu_pre_status_sync');
    this.pushUndoSnapshot('Apply student status from Current Batches');

    if (nextCurrentBatches) {
      this.currentBatches = targetBatches;
    }

    let updatedToActive = 0;
    let updatedToGraduated = 0;

    const excelIds = this.getExcelImportedStudentIdSet();
    this.students.forEach((s) => {
      if (s.status === 'inactive') return;
      const expected = this.inferStudentStatus(s.batchName, s, excelIds);
      if (s.status !== expected) {
        s.status = expected;
        if (expected === 'active') updatedToActive++;
        else updatedToGraduated++;
      }
    });

    this.appendAudit(
      adminUser,
      'UPDATE',
      'students',
      'status_sync',
      'status',
      undefined,
      this.currentBatches.join(', '),
      `Applied status from Current Batches (${this.currentBatches.join(', ')}): ${updatedToActive} Active, ${updatedToGraduated} Graduated (backup: ${backupFile})`
    );
    this.saveToStorage();
    return { ok: true, data: { updatedToActive, updatedToGraduated, backupFile } };
  }

  // --- 5. Live Pending Excel <-> Existing PDF Match Suggestions ---
  public getExistingPendingMatchProposals(): ExistingPendingMatchProposal[] {
    const attemptCountByStudent = new Map<string, number>();
    this.attempts.forEach((a) => {
      attemptCountByStudent.set(a.studentId, (attemptCountByStudent.get(a.studentId) || 0) + 1);
    });

    const pendingExcel = this.students.filter((s) => PENDING_REG_REGEX.test(s.registerNumber));
    if (pendingExcel.length === 0) return [];

    // Pool of existing non-PENDING PDF-ingested students awaiting Excel linkage
    const excelIds = this.getExcelImportedStudentIdSet();
    const unlinkedPdfStudents = this.students.filter(
      (s) =>
        !PENDING_REG_REGEX.test(s.registerNumber) &&
        !excelIds.has(s.id) &&
        !(s.createdByFileName && /\.(?:xlsx?|csv)$/i.test(s.createdByFileName)) &&
        (!s.admissionNumber || s.admissionNumber.trim() === '')
    );

    const proposals: ExistingPendingMatchProposal[] = [];

    pendingExcel.forEach((p) => {
      const admMeta = parseAdmissionNumberMeta(p.admissionNumber);
      const trailingDigitsOnly = !admMeta ? /(\d{1,4})$/.exec(String(p.admissionNumber || '').trim()) : null;
      const fallbackSeqNum = admMeta?.seqNum ?? (trailingDigitsOnly ? parseInt(trailingDigitsOnly[1], 10) : null);
      const effectiveBranch =
        p.branchCode !== 'UNASSIGNED'
          ? p.branchCode
          : admMeta?.branchCode || 'UNASSIGNED';
      const effectiveBatch =
        p.batchName !== 'Unassigned'
          ? p.batchName
          : admMeta?.batchName || 'Unassigned';

      const evaluatedCandidates: ExistingPendingMatchCandidate[] = [];

      unlinkedPdfStudents.forEach((pdfStu) => {
        const evalRes = evaluateExcelToPdfStudentMatch(
          {
            name: p.name,
            admissionNumber: p.admissionNumber,
            branchCode: effectiveBranch,
            batchName: effectiveBatch,
          },
          {
            registerNumber: pdfStu.registerNumber,
            name: pdfStu.name,
            branchCode: pdfStu.branchCode,
            batchName: pdfStu.batchName,
          }
        );

        const regMeta = parseRegisterNumberMeta(pdfStu.registerNumber);
        const sameBranchOrUnassigned =
          effectiveBranch === 'UNASSIGNED' ||
          pdfStu.branchCode === 'UNASSIGNED' ||
          effectiveBranch === pdfStu.branchCode;
        const normEffBatch = normalizeFullBatchName(effectiveBatch);
        const normPdfBatch = normalizeFullBatchName(pdfStu.batchName);
        const effStart = parseInt(normEffBatch.slice(0, 4), 10);
        const pdfStart = parseInt(normPdfBatch.slice(0, 4), 10);
        const isLateralPair = Boolean(admMeta?.isLateral || /^LNIE/i.test(pdfStu.registerNumber));
        const batchMatches =
          effectiveBatch === 'Unassigned' ||
          pdfStu.batchName === 'Unassigned' ||
          normEffBatch === normPdfBatch ||
          (isLateralPair && !Number.isNaN(effStart) && !Number.isNaN(pdfStart) && effStart === pdfStart + 1);

        if (evalRes.matched || (sameBranchOrUnassigned && evalRes.score >= 0.48)) {
          evaluatedCandidates.push({
            pdfStudentId: pdfStu.id,
            registerNumber: pdfStu.registerNumber,
            name: pdfStu.name,
            branchCode: pdfStu.branchCode,
            batchName: pdfStu.batchName,
            attemptCount: attemptCountByStudent.get(pdfStu.id) || 0,
            score: evalRes.score,
            confidencePct: evalRes.confidencePct,
            matchType: evalRes.matchType,
            reason: evalRes.reason,
            warning: evalRes.warning,
          });
        } else if (
          sameBranchOrUnassigned &&
          batchMatches &&
          fallbackSeqNum !== null &&
          regMeta?.seqNum === fallbackSeqNum
        ) {
          const isPlaceholderLateral =
            isPlaceholderStudentName(pdfStu.name) && /^LNIE/i.test(pdfStu.registerNumber);
          evaluatedCandidates.push({
            pdfStudentId: pdfStu.id,
            registerNumber: pdfStu.registerNumber,
            name: pdfStu.name,
            branchCode: pdfStu.branchCode,
            batchName: pdfStu.batchName,
            attemptCount: attemptCountByStudent.get(pdfStu.id) || 0,
            score: isPlaceholderLateral ? 0.65 : 0.72,
            confidencePct: isPlaceholderLateral ? 65 : 72,
            matchType: 'number_only',
            reason: isPlaceholderLateral
              ? `Lateral placeholder ${pdfStu.registerNumber} matches sequence #${String(fallbackSeqNum).padStart(3, '0')}`
              : `Trailing sequence #${String(fallbackSeqNum).padStart(3, '0')} in ${pdfStu.branchCode} (${pdfStu.batchName})`,
            warning: isPlaceholderLateral
              ? 'Lateral-entry PDF placeholder — verify admission type before linking'
              : 'Sequence number match — verify student name before linking',
          });
        } else if (sameBranchOrUnassigned && batchMatches && isPlaceholderStudentName(pdfStu.name) && /^LNIE/i.test(pdfStu.registerNumber)) {
          evaluatedCandidates.push({
            pdfStudentId: pdfStu.id,
            registerNumber: pdfStu.registerNumber,
            name: pdfStu.name,
            branchCode: pdfStu.branchCode,
            batchName: pdfStu.batchName,
            attemptCount: attemptCountByStudent.get(pdfStu.id) || 0,
            score: 0.45,
            confidencePct: 45,
            matchType: 'branch_only',
            reason: `Unlinked lateral-entry PDF placeholder in ${pdfStu.branchCode} (${pdfStu.batchName})`,
            warning: 'Verify lateral-entry status before linking',
          });
        }
      });

      evaluatedCandidates.sort((a, b) => b.score - a.score || b.attemptCount - a.attemptCount);

      // Lateral admission vs KTU lateral register numbers: KTU lateral reg nos start at 026+
      // (e.g. LNIE22MC026/028/029) while college adm nos start at 001 (e.g. 22LMCTR 001).
      const isExcelLateral = Boolean(admMeta?.isLateral || /PENDING-\d{2}L/i.test(p.registerNumber));
      if (isExcelLateral) {
        unlinkedPdfStudents.forEach((pdfStu) => {
          const alreadyListed = evaluatedCandidates.some((c) => c.pdfStudentId === pdfStu.id);
          const sameBranchOrUnassigned =
            effectiveBranch === 'UNASSIGNED' ||
            pdfStu.branchCode === 'UNASSIGNED' ||
            effectiveBranch === pdfStu.branchCode;
          const normEffBatch = normalizeFullBatchName(effectiveBatch);
          const normPdfBatch = normalizeFullBatchName(pdfStu.batchName);
          const effStart = parseInt(normEffBatch.slice(0, 4), 10);
          const pdfStart = parseInt(normPdfBatch.slice(0, 4), 10);
          const batchMatches =
            effectiveBatch === 'Unassigned' ||
            pdfStu.batchName === 'Unassigned' ||
            normEffBatch === normPdfBatch ||
            (!Number.isNaN(effStart) && !Number.isNaN(pdfStart) && (effStart === pdfStart + 1 || pdfStart === effStart + 1));

          if (/^LNIE/i.test(pdfStu.registerNumber) && sameBranchOrUnassigned && batchMatches) {
            if (!alreadyListed) {
              evaluatedCandidates.push({
                pdfStudentId: pdfStu.id,
                registerNumber: pdfStu.registerNumber,
                name: pdfStu.name,
                branchCode: pdfStu.branchCode,
                batchName: pdfStu.batchName,
                attemptCount: attemptCountByStudent.get(pdfStu.id) || 0,
                score: 0.70,
                confidencePct: 70,
                matchType: 'branch_only',
                reason: `Lateral-entry PDF candidate ${pdfStu.registerNumber} in ${pdfStu.branchCode} (${pdfStu.batchName}; KTU lateral rolls start at 026)`,
                warning: 'Select matching lateral register number from candidates',
              });
            }
          }
        });
        // Boost existing branch_only lateral candidates to 0.70 and keep stable regNo sort on ties
        evaluatedCandidates.forEach((c) => {
          if (c.matchType === 'branch_only' && /^LNIE/i.test(c.registerNumber) && c.score < 0.70) {
            c.score = 0.70;
            c.confidencePct = 70;
          }
        });
        evaluatedCandidates.sort(
          (a, b) =>
            b.score - a.score ||
            b.attemptCount - a.attemptCount ||
            a.registerNumber.localeCompare(b.registerNumber)
        );
      }

      const best = evaluatedCandidates[0] || null;
      const lateralOnlyCount = evaluatedCandidates.filter(
        (c) => c.matchType === 'branch_only' && /^LNIE/i.test(c.registerNumber)
      ).length;
      const hasClearSuggestion = Boolean(
        best &&
          (best.matchType === 'exact_name' ||
            best.matchType === 'number_and_name' ||
            best.matchType === 'prefix_name' ||
            best.matchType === 'fuzzy_name' ||
            best.matchType === 'number_only' ||
            (best.matchType === 'branch_only' && isExcelLateral && lateralOnlyCount === 1))
      );

      proposals.push({
        pendingStudent: {
          id: p.id,
          name: p.name,
          admissionNumber: p.admissionNumber || '',
          registerNumber: p.registerNumber,
          branchCode: effectiveBranch,
          batchName: effectiveBatch,
          attemptCount: attemptCountByStudent.get(p.id) || 0,
        },
        status: hasClearSuggestion ? 'suggested' : 'manual_review',
        bestMatch: hasClearSuggestion ? best : null,
        candidates: evaluatedCandidates.slice(0, 8),
        statusNote: hasClearSuggestion
          ? best!.reason
          : evaluatedCandidates.length > 0
          ? `${evaluatedCandidates.length} lateral/branch candidate(s) available — confirm correct student`
          : 'Needs manual review — no clear match',
      });
    });

    return proposals.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'suggested' ? -1 : 1;
      return a.pendingStudent.name.localeCompare(b.pendingStudent.name);
    });
  }

  public confirmPendingStudentLinks(
    links: Array<{ pendingStudentId: string; targetPdfStudentId: string }>,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ linkedCount: number; attemptsPreserved: number; backupFile: string }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    if (links.length === 0) {
      return { ok: true, data: { linkedCount: 0, attemptsPreserved: 0, backupFile: '' } };
    }

    const backupFile = this.downloadBackupFile('ktu_pre_pending_link');
    this.pushUndoSnapshot(`Confirm ${links.length} Excel-to-PDF student link(s)`);

    let linkedCount = 0;
    let attemptsPreserved = 0;
    const usedPdfIds = new Set<string>();
    const affectedIds = new Set<string>();

    links.forEach(({ pendingStudentId, targetPdfStudentId }) => {
      if (usedPdfIds.has(targetPdfStudentId)) return;
      const excelStu = this.students.find((s) => s.id === pendingStudentId);
      const pdfStu = this.students.find((s) => s.id === targetPdfStudentId);
      if (!excelStu || !pdfStu || excelStu.id === pdfStu.id) return;

      usedPdfIds.add(pdfStu.id);
      const realRegNo = pdfStu.registerNumber.toUpperCase();
      const oldPendingReg = excelStu.registerNumber;

      // Keep Excel Student as the canonical record: Excel Name and Admission No ALWAYS win!
      excelStu.registerNumber = realRegNo;
      const regBranch = detectBranchFromRegNo(realRegNo);
      const regBatch = detectBatchFromRegNo(realRegNo);
      if ((!excelStu.branchCode || excelStu.branchCode === 'UNASSIGNED') && (regBranch || pdfStu.branchCode !== 'UNASSIGNED')) {
        excelStu.branchCode = regBranch || pdfStu.branchCode;
      }
      if ((!excelStu.batchName || excelStu.batchName === 'Unassigned') && (regBatch || pdfStu.batchName !== 'Unassigned')) {
        excelStu.batchName = regBatch || pdfStu.batchName;
      }
      const admMeta = parseAdmissionNumberMeta(excelStu.admissionNumber);
      excelStu.admissionType =
        realRegNo.startsWith('L') || admMeta?.isLateral ? 'lateral_entry' : excelStu.admissionType;
      if (excelStu.status !== 'inactive') {
        excelStu.status = this.inferStudentStatus(excelStu.batchName, excelStu);
      }

      // Repoint ALL ResultAttempts from both records to excelStu & realRegNo
      this.attempts.forEach((att) => {
        if (att.studentId === pdfStu.id || att.studentId === excelStu.id) {
          if (att.studentId === pdfStu.id) attemptsPreserved++;
          att.studentId = excelStu.id;
          att.registerNumber = realRegNo;
        }
      });

      // Also resolve any matching pending pdfReviewQueue items referencing old reg/id
      this.pdfReviewQueue.forEach((r) => {
        if (r.status === 'pending' && r.registerNumber.toUpperCase() === realRegNo) {
          r.attempts.forEach((att) => {
            this.attempts.push({
              ...att,
              studentId: excelStu.id,
              registerNumber: realRegNo,
            });
            attemptsPreserved++;
          });
          r.status = 'linked';
          r.resolvedStudentId = excelStu.id;
        }
      });

      // Delete the secondary PDF student shell (keep excelStu with real regNo & Excel name)
      this.students = this.students.filter((s) => s.id !== pdfStu.id);
      this.effectiveCourses = this.effectiveCourses.filter((e) => e.studentId !== pdfStu.id);
      this.semesterSummaries = this.semesterSummaries.filter((sm) => sm.studentId !== pdfStu.id);

      affectedIds.add(excelStu.id);
      linkedCount++;

      this.appendAudit(
        adminUser,
        'UPDATE',
        'students',
        excelStu.id,
        'link_pending_pdf',
        `${oldPendingReg} + PDF:${pdfStu.name}`,
        `${realRegNo} (${excelStu.name}, Adm: ${excelStu.admissionNumber || '—'})`,
        `Linked PENDING Excel student "${excelStu.name}" (${excelStu.admissionNumber || '—'}) with PDF student ${realRegNo} (${pdfStu.name}); Excel name & admission no preserved`
      );
    });

    affectedIds.forEach((sid) => this.recalculateStudentStanding(sid, true));
    this.saveToStorage();
    return { ok: true, data: { linkedCount, attemptsPreserved, backupFile } };
  }

  private isUnresolvedCrossBatchSupplementaryStudent(
    s: Student,
    hasRegularByStudentId?: Map<string, boolean>,
    attemptCountByStudentId?: Map<string, number>
  ): boolean {
    if (s.crossBatchResolution) return false;
    const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!regUpper || PENDING_REG_REGEX.test(regUpper)) return false;
    const regBatch = detectBatchFromRegNo(regUpper);
    const storedBatch = normalizeFullBatchName(s.batchName);
    if (!regBatch || storedBatch === 'Unassigned' || storedBatch === regBatch) return false;
    const attCount = attemptCountByStudentId
      ? attemptCountByStudentId.get(s.id) || 0
      : this.attempts.filter((a) => a.studentId === s.id).length;
    if (attCount === 0) return false;
    const hasReg = hasRegularByStudentId
      ? Boolean(hasRegularByStudentId.get(s.id))
      : this.attempts.some((a) => a.studentId === s.id && this.isRegularAttempt(a));
    return !hasReg;
  }

  public getCrossBatchReviewItems(): CrossBatchMismatchEvidence[] {
    const fileNameById = new Map<string, string>();
    this.uploadedFiles.forEach((f) => fileNameById.set(f.id, f.fileName));

    const results: CrossBatchMismatchEvidence[] = [];
    for (const s of this.students) {
      const regUpper = String(s.registerNumber || '').trim().toUpperCase();
      if (!regUpper || PENDING_REG_REGEX.test(regUpper)) continue;
      const regBatch = detectBatchFromRegNo(regUpper);
      const regBranch = detectBranchFromRegNo(regUpper);
      const storedBatch = normalizeFullBatchName(s.batchName);
      const isCrossBatch = Boolean(regBatch && storedBatch !== 'Unassigned' && storedBatch !== regBatch);
      if (!isCrossBatch && !s.crossBatchResolution) continue;

      const stuAttempts = this.attempts.filter((a) => a.studentId === s.id);
      const examSessions = Array.from(new Set(stuAttempts.map((a) => a.examMonthYear).filter(Boolean)));
      const sourceFiles = Array.from(
        new Set(
          stuAttempts
            .map((a) => (a.sourceFileId ? fileNameById.get(a.sourceFileId) || a.sourceFileId : ''))
            .filter(Boolean)
        )
      );
      const attemptBatches = Array.from(
        new Set(
          stuAttempts
            .map((a) => computeAcademicYearForBatchSem(storedBatch, isNumericSemester(a.semester) ? a.semester : null))
            .filter((x): x is string => Boolean(x))
        )
      );
      const auditNotes = this.auditLogs
        .filter((l) => l.recordId === s.id || (l.notes && l.notes.includes(regUpper)))
        .slice(-5)
        .map((l) => `${l.timestamp.slice(0, 10)}: ${l.notes || l.action}`);

      const isSupplementaryOnly = stuAttempts.length > 0 && !stuAttempts.some((a) => this.isRegularAttempt(a));
      const likelyCause = isSupplementaryOnly
        ? `Older ${regBatch || storedBatch} student with supplementary-only attempts appeared in later session(s) (${examSessions.join(', ') || 'later session'}).`
        : `Register number prefix indicates admission cohort ${regBatch || storedBatch}, whereas stored student record lists batch ${storedBatch}.`;

      results.push({
        studentId: s.id,
        registerNumber: regUpper,
        name: s.name,
        storedBatchName: storedBatch,
        regDerivedBatchName: regBatch || storedBatch,
        storedBranchCode: s.branchCode,
        regDerivedBranchCode: regBranch || s.branchCode,
        attemptsCount: stuAttempts.length,
        attemptBatches,
        examSessions,
        sourceFiles,
        auditNotes,
        likelyCause,
        crossBatchResolution: s.crossBatchResolution,
        isSupplementaryOnly,
      });
    }
    return results.sort((a, b) => a.registerNumber.localeCompare(b.registerNumber));
  }

  public resolveCrossBatchStudent(
    studentId: string,
    resolution: 'keep_stored' | 'unlink_reg_batch' | '',
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ student: Student }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const stu = this.students.find((s) => s.id === studentId);
    if (!stu) return { ok: false, error: 'Student not found.' };

    this.pushUndoSnapshot(`Resolve cross-batch status for ${stu.registerNumber}`);
    const oldBatch = stu.batchName;
    if (!resolution) {
      delete stu.crossBatchResolution;
    } else if (resolution === 'keep_stored') {
      stu.crossBatchResolution = 'keep_stored';
    } else if (resolution === 'unlink_reg_batch') {
      stu.crossBatchResolution = 'unlink_reg_batch';
      const regBatch = detectBatchFromRegNo(stu.registerNumber);
      if (regBatch) {
        stu.batchName = regBatch;
        if (!this.batches.some((b) => b.name === regBatch)) {
          const parts = regBatch.split('-');
          const admYr = parseInt(parts[0], 10) || 2021;
          const gradYr = parseInt(parts[1], 10) || admYr + 4;
          this.batches.push({
            id: `batch_${regBatch.replace(/[^a-zA-Z0-9]/g, '_')}`,
            name: regBatch,
            admissionYear: admYr,
            graduationYear: gradYr,
            regulationScheme: admYr >= 2024 ? '2024' : admYr >= 2019 ? '2019' : '2015',
          });
        }
        if (stu.status !== 'inactive') {
          stu.status = this.inferStudentStatus(stu.batchName, stu);
        }
      }
    }

    this.recalculateStudentStanding(stu.id, true);
    this.appendAudit(
      adminUser,
      'UPDATE',
      'students',
      stu.id,
      'crossBatchResolution',
      `${oldBatch} (${stu.crossBatchResolution || 'unresolved'})`,
      `${stu.batchName} (${resolution || 'unresolved'})`,
      `Cross-batch resolution set to "${resolution || 'unresolved'}" for ${stu.registerNumber} (${stu.name})`
    );
    this.saveToStorage();
    return { ok: true, data: { student: stu } };
  }

  private getCanonicalReportContext() {
    const attemptCounts = new Map<string, number>();
    const hasRegularByStudentId = new Map<string, boolean>();
    this.attempts.forEach((a) => {
      attemptCounts.set(a.studentId, (attemptCounts.get(a.studentId) || 0) + 1);
      if (this.isRegularAttempt(a)) {
        hasRegularByStudentId.set(a.studentId, true);
      }
    });

    const excludedCrossBatchStudentIds = new Set<string>();
    this.students.forEach((s) => {
      if (this.isUnresolvedCrossBatchSupplementaryStudent(s, hasRegularByStudentId, attemptCounts)) {
        excludedCrossBatchStudentIds.add(s.id);
      }
    });

    const byReg = new Map<string, Student[]>();
    for (const s of this.students) {
      if (excludedCrossBatchStudentIds.has(s.id)) continue;
      const regUpper = String(s.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!regUpper || PENDING_REG_REGEX.test(regUpper)) continue;
      const list = byReg.get(regUpper) || [];
      list.push(s);
      byReg.set(regUpper, list);
    }

    const canonicalStudents: Student[] = [];
    const canonicalByStudentId = new Map<string, Student>();
    const canonicalByReg = new Map<string, Student>();

    byReg.forEach((members, regUpper) => {
      const ranked =
        members.length === 1
          ? members
          : [...members].sort((a, b) => {
              const aRealName = a.name && !isPlaceholderStudentName(a.name) ? 1 : 0;
              const bRealName = b.name && !isPlaceholderStudentName(b.name) ? 1 : 0;
              if (aRealName !== bRealName) return bRealName - aRealName;
              const aAdm = a.admissionNumber && a.admissionNumber.trim() ? 1 : 0;
              const bAdm = b.admissionNumber && b.admissionNumber.trim() ? 1 : 0;
              if (aAdm !== bAdm) return bAdm - aAdm;
              const aBatch = normalizeFullBatchName(a.batchName) !== 'Unassigned' ? 1 : 0;
              const bBatch = normalizeFullBatchName(b.batchName) !== 'Unassigned' ? 1 : 0;
              if (aBatch !== bBatch) return bBatch - aBatch;
              const aAtt = attemptCounts.get(a.id) || 0;
              const bAtt = attemptCounts.get(b.id) || 0;
              return bAtt - aAtt;
            });

      const keeper = ranked[0];
      const regBranch = detectBranchFromRegNo(regUpper);
      const effectiveBranch = regBranch || normalizeStoredBranchCode(keeper.branchCode, regUpper);

      let effectiveBatch = normalizeFullBatchName(keeper.batchName);
      if (effectiveBatch === 'Unassigned') {
        const memberBatch = ranked
          .map((m) => normalizeFullBatchName(m.batchName))
          .find((b) => b !== 'Unassigned');
        effectiveBatch = memberBatch || detectBatchFromRegNo(regUpper) || 'Unassigned';
      }

      const effectiveKeeper: Student =
        effectiveBranch !== keeper.branchCode || effectiveBatch !== keeper.batchName
          ? { ...keeper, branchCode: effectiveBranch, batchName: effectiveBatch }
          : keeper;

      canonicalStudents.push(effectiveKeeper);
      canonicalByReg.set(regUpper, effectiveKeeper);
      members.forEach((m) => canonicalByStudentId.set(m.id, effectiveKeeper));
    });

    const resolveCanonicalStudent = (att: ResultAttempt): Student | undefined => {
      if (att.studentId && excludedCrossBatchStudentIds.has(att.studentId)) return undefined;
      const byId = canonicalByStudentId.get(att.studentId);
      if (byId) return byId;
      const regUpper = String(att.registerNumber || '').trim().toUpperCase().replace(/\s+/g, '');
      if (regUpper && !PENDING_REG_REGEX.test(regUpper)) {
        return canonicalByReg.get(regUpper);
      }
      return undefined;
    };

    // Index all attempts per canonical student for accurate live backlog computation
    const attemptsByCanonicalId = new Map<string, ResultAttempt[]>();
    this.attempts.forEach((att) => {
      const canonical = resolveCanonicalStudent(att);
      if (!canonical) return;
      const list = attemptsByCanonicalId.get(canonical.id) || [];
      list.push(att);
      attemptsByCanonicalId.set(canonical.id, list);
    });

    const regularMaps = this.buildRegularAttemptMaps();
    const allocSemByCode = this.buildAllocSemByCode();

    const getLiveBacklogSummary = (stu: Student) => {
      const stuAttempts = attemptsByCanonicalId.get(stu.id) || [];
      if (stuAttempts.length === 0) {
        return {
          totalBacklogs: stu.totalBacklogs || 0,
          backlogsBySemester: { ...(stu.backlogsBySemester || {}) },
          unknownBacklogs: 0,
          totalCourses: stu.totalCoursesRegistered || 0,
        };
      }

      const byCode = new Map<string, ResultAttempt[]>();
      stuAttempts.forEach((att) => {
        const code = String(att.subjectCode || '').trim().toUpperCase();
        if (!code) return;
        const list = byCode.get(code) || [];
        list.push(att);
        byCode.set(code, list);
      });

      const backlogsBySemester: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };
      let totalBacklogs = 0;
      let unknownBacklogs = 0;

      byCode.forEach((subAttempts) => {
        const hasPass = subAttempts.some((a) => this.isAttemptPass(a));
        if (hasPass) return;

        totalBacklogs++;
        const regularSem = subAttempts
          .filter((a) => this.isRegularAttempt(a))
          .map((a) => parseNumericSemester(a.semester))
          .find((s): s is number => s !== null);
        const anyAttemptSem = subAttempts
          .map((a) => parseNumericSemester(a.semester))
          .find((s): s is number => s !== null);
        let numericSem: number | null = regularSem ?? anyAttemptSem ?? null;
        if (numericSem === null) {
          const resolvedSupp = this.resolveSupplementaryAttemptSemester(
            subAttempts[0],
            stu,
            regularMaps,
            allocSemByCode
          );
          numericSem = parseNumericSemester(resolvedSupp);
        }

        if (numericSem !== null) {
          backlogsBySemester[numericSem] = (backlogsBySemester[numericSem] || 0) + 1;
        } else {
          unknownBacklogs++;
        }
      });

      return {
        totalBacklogs,
        backlogsBySemester,
        unknownBacklogs,
        totalCourses: byCode.size,
      };
    };

    return {
      canonicalStudents,
      canonicalByStudentId,
      canonicalByReg,
      resolveCanonicalStudent,
      getLiveBacklogSummary,
      excludedCrossBatchStudentIds,
    };
  }

  // Template 1: Faculty Performance History
  // Match allocations to attempts by courseCode + batch + branch ONLY (no filtering by alloc.semester or AY).
  public getFacultyPerformanceHistory(teacherId: string) {
    const teacher = this.teachers.find((t) => t.id === teacherId);
    if (!teacher) return null;

    const derivedDept = this.inferTeacherDepartmentFromAllocations(teacherId, teacher.departmentCode);
    const cleanedTeacher: Teacher = {
      ...teacher,
      name: cleanCorruptedFacultyName(teacher.name) || teacher.name,
      departmentCode: derivedDept,
    };

    const { canonicalStudents, resolveCanonicalStudent } = this.getCanonicalReportContext();

    // Sort so specific-batch allocations run before Unassigned-batch allocations
    const teacherAllocations = this.allocations
      .filter((a) => a.teacherId === teacherId && isValidKtuCourseCode(a.subjectCode))
      .sort((a, b) => {
        const aHasBatch = normalizeFullBatchName(a.batchName) !== 'Unassigned' ? 1 : 0;
        const bHasBatch = normalizeFullBatchName(b.batchName) !== 'Unassigned' ? 1 : 0;
        return bHasBatch - aHasBatch;
      });

    const allocatedCodes = new Set(teacherAllocations.map((a) => a.subjectCode.trim().toUpperCase()));
    let diagAfterCourseCode = 0;
    let diagAfterStudentMatch = 0;
    let diagAfterBatchBranch = 0;

    this.attempts.forEach((att) => {
      const code = String(att.subjectCode || '').trim().toUpperCase();
      if (!allocatedCodes.has(code)) return;
      diagAfterCourseCode++;
      if (resolveCanonicalStudent(att)) {
        diagAfterStudentMatch++;
      }
    });

    const seenAllocKeys = new Set<string>();
    const emittedRowKeys = new Set<string>();
    const historyRows: Array<{
      slNo: number;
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
      passWrtRegistered: number;
      passWrtAppeared: number;
      remarks: string;
    }> = [];
    const omittedCourses: string[] = [];

    teacherAllocations.forEach((alloc) => {
      const allocBatch = normalizeFullBatchName(alloc.batchName);
      const allocBranch = this.resolveAllocationBranch(alloc);
      const allocCode = alloc.subjectCode.trim().toUpperCase();
      const allocSemNum = parseNumericSemester(alloc.semester);

      // Deduplicate strictly by courseCode + batch + branch (never split or drop on alloc.semester/AY)
      const dedupCohortKey = `${allocCode}|${allocBatch}|${allocBranch}`;
      if (seenAllocKeys.has(dedupCohortKey)) return;
      seenAllocKeys.add(dedupCohortKey);

      const hasBranchRestriction =
        Boolean(allocBranch) && allocBranch !== 'UNASSIGNED' && allocBranch !== 'COMMON';

      // Match attempts strictly by courseCode + batch + branch (NO filter on alloc.semester or AY!)
      const cohortGrouped = new Map<string, Map<string, ResultAttempt>>();
      this.attempts.forEach((att) => {
        if (att.subjectCode.trim().toUpperCase() !== allocCode) return;

        const canonicalStu = resolveCanonicalStudent(att);
        if (!canonicalStu) return;

        const stuBatch = normalizeFullBatchName(canonicalStu.batchName);
        if (allocBatch !== 'Unassigned' && stuBatch !== allocBatch) return;
        if (hasBranchRestriction && canonicalStu.branchCode !== allocBranch) return;

        diagAfterBatchBranch++;
        const rowBatch = allocBatch !== 'Unassigned' ? allocBatch : stuBatch;
        const perStudent = cohortGrouped.get(rowBatch) || new Map<string, ResultAttempt>();
        const prev = perStudent.get(canonicalStu.id);
        if (!prev || (!this.isRegularAttempt(prev) && this.isRegularAttempt(att))) {
          perStudent.set(canonicalStu.id, att);
        }
        cohortGrouped.set(rowBatch, perStudent);
      });

      if (cohortGrouped.size === 0) {
        omittedCourses.push(`${alloc.subjectCode} (${alloc.batchName})`);
        return;
      }

      const qpSetterForAlloc = teacherAllocations.some(
        (other) =>
          other.subjectCode.trim().toUpperCase() === allocCode &&
          normalizeFullBatchName(other.batchName) === allocBatch &&
          this.resolveAllocationBranch(other) === allocBranch &&
          other.isQpSetter
      );

      cohortGrouped.forEach((byStudent, rowBatch) => {
        const emitKey = `${rowBatch}|${allocCode}|${allocBranch}`;
        if (emittedRowKeys.has(emitKey)) return;
        emittedRowKeys.add(emitKey);

        const subjectAttempts = Array.from(byStudent.values());
        const registered = subjectAttempts.length;
        if (registered === 0) {
          omittedCourses.push(`${alloc.subjectCode} (${rowBatch})`);
          return;
        }

        const absent = subjectAttempts.filter((a) => {
          const g = String(a.grade || '').trim().toUpperCase();
          return g === 'ABSENT' || g === 'AB';
        }).length;
        const appeared = registered - absent;
        const pass = subjectAttempts.filter((a) => this.isAttemptPass(a)).length;
        const fail = subjectAttempts.filter((a) => {
          const g = String(a.grade || '').trim().toUpperCase();
          return g === 'F' || g === 'FE';
        }).length;
        const withheld = subjectAttempts.filter(
          (a) => String(a.grade || '').trim().toUpperCase() === 'TBP*'
        ).length;

        const passWrtRegistered = Number(((pass / registered) * 100).toFixed(2));
        const passWrtAppeared = appeared > 0 ? Number(((pass / appeared) * 100).toFixed(2)) : 0;

        // Derive AY strictly from cohort batch + dominant attempt semester (or alloc sem fallback)
        const semFreq = new Map<number, number>();
        subjectAttempts.forEach((a) => {
          if (!this.isRegularAttempt(a)) return;
          const sn = parseNumericSemester(a.semester);
          if (sn !== null) semFreq.set(sn, (semFreq.get(sn) || 0) + 1);
        });
        if (semFreq.size === 0) {
          subjectAttempts.forEach((a) => {
            const sn = parseNumericSemester(a.semester);
            if (sn !== null) semFreq.set(sn, (semFreq.get(sn) || 0) + 1);
          });
        }
        const dominantSem =
          semFreq.size > 0
            ? Array.from(semFreq.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]
            : allocSemNum;

        const derivedAy =
          rowBatch !== 'Unassigned' && dominantSem !== null
            ? computeAcademicYearForBatchSem(rowBatch, dominantSem) ||
              normalizeAcademicYearFull(alloc.academicYear)
            : normalizeAcademicYearFull(alloc.academicYear);

        const subjFallback = this.subjects.find(
          (s) => s.code.toUpperCase() === allocCode && s.name && s.name.toUpperCase() !== allocCode
        );
        const resolvedCourseName =
          alloc.subjectName && alloc.subjectName.toUpperCase() !== allocCode
            ? cleanCourseNameNoise(alloc.subjectName, allocCode)
            : subjFallback?.name || KTU_STANDARD_SUBJECT_NAMES[allocCode] || alloc.subjectName;

        historyRows.push({
          slNo: historyRows.length + 1,
          batch: rowBatch,
          ay: derivedAy,
          courseCode: allocCode,
          courseName: resolvedCourseName,
          registered,
          appeared,
          absent,
          pass,
          fail,
          withheld,
          passWrtRegistered,
          passWrtAppeared,
          remarks: qpSetterForAlloc ? 'QP Setter' : 'Regular Evaluation',
        });
      });
    });

    const omittedNoResultsCount = omittedCourses.length;
    const omittedCourseNote =
      omittedNoResultsCount > 0
        ? `${omittedNoResultsCount} allocation(s) with no uploaded results omitted (${omittedCourses.slice(0, 4).join(', ')}${omittedNoResultsCount > 4 ? ', ...' : ''}).`
        : '';

    const emptyReason =
      historyRows.length === 0
        ? teacherAllocations.length === 0
          ? `No course allocations found for ${cleanedTeacher.name}.`
          : diagAfterCourseCode === 0
          ? `Found ${teacherAllocations.length} allocation(s), but 0 result attempts exist for allocated course code(s).`
          : diagAfterBatchBranch === 0
          ? `Found ${diagAfterCourseCode} course attempt(s) (${diagAfterStudentMatch} matched to non-PENDING students), but 0 matched the allocation batch/branch.`
          : 'No matching course results available.'
        : null;

    return {
      teacher: cleanedTeacher,
      rows: historyRows,
      omittedNoResultsCount,
      omittedCourses,
      omittedCourseNote,
      diagnostics: {
        allocationsFound: teacherAllocations.length,
        attemptsFound: this.attempts.length,
        afterCourseCode: diagAfterCourseCode,
        afterStudentMatch: diagAfterStudentMatch,
        afterBatchBranch: diagAfterBatchBranch,
        rowsReturned: historyRows.length,
        emptyReason,
      },
    };
  }

  // Template 2: Supplementary Status (Backlog Tracker)
  public getSupplementaryStatus(batchName: string, branchCode?: string) {
    const targetBatchNorm = normalizeFullBatchName(batchName);
    const branchOrder = new Map<string, number>(
      BRANCH_DISPLAY_ORDER.map((b, idx) => [b.code, idx])
    );

    const { canonicalStudents, getLiveBacklogSummary } = this.getCanonicalReportContext();
    const inBatch = canonicalStudents.filter(
      (s) => normalizeFullBatchName(s.batchName) === targetBatchNorm
    );
    let filteredStudents = inBatch;
    if (branchCode) {
      filteredStudents = filteredStudents.filter((s) => s.branchCode === branchCode);
    }

    filteredStudents.sort((a, b) => {
      const aOrd = branchOrder.get(a.branchCode) ?? 99;
      const bOrd = branchOrder.get(b.branchCode) ?? 99;
      if (aOrd !== bOrd) return aOrd - bOrd;
      return String(a.registerNumber || '').localeCompare(String(b.registerNumber || ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    });

    let unknownSemBacklogs = 0;
    const rows = filteredStudents.map((student, idx) => {
      const live = getLiveBacklogSummary(student);
      unknownSemBacklogs += live.unknownBacklogs;
      const s1 = live.backlogsBySemester[1] || 0;
      const s2 = live.backlogsBySemester[2] || 0;
      const s3 = live.backlogsBySemester[3] || 0;
      const s4 = live.backlogsBySemester[4] || 0;
      const s5 = live.backlogsBySemester[5] || 0;
      const s6 = live.backlogsBySemester[6] || 0;
      const s7 = live.backlogsBySemester[7] || 0;
      const s8 = live.backlogsBySemester[8] || 0;
      const totalSupply = s1 + s2 + s3 + s4 + s5 + s6 + s7 + s8 + (live.unknownBacklogs || 0);

      return {
        slNo: idx + 1,
        registerNumber: student.registerNumber,
        name: formatReportStudentName(student),
        branch: student.branchCode,
        s1,
        s2,
        s3,
        s4,
        s5,
        s6,
        s7,
        s8,
        totalSupply,
        totalCourses: live.totalCourses,
        cgpa: student.currentCgpa,
      };
    });

    // Summary Status Band Counts: 0 (All Pass), 1, 2, 3, 4, 5, 6, 7, 8, Total
    const distribution: Record<string, number> = {
      '0': 0,
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
      '6': 0,
      '7': 0,
      '8': 0,
      total: rows.length,
    };

    let rowsWithBacklogs = 0;
    rows.forEach((r) => {
      const count = r.totalSupply;
      if (count === 0) distribution['0']++;
      else {
        rowsWithBacklogs++;
        if (count <= 8) distribution[String(count)]++;
        else distribution['8']++; // 8+
      }
    });

    const emptyReason =
      rows.length === 0
        ? `No non-PENDING students found for batch ${targetBatchNorm}${branchCode ? ` (${branchCode})` : ''}.`
        : rowsWithBacklogs === 0
        ? `0 active supplementary papers across ${rows.length} student(s) in batch ${targetBatchNorm}${branchCode ? ` (${branchCode})` : ''}.`
        : null;

    return {
      batchName,
      branchCode: branchCode || 'ALL',
      rows,
      distribution,
      allPassCount: distribution['0'],
      totalStudents: rows.length,
      diagnostics: {
        attemptsFound: this.attempts.length,
        afterCanonicalStudents: canonicalStudents.length,
        afterBatch: inBatch.length,
        afterBranch: filteredStudents.length,
        afterWithBacklogs: rowsWithBacklogs,
        unknownSemBacklogs,
        emptyReason,
      },
    };
  }

  // Template 3: Program & Semester Wise Result Analysis
  // Strictly groups regular attempts by canonical student batch + branch + attempt's numeric semester (1..8).
  // Never filters by subject semester/branch, allocation AY, or stale stored attempt academicYear.
  public getProgramSemesterWise(academicYear: string) {
    const ayMatch = String(academicYear || '').match(/^(20\d{2})/);
    const ayStart = ayMatch ? parseInt(ayMatch[1], 10) : 2025;
    const fmtCohort = (admYr: number) => `${admYr}-${String(admYr + 4).slice(-2)}`;
    const normalizeShortBatch = (val: string) =>
      normalizeFullBatchName(val).replace(/^(\d{4})-(\d{2})(\d{2})$/, '$1-$3');

    const threeCohortPairs = [
      { batch: fmtCohort(ayStart), sems: ['S1', 'S2'] },
      { batch: fmtCohort(ayStart - 1), sems: ['S3', 'S4'] },
      { batch: fmtCohort(ayStart - 2), sems: ['S5', 'S6'] },
    ];
    const fourCohortPairs = [
      ...threeCohortPairs,
      { batch: fmtCohort(ayStart - 3), sems: ['S7', 'S8'] },
    ];

    const { canonicalStudents, resolveCanonicalStudent } = this.getCanonicalReportContext();
    const s8CohortShort = fmtCohort(ayStart - 3);
    const activeCohortShorts = new Set(fourCohortPairs.map((c) => c.batch));

    let diagAfterRegular = 0;
    let diagAfterValidSem = 0;
    let diagAfterStudentMatch = 0;
    let diagAfterCohort = 0;

    // Pre-index regular attempts by (canonicalStudentId, numericSem) for fast exact lookup
    const regularByStudentSem = new Map<string, Map<string, ResultAttempt>>();
    const matchedCohortStudentSems = new Set<string>();
    this.attempts.forEach((a) => {
      if (!this.isRegularAttempt(a)) return;
      diagAfterRegular++;
      const semNum = parseNumericSemester(a.semester);
      if (semNum === null) return;
      diagAfterValidSem++;
      const canonical = resolveCanonicalStudent(a);
      if (!canonical) return;
      diagAfterStudentMatch++;
      const key = `${canonical.id}|${semNum}`;
      const subjMap = regularByStudentSem.get(key) || new Map<string, ResultAttempt>();
      subjMap.set(a.subjectCode.trim().toUpperCase(), a);
      regularByStudentSem.set(key, subjMap);
      if (activeCohortShorts.has(normalizeShortBatch(canonical.batchName))) {
        matchedCohortStudentSems.add(key);
      }
    });
    diagAfterCohort = matchedCohortStudentSems.size;

    // Check CS divisions strictly within this AY's cohorts
    const csCohortStudents = canonicalStudents.filter(
      (s) => s.branchCode === 'CS' && activeCohortShorts.has(normalizeShortBatch(s.batchName))
    );
    const hasCsDivisionData = csCohortStudents.some((s) => Boolean(normalizeCsDivision(s.division)));
    const hasUnassignedCs = csCohortStudents.some((s) => !normalizeCsDivision(s.division));

    const csProgramEntries: Array<{
      name: string;
      code: BranchCode;
      division?: 'A Batch' | 'B Batch' | '__UNASSIGNED__';
      batches: typeof fourCohortPairs;
    }> = hasCsDivisionData
      ? [
          { name: 'Computer Science Engg A Batch', code: 'CS', division: 'A Batch', batches: fourCohortPairs },
          { name: 'Computer Science Engg B Batch', code: 'CS', division: 'B Batch', batches: fourCohortPairs },
          ...(hasUnassignedCs
            ? [{ name: 'Computer Science Engg (Division Unassigned)', code: 'CS' as const, division: '__UNASSIGNED__' as const, batches: fourCohortPairs }]
            : []),
        ]
      : [
          {
            name: 'Computer Science Engg (All Batches — Section data missing)',
            code: 'CS',
            batches: fourCohortPairs,
          },
        ];

    const adHasFourth = canonicalStudents.some(
      (s) => s.branchCode === 'AD' && normalizeShortBatch(s.batchName) === s8CohortShort
    );
    const cyHasFourth = canonicalStudents.some(
      (s) => s.branchCode === 'CY' && normalizeShortBatch(s.batchName) === s8CohortShort
    );

    // Programs in canonical 6-program order (AD, CE, CS A/B or CS combined, CY, MC, ME)
    const programs: Array<{
      name: string;
      code: BranchCode;
      division?: 'A Batch' | 'B Batch' | '__UNASSIGNED__';
      batches: typeof fourCohortPairs;
    }> = [
      {
        name: 'Artificial Intelligence and Data Science',
        code: 'AD',
        batches: adHasFourth ? fourCohortPairs : threeCohortPairs,
      },
      {
        name: 'Civil Engg.',
        code: 'CE',
        batches: fourCohortPairs,
      },
      ...csProgramEntries,
      {
        name: 'Cyber Security',
        code: 'CY',
        batches: cyHasFourth ? fourCohortPairs : threeCohortPairs,
      },
      {
        name: 'Mechatronics',
        code: 'MC',
        batches: fourCohortPairs,
      },
      {
        name: 'Mechanical Engg.',
        code: 'ME',
        batches: fourCohortPairs,
      },
    ];

    let slNo = 1;
    let totalCollegeReg = 0;
    let totalCollegePass = 0;
    const emptyBatchSemMap = new Map<string, Set<string>>();

    const programBlocks = programs.map((prog) => {
      const batchRows: Array<{
        slNo: number;
        batch: string;
        semester: string;
        registered: number;
        passed: number;
        passPercent: number;
      }> = [];

      prog.batches.forEach((b) => {
        const studentsInBatch = canonicalStudents.filter((s) => {
          if (s.branchCode !== prog.code) return false;
          if (normalizeShortBatch(s.batchName) !== b.batch) return false;
          if (prog.division === 'A Batch' || prog.division === 'B Batch') {
            return normalizeCsDivision(s.division) === prog.division;
          }
          if (prog.division === '__UNASSIGNED__') {
            return !normalizeCsDivision(s.division);
          }
          return true;
        });

        b.sems.forEach((sem) => {
          const curSl = slNo++;
          const semNum = parseInt(sem.replace(/[^0-9]/g, ''), 10) || 1;
          let registered = 0;
          let passed = 0;
          studentsInBatch.forEach((stu) => {
            const subjMap = regularByStudentSem.get(`${stu.id}|${semNum}`);
            if (!subjMap || subjMap.size === 0) return;
            registered++;
            const list = Array.from(subjMap.values());
            if (list.every((a) => this.isAttemptPass(a))) {
              passed++;
            }
          });
          const passPercent = registered > 0 ? Number(((passed / registered) * 100).toFixed(2)) : 0;

          if (registered === 0) {
            const fullBatch = normalizeFullBatchName(b.batch);
            const set = emptyBatchSemMap.get(fullBatch) || new Set<string>();
            set.add(sem);
            emptyBatchSemMap.set(fullBatch, set);
          }

          totalCollegeReg += registered;
          totalCollegePass += passed;

          batchRows.push({
            slNo: curSl,
            batch: b.batch,
            semester: sem,
            registered,
            passed,
            passPercent,
          });
        });
      });

      const progReg = batchRows.reduce((acc, r) => acc + r.registered, 0);
      const progPass = batchRows.reduce((acc, r) => acc + r.passed, 0);
      const avgPercent = progReg > 0 ? Number(((progPass / progReg) * 100).toFixed(2)) : 0;

      return {
        programName: prog.name,
        rows: batchRows,
        avgPercent,
      };
    });

    const collegeOverallPassPercent =
      totalCollegeReg > 0 ? Number(((totalCollegePass / totalCollegeReg) * 100).toFixed(2)) : 0;

    // Only highlight batch+sem pairs that had 0 across ALL programs for a concise, accurate note
    const batchSemHasData = new Set<string>();
    programBlocks.forEach((blk) => {
      blk.rows.forEach((r) => {
        if (r.registered > 0) {
          batchSemHasData.add(`${normalizeFullBatchName(r.batch)}|${r.semester}`);
        }
      });
    });
    const missingCohortSems: string[] = [];
    fourCohortPairs.forEach((c) => {
      const fullB = normalizeFullBatchName(c.batch);
      c.sems.forEach((sem) => {
        if (!batchSemHasData.has(`${fullB}|${sem}`)) {
          missingCohortSems.push(`batch ${fullB} ${sem}`);
        }
      });
    });

    return {
      academicYear,
      programBlocks,
      totalCollegeReg,
      totalCollegePass,
      collegeOverallPassPercent,
      diagnostics: {
        attemptsFound: this.attempts.length,
        afterRegular: diagAfterRegular,
        afterSemester: diagAfterValidSem,
        afterStudentMatch: diagAfterStudentMatch,
        afterBatchBranch: diagAfterCohort,
        missingCohortSems,
        emptyReason:
          totalCollegeReg === 0
            ? `No regular results uploaded for AY ${academicYear} cohorts (${fourCohortPairs.map((c) => c.batch).join(', ')}).`
            : missingCohortSems.length > 0
            ? `No regular results uploaded for ${missingCohortSems.join(', ')}.`
            : null,
      },
    };
  }

  // Template 4: Graduation Statistics (S8 Regular Registered vs Zero Supply, contiguous batches from 2012-2016)
  public getGraduationStatistics() {
    const { canonicalStudents, resolveCanonicalStudent, getLiveBacklogSummary } =
      this.getCanonicalReportContext();
    const s8RegularStudentIds = new Set<string>();
    this.attempts.forEach((a) => {
      if (!this.isRegularAttempt(a) || parseNumericSemester(a.semester) !== 8) return;
      const canonical = resolveCanonicalStudent(a);
      if (canonical) s8RegularStudentIds.add(canonical.id);
    });

    let maxS8AdmYear = 2022;
    canonicalStudents.forEach((s) => {
      if (!s8RegularStudentIds.has(s.id)) return;
      const m = normalizeFullBatchName(s.batchName).match(/^(20\d{2})-/);
      if (m) {
        const y = parseInt(m[1], 10);
        if (y > maxS8AdmYear) maxS8AdmYear = y;
      }
    });

    const historicalBatches: string[] = [];
    for (let admYr = 2012; admYr <= maxS8AdmYear; admYr++) {
      historicalBatches.push(`${admYr}-${admYr + 4}`);
    }

    const branchKeys: { label: string; code: string }[] = [
      { label: 'Artificial Intelligence & Data Science', code: 'AD' },
      { label: 'Civil Engineering', code: 'CE' },
      { label: 'Computer Science', code: 'CS' },
      { label: 'Cyber Security', code: 'CY' },
      { label: 'Mechatronics Engineering', code: 'MC' },
      { label: 'Mechanical Engineering', code: 'ME' },
    ];

    let slNo = 1;
    const rows = historicalBatches.map((batch) => {
      const branchStats = branchKeys.map((br) => {
        const studentsInBatch = canonicalStudents.filter(
          (s) => normalizeFullBatchName(s.batchName) === batch && s.branchCode === br.code
        );
        const s8Registered = studentsInBatch.filter((s) => s8RegularStudentIds.has(s.id));
        const registered = s8Registered.length;
        const zeroSupply = s8Registered.filter((s) => getLiveBacklogSummary(s).totalBacklogs === 0).length;
        const gradPercent = registered > 0 ? Number(((zeroSupply / registered) * 100).toFixed(2)) : 0;

        return {
          slNo: slNo++,
          batch,
          program: br.label,
          programCode: br.code,
          registeredS8: registered,
          graduatedZeroSupply: zeroSupply,
          graduationPercent: gradPercent,
        };
      });

      const totalReg = branchStats.reduce((acc, b) => acc + b.registeredS8, 0);
      const totalZero = branchStats.reduce((acc, b) => acc + b.graduatedZeroSupply, 0);
      const totalGradPercent = totalReg > 0 ? Number(((totalZero / totalReg) * 100).toFixed(2)) : 0;

      return {
        batch,
        branchStats,
        batchTotal: {
          registeredS8: totalReg,
          graduatedZeroSupply: totalZero,
          graduationPercent: totalGradPercent,
        },
      };
    });

    return rows;
  }

  public getGraduationStatisticsDiagnostics() {
    const { resolveCanonicalStudent } = this.getCanonicalReportContext();
    let afterRegular = 0;
    let afterS8Semester = 0;
    const s8RegularStudentIds = new Set<string>();
    this.attempts.forEach((a) => {
      if (!this.isRegularAttempt(a)) return;
      afterRegular++;
      if (parseNumericSemester(a.semester) !== 8) return;
      afterS8Semester++;
      const canonical = resolveCanonicalStudent(a);
      if (canonical) s8RegularStudentIds.add(canonical.id);
    });

    const rows = this.getGraduationStatistics();
    const totalRegisteredS8 = rows.reduce((sum, r) => sum + r.batchTotal.registeredS8, 0);
    const emptyBatches = rows.filter((r) => r.batchTotal.registeredS8 === 0).map((r) => r.batch);

    return {
      attemptsFound: this.attempts.length,
      afterRegular,
      afterSemester: afterS8Semester,
      afterStudentMatch: s8RegularStudentIds.size,
      totalRegisteredS8,
      emptyBatches,
      emptyReason:
        totalRegisteredS8 === 0
          ? 'No S8 regular result attempts found for any batch.'
          : emptyBatches.length > 0
          ? `No S8 regular results uploaded for: ${emptyBatches.join(', ')}.`
          : null,
    };
  }

  // Template 5: Course Wise Faculty Wise Performance
  public getCourseWiseFacultyWisePerformance(
    semester: number,
    programName: string,
    branchCode: string,
    batchName: string,
    academicYear: string
  ) {
    const normBatch = normalizeFullBatchName(batchName);
    const derivedAy = computeAcademicYearForBatchSem(normBatch, semester);
    const effectiveAy =
      academicYear && academicYear !== 'Unassigned'
        ? normalizeAcademicYearFull(academicYear)
        : derivedAy || 'Unassigned';

    const { canonicalStudents, resolveCanonicalStudent } = this.getCanonicalReportContext();

    // Strictly only students whose verified branch & batch match selected program & batch
    const batchStudents = canonicalStudents.filter(
      (s) => normalizeFullBatchName(s.batchName) === normBatch
    );
    const batchStudentIds = new Set(batchStudents.map((s) => s.id));
    const classStudents = batchStudents.filter((s) => {
      const trueBranch = detectBranchFromRegNo(s.registerNumber) || s.branchCode;
      return trueBranch === branchCode;
    });
    const classStudentIds = new Set(classStudents.map((s) => s.id));

    let diagAfterRegular = 0;
    let diagAfterSemester = 0;
    let diagAfterBatch = 0;

    // Only regular attempts of the selected batch & semester with valid KTU course codes (excludes SUB9 junk)
    const regularClassAttempts: Array<ResultAttempt & { canonicalStudentId: string }> = [];
    this.attempts.forEach((a) => {
      if (!this.isRegularAttempt(a)) return;
      diagAfterRegular++;
      if (parseNumericSemester(a.semester) !== semester) return;
      diagAfterSemester++;
      if (!isValidKtuCourseCode(a.subjectCode)) return;
      const canonical = resolveCanonicalStudent(a);
      if (!canonical) return;
      if (batchStudentIds.has(canonical.id)) diagAfterBatch++;
      if (!classStudentIds.has(canonical.id)) return;
      regularClassAttempts.push({ ...a, canonicalStudentId: canonical.id });
    });

    const validAllocsInSem = this.allocations.filter((a) => {
      if (!isValidKtuCourseCode(a.subjectCode)) return false;
      if (parseNumericSemester(a.semester) !== semester) return false;
      const ab = this.resolveAllocationBranch(a);
      return ab === branchCode || ab === 'COMMON' || ab === 'UNASSIGNED';
    });

    const allocAy = (a: TeacherAllocation): string => {
      const abatch = normalizeFullBatchName(a.batchName);
      const asem = parseNumericSemester(a.semester);
      return abatch !== 'Unassigned' && asem !== null
        ? computeAcademicYearForBatchSem(abatch, asem) || normalizeAcademicYearFull(a.academicYear)
        : normalizeAcademicYearFull(a.academicYear);
    };

    const tier1Exact = validAllocsInSem.filter(
      (a) =>
        normalizeFullBatchName(a.batchName) === normBatch &&
        (effectiveAy === 'Unassigned' || academicYearsEqual(allocAy(a), effectiveAy))
    );
    const tier2Batch = validAllocsInSem.filter(
      (a) => normalizeFullBatchName(a.batchName) === normBatch
    );
    const tier3Ay = validAllocsInSem.filter(
      (a) =>
        normalizeFullBatchName(a.batchName) === 'Unassigned' &&
        (effectiveAy === 'Unassigned' || academicYearsEqual(allocAy(a), effectiveAy))
    );

    const relevantCodes = new Set<string>();
    regularClassAttempts.forEach((a) => relevantCodes.add(a.subjectCode.trim().toUpperCase()));
    if (relevantCodes.size === 0) {
      tier1Exact.forEach((a) => relevantCodes.add(a.subjectCode.trim().toUpperCase()));
    }
    if (relevantCodes.size === 0) {
      tier2Batch.forEach((a) => relevantCodes.add(a.subjectCode.trim().toUpperCase()));
    }

    const batchMeta = this.batches.find((b) => normalizeFullBatchName(b.name) === normBatch);
    const targetScheme = batchMeta?.regulationScheme || '2019';

    let subjectsInSem: Subject[] = [];
    if (relevantCodes.size > 0) {
      subjectsInSem = Array.from(relevantCodes)
        .filter((c) => isValidKtuCourseCode(c))
        .sort((a, b) => a.localeCompare(b))
        .map((code) => {
          const matchedSubj =
            this.subjects.find((s) => s.code.toUpperCase() === code && s.branchCode === branchCode && s.scheme === targetScheme) ||
            this.subjects.find((s) => s.code.toUpperCase() === code && s.branchCode === branchCode) ||
            this.subjects.find((s) => s.code.toUpperCase() === code && s.scheme === targetScheme) ||
            this.subjects.find((s) => s.code.toUpperCase() === code);
          if (matchedSubj) return matchedSubj;
          const allocTitle =
            this.allocations.find(
              (a) => a.subjectCode.toUpperCase() === code && a.subjectName && a.subjectName.toUpperCase() !== code
            )?.subjectName || KTU_STANDARD_SUBJECT_NAMES[code] || code;
          return {
            id: `sub_${code}`,
            code,
            name: allocTitle,
            semester,
            credits: code.includes('L') ? 1.0 : 4.0,
            scheme: targetScheme,
            isLab: code.includes('L'),
            branchCode: branchCode as StudentBranchCode,
          };
        });
    } else {
      subjectsInSem = this.subjects
        .filter(
          (s) =>
            isValidKtuCourseCode(s.code) &&
            parseNumericSemester(s.semester) === semester &&
            (s.branchCode === branchCode || s.branchCode === 'COMMON') &&
            (!batchMeta?.regulationScheme || s.scheme === batchMeta.regulationScheme)
        )
        .sort((a, b) => a.code.localeCompare(b.code));
    }

    const courseRows = subjectsInSem.map((subj, idx) => {
      const codeUpper = subj.code.trim().toUpperCase();
      const pickAllocs = (pool: TeacherAllocation[]) => {
        const branchDirect = pool.filter(
          (a) => a.subjectCode.trim().toUpperCase() === codeUpper && this.resolveAllocationBranch(a) === branchCode
        );
        if (branchDirect.length > 0) return branchDirect;
        return pool.filter((a) => a.subjectCode.trim().toUpperCase() === codeUpper);
      };

      let matchedAllocs = pickAllocs(tier1Exact);
      if (matchedAllocs.length === 0) matchedAllocs = pickAllocs(tier2Batch);
      if (matchedAllocs.length === 0) matchedAllocs = pickAllocs(tier3Ay);
      if (matchedAllocs.length === 0) matchedAllocs = pickAllocs(validAllocsInSem);
      const alloc = matchedAllocs[0];

      const facultyNameByNorm = new Map<string, string>();
      matchedAllocs.forEach((a) => {
        const teacher = this.teachers.find((t) => t.id === a.teacherId);
        if (!teacher) return;
        const cleanName = cleanCorruptedFacultyName(teacher.name) || teacher.name;
        const norm = normalizePersonName(cleanName) || cleanName.toLowerCase();
        if (cleanName && !facultyNameByNorm.has(norm)) {
          facultyNameByNorm.set(norm, cleanName);
        }
      });
      const facultyName = Array.from(facultyNameByNorm.values())
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
        .join(', ');

      // Deduplicate regular attempts 1 per student so registered <= classStudents.length
      const perStudentAttempt = new Map<string, ResultAttempt>();
      regularClassAttempts.forEach((att) => {
        if (att.subjectCode.trim().toUpperCase() === codeUpper) {
          perStudentAttempt.set(att.canonicalStudentId, att);
        }
      });
      const subjectAttempts = Array.from(perStudentAttempt.values());

      const registered = subjectAttempts.length;
      const absent = subjectAttempts.filter((a) => {
        const g = String(a.grade || '').trim().toUpperCase();
        return g === 'ABSENT' || g === 'AB';
      }).length;
      const appeared = registered - absent;
      const pass = subjectAttempts.filter((a) => this.isAttemptPass(a)).length;
      const fail = subjectAttempts.filter((a) => {
        const g = String(a.grade || '').trim().toUpperCase();
        return g === 'F' || g === 'FE';
      }).length;
      const withheld = subjectAttempts.filter(
        (a) => String(a.grade || '').trim().toUpperCase() === 'TBP*'
      ).length;

      const passReg = registered > 0 ? Number(((pass / registered) * 100).toFixed(2)) : 0;
      const passApp = appeared > 0 ? Number(((pass / appeared) * 100).toFixed(2)) : 0;

      const fallbackTitle =
        subj.name && subj.name.toUpperCase() !== codeUpper
          ? cleanCourseNameNoise(subj.name, codeUpper)
          : (alloc?.subjectName && alloc.subjectName.toUpperCase() !== codeUpper
              ? cleanCourseNameNoise(alloc.subjectName, codeUpper)
              : this.allocations.find(
                  (a) =>
                    a.subjectCode.toUpperCase() === codeUpper &&
                    a.subjectName &&
                    a.subjectName.toUpperCase() !== codeUpper
                )?.subjectName ||
                KTU_STANDARD_SUBJECT_NAMES[codeUpper] ||
                subj.name);

      return {
        slNo: idx + 1,
        courseCode: codeUpper,
        courseTitle: fallbackTitle,
        facultyAssigned: facultyName,
        registered,
        appeared,
        absent,
        pass,
        fail,
        withheld,
        passWrtRegistered: passReg,
        passWrtAppeared: passApp,
        remarks: matchedAllocs.some((a) => a.isQpSetter) ? 'QP Setter' : '',
      };
    });

    const coursesWithoutAllocation = courseRows
      .filter((r) => !r.facultyAssigned)
      .map((r) => r.courseCode);

    // Overall Performance Box & Backlog Distribution computed strictly from regular attempts of classStudents
    const backlogStatusCounts: Record<string, number> = {
      '0': 0,
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
      '6': 0,
      '7': 0,
      '8': 0,
      total: 0,
    };

    let totalRegisteredClass = 0;
    let totalAppearedClass = 0;
    let totalClearedAll = 0;

    const topperCandidates: Array<{ name: string; sgpa: number; allPass: boolean }> = [];

    classStudents.forEach((stu) => {
      const stuSemAttempts = regularClassAttempts.filter((a) => a.canonicalStudentId === stu.id);
      if (stuSemAttempts.length === 0) return;

      totalRegisteredClass++;
      const allAbsent = stuSemAttempts.every((a) => {
        const g = String(a.grade || '').trim().toUpperCase();
        return g === 'ABSENT' || g === 'AB';
      });
      if (!allAbsent) totalAppearedClass++;

      // Deduplicated 1 per subjectCode
      const bySubj = new Map<string, ResultAttempt>();
      stuSemAttempts.forEach((a) => bySubj.set(a.subjectCode.trim().toUpperCase(), a));

      let semFailCount = 0;
      let regPts = 0;
      let regCreds = 0;
      bySubj.forEach((att, codeUpper) => {
        const sub =
          this.subjects.find((sb) => sb.code.toUpperCase() === codeUpper && sb.branchCode === branchCode && sb.scheme === targetScheme) ||
          this.subjects.find((sb) => sb.code.toUpperCase() === codeUpper && sb.branchCode === branchCode) ||
          this.subjects.find((sb) => sb.code.toUpperCase() === codeUpper && sb.scheme === targetScheme) ||
          this.subjects.find((sb) => sb.code.toUpperCase() === codeUpper);
        const credits = sub ? Number(sub.credits) : getDefaultKtuCourseCredits(codeUpper);
        const info = this.getGradePointsForScheme(att.grade, targetScheme);
        regCreds += credits;
        if (info.isPass) {
          regPts += info.points * credits;
        } else {
          semFailCount++;
        }
      });

      if (semFailCount === 0) {
        totalClearedAll++;
        backlogStatusCounts['0']++;
      } else if (semFailCount <= 8) {
        backlogStatusCounts[String(semFailCount)]++;
      } else {
        backlogStatusCounts['8']++;
      }
      backlogStatusCounts.total++;

      // Lateral-entry students did not sit S1/S2; also exclude anyone with zero regular credits in this sem
      const isLateralOnS12 =
        semester <= 2 &&
        (stu.admissionType === 'lateral_entry' || /^L/i.test(String(stu.registerNumber || '')));
      const exactSemSgpa = regCreds > 0 ? Number((regPts / regCreds).toFixed(2)) : 0;
      if (!isLateralOnS12 && exactSemSgpa > 0) {
        topperCandidates.push({
          name: formatReportStudentName(stu),
          sgpa: exactSemSgpa,
          allPass: semFailCount === 0,
        });
      }
    });

    const classAllPassPercent =
      totalRegisteredClass > 0 ? Number(((totalClearedAll / totalRegisteredClass) * 100).toFixed(2)) : 0;

    topperCandidates.sort((a, b) => {
      if (a.allPass !== b.allPass) return a.allPass ? -1 : 1;
      return b.sgpa - a.sgpa || a.name.localeCompare(b.name);
    });

    const toppers = [0, 1, 2].map((idx) => ({
      rank: idx + 1,
      name: topperCandidates[idx]?.name || '',
      sgpa: topperCandidates[idx] ? topperCandidates[idx].sgpa : '',
    }));

    const zeroRegCourses = courseRows.filter((r) => r.registered === 0).map((r) => r.courseCode);
    const emptyReason =
      regularClassAttempts.length === 0
        ? `No regular results uploaded for batch ${normBatch} ${branchCode} S${semester}.`
        : zeroRegCourses.length > 0
        ? `0 registered results for course(s): ${zeroRegCourses.join(', ')}.`
        : null;

    return {
      semester: `S${semester}`,
      program: programName,
      ay: effectiveAy,
      batch: batchName,
      courseRows,
      coursesWithoutAllocation,
      overall: {
        registered: totalRegisteredClass,
        appeared: totalAppearedClass,
        clearedAll: totalClearedAll,
        classAllPassPercent,
      },
      toppers,
      backlogDistribution: backlogStatusCounts,
      diagnostics: {
        attemptsFound: this.attempts.length,
        afterRegular: diagAfterRegular,
        afterSemester: diagAfterSemester,
        afterBatch: diagAfterBatch,
        afterBranch: regularClassAttempts.length,
        emptyReason,
      },
    };
  }

  // --- Admin Generic CRUD Engine with Validation, Dependencies, Recalculation & Undo ---

  private appendAudit(
    adminUser: { id: string; name: string },
    action: AuditLog['action'],
    tableName: string,
    recordId: string,
    field?: string,
    oldValue?: string,
    newValue?: string,
    notes?: string
  ) {
    this.auditLogs.push({
      id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      userId: adminUser.id,
      userName: adminUser.name,
      action,
      tableName,
      recordId,
      field,
      oldValue,
      newValue,
      timestamp: new Date().toISOString(),
      notes,
    });
  }

  private syncAttemptsAfterSubjectEdit(subjectId: string, adminUser: { id: string; name: string }) {
    const subj = this.subjects.find((s) => s.id === subjectId);
    if (!subj) return;
    const stuById = new Map(this.students.map((s) => [s.id, s]));
    const subjBranch = normalizeStoredBranchCode(subj.branchCode);
    const hasSpecificBranch = subjBranch !== 'UNASSIGNED' && subjBranch !== 'COMMON';
    const affectedStudents = new Set<string>();
    this.attempts.forEach((att) => {
      if (att.subjectCode !== subj.code) return;
      if (hasSpecificBranch) {
        const stu = stuById.get(att.studentId);
        const attBranch = detectBranchFromRegNo(att.registerNumber) || stu?.branchCode || 'UNASSIGNED';
        if (attBranch !== 'UNASSIGNED' && attBranch !== subjBranch) return;
      }
      const expectedEarned = att.isPass ? Number(subj.credits) : 0;
      if (att.earnedCredits !== expectedEarned) {
        this.appendAudit(
          adminUser,
          'UPDATE',
          'result_attempts',
          att.id,
          'earnedCredits',
          String(att.earnedCredits),
          String(expectedEarned),
          `Auto-recomputed earned credits for ${att.registerNumber} (${att.subjectCode}) after subject credit change`
        );
        att.earnedCredits = expectedEarned;
      }
      if (!this.isRegularAttempt(att) && att.semester !== subj.semester) {
        this.appendAudit(
          adminUser,
          'UPDATE',
          'result_attempts',
          att.id,
          'semester',
          String(att.semester),
          String(subj.semester),
          `Auto-updated attempt semester for ${att.registerNumber} (${att.subjectCode}) after subject change`
        );
        att.semester = subj.semester;
      }
      affectedStudents.add(att.studentId);
    });
    affectedStudents.forEach((sid) => this.recalculateStudentStanding(sid, true));
  }

  private syncAttemptsAfterBatchSchemeChange(batchName: string, scheme: string, adminUser: { id: string; name: string }) {
    const batchStudents = this.students.filter((s) => s.batchName === batchName);
    batchStudents.forEach((student) => {
      this.attempts.forEach((att) => {
        if (att.studentId === student.id) {
          const info = this.getGradePointsForScheme(att.grade, scheme);
          const subj = this.subjects.find((s) => s.code === att.subjectCode);
          const newEarned = info.isPass ? (subj ? Number(subj.credits) : 4.0) : 0;
          if (att.gradePoint !== info.points || att.isPass !== info.isPass || att.earnedCredits !== newEarned) {
            this.appendAudit(
              adminUser,
              'UPDATE',
              'result_attempts',
              att.id,
              'scheme_recalc',
              `pts=${att.gradePoint},pass=${att.isPass},cr=${att.earnedCredits}`,
              `pts=${info.points},pass=${info.isPass},cr=${newEarned}`,
              `Auto-recalculated standing for ${student.registerNumber} (${att.subjectCode}) under ${scheme} scheme`
            );
            att.gradePoint = info.points;
            att.isPass = info.isPass;
            att.earnedCredits = newEarned;
          }
        }
      });
      this.recalculateStudentStanding(student.id, true);
    });
  }

  public adminGetDependencies(table: AdminTableName, id: string): DependencySummary[] {
    const deps: DependencySummary[] = [];
    if (table === 'batches') {
      const batch = this.batches.find((b) => b.id === id);
      if (batch) {
        const stuCount = this.students.filter((s) => s.batchName === batch.name).length;
        const allocCount = this.allocations.filter((a) => a.batchName === batch.name).length;
        if (stuCount > 0) deps.push({ table: 'students', count: stuCount, label: `${stuCount} student(s)` });
        if (allocCount > 0) deps.push({ table: 'allocations', count: allocCount, label: `${allocCount} faculty allocation(s)` });
      }
    } else if (table === 'branches') {
      const branch = this.branches.find((b) => b.id === id);
      if (branch) {
        const stuCount = this.students.filter((s) => s.branchCode === branch.code).length;
        const tCount = this.teachers.filter((t) => t.departmentCode === branch.code).length;
        const allocCount = this.allocations.filter((a) => a.branchCode === branch.code).length;
        if (stuCount > 0) deps.push({ table: 'students', count: stuCount, label: `${stuCount} student(s)` });
        if (tCount > 0) deps.push({ table: 'teachers', count: tCount, label: `${tCount} teacher(s)` });
        if (allocCount > 0) deps.push({ table: 'allocations', count: allocCount, label: `${allocCount} allocation(s)` });
      }
    } else if (table === 'students') {
      const attCount = this.attempts.filter((a) => a.studentId === id).length;
      const sumCount = this.semesterSummaries.filter((s) => s.studentId === id).length;
      if (attCount > 0) deps.push({ table: 'result_attempts', count: attCount, label: `${attCount} result attempt(s)` });
      if (sumCount > 0) deps.push({ table: 'semester_summaries', count: sumCount, label: `${sumCount} semester summary record(s)` });
    } else if (table === 'subjects') {
      const subj = this.subjects.find((s) => s.id === id);
      if (subj) {
        const siblingExists = this.subjects.some((s) => s.id !== subj.id && s.code === subj.code);
        const subjBranch = normalizeStoredBranchCode(subj.branchCode);
        const stuById = new Map(this.students.map((s) => [s.id, s]));
        const attCount = this.attempts.filter((a) => {
          if (a.subjectCode !== subj.code) return false;
          if (!siblingExists || subjBranch === 'UNASSIGNED') return true;
          const stu = stuById.get(a.studentId);
          return (detectBranchFromRegNo(a.registerNumber) || stu?.branchCode) === subjBranch;
        }).length;
        const allocCount = this.allocations.filter((a) => {
          if (a.subjectCode !== subj.code) return false;
          if (!siblingExists || subjBranch === 'UNASSIGNED') return true;
          return normalizeStoredBranchCode(a.branchCode) === subjBranch;
        }).length;
        if (attCount > 0) deps.push({ table: 'result_attempts', count: attCount, label: `${attCount} result attempt(s)` });
        if (allocCount > 0) deps.push({ table: 'allocations', count: allocCount, label: `${allocCount} allocation(s)` });
      }
    } else if (table === 'teachers') {
      const allocCount = this.allocations.filter((a) => a.teacherId === id).length;
      if (allocCount > 0) deps.push({ table: 'allocations', count: allocCount, label: `${allocCount} subject allocation(s)` });
    } else if (table === 'uploaded_files') {
      const attCount = this.attempts.filter((a) => a.sourceFileId === id).length;
      if (attCount > 0) deps.push({ table: 'result_attempts', count: attCount, label: `${attCount} ingested result attempt(s)` });
    }
    return deps;
  }

  public adminCreateRow(
    table: AdminTableName,
    payload: Record<string, unknown>,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required for edits.' };
    }
    if (table === 'uploaded_files') {
      return { ok: false, error: 'Uploaded Files table is view and delete only.' };
    }

    const fieldErrors: Record<string, string> = {};
    const newId = `${table.slice(0, 4)}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    if (table === 'batches') {
      const name = String(payload.name || '').trim();
      const admissionYear = Number(payload.admissionYear);
      const graduationYear = Number(payload.graduationYear);
      const regulationScheme = String(payload.regulationScheme || '2019') as Batch['regulationScheme'];
      if (!name) fieldErrors.name = 'Batch name is required';
      if (this.batches.some((b) => b.name.toLowerCase() === name.toLowerCase())) {
        fieldErrors.name = `Duplicate batch "${name}"`;
      }
      if (!Number.isInteger(admissionYear) || admissionYear < 2000 || admissionYear > 2100) {
        fieldErrors.admissionYear = 'Enter a valid admission year';
      }
      if (!Number.isInteger(graduationYear) || graduationYear <= admissionYear) {
        fieldErrors.graduationYear = 'Graduation year must be after admission year';
      }
      if (!['2015', '2019', '2024'].includes(regulationScheme)) {
        fieldErrors.regulationScheme = 'Scheme must be 2015, 2019, or 2024';
      }
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Create Batch ${name}`);
      const row: Batch = { id: newId, name, admissionYear, graduationYear, regulationScheme };
      this.batches.push(row);
      this.appendAudit(adminUser, 'INSERT', 'batches', row.id, undefined, '', JSON.stringify(row), `Created batch ${name}`);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'branches') {
      const code = String(payload.code || '').trim().toUpperCase();
      const name = String(payload.name || '').trim();
      const divStr = String(payload.divisions || '').trim();
      const divisions = divStr ? divStr.split(',').map((d) => d.trim()).filter(Boolean) : undefined;
      if (!code || !/^[A-Z0-9]{2,10}$/.test(code)) fieldErrors.code = 'Branch code must be 2-10 uppercase chars';
      if (this.branches.some((b) => b.code.toUpperCase() === code)) fieldErrors.code = `Duplicate branch code "${code}"`;
      if (!name) fieldErrors.name = 'Branch name is required';
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Create Branch ${code}`);
      const row: Branch = { id: newId, code: code as Branch['code'], name, divisions };
      this.branches.push(row);
      this.appendAudit(adminUser, 'INSERT', 'branches', row.id, undefined, '', JSON.stringify(row), `Created branch ${code}`);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'students') {
      const reg = String(payload.registerNumber || '').trim().toUpperCase();
      const adm = String(payload.admissionNumber || '').trim();
      const name = String(payload.name || '').trim();
      const rawBranch = String(payload.branchCode || '').trim().toUpperCase();
      const branchCode = normalizeStoredBranchCode(rawBranch, reg);
      const division = String(payload.division || '').trim() || undefined;
      const batchName = String(payload.batchName || '').trim() || detectBatchFromRegNo(reg) || 'Unassigned';
      const admissionType = (String(payload.admissionType || 'regular') as Student['admissionType']);
      const status = (String(
        payload.status ||
          (batchName === 'Unassigned'
            ? 'active'
            : this.inferStudentStatus(batchName, {
                id: newId,
                name,
                registerNumber: reg,
                admissionNumber: adm || undefined,
              }))
      ) as StudentStatus);

      if (!REG_NO_REGEX.test(reg) && !PENDING_REG_REGEX.test(reg)) {
        fieldErrors.registerNumber = 'Must match NIE##XX### (or PENDING-...)';
      } else if (this.students.some((s) => s.registerNumber.toUpperCase() === reg)) {
        fieldErrors.registerNumber = `Duplicate register number ${reg}`;
      }
      if (!name) fieldErrors.name = 'Student name is required';
      if (branchCode !== 'UNASSIGNED' && !this.branches.some((b) => b.code === branchCode)) {
        fieldErrors.branchCode = 'Select a valid branch';
      }
      if (batchName !== 'Unassigned' && !this.batches.some((b) => b.name === batchName)) {
        fieldErrors.batchName = 'Select a valid batch';
      }
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Create Student ${reg}`);
      const row: Student = {
        id: newId,
        registerNumber: reg,
        admissionNumber: adm || undefined,
        name,
        branchCode,
        division,
        batchName,
        admissionType,
        status,
        currentCgpa: 0,
        totalBacklogs: 0,
        backlogsBySemester: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 },
        totalCoursesRegistered: 0,
      };
      this.students.push(row);
      this.appendAudit(adminUser, 'INSERT', 'students', row.id, undefined, '', JSON.stringify(row), `Created student ${reg} (${name})`);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'subjects') {
      const code = String(payload.code || '').trim().toUpperCase();
      const name = String(payload.name || '').trim();
      const semester = Number(payload.semester);
      const credits = Number(payload.credits);
      const scheme = String(payload.scheme || '2019') as Subject['scheme'];
      const isLab = Boolean(payload.isLab);
      const rawBranch = String(payload.branchCode || '').trim().toUpperCase();
      if (rawBranch === 'COMMON') {
        fieldErrors.branchCode = 'Select an individual branch (COMMON is removed)';
      }
      const branchCode: StudentBranchCode = rawBranch ? normalizeStoredBranchCode(rawBranch) : 'UNASSIGNED';
      const facultyId = String(payload.facultyId || '').trim();

      if (!COURSE_CODE_REGEX.test(code)) fieldErrors.code = 'Must match [A-Z]{3}[0-9]{3} (e.g. MAT101)';
      else if (
        this.subjects.some(
          (s) =>
            s.code.toUpperCase() === code &&
            normalizeStoredBranchCode(s.branchCode) === branchCode &&
            s.scheme === scheme
        )
      ) {
        fieldErrors.code = `Duplicate course code ${code} for branch ${branchCode} (${scheme} scheme)`;
      }
      if (!name) fieldErrors.name = 'Course name is required';
      if (!Number.isInteger(semester) || semester < 1 || semester > 8) fieldErrors.semester = 'Semester must be 1-8';
      if (Number.isNaN(credits) || credits < 0 || credits > 20) fieldErrors.credits = 'Credits must be 0–20';
      if (!['2015', '2019', '2024'].includes(scheme)) fieldErrors.scheme = 'Invalid scheme';
      if (branchCode !== 'UNASSIGNED' && !this.branches.some((b) => b.code === branchCode)) {
        fieldErrors.branchCode = 'Select a valid branch';
      }
      if (facultyId && !this.teachers.some((t) => t.id === facultyId)) fieldErrors.facultyId = 'Select a valid teacher';
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Create Subject ${code}`);
      const subId =
        branchCode !== 'UNASSIGNED' && !this.subjects.some((s) => s.id === `sub_${code}_${branchCode}`)
          ? `sub_${code}_${branchCode}`
          : newId;
      const row: Subject = { id: subId, code, name, semester, credits, scheme, isLab, branchCode };
      this.subjects.push(row);
      this.appendAudit(adminUser, 'INSERT', 'subjects', row.id, undefined, '', JSON.stringify(row), `Created subject ${code} (${branchCode})`);

      if (facultyId) {
        const teacher = this.teachers.find((t) => t.id === facultyId);
        if (teacher) {
          const defaultBatch = this.currentBatches[0] || this.batches[this.batches.length - 1]?.name || '2023-2027';
          const alloc: TeacherAllocation = {
            id: `alloc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            teacherId: facultyId,
            subjectCode: code,
            subjectName: name,
            branchCode: branchCode || teacher.departmentCode || 'UNASSIGNED',
            batchName: String(payload.batchName || defaultBatch),
            academicYear: String(payload.academicYear || '2025-2026'),
            semester,
            isMainFaculty: true,
            isQpSetter: false,
          };
          this.allocations.push(alloc);
          this.appendAudit(adminUser, 'INSERT', 'teacher_subject_allocations', alloc.id, 'teacherId', '', facultyId, `Auto-allocated ${code} to ${teacher.name}`);
        }
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'teachers') {
      const ktuFacultyId = String(payload.ktuFacultyId || '').trim().toUpperCase();
      const name = String(payload.name || '').trim();
      const rawDept = String(payload.departmentCode || '').trim().toUpperCase();
      const departmentCode = rawDept ? normalizeStoredBranchCode(rawDept) : 'UNASSIGNED';
      const contactNumber = String(payload.contactNumber || '').trim();
      const email = String(payload.email || '').trim();

      if (!ktuFacultyId) fieldErrors.ktuFacultyId = 'KTU Faculty ID is required';
      else if (this.teachers.some((t) => t.ktuFacultyId.toUpperCase() === ktuFacultyId)) {
        fieldErrors.ktuFacultyId = `Duplicate faculty ID ${ktuFacultyId}`;
      }
      if (!name) fieldErrors.name = 'Faculty name is required';
      if (departmentCode !== 'UNASSIGNED' && !this.branches.some((b) => b.code === departmentCode)) {
        fieldErrors.departmentCode = 'Select a valid department';
      }
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Create Teacher ${name}`);
      const row: Teacher = { id: newId, ktuFacultyId, name, departmentCode, contactNumber, email };
      this.teachers.push(row);
      this.appendAudit(adminUser, 'INSERT', 'teachers', row.id, undefined, '', JSON.stringify(row), `Created teacher ${name}`);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'allocations') {
      const teacherId = String(payload.teacherId || '').trim();
      const subjectCode = String(payload.subjectCode || '').trim().toUpperCase();
      const branchCode = normalizeStoredBranchCode(String(payload.branchCode || '')) as TeacherAllocation['branchCode'];
      const batchName = String(payload.batchName || '').trim();
      const academicYear = String(payload.academicYear || '2025-2026').trim();
      const semester = Number(payload.semester);
      const isMainFaculty = payload.isMainFaculty !== undefined ? Boolean(payload.isMainFaculty) : true;
      const isQpSetter = Boolean(payload.isQpSetter);

      const teacher = this.teachers.find((t) => t.id === teacherId);
      const subject = this.subjects.find((s) => s.code === subjectCode);
      if (!teacher) fieldErrors.teacherId = 'Select a valid teacher';
      if (!COURSE_CODE_REGEX.test(subjectCode) || !subject) fieldErrors.subjectCode = 'Select a valid subject code ([A-Z]{3}[0-9]{3})';
      if (!this.branches.some((b) => b.code === branchCode)) fieldErrors.branchCode = 'Select a valid branch';
      if (!this.batches.some((b) => b.name === batchName)) fieldErrors.batchName = 'Select a valid batch';
      if (!Number.isInteger(semester) || semester < 1 || semester > 8) fieldErrors.semester = 'Semester must be 1-8';
      if (!academicYear) fieldErrors.academicYear = 'Academic year is required';
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Create Allocation ${subjectCode}`);
      const row: TeacherAllocation = {
        id: newId,
        teacherId,
        subjectCode,
        subjectName: subject!.name,
        branchCode,
        batchName,
        academicYear,
        semester,
        isMainFaculty,
        isQpSetter,
      };
      this.allocations.push(row);
      this.appendAudit(adminUser, 'INSERT', 'teacher_subject_allocations', row.id, undefined, '', JSON.stringify(row), `Allocated ${subjectCode} to ${teacher!.name}`);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'result_attempts') {
      const studentId = String(payload.studentId || '').trim();
      const subjectCode = String(payload.subjectCode || '').trim().toUpperCase();
      const semester = Number(payload.semester);
      const academicYear = String(payload.academicYear || '2025-2026').trim();
      const examMonthYear = String(payload.examMonthYear || 'Dec 2025').trim();
      const attemptType = String(payload.attemptType || 'regular') as ResultAttempt['attemptType'];
      const grade = String(payload.grade || 'P').trim() as GradeLetter;

      const student = this.students.find((s) => s.id === studentId);
      const subject = this.subjects.find((s) => s.code === subjectCode);
      if (!student) fieldErrors.studentId = 'Select a valid student';
      if (!COURSE_CODE_REGEX.test(subjectCode) || !subject) fieldErrors.subjectCode = 'Select a valid subject ([A-Z]{3}[0-9]{3})';
      if (!Number.isInteger(semester) || semester < 1 || semester > 8) fieldErrors.semester = 'Semester must be 1-8';
      if (!VALID_EDITABLE_GRADES.includes(grade)) fieldErrors.grade = 'Invalid grade';
      if (!academicYear) fieldErrors.academicYear = 'Academic year required';
      if (!examMonthYear) fieldErrors.examMonthYear = 'Exam month/year required';
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      const batch = this.batches.find((b) => b.name === student!.batchName);
      const info = this.getGradePointsForScheme(grade, batch?.regulationScheme || '2019');
      const earnedCredits = info.isPass ? Number(subject!.credits) : 0;

      this.pushUndoSnapshot(`Add Result ${student!.registerNumber} ${subjectCode}`);
      const row: ResultAttempt = {
        id: newId,
        studentId: student!.id,
        registerNumber: student!.registerNumber,
        subjectCode,
        semester,
        academicYear,
        examMonthYear,
        attemptType,
        grade,
        gradePoint: info.points,
        isPass: info.isPass,
        earnedCredits,
        timestamp: new Date().toISOString(),
      };
      this.attempts.push(row);
      this.appendAudit(adminUser, 'INSERT', 'result_attempts', row.id, undefined, '', JSON.stringify(row), `Added ${attemptType} result ${student!.registerNumber} ${subjectCode}: ${grade}`);
      this.recalculateStudentStanding(student!.id, true);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'semester_summaries') {
      const studentId = String(payload.studentId || '').trim();
      const semester = Number(payload.semester);
      const regularSgpa = Number(payload.regularSgpa || 0);
      const effectiveSgpa = Number(payload.effectiveSgpa || 0);
      const cgpa = Number(payload.cgpa || 0);
      const totalRegistered = Number(payload.totalRegistered || 0);
      const totalPassed = Number(payload.totalPassed || 0);
      const activeBacklogs = Number(payload.activeBacklogs || 0);
      const student = this.students.find((s) => s.id === studentId);
      if (!student) fieldErrors.studentId = 'Select a valid student';
      if (!Number.isInteger(semester) || semester < 1 || semester > 8) fieldErrors.semester = 'Semester must be 1-8';
      if (this.semesterSummaries.some((s) => s.studentId === studentId && s.semester === semester)) {
        fieldErrors.semester = `Summary already exists for S${semester}`;
      }
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Add Semester Summary ${student!.registerNumber} S${semester}`);
      const row: StudentSemesterSummary = {
        id: `${studentId}_S${semester}`,
        studentId,
        registerNumber: student!.registerNumber,
        semester,
        regularSgpa,
        effectiveSgpa,
        cgpa,
        totalRegistered,
        totalPassed,
        activeBacklogs,
        hasAllPass: activeBacklogs === 0,
      };
      this.semesterSummaries.push(row);
      this.appendAudit(adminUser, 'INSERT', 'student_semester_summaries', row.id, undefined, '', JSON.stringify(row), `Created semester summary ${student!.registerNumber} S${semester}`);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'users') {
      const username = String(payload.username || '').trim();
      const name = String(payload.name || '').trim();
      const email = String(payload.email || '').trim();
      const role = String(payload.role || 'principal') as UserRole;
      const isActive = payload.isActive !== undefined ? Boolean(payload.isActive) : true;
      if (!username) fieldErrors.username = 'Username is required';
      if (this.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
        fieldErrors.username = `Duplicate username "${username}"`;
      }
      if (!name) fieldErrors.name = 'Name is required';
      if (!email || !email.includes('@')) fieldErrors.email = 'Valid email required';
      if (this.users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
        fieldErrors.email = `Duplicate email "${email}"`;
      }
      if (!['admin', 'principal'].includes(role)) fieldErrors.role = 'Role must be admin or principal';
      if (Object.keys(fieldErrors).length > 0) return { ok: false, error: 'Validation failed', fieldErrors };

      this.pushUndoSnapshot(`Create User ${username}`);
      const row: ManagedUser = {
        id: newId,
        username,
        name,
        email,
        role,
        isActive,
        passwordUpdatedAt: new Date().toISOString(),
      };
      this.users.push(row);
      this.appendAudit(adminUser, 'INSERT', 'users', row.id, undefined, '', JSON.stringify(row), `Created user ${username} (${role})`);
      this.saveToStorage();
      return { ok: true, data: row };
    }

    return { ok: false, error: 'Unsupported table' };
  }

  public adminUpdateField(
    table: AdminTableName,
    id: string,
    field: string,
    value: unknown,
    adminUser: { id: string; name: string; role?: UserRole },
    skipUndoPush: boolean = false
  ): CrudResult {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required for edits.' };
    }
    if (table === 'uploaded_files') {
      return { ok: false, error: 'Uploaded Files table is view and delete only.' };
    }

    if (table === 'batches') {
      const row = this.batches.find((b) => b.id === id);
      if (!row) return { ok: false, error: 'Batch not found' };
      const oldVal = String((row as unknown as Record<string, unknown>)[field] ?? '');

      if (field === 'name') {
        const name = String(value || '').trim();
        if (!name) return { ok: false, fieldErrors: { [field]: 'Name is required' } };
        if (this.batches.some((b) => b.id !== id && b.name.toLowerCase() === name.toLowerCase())) {
          return { ok: false, fieldErrors: { [field]: `Duplicate batch "${name}"` } };
        }
        if (name === row.name) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Batch ${row.name}`);
        const prevName = row.name;
        row.name = name;
        this.students.forEach((s) => { if (s.batchName === prevName) s.batchName = name; });
        this.allocations.forEach((a) => { if (a.batchName === prevName) a.batchName = name; });
        this.appendAudit(adminUser, 'UPDATE', 'batches', id, field, prevName, name, `Renamed batch ${prevName} -> ${name}`);
      } else if (field === 'admissionYear' || field === 'graduationYear') {
        const num = Number(value);
        if (!Number.isInteger(num) || num < 2000 || num > 2100) {
          return { ok: false, fieldErrors: { [field]: 'Invalid year' } };
        }
        if (field === 'graduationYear' && num <= row.admissionYear) {
          return { ok: false, fieldErrors: { [field]: 'Must be after admission year' } };
        }
        if (field === 'admissionYear' && num >= row.graduationYear) {
          return { ok: false, fieldErrors: { [field]: 'Must be before graduation year' } };
        }
        if (num === row[field]) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Batch ${row.name}`);
        row[field] = num;
        this.appendAudit(adminUser, 'UPDATE', 'batches', id, field, oldVal, String(num), `Updated batch ${row.name} ${field}`);
      } else if (field === 'regulationScheme') {
        const scheme = String(value) as Batch['regulationScheme'];
        if (!['2015', '2019', '2024'].includes(scheme)) {
          return { ok: false, fieldErrors: { [field]: 'Scheme must be 2015, 2019, or 2024' } };
        }
        if (scheme === row.regulationScheme) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Batch ${row.name} scheme`);
        row.regulationScheme = scheme;
        this.appendAudit(adminUser, 'UPDATE', 'batches', id, field, oldVal, scheme, `Updated batch ${row.name} scheme to ${scheme}`);
        this.syncAttemptsAfterBatchSchemeChange(row.name, scheme, adminUser);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'branches') {
      const row = this.branches.find((b) => b.id === id);
      if (!row) return { ok: false, error: 'Branch not found' };
      const oldVal = String((row as unknown as Record<string, unknown>)[field] ?? '');

      if (field === 'code') {
        const code = String(value || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{2,10}$/.test(code)) return { ok: false, fieldErrors: { [field]: '2-10 uppercase chars' } };
        if (this.branches.some((b) => b.id !== id && b.code.toUpperCase() === code)) {
          return { ok: false, fieldErrors: { [field]: `Duplicate branch code "${code}"` } };
        }
        if (code === row.code) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Branch ${row.code}`);
        const prevCode = row.code;
        row.code = code as Branch['code'];
        this.students.forEach((s) => { if (s.branchCode === prevCode) s.branchCode = row.code; });
        this.teachers.forEach((t) => { if (t.departmentCode === prevCode) t.departmentCode = row.code; });
        this.allocations.forEach((a) => { if (a.branchCode === prevCode) a.branchCode = row.code; });
        this.appendAudit(adminUser, 'UPDATE', 'branches', id, field, prevCode, code, `Renamed branch code ${prevCode} -> ${code}`);
      } else if (field === 'name') {
        const name = String(value || '').trim();
        if (!name) return { ok: false, fieldErrors: { [field]: 'Name is required' } };
        if (name === row.name) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Branch ${row.code}`);
        row.name = name;
        this.appendAudit(adminUser, 'UPDATE', 'branches', id, field, oldVal, name, `Updated branch ${row.code} name`);
      } else if (field === 'divisions') {
        const divStr = String(value || '').trim();
        const divisions = divStr ? divStr.split(',').map((d) => d.trim()).filter(Boolean) : undefined;
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Branch ${row.code}`);
        row.divisions = divisions;
        this.appendAudit(adminUser, 'UPDATE', 'branches', id, field, (oldVal || ''), divStr, `Updated divisions for ${row.code}`);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'students') {
      const row = this.students.find((s) => s.id === id);
      if (!row) return { ok: false, error: 'Student not found' };

      if (field === 'registerNumber') {
        const reg = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
        if (!REG_NO_REGEX.test(reg) && !PENDING_REG_REGEX.test(reg)) return { ok: false, fieldErrors: { [field]: 'Must match NIE##XX###' } };
        if (this.students.some((s) => s.id !== id && s.registerNumber.toUpperCase() === reg)) {
          return { ok: false, fieldErrors: { [field]: `Duplicate register number ${reg}` } };
        }
        if (reg === row.registerNumber) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.registerNumber}`);
        const oldReg = row.registerNumber;
        row.registerNumber = reg;
        const detectedBranch = detectBranchFromRegNo(reg);
        if (detectedBranch && row.branchCode === 'UNASSIGNED') row.branchCode = detectedBranch;
        const detectedBatch = detectBatchFromRegNo(reg);
        if (detectedBatch && row.batchName === 'Unassigned') row.batchName = detectedBatch;
        if (reg.startsWith('L')) row.admissionType = 'lateral_entry';
        this.attempts.forEach((a) => { if (a.studentId === id) a.registerNumber = reg; });
        this.semesterSummaries.forEach((s) => { if (s.studentId === id) s.registerNumber = reg; });
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldReg, reg, `Updated register number ${oldReg} -> ${reg}`);
      } else if (field === 'admissionNumber') {
        const adm = String(value || '').trim();
        if (adm === (row.admissionNumber || '')) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.name}`);
        const oldAdm = row.admissionNumber || '';
        row.admissionNumber = adm || undefined;
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldAdm, adm, `Updated optional admission number for ${row.registerNumber}`);
      } else if (field === 'name') {
        const name = String(value || '').trim();
        if (!name) return { ok: false, fieldErrors: { [field]: 'Name is required' } };
        if (name === row.name) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.name}`);
        const oldName = row.name;
        row.name = name;
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldName, name, `Updated student name`);
      } else if (field === 'branchCode') {
        const rawB = String(value || '').trim().toUpperCase();
        const branchCode = normalizeStoredBranchCode(rawB, row.registerNumber);
        if (branchCode !== 'UNASSIGNED' && !this.branches.some((b) => b.code === branchCode)) return { ok: false, fieldErrors: { [field]: 'Invalid branch' } };
        if (branchCode === row.branchCode) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.name}`);
        const oldB = row.branchCode;
        row.branchCode = branchCode;
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldB, branchCode, `Updated branch for ${row.name}`);
      } else if (field === 'division') {
        const division = String(value || '').trim() || undefined;
        if ((division || '') === (row.division || '')) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.name}`);
        const oldDiv = row.division || '';
        row.division = division;
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldDiv, division || '', `Updated division for ${row.name}`);
      } else if (field === 'batchName') {
        const batchName = String(value || '').trim();
        if (batchName !== 'Unassigned' && !this.batches.some((b) => b.name === batchName)) return { ok: false, fieldErrors: { [field]: 'Invalid batch' } };
        if (batchName === row.batchName) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.name}`);
        const oldBatch = row.batchName;
        row.batchName = batchName;
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldBatch, batchName, `Updated batch for ${row.name}`);
        this.recalculateStudentStanding(row.id, true);
      } else if (field === 'admissionType') {
        const admType = String(value) as Student['admissionType'];
        if (!['regular', 'lateral_entry'].includes(admType)) return { ok: false, fieldErrors: { [field]: 'Invalid admission type' } };
        if (admType === row.admissionType) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.name}`);
        const oldVal = row.admissionType;
        row.admissionType = admType;
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldVal, admType, `Updated admission type for ${row.name}`);
      } else if (field === 'status') {
        const rawStatus = String(value) === 'discontinued' ? 'inactive' : String(value);
        const status = rawStatus as Student['status'];
        if (!['active', 'graduated', 'inactive'].includes(status)) return { ok: false, fieldErrors: { [field]: 'Invalid status' } };
        if (status === row.status) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Student ${row.name}`);
        const oldVal = row.status;
        row.status = status;
        this.appendAudit(adminUser, 'UPDATE', 'students', id, field, oldVal, status, `Updated status for ${row.name}`);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited directly.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'subjects') {
      const row = this.subjects.find((s) => s.id === id);
      if (!row) return { ok: false, error: 'Subject not found' };
      const rowBranch = normalizeStoredBranchCode(row.branchCode);
      const siblingExists = (codeToCheck: string) =>
        this.subjects.some((s) => s.id !== id && s.code.toUpperCase() === codeToCheck.toUpperCase());

      if (field === 'code') {
        const code = String(value || '').trim().toUpperCase();
        if (!COURSE_CODE_REGEX.test(code)) return { ok: false, fieldErrors: { [field]: 'Must match [A-Z]{3}[0-9]{3}' } };
        if (
          this.subjects.some(
            (s) =>
              s.id !== id &&
              s.code.toUpperCase() === code &&
              normalizeStoredBranchCode(s.branchCode) === rowBranch &&
              s.scheme === row.scheme
          )
        ) {
          return { ok: false, fieldErrors: { [field]: `Duplicate course code ${code} for branch ${rowBranch} (${row.scheme})` } };
        }
        if (code === row.code) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Subject ${row.code}`);
        const oldCode = row.code;
        const hasOtherOld = siblingExists(oldCode);
        row.code = code;
        if (!hasOtherOld) {
          this.attempts.forEach((a) => { if (a.subjectCode === oldCode) a.subjectCode = code; });
          this.effectiveCourses.forEach((e) => { if (e.subjectCode === oldCode) e.subjectCode = code; });
        }
        this.allocations.forEach((a) => {
          if (a.subjectCode === oldCode && (!hasOtherOld || normalizeStoredBranchCode(a.branchCode) === rowBranch)) {
            a.subjectCode = code;
          }
        });
        this.appendAudit(adminUser, 'UPDATE', 'subjects', id, field, oldCode, code, `Renamed subject code ${oldCode} -> ${code}`);
      } else if (field === 'name') {
        const name = String(value || '').trim();
        if (!name) return { ok: false, fieldErrors: { [field]: 'Course name required' } };
        if (name === row.name) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Subject ${row.code}`);
        const oldVal = row.name;
        row.name = name;
        this.allocations.forEach((a) => {
          if (a.subjectCode === row.code && (!siblingExists(row.code) || normalizeStoredBranchCode(a.branchCode) === rowBranch)) {
            a.subjectName = name;
          }
        });
        this.appendAudit(adminUser, 'UPDATE', 'subjects', id, field, oldVal, name, `Updated subject ${row.code} name`);
      } else if (field === 'semester') {
        const sem = Number(value);
        if (!Number.isInteger(sem) || sem < 1 || sem > 8) return { ok: false, fieldErrors: { [field]: 'Semester 1-8' } };
        if (sem === row.semester) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Subject ${row.code}`);
        const oldVal = String(row.semester);
        row.semester = sem;
        this.allocations.forEach((a) => {
          if (a.subjectCode === row.code && (!siblingExists(row.code) || normalizeStoredBranchCode(a.branchCode) === rowBranch)) {
            a.semester = sem;
          }
        });
        this.appendAudit(adminUser, 'UPDATE', 'subjects', id, field, oldVal, String(sem), `Updated subject ${row.code} semester`);
        this.syncAttemptsAfterSubjectEdit(row.id, adminUser);
      } else if (field === 'credits') {
        const credits = Number(value);
        if (Number.isNaN(credits) || credits < 0 || credits > 20) return { ok: false, fieldErrors: { [field]: 'Credits 0–20' } };
        if (credits === row.credits) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Subject ${row.code} credits`);
        const oldVal = String(row.credits);
        row.credits = credits;
        this.appendAudit(adminUser, 'UPDATE', 'subjects', id, field, oldVal, String(credits), `Updated subject ${row.code} credits`);
        this.syncAttemptsAfterSubjectEdit(row.id, adminUser);
      } else if (field === 'scheme') {
        const scheme = String(value) as Subject['scheme'];
        if (!['2015', '2019', '2024'].includes(scheme)) return { ok: false, fieldErrors: { [field]: 'Invalid scheme' } };
        if (
          this.subjects.some(
            (s) =>
              s.id !== id &&
              s.code === row.code &&
              normalizeStoredBranchCode(s.branchCode) === rowBranch &&
              s.scheme === scheme
          )
        ) {
          return { ok: false, fieldErrors: { [field]: `${row.code} (${rowBranch}) already exists in ${scheme}` } };
        }
        if (scheme === row.scheme) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Subject ${row.code} scheme`);
        const oldVal = row.scheme;
        row.scheme = scheme;
        this.appendAudit(adminUser, 'UPDATE', 'subjects', id, field, oldVal, scheme, `Updated subject ${row.code} scheme`);
        this.syncAttemptsAfterSubjectEdit(row.id, adminUser);
      } else if (field === 'isLab') {
        const isLab = Boolean(value);
        if (isLab === row.isLab) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Subject ${row.code}`);
        const oldVal = String(row.isLab);
        row.isLab = isLab;
        this.appendAudit(adminUser, 'UPDATE', 'subjects', id, field, oldVal, String(isLab), `Updated subject ${row.code} lab flag`);
      } else if (field === 'branchCode') {
        const rawB = String(value || '').trim().toUpperCase();
        if (rawB === 'COMMON') {
          return { ok: false, fieldErrors: { [field]: 'Select an individual branch (COMMON is removed)' } };
        }
        const b = rawB ? normalizeStoredBranchCode(rawB) : 'UNASSIGNED';
        const nextBranch = b as StudentBranchCode;
        if (b && b !== 'UNASSIGNED' && !this.branches.some((br) => br.code === b)) {
          return { ok: false, fieldErrors: { [field]: 'Invalid branch' } };
        }
        if (
          this.subjects.some(
            (s) =>
              s.id !== id &&
              s.code.toUpperCase() === row.code.toUpperCase() &&
              normalizeStoredBranchCode(s.branchCode) === nextBranch &&
              s.scheme === row.scheme
          )
        ) {
          return { ok: false, fieldErrors: { [field]: `${row.code} already exists for branch ${nextBranch}` } };
        }
        if (nextBranch === rowBranch) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Subject ${row.code} branch`);
        const oldVal = row.branchCode || '';
        row.branchCode = nextBranch;
        this.appendAudit(adminUser, 'UPDATE', 'subjects', id, field, oldVal, b, `Updated branch for ${row.code}`);
      } else if (field === 'facultyId') {
        const teacherId = String(value || '').trim();
        const existingAlloc = this.getPrimaryAllocationForSubject(row.code, row.branchCode);
        if (!teacherId) {
          if (!existingAlloc) return { ok: true, data: row };
          if (!skipUndoPush) this.pushUndoSnapshot(`Unassign Faculty from ${row.code}`);
          const oldTid = existingAlloc.teacherId;
          this.allocations = this.allocations.filter((a) => a.id !== existingAlloc.id);
          this.appendAudit(adminUser, 'DELETE', 'teacher_subject_allocations', existingAlloc.id, 'teacherId', oldTid, '', `Unassigned faculty from ${row.code} (${rowBranch})`);
        } else {
          const teacher = this.teachers.find((t) => t.id === teacherId);
          if (!teacher) return { ok: false, fieldErrors: { [field]: 'Select valid faculty' } };
          if (existingAlloc && existingAlloc.teacherId === teacherId) return { ok: true, data: row };
          if (!skipUndoPush) this.pushUndoSnapshot(`Assign Faculty ${teacher.name} to ${row.code}`);
          if (existingAlloc) {
            const oldTid = existingAlloc.teacherId;
            existingAlloc.teacherId = teacherId;
            this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', existingAlloc.id, 'teacherId', oldTid, teacherId, `Reassigned ${row.code} (${rowBranch}) to ${teacher.name}`);
          } else {
            const defaultBatch = this.currentBatches[0] || this.batches[this.batches.length - 1]?.name || '2023-2027';
            const computedAy = computeAcademicYearForBatchSem(defaultBatch, parseNumericSemester(row.semester)) || '2025-2026';
            const newAlloc: TeacherAllocation = {
              id: `alloc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              teacherId,
              subjectCode: row.code,
              subjectName: row.name,
              branchCode: (rowBranch !== 'UNASSIGNED' ? rowBranch : teacher.departmentCode) || 'UNASSIGNED',
              batchName: defaultBatch,
              academicYear: computedAy,
              semester: row.semester,
              isMainFaculty: true,
              isQpSetter: false,
            };
            this.allocations.push(newAlloc);
            this.appendAudit(adminUser, 'INSERT', 'teacher_subject_allocations', newAlloc.id, 'teacherId', '', teacherId, `Assigned ${teacher.name} to ${row.code} (${newAlloc.branchCode})`);
          }
        }
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'teachers') {
      const row = this.teachers.find((t) => t.id === id);
      if (!row) return { ok: false, error: 'Teacher not found' };

      if (field === 'ktuFacultyId') {
        const fid = String(value || '').trim().toUpperCase();
        if (!fid) return { ok: false, fieldErrors: { [field]: 'Faculty ID required' } };
        if (this.teachers.some((t) => t.id !== id && t.ktuFacultyId.toUpperCase() === fid)) {
          return { ok: false, fieldErrors: { [field]: `Duplicate Faculty ID ${fid}` } };
        }
        if (fid === row.ktuFacultyId) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Teacher ${row.name}`);
        const oldVal = row.ktuFacultyId;
        row.ktuFacultyId = fid;
        this.appendAudit(adminUser, 'UPDATE', 'teachers', id, field, oldVal, fid, `Updated Faculty ID for ${row.name}`);
      } else if (field === 'name') {
        const name = String(value || '').trim();
        if (!name) return { ok: false, fieldErrors: { [field]: 'Name is required' } };
        if (name === row.name) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Teacher ${row.name}`);
        const oldVal = row.name;
        row.name = name;
        this.appendAudit(adminUser, 'UPDATE', 'teachers', id, field, oldVal, name, `Updated teacher name`);
      } else if (field === 'departmentCode') {
        const rawDept = String(value || '').trim().toUpperCase();
        const dept = (rawDept ? normalizeStoredBranchCode(rawDept) : 'UNASSIGNED') as Teacher['departmentCode'];
        if (dept !== 'UNASSIGNED' && !this.branches.some((b) => b.code === dept)) {
          return { ok: false, fieldErrors: { [field]: 'Invalid branch' } };
        }
        if (dept === row.departmentCode) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Teacher ${row.name}`);
        const oldVal = row.departmentCode;
        row.departmentCode = dept;
        this.appendAudit(adminUser, 'UPDATE', 'teachers', id, field, oldVal, dept, `Updated department for ${row.name}`);
      } else if (field === 'contactNumber' || field === 'email') {
        const val = String(value || '').trim();
        if (val === row[field]) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Teacher ${row.name}`);
        const oldVal = row[field] || '';
        row[field] = val;
        this.appendAudit(adminUser, 'UPDATE', 'teachers', id, field, oldVal, val, `Updated ${field} for ${row.name}`);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'allocations') {
      const row = this.allocations.find((a) => a.id === id);
      if (!row) return { ok: false, error: 'Allocation not found' };

      const oldVal = String((row as unknown as Record<string, unknown>)[field] ?? '');
      if (field === 'teacherId') {
        const teacher = this.teachers.find((t) => t.id === String(value));
        if (!teacher) return { ok: false, fieldErrors: { [field]: 'Select valid teacher' } };
        if (teacher.id === row.teacherId) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Allocation ${row.subjectCode}`);
        row.teacherId = teacher.id;
        this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', id, field, oldVal, teacher.id, `Reassigned ${row.subjectCode} to ${teacher.name}`);
      } else if (field === 'subjectCode') {
        const code = String(value || '').trim().toUpperCase();
        const subj = this.subjects.find((s) => s.code === code);
        if (!COURSE_CODE_REGEX.test(code) || !subj) return { ok: false, fieldErrors: { [field]: 'Invalid subject code' } };
        if (code === row.subjectCode) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Allocation ${row.subjectCode}`);
        row.subjectCode = code;
        row.subjectName = subj.name;
        this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', id, field, oldVal, code, `Changed allocated subject to ${code}`);
      } else if (field === 'branchCode') {
        const code = normalizeStoredBranchCode(String(value || '')) as TeacherAllocation['branchCode'];
        if (!this.branches.some((b) => b.code === code)) return { ok: false, fieldErrors: { [field]: 'Invalid branch' } };
        if (code === row.branchCode) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Allocation ${row.subjectCode}`);
        row.branchCode = code;
        this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', id, field, oldVal, code, `Changed branch on allocation ${row.subjectCode}`);
      } else if (field === 'batchName') {
        const batchName = String(value || '').trim();
        if (!this.batches.some((b) => b.name === batchName)) return { ok: false, fieldErrors: { [field]: 'Invalid batch' } };
        if (batchName === row.batchName) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Allocation ${row.subjectCode}`);
        row.batchName = batchName;
        this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', id, field, oldVal, batchName, `Changed batch on allocation ${row.subjectCode}`);
      } else if (field === 'semester') {
        const sem = Number(value);
        if (!Number.isInteger(sem) || sem < 1 || sem > 8) return { ok: false, fieldErrors: { [field]: 'Semester 1-8' } };
        if (sem === row.semester) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Allocation ${row.subjectCode}`);
        row.semester = sem;
        this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', id, field, oldVal, String(sem), `Changed semester on allocation ${row.subjectCode}`);
      } else if (field === 'academicYear') {
        const ay = String(value || '').trim();
        if (!ay) return { ok: false, fieldErrors: { [field]: 'Academic year required' } };
        if (ay === row.academicYear) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Allocation ${row.subjectCode}`);
        row.academicYear = ay;
        this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', id, field, oldVal, ay, `Changed academic year on allocation ${row.subjectCode}`);
      } else if (field === 'isMainFaculty' || field === 'isQpSetter') {
        const boolVal = Boolean(value);
        if (boolVal === row[field]) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Allocation ${row.subjectCode}`);
        row[field] = boolVal;
        this.appendAudit(adminUser, 'UPDATE', 'teacher_subject_allocations', id, field, oldVal, String(boolVal), `Updated ${field} on allocation ${row.subjectCode}`);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'result_attempts') {
      const row = this.attempts.find((a) => a.id === id);
      if (!row) return { ok: false, error: 'Result attempt not found' };
      const oldVal = String((row as unknown as Record<string, unknown>)[field] ?? '');

      if (field === 'grade') {
        const grade = String(value || '').trim() as GradeLetter;
        if (!VALID_EDITABLE_GRADES.includes(grade)) {
          return { ok: false, fieldErrors: { [field]: 'Grade must be S, O, A+, A, B+, B, C+, C, D, P, F, FE, Absent, or TBP*' } };
        }
        if (grade === row.grade) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Grade ${row.registerNumber} ${row.subjectCode}`);
        const student = this.students.find((s) => s.id === row.studentId);
        const batch = student ? this.batches.find((b) => b.name === student.batchName) : undefined;
        const subj =
          this.subjects.find((s) => s.code === row.subjectCode && student && s.branchCode === student.branchCode) ||
          this.subjects.find((s) => s.code === row.subjectCode);
        const info = this.getGradePointsForScheme(grade, batch?.regulationScheme || '2019');
        row.grade = grade;
        row.gradePoint = info.points;
        row.isPass = info.isPass;
        row.earnedCredits = info.isPass ? (subj ? Number(subj.credits) : getDefaultKtuCourseCredits(row.subjectCode)) : 0;
        this.appendAudit(adminUser, 'UPDATE', 'result_attempts', id, 'grade', oldVal, grade, `Updated grade for ${row.registerNumber} in ${row.subjectCode}: ${oldVal} -> ${grade}`);
        this.recalculateStudentStanding(row.studentId, true);
      } else if (field === 'subjectCode') {
        const code = String(value || '').trim().toUpperCase();
        const subj = this.subjects.find((s) => s.code === code);
        if (!COURSE_CODE_REGEX.test(code) || !subj) return { ok: false, fieldErrors: { [field]: 'Invalid course code' } };
        if (code === row.subjectCode) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Result Subject ${row.registerNumber}`);
        row.subjectCode = code;
        row.earnedCredits = row.isPass ? Number(subj.credits) : 0;
        this.appendAudit(adminUser, 'UPDATE', 'result_attempts', id, 'subjectCode', oldVal, code, `Changed subject code on sitting ${row.id}`);
        this.recalculateStudentStanding(row.studentId, true);
      } else if (field === 'semester') {
        const sem = Number(value);
        if (!Number.isInteger(sem) || sem < 1 || sem > 8) return { ok: false, fieldErrors: { [field]: 'Semester 1-8' } };
        if (sem === row.semester) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Result Semester ${row.registerNumber}`);
        row.semester = sem;
        this.appendAudit(adminUser, 'UPDATE', 'result_attempts', id, 'semester', oldVal, String(sem), `Changed semester on sitting ${row.id}`);
        this.recalculateStudentStanding(row.studentId, true);
      } else if (field === 'attemptType') {
        const attType = String(value) as ResultAttempt['attemptType'];
        if (!['regular', 'supplementary', 'revaluation'].includes(attType)) return { ok: false, fieldErrors: { [field]: 'Invalid sitting type' } };
        if (attType === row.attemptType) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Sitting Type ${row.registerNumber}`);
        row.attemptType = attType;
        this.appendAudit(adminUser, 'UPDATE', 'result_attempts', id, 'attemptType', oldVal, attType, `Changed sitting type on ${row.id}`);
        this.recalculateStudentStanding(row.studentId, true);
      } else if (field === 'academicYear' || field === 'examMonthYear') {
        const val = String(value || '').trim();
        if (!val) return { ok: false, fieldErrors: { [field]: 'Value is required' } };
        if (val === row[field]) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Result ${field}`);
        row[field] = val;
        this.appendAudit(adminUser, 'UPDATE', 'result_attempts', id, field, oldVal, val, `Updated ${field} for ${row.registerNumber} ${row.subjectCode}`);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'semester_summaries') {
      const row = this.semesterSummaries.find((s) => s.id === id);
      if (!row) return { ok: false, error: 'Summary not found' };
      const oldVal = String((row as unknown as Record<string, unknown>)[field] ?? '');

      if (['regularSgpa', 'effectiveSgpa', 'cgpa'].includes(field)) {
        const num = Number(value);
        if (Number.isNaN(num) || num < 0 || num > 10) return { ok: false, fieldErrors: { [field]: 'GPA must be 0.00-10.00' } };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Summary ${row.registerNumber} S${row.semester}`);
        (row as unknown as Record<string, number>)[field] = Number(num.toFixed(2));
        this.appendAudit(adminUser, 'UPDATE', 'student_semester_summaries', id, field, oldVal, String(num), `Updated ${field} for ${row.registerNumber} S${row.semester}`);
      } else if (['totalRegistered', 'totalPassed', 'activeBacklogs'].includes(field)) {
        const num = Number(value);
        if (!Number.isInteger(num) || num < 0) return { ok: false, fieldErrors: { [field]: 'Must be integer >= 0' } };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Summary ${row.registerNumber} S${row.semester}`);
        (row as unknown as Record<string, number>)[field] = num;
        if (field === 'activeBacklogs') row.hasAllPass = num === 0;
        this.appendAudit(adminUser, 'UPDATE', 'student_semester_summaries', id, field, oldVal, String(num), `Updated ${field} for ${row.registerNumber} S${row.semester}`);
      } else if (field === 'hasAllPass') {
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit Summary ${row.registerNumber} S${row.semester}`);
        row.hasAllPass = Boolean(value);
        this.appendAudit(adminUser, 'UPDATE', 'student_semester_summaries', id, field, oldVal, String(row.hasAllPass), `Updated all-pass status for ${row.registerNumber} S${row.semester}`);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    if (table === 'users') {
      const row = this.users.find((u) => u.id === id);
      if (!row) return { ok: false, error: 'User not found' };
      const oldVal = String((row as unknown as Record<string, unknown>)[field] ?? '');

      if (field === 'name') {
        const name = String(value || '').trim();
        if (!name) return { ok: false, fieldErrors: { [field]: 'Name is required' } };
        if (name === row.name) return { ok: true, data: row };
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit User ${row.username}`);
        row.name = name;
        this.appendAudit(adminUser, 'UPDATE', 'users', id, 'name', oldVal, name, `Updated user display name for ${row.username}`);
      } else if (field === 'role') {
        const role = String(value) as UserRole;
        if (!['admin', 'principal'].includes(role)) return { ok: false, fieldErrors: { [field]: 'Invalid role' } };
        if (role === row.role) return { ok: true, data: row };
        if (row.role === 'admin' && role !== 'admin' && this.users.filter((u) => u.role === 'admin' && u.isActive).length <= 1) {
          return { ok: false, fieldErrors: { [field]: 'Cannot demote the only active Admin' } };
        }
        if (!skipUndoPush) this.pushUndoSnapshot(`Edit User ${row.username} role`);
        row.role = role;
        this.appendAudit(adminUser, 'UPDATE', 'users', id, 'role', oldVal, role, `Changed role for ${row.username}: ${oldVal} -> ${role}`);
      } else if (field === 'isActive') {
        const active = Boolean(value);
        if (active === row.isActive) return { ok: true, data: row };
        if (!active && row.role === 'admin' && this.users.filter((u) => u.role === 'admin' && u.isActive).length <= 1) {
          return { ok: false, fieldErrors: { [field]: 'Cannot deactivate the only active Admin' } };
        }
        if (!skipUndoPush) this.pushUndoSnapshot(`Toggle User ${row.username} status`);
        row.isActive = active;
        this.appendAudit(adminUser, 'UPDATE', 'users', id, 'isActive', oldVal, String(active), `${active ? 'Activated' : 'Deactivated'} user ${row.username}`);
      } else if (field === 'passwordReset') {
        const newPass = String(value || '').trim();
        if (newPass.length < 6) return { ok: false, fieldErrors: { [field]: 'Password must be at least 6 characters' } };
        if (!skipUndoPush) this.pushUndoSnapshot(`Reset Password for ${row.username}`);
        row.passwordUpdatedAt = new Date().toISOString();
        this.appendAudit(adminUser, 'UPDATE', 'users', id, 'password', '[REDACTED]', '[RESET]', `Password reset for user ${row.username}`);
      } else {
        return { ok: false, error: `Field "${field}" cannot be edited.` };
      }

      this.saveToStorage();
      return { ok: true, data: row };
    }

    return { ok: false, error: 'Unsupported table' };
  }

  public adminDeleteRow(
    table: AdminTableName,
    id: string,
    adminUser: { id: string; name: string; role?: UserRole },
    cascade: boolean = false,
    skipUndoPush: boolean = false
  ): CrudResult {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required for deletions.' };
    }

    const deps = this.adminGetDependencies(table, id);
    if (deps.length > 0 && !cascade) {
      return {
        ok: false,
        requiresCascade: true,
        dependencies: deps,
        error: `Record has dependent data (${deps.map((d) => d.label).join(', ')}). Confirm "Delete with related data" to proceed.`,
      };
    }

    if (table === 'users') {
      const target = this.users.find((u) => u.id === id);
      if (!target) return { ok: false, error: 'User not found' };
      if (target.role === 'admin' && target.isActive && this.users.filter((u) => u.role === 'admin' && u.isActive).length <= 1) {
        return { ok: false, error: 'Cannot delete the only active Admin account.' };
      }
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete User ${target.username}`);
      this.users = this.users.filter((u) => u.id !== id);
      this.appendAudit(adminUser, 'DELETE', 'users', id, undefined, JSON.stringify(target), '', `Deleted user ${target.username}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'batches') {
      const target = this.batches.find((b) => b.id === id);
      if (!target) return { ok: false, error: 'Batch not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Batch ${target.name}`);
      if (cascade) {
        const studentIds = new Set(this.students.filter((s) => s.batchName === target.name).map((s) => s.id));
        this.attempts = this.attempts.filter((a) => !studentIds.has(a.studentId));
        this.effectiveCourses = this.effectiveCourses.filter((e) => !studentIds.has(e.studentId));
        this.semesterSummaries = this.semesterSummaries.filter((s) => !studentIds.has(s.studentId));
        this.students = this.students.filter((s) => !studentIds.has(s.id));
        this.allocations = this.allocations.filter((a) => a.batchName !== target.name);
      }
      this.batches = this.batches.filter((b) => b.id !== id);
      this.appendAudit(adminUser, 'DELETE', 'batches', id, undefined, JSON.stringify(target), '', `Deleted batch ${target.name}${cascade ? ' (with related data)' : ''}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'branches') {
      const target = this.branches.find((b) => b.id === id);
      if (!target) return { ok: false, error: 'Branch not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Branch ${target.code}`);
      if (cascade) {
        const studentIds = new Set(this.students.filter((s) => s.branchCode === target.code).map((s) => s.id));
        this.attempts = this.attempts.filter((a) => !studentIds.has(a.studentId));
        this.effectiveCourses = this.effectiveCourses.filter((e) => !studentIds.has(e.studentId));
        this.semesterSummaries = this.semesterSummaries.filter((s) => !studentIds.has(s.studentId));
        this.students = this.students.filter((s) => !studentIds.has(s.id));
        this.allocations = this.allocations.filter((a) => a.branchCode !== target.code);
        this.teachers = this.teachers.filter((t) => t.departmentCode !== target.code);
      }
      this.branches = this.branches.filter((b) => b.id !== id);
      this.appendAudit(adminUser, 'DELETE', 'branches', id, undefined, JSON.stringify(target), '', `Deleted branch ${target.code}${cascade ? ' (with related data)' : ''}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'students') {
      const target = this.students.find((s) => s.id === id);
      if (!target) return { ok: false, error: 'Student not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Student ${target.registerNumber}`);
      if (cascade) {
        this.attempts = this.attempts.filter((a) => a.studentId !== id);
        this.effectiveCourses = this.effectiveCourses.filter((e) => e.studentId !== id);
        this.semesterSummaries = this.semesterSummaries.filter((s) => s.studentId !== id);
      }
      this.students = this.students.filter((s) => s.id !== id);
      this.appendAudit(adminUser, 'DELETE', 'students', id, undefined, JSON.stringify({ registerNumber: target.registerNumber, name: target.name }), '', `Deleted student ${target.registerNumber} (${target.name})${cascade ? ' with related data' : ''}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'subjects') {
      const target = this.subjects.find((s) => s.id === id);
      if (!target) return { ok: false, error: 'Subject not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Subject ${target.code}`);
      const siblingExists = this.subjects.some((s) => s.id !== target.id && s.code === target.code);
      const targetBranch = normalizeStoredBranchCode(target.branchCode);
      const stuById = new Map(this.students.map((s) => [s.id, s]));
      const affectedStudents = new Set<string>();
      if (cascade) {
        this.attempts = this.attempts.filter((a) => {
          if (a.subjectCode !== target.code) return true;
          const matchesBranch =
            !siblingExists ||
            targetBranch === 'UNASSIGNED' ||
            (detectBranchFromRegNo(a.registerNumber) || stuById.get(a.studentId)?.branchCode) === targetBranch;
          if (matchesBranch) {
            affectedStudents.add(a.studentId);
            return false;
          }
          return true;
        });
        this.allocations = this.allocations.filter((a) => {
          if (a.subjectCode !== target.code) return true;
          if (!siblingExists || targetBranch === 'UNASSIGNED') return false;
          return normalizeStoredBranchCode(a.branchCode) !== targetBranch;
        });
      }
      this.subjects = this.subjects.filter((s) => s.id !== id);
      affectedStudents.forEach((sid) => this.recalculateStudentStanding(sid, true));
      this.appendAudit(adminUser, 'DELETE', 'subjects', id, undefined, JSON.stringify(target), '', `Deleted subject ${target.code}${cascade ? ' (with related data)' : ''}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'teachers') {
      const target = this.teachers.find((t) => t.id === id);
      if (!target) return { ok: false, error: 'Teacher not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Teacher ${target.name}`);
      if (cascade) {
        this.allocations = this.allocations.filter((a) => a.teacherId !== id);
      }
      this.teachers = this.teachers.filter((t) => t.id !== id);
      this.appendAudit(adminUser, 'DELETE', 'teachers', id, undefined, JSON.stringify(target), '', `Deleted teacher ${target.name}${cascade ? ' (with related data)' : ''}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'allocations') {
      const target = this.allocations.find((a) => a.id === id);
      if (!target) return { ok: false, error: 'Allocation not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Allocation ${target.subjectCode}`);
      this.allocations = this.allocations.filter((a) => a.id !== id);
      this.appendAudit(adminUser, 'DELETE', 'teacher_subject_allocations', id, undefined, JSON.stringify(target), '', `Deleted allocation ${target.subjectCode}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'result_attempts') {
      const target = this.attempts.find((a) => a.id === id);
      if (!target) return { ok: false, error: 'Attempt not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Attempt ${target.registerNumber} ${target.subjectCode}`);
      this.attempts = this.attempts.filter((a) => a.id !== id);
      this.recalculateStudentStanding(target.studentId, true);
      this.appendAudit(adminUser, 'DELETE', 'result_attempts', id, undefined, JSON.stringify(target), '', `Deleted result attempt ${target.registerNumber} ${target.subjectCode} (${target.grade})`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'semester_summaries') {
      const target = this.semesterSummaries.find((s) => s.id === id);
      if (!target) return { ok: false, error: 'Summary not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Summary ${target.registerNumber} S${target.semester}`);
      this.semesterSummaries = this.semesterSummaries.filter((s) => s.id !== id);
      this.appendAudit(adminUser, 'DELETE', 'student_semester_summaries', id, undefined, JSON.stringify(target), '', `Deleted semester summary ${target.registerNumber} S${target.semester}`);
      this.saveToStorage();
      return { ok: true };
    }

    if (table === 'uploaded_files') {
      const target = this.uploadedFiles.find((f) => f.id === id);
      if (!target) return { ok: false, error: 'Uploaded file not found' };
      if (!skipUndoPush) this.pushUndoSnapshot(`Delete Uploaded File ${target.fileName}`);
      const affectedStudents = new Set<string>();
      if (cascade) {
        this.attempts.forEach((a) => { if (a.sourceFileId === id) affectedStudents.add(a.studentId); });
        this.attempts = this.attempts.filter((a) => a.sourceFileId !== id);
      }
      this.uploadedFiles = this.uploadedFiles.filter((f) => f.id !== id);
      affectedStudents.forEach((sid) => this.recalculateStudentStanding(sid, true));
      this.appendAudit(adminUser, 'DELETE', 'uploaded_files', id, undefined, JSON.stringify(target), '', `Deleted uploaded file record ${target.fileName}`);
      this.saveToStorage();
      return { ok: true };
    }

    return { ok: false, error: 'Unsupported table' };
  }

  public adminBulkUpdate(
    table: AdminTableName,
    ids: string[],
    field: string,
    value: unknown,
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<{ updated: number; errors: string[] }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    if (table === 'uploaded_files') {
      return { ok: false, error: 'Uploaded Files table is view and delete only.' };
    }
    if (ids.length === 0) return { ok: false, error: 'No rows selected.' };

    this.pushUndoSnapshot(`Bulk edit ${ids.length} ${table} rows (${field})`);
    let updated = 0;
    const errors: string[] = [];

    for (const id of ids) {
      const res = this.adminUpdateField(table, id, field, value, adminUser, true);
      if (res.ok) {
        updated++;
      } else {
        const msg = res.error || Object.values(res.fieldErrors || {})[0] || 'Validation error';
        errors.push(`${id}: ${msg}`);
      }
    }

    if (updated === 0 && errors.length > 0) {
      this.undoStack.pop();
      return { ok: false, error: errors[0], data: { updated: 0, errors } };
    }

    this.saveToStorage();
    return { ok: true, data: { updated, errors } };
  }

  public adminBulkDelete(
    table: AdminTableName,
    ids: string[],
    adminUser: { id: string; name: string; role?: UserRole },
    cascade: boolean = false
  ): CrudResult<{ deleted: number }> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    if (ids.length === 0) return { ok: false, error: 'No rows selected.' };

    if (!cascade) {
      const aggDeps = new Map<string, number>();
      for (const id of ids) {
        const rowDeps = this.adminGetDependencies(table, id);
        rowDeps.forEach((d) => aggDeps.set(d.table, (aggDeps.get(d.table) || 0) + d.count));
      }
      if (aggDeps.size > 0) {
        const dependencies: DependencySummary[] = Array.from(aggDeps.entries()).map(([t, count]) => ({
          table: t,
          count,
          label: `${count} ${t.replace(/_/g, ' ')} record(s)`,
        }));
        return {
          ok: false,
          requiresCascade: true,
          dependencies,
          error: `Selected rows have dependent data (${dependencies.map((d) => d.label).join(', ')}). Confirm "Delete with related data" to proceed.`,
        };
      }
    }

    this.pushUndoSnapshot(`Bulk delete ${ids.length} ${table} rows`);
    let deleted = 0;
    for (const id of ids) {
      const res = this.adminDeleteRow(table, id, adminUser, cascade, true);
      if (res.ok) deleted++;
    }
    if (deleted === 0) {
      this.undoStack.pop();
      return { ok: false, error: 'Unable to delete selected rows.' };
    }
    this.saveToStorage();
    return { ok: true, data: { deleted } };
  }

  public adminBatchCommit(
    table: AdminTableName,
    ops: BatchCommitOp[],
    adminUser: { id: string; name: string; role?: UserRole }
  ): CrudResult<BatchCommitResult> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    if (ops.length === 0) {
      return {
        ok: true,
        data: { createdCount: 0, updatedCount: 0, deletedCount: 0, cellErrors: {} },
      };
    }

    const rollbackSnap = this.createSnapshot(`Batch edit ${ops.length} change(s) in ${table}`);
    const cellErrors: Record<string, string> = {};
    let createdCount = 0;
    let updatedCount = 0;
    let deletedCount = 0;
    const prevUndoLen = this.undoStack.length;
    const prevAuditLen = this.auditLogs.length;

    const failAndRollback = (
      errorMsg: string,
      extra?: Partial<CrudResult<BatchCommitResult>>
    ): CrudResult<BatchCommitResult> => {
      this.restoreSnapshot(rollbackSnap);
      this.undoStack.length = prevUndoLen;
      this.auditLogs.length = prevAuditLen;
      return {
        ok: false,
        error: errorMsg,
        ...extra,
        data: { createdCount: 0, updatedCount: 0, deletedCount: 0, cellErrors },
      };
    };

    for (const op of ops) {
      if (op.type === 'create') {
        const res = this.adminCreateRow(table, op.payload || {}, adminUser);
        if (!res.ok) {
          const rowKey = op.tempId || 'new';
          if (res.fieldErrors) {
            for (const [k, msg] of Object.entries(res.fieldErrors)) {
              cellErrors[`${rowKey}:${k}`] = msg;
            }
          }
          return failAndRollback(res.error || Object.values(res.fieldErrors || {})[0] || 'Create validation failed');
        }
        createdCount++;
      } else if (op.type === 'update') {
        if (!op.id || !op.field) {
          return failAndRollback('Missing record id or field in batch update.');
        }
        const res = this.adminUpdateField(table, op.id, op.field, op.value, adminUser, true);
        if (!res.ok) {
          const msg = res.fieldErrors?.[op.field] || res.error || 'Invalid cell value';
          cellErrors[`${op.id}:${op.field}`] = msg;
          return failAndRollback(msg);
        }
        updatedCount++;
      } else if (op.type === 'delete') {
        if (!op.id) {
          return failAndRollback('Missing record id in batch delete.');
        }
        const res = this.adminDeleteRow(table, op.id, adminUser, Boolean(op.cascade), true);
        if (!res.ok) {
          return failAndRollback(res.error || 'Delete blocked', {
            requiresCascade: res.requiresCascade,
            dependencies: res.dependencies,
          });
        }
        deletedCount++;
      }
    }

    // Replace any individual snapshots created inside adminCreateRow with one unified batch snapshot
    this.undoStack.length = prevUndoLen;
    this.undoStack.push(rollbackSnap);
    if (this.undoStack.length > 25) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.saveToStorage();
    return {
      ok: true,
      data: { createdCount, updatedCount, deletedCount, cellErrors },
    };
  }

  public undoLastChange(adminUser: { id: string; name: string; role?: UserRole }): CrudResult<string> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const snap = this.undoStack.pop();
    if (!snap) return { ok: false, error: 'Nothing to undo.' };

    this.redoStack.push(this.createSnapshot(snap.label));
    this.restoreSnapshot(snap);
    this.appendAudit(adminUser, 'UPDATE', 'system_undo', 'undo', undefined, undefined, undefined, `Undid change: ${snap.label}`);
    this.saveToStorage();
    return { ok: true, data: snap.label };
  }

  public redoLastChange(adminUser: { id: string; name: string; role?: UserRole }): CrudResult<string> {
    if (adminUser.role && adminUser.role !== 'admin') {
      return { ok: false, error: 'Forbidden: Admin role required.' };
    }
    const snap = this.redoStack.pop();
    if (!snap) return { ok: false, error: 'Nothing to redo.' };

    this.undoStack.push(this.createSnapshot(snap.label));
    this.restoreSnapshot(snap);
    this.appendAudit(adminUser, 'UPDATE', 'system_redo', 'redo', undefined, undefined, undefined, `Redid change: ${snap.label}`);
    this.saveToStorage();
    return { ok: true, data: snap.label };
  }
}

export const dbService = new ResultDatabaseService();

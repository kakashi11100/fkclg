/**
 * Comprehensive verification tests for KTU course metadata, name cleanup, data audit migration,
 * cross-batch protection, Match Review proposals, and Report Templates 1–5.
 * Run with: npx tsx --test tests/reportTemplates.test.ts
 */

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeAcademicYearForBatchSem,
  normalizeAcademicYearFull,
  resolveSubjectSemesterAndBranch,
  stripTrailingGradesFromStudentName,
} from '../src/services/ktuCourseUtils';
import { parsePdfTextAndIngest } from '../src/services/pdfParser';
import { validateAndBuildPreview } from '../src/services/studentListParser';
import { buildTemplate1Spec, buildTemplate2Spec } from '../src/services/reportLayoutSpec';
import { cleanupLegacyLocalStorageBackups } from '../src/services/storageEngine';
import { validateTableCell } from '../src/components/grid/gridValidation';
import { dbService } from '../src/services/db';

const ADMIN_USER = { id: 'u_test_admin', name: 'Test Admin', role: 'admin' as const };

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

// Install in-memory localStorage for migration tests in Node
const memStorage = createMemoryStorage();
Object.defineProperty(globalThis, 'localStorage', {
  value: memStorage,
  configurable: true,
});

beforeEach(() => {
  memStorage.clear();
  dbService.clearAllData();
});

test('1. Student name trailing grade stripping preserves initials and cleans all 6 user-reported cases', () => {
  assert.equal(stripTrailingGradesFromStudentName('ANTO P B FE FE FE FE'), 'ANTO P B');
  assert.equal(stripTrailingGradesFromStudentName('ASHOK V J F F F F F B FE'), 'ASHOK V J');
  assert.equal(stripTrailingGradesFromStudentName('ABEL BOSCO FE FE FE FE FE FE FE'), 'ABEL BOSCO');
  assert.equal(stripTrailingGradesFromStudentName('AKASH SUNIL FE F FE FE F AB FE'), 'AKASH SUNIL');
  assert.equal(stripTrailingGradesFromStudentName('MEERA KRISHNA M S FE FE F FE F'), 'MEERA KRISHNA M S');
  assert.equal(stripTrailingGradesFromStudentName('ATHISAY S PONNETH P F FE FE'), 'ATHISAY S PONNETH');
  // Legitimate initials stay intact when not part of trailing grades, while single non-grade initial stays before grade cluster
  assert.equal(stripTrailingGradesFromStudentName('RAHUL M S'), 'RAHUL M S');
  assert.equal(stripTrailingGradesFromStudentName('ARJUN P'), 'ARJUN P');
  assert.equal(stripTrailingGradesFromStudentName('ARJUN M Absent TBP*'), 'ARJUN M');
});

test('2. Course semester/branch resolution & Academic Year schedule work without defaulting unknown to S1', () => {
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 1), '2023-2024');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 2), '2023-2024');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 3), '2024-2025');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 5), '2025-2026');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 8), '2026-2027');
  assert.equal(normalizeAcademicYearFull('2025-26'), '2025-2026');

  const mat101Unassigned = resolveSubjectSemesterAndBranch('MAT101', {
    currentSemester: 'Unknown',
    currentBranch: 'UNASSIGNED',
  });
  assert.equal(mat101Unassigned.semester, 1);
  assert.equal(mat101Unassigned.branchCode, 'UNASSIGNED');

  const mat101Cs = resolveSubjectSemesterAndBranch('MAT101', {
    currentSemester: 'Unknown',
    currentBranch: 'CS',
  });
  assert.equal(mat101Cs.semester, 1);
  assert.equal(mat101Cs.branchCode, 'CS');

  const cyt100Me = resolveSubjectSemesterAndBranch('CYT100', {
    currentSemester: 2,
    allocationBranch: 'ME',
  });
  assert.equal(cyt100Me.branchCode, 'ME');

  // 3xx course wrongly saved in S1 gets corrected to valid S5/S6 & ME branch
  const met301 = resolveSubjectSemesterAndBranch('MET301', {
    currentSemester: 1,
    currentBranch: 'UNASSIGNED',
  });
  assert.equal(met301.branchCode, 'ME');
  assert.ok(met301.semester === 5 || met301.semester === 6);

  // Truly unknown course code never silently defaults to semester 1
  const unknownCourse = resolveSubjectSemesterAndBranch('ZZZ999', {
    currentSemester: 'Unknown',
    currentBranch: 'UNASSIGNED',
  });
  assert.equal(unknownCourse.semester, 'Unknown');
});

test('3. Parsers ingest spaced Course Book IDs, dash-padded Grade Cards, and multi-branch Result Sheets cleanly', () => {
  // Course Book with spaced KTU faculty ID and MET201
  const courseBookText = [
    'Course Book Details For 2023-2024',
    'Branch: MECHANICAL ENGINEERING Semester: S3 Academic Year 2023-2024',
    'Slot A',
    'Course Code MET201',
    'Course Name MECHANICS OF SOLIDS',
    'Name of Faculty: Course Name MECHANICS OF SOLIDS QP Setter Dr. Rajesh K (KTU-F 1042) 9847012345 rajesh@nirmala.ac.in',
  ].join('\n');

  const cbRes = parsePdfTextAndIngest({
    fileName: 'ME_S3_CourseBook.pdf',
    fileHash: sha256(courseBookText),
    fileSize: 1024,
    text: courseBookText,
    adminUser: ADMIN_USER,
  });
  assert.equal(cbRes.fileType, 'course_book');
  assert.equal(cbRes.recordsParsed, 1);

  const teacher = dbService.getTeachers()[0];
  assert.equal(teacher.name, 'Dr. Rajesh K');
  assert.equal(teacher.ktuFacultyId, 'KTU-F1042');
  assert.equal(teacher.departmentCode, 'ME');

  // Grade Card for 2023-2027 S1 (with dashes and trailing grades)
  const gradeCardText = [
    'APJ ABDUL KALAM TECHNOLOGICAL UNIVERSITY',
    'Semester Grade Card Report',
    'Branch: COMPUTER SCIENCE AND ENGINEERING Semester: S1 Exam Month: January 2024',
    'MAT101 PHT100 EST100 EST130 HUN101 PHL120 ESL120 CYL120',
    'NIE23CS001-ANTO P B FE FE F F P B C - 12.0 12.0 5.40 5.40',
    'NIE23CS002-MEERA KRISHNA M S B+ A B A+ O A A+ B 20.0 20.0 8.50 8.50',
  ].join('\n');

  // When students are not yet in Excel list, Grade Card safely queues cleaned names in Match Review
  const gcUnseeded = parsePdfTextAndIngest({
    fileName: 'CS_2023_S1_GradeCard_unseeded.pdf',
    fileHash: sha256(gradeCardText + '_unseeded'),
    fileSize: 2048,
    text: gradeCardText,
    adminUser: ADMIN_USER,
  });
  assert.equal(gcUnseeded.recordsParsed, 2);
  assert.equal(gcUnseeded.queuedForReview, 2);
  const reviewItems = dbService.getPdfReviewQueue();
  assert.equal(reviewItems.find((q) => q.registerNumber === 'NIE23CS001')?.studentName, 'ANTO P B');
  assert.equal(reviewItems.find((q) => q.registerNumber === 'NIE23CS002')?.studentName, 'MEERA KRISHNA M S');

  // Seed students (as uploaded from Excel master list) and ingest Grade Card + multi-branch Result Sheet
  dbService.addIngestedData({
    students: [
      {
        id: 'stu_23cs1',
        registerNumber: 'NIE23CS001',
        name: 'ANTO P B',
        branchCode: 'CS',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 'stu_23cs2',
        registerNumber: 'NIE23CS002',
        name: 'MEERA KRISHNA M S',
        branchCode: 'CS',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 'stu_23me1',
        registerNumber: 'NIE23ME001',
        name: 'KIRAN DAS',
        branchCode: 'ME',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
    ],
    file: {
      id: 'seed_2023',
      fileName: 'seed_2023.xlsx',
      fileHash: sha256('seed_2023'),
      fileType: 'student_list',
      sizeBytes: 256,
      recordsParsed: 3,
      status: 'success',
      uploadedAt: new Date().toISOString(),
    },
    adminUser: ADMIN_USER,
  });

  const gcRes = parsePdfTextAndIngest({
    fileName: 'CS_2023_S1_GradeCard.pdf',
    fileHash: sha256(gradeCardText),
    fileSize: 2048,
    text: gradeCardText,
    adminUser: ADMIN_USER,
  });
  assert.equal(gcRes.recordsParsed, 2);
  assert.equal(gcRes.matchedExisting, 2);

  const s1RegularAttempts = dbService.getAttempts().filter((a) => a.registerNumber === 'NIE23CS001');
  assert.equal(s1RegularAttempts.length, 7); // '-' slot skipped
  assert.ok(s1RegularAttempts.every((a) => a.academicYear === '2023-2024'));

  // Result Sheet with multiple branch sections & (S, FE)
  const resultSheetText = [
    'B.Tech S1 (S, FE) Exam May 2024 (2019 Scheme)',
    'COMPUTER SCIENCE & ENGINEERING [Full Time]',
    'NIE23CS001 MAT101(B), PHT100(C)',
    'MECHANICAL ENGINEERING [Full Time]',
    'NIE23ME001 EST100(F)',
  ].join('\n');

  parsePdfTextAndIngest({
    fileName: 'S1_Supp_May2024.pdf',
    fileHash: sha256(resultSheetText),
    fileSize: 1024,
    text: resultSheetText,
    adminUser: ADMIN_USER,
  });

  const csSupp = dbService.getAttempts().find(
    (a) => a.registerNumber === 'NIE23CS001' && a.subjectCode === 'MAT101' && a.attemptType === 'supplementary'
  );
  assert.ok(csSupp);
  const meSupp = dbService.getAttempts().find(
    (a) => a.registerNumber === 'NIE23ME001' && a.subjectCode === 'EST100'
  );
  assert.ok(meSupp);
});

test('4. Automatic data audit migration saves pre-migration backup, fixes dirty names/subjects/AY/teacher-depts, and inspects NIE19MC003 non-destructively', () => {
  const dirtyBackup = {
    students: [
      {
        id: 'stu_anto',
        registerNumber: 'NIE23CS001',
        name: 'ANTO P B FE FE FE FE',
        branchCode: 'CS',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 1,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: { 1: 1 },
      },
      {
        id: 'stu_ashok',
        registerNumber: 'NIE22ME010',
        name: 'ASHOK V J F F F F F B FE',
        branchCode: 'ME',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 1,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: { 1: 1 },
      },
      {
        id: 'stu_me_peer',
        registerNumber: 'NIE22ME011',
        name: 'MEERA KRISHNA M S',
        branchCode: 'ME',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 7.5,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 'stu_lateral_pdf',
        registerNumber: 'LNIE22MC026',
        name: 'Student LNIE22MC026',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral',
        currentCgpa: 7.2,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 'stu_lateral_pending',
        registerNumber: 'PENDING-MC-26',
        admissionNumber: '23LMC026',
        name: 'RAHUL KRISHNAN',
        branchCode: 'MC',
        batchName: '2023-2027',
        admissionType: 'lateral',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 'stu_abhinav_cross',
        registerNumber: 'NIE19MC003',
        admissionNumber: '22MC003',
        name: 'ABHINAV M B',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 6.5,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
    ],
    subjects: [
      {
        id: 'sub_mat101',
        code: 'MAT101',
        name: 'MAT101',
        semester: 1,
        credits: 4,
        scheme: '2019',
        isLab: false,
        branchCode: 'UNASSIGNED',
      },
      {
        id: 'sub_met301',
        code: 'MET301',
        name: 'MET301',
        semester: 1,
        credits: 4,
        scheme: '2019',
        isLab: false,
        branchCode: 'UNASSIGNED',
      },
    ],
    teachers: [
      {
        id: 't_me',
        name: 'Prof. Suresh Babu',
        ktuFacultyId: 'KTU-F9001',
        departmentCode: 'CS',
        email: '',
        phone: '',
        isActive: true,
      },
    ],
    allocations: [
      {
        id: 'alloc_met301',
        subjectCode: 'MET301',
        subjectName: 'MECHANICS OF MACHINERY',
        teacherId: 't_me',
        branchCode: 'ME',
        semester: 5,
        batchName: '2022-2026',
        academicYear: 'Unassigned',
        isMainFaculty: true,
        isQpSetter: true,
      },
    ],
    attempts: [
      {
        id: 'att_23s1',
        studentId: 'stu_anto',
        registerNumber: 'NIE23CS001',
        subjectCode: 'MAT101',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'January 2024',
        academicYear: '2022-2023',
        grade: 'P',
        gradePoint: 5,
        isPass: true,
      },
      {
        id: 'att_met301_supp',
        studentId: 'stu_ashok',
        registerNumber: 'NIE22ME010',
        subjectCode: 'MET301',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'supplementary',
        examMonthYear: 'May 2025',
        academicYear: '2024-2025',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      {
        id: 'att_met301_peer_reg',
        studentId: 'stu_me_peer',
        registerNumber: 'NIE22ME011',
        subjectCode: 'MET301',
        semester: 5,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Nov 2024',
        academicYear: '2024-2025',
        grade: 'A',
        gradePoint: 8.5,
        isPass: true,
      },
      {
        id: 'att_unknown_supp',
        studentId: 'stu_ashok',
        registerNumber: 'NIE22ME010',
        subjectCode: 'EST130',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'supplementary',
        examMonthYear: 'May 2025',
        academicYear: '2024-2025',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      {
        id: 'att_abhinav_s1',
        studentId: 'stu_abhinav_cross',
        registerNumber: 'NIE19MC003',
        subjectCode: 'MAT101',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Dec 2019',
        academicYear: '2019-2020',
        grade: 'C',
        gradePoint: 5.5,
        isPass: true,
      },
    ],
  };

  const restored = dbService.restoreFromBackupJson(JSON.stringify(dirtyBackup), ADMIN_USER);
  assert.equal(restored.ok, true);

  // Pre-migration backup must NOT bloat localStorage; must be captured for IndexedDB / JSON download
  assert.equal(memStorage.getItem('KTU_DATA_AUDIT_MIGRATION_BACKUP_V3'), null);
  const preBackup = dbService.getLastPreMigrationBackup();
  assert.ok(preBackup && preBackup.json.includes('ANTO P B FE FE FE FE'));

  // Cleaned names
  assert.equal(dbService.getStudents().find((s) => s.id === 'stu_anto')?.name, 'ANTO P B');
  assert.equal(dbService.getStudents().find((s) => s.id === 'stu_ashok')?.name, 'ASHOK V J');

  // Subjects resolved individually per branch (no COMMON remaining)
  assert.equal(dbService.getSubjects().some((s) => s.branchCode === 'COMMON'), false);
  const mat101Branches = dbService.getSubjects().filter((s) => s.code === 'MAT101');
  assert.equal(mat101Branches.length, 6);
  assert.ok(mat101Branches.every((s) => s.name === 'LINEAR ALGEBRA AND CALCULUS'));
  assert.ok(mat101Branches.some((s) => s.branchCode === 'CS'));
  assert.ok(mat101Branches.some((s) => s.branchCode === 'ME'));

  const met301 = dbService.getSubjects().find((s) => s.code === 'MET301');
  assert.equal(met301?.semester, 5);
  assert.equal(met301?.branchCode, 'ME');

  // 2023-2027 S1 AY corrected from 2022-2023 -> 2023-2024
  const att23 = dbService.getAttempts().find((a) => a.id === 'att_23s1');
  assert.equal(att23?.academicYear, '2023-2024');

  // Supplementary MET301 backlog moved from S1 -> S5 via batch regular mode; EST130 (swappable 1x0 with zero regular attempts) -> 'Unknown'
  const attMet = dbService.getAttempts().find((a) => a.id === 'att_met301_supp');
  assert.equal(attMet?.semester, 5);
  const attUnk = dbService.getAttempts().find((a) => a.id === 'att_unknown_supp');
  assert.equal(attUnk?.semester, 'Unknown');
  assert.equal(dbService.getUnresolvedSupplementaryAttempts().some((u) => u.attemptId === 'att_unknown_supp'), true);
  const ashok = dbService.getStudents().find((s) => s.id === 'stu_ashok');
  assert.equal(ashok?.backlogsBySemester[1] || 0, 0);
  assert.equal(ashok?.backlogsBySemester[5], 1);
  assert.equal(ashok?.totalBacklogs, 2); // 1 in S5 + 1 Unknown

  // Teacher department derived from ME allocations
  const prof = dbService.getTeachers().find((t) => t.id === 't_me');
  assert.equal(prof?.departmentCode, 'ME');

  // NIE19MC003 preserved non-destructively + reported in notice crossBatchEvidence
  const abhinav = dbService.getStudents().find((s) => s.registerNumber === 'NIE19MC003');
  assert.ok(abhinav);
  assert.equal(abhinav?.batchName, '2022-2026');
  const notice = dbService.getDataAuditMigrationNotice();
  assert.ok(notice);
  assert.equal(notice?.crossBatchEvidence.some((ev) => ev.registerNumber === 'NIE19MC003'), true);

  // Lateral placeholder LNIE22MC026 surfaced in Match Review while staying in own 2022-2026 batch & MC branch
  const proposals = dbService.getExistingPendingMatchProposals();
  const latProposal = proposals.find((p) => p.pendingStudent.registerNumber === 'PENDING-MC-26');
  assert.ok(latProposal);
  assert.ok(latProposal?.candidates.some((c) => c.registerNumber === 'LNIE22MC026'));
  assert.equal(dbService.getStudents().find((s) => s.id === 'stu_lateral_pdf')?.batchName, '2022-2026');

  // Cross-batch exact-name Excel upload must route to 'review' (conflict) instead of silently linking
  const preview = validateAndBuildPreview(
    {
      fileName: 'mc_2022_list.xlsx',
      fileSize: 512,
      fileHash: sha256('mc_2022_list'),
      sheetNames: ['Sheet1'],
      headers: ['Admission No', 'Student Name', 'Branch', 'Batch'],
      rawRows: [
        {
          sheetName: 'Sheet1',
          excelRowNumber: 2,
          data: {
            'Admission No': '22MC099',
            'Student Name': 'ABHINAV M B',
            Branch: 'MC',
            Batch: '2023-2027',
          },
        },
      ],
      detectedMapping: {
        admissionNumber: 'Admission No',
        studentName: 'Student Name',
        branch: 'Branch',
        batch: 'Batch',
      },
      needsMapping: false,
    },
    {
      admissionNumber: 'Admission No',
      studentName: 'Student Name',
      branch: 'Branch',
      batch: 'Batch',
    }
  );
  assert.equal(preview.rows[0].status, 'review');
  assert.equal(preview.rows[0].reviewType, 'conflict');
});

test('5. Templates 1–5 produce accurate, deduplicated, non-double-counted reports across all required invariants', () => {
  const backup = {
    students: [
      // 2022-2026 (S7/S8 in AY 2025-26, and S8 cohort in T4)
      {
        id: 's_22cs1',
        registerNumber: 'NIE22CS001',
        name: 'AARON THOMAS',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 8.6,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_22cs2',
        registerNumber: 'NIE22CS002',
        name: 'DIVYA NAIR',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 6.2,
        totalBacklogs: 1,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: { 5: 1 },
      },
      {
        id: 's_22me1',
        registerNumber: 'NIE22ME001',
        name: 'KIRAN DAS',
        branchCode: 'ME',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 8.1,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      // Duplicate PENDING placeholder that should be excluded from T2, T3, T4, T5
      {
        id: 's_pending_dup',
        registerNumber: 'PENDING-CS-1',
        admissionNumber: '22CS001',
        name: 'AARON THOMAS',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      // 2023-2027 (S5/S6 in AY 2025-26)
      {
        id: 's_23ad1',
        registerNumber: 'NIE23AD001',
        name: 'NEHA VARGHESE',
        branchCode: 'AD',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 8.4,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: {},
      },
      // 2024-2028 (S3/S4 in AY 2025-26)
      {
        id: 's_24cy1',
        registerNumber: 'NIE24CY001',
        name: 'ROHAN GEORGE',
        branchCode: 'CY',
        batchName: '2024-2028',
        admissionType: 'regular',
        currentCgpa: 7.9,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: {},
      },
      // 2025-2029 (S1/S2 in AY 2025-26)
      {
        id: 's_25me1',
        registerNumber: 'NIE25ME001',
        name: 'VISHNU PRASAD',
        branchCode: 'ME',
        batchName: '2025-2029',
        admissionType: 'regular',
        currentCgpa: 8.0,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: {},
      },
    ],
    subjects: [
      { id: 'sub1', code: 'CST402', name: 'DISTRIBUTED COMPUTING', semester: 8, credits: 3, scheme: '2019', isLab: false, branchCode: 'CS' },
      { id: 'sub2', code: 'MET402', name: 'MECHATRONICS', semester: 8, credits: 3, scheme: '2019', isLab: false, branchCode: 'ME' },
      { id: 'sub3', code: 'MAT101', name: 'LINEAR ALGEBRA AND CALCULUS', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'ME' },
      { id: 'sub4', code: 'PHT110', name: 'ENGINEERING PHYSICS B', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'ME' },
      { id: 'sub5', code: 'CST301', name: 'FORMAL LANGUAGES', semester: 5, credits: 4, scheme: '2019', isLab: false, branchCode: 'CS' },
    ],
    teachers: [
      { id: 't1', name: 'Mrs. Soumya K Nair', ktuFacultyId: 'KTU-F201', departmentCode: 'CS', email: '', phone: '', isActive: true },
    ],
    allocations: [
      {
        id: 'al_with_res',
        subjectCode: 'CST402',
        subjectName: 'DISTRIBUTED COMPUTING',
        teacherId: 't1',
        branchCode: 'CS',
        semester: 8,
        batchName: '2022-2026',
        academicYear: '2025-2026',
        isMainFaculty: true,
        isQpSetter: true,
      },
      {
        id: 'al_empty',
        subjectCode: 'CST301',
        subjectName: 'FORMAL LANGUAGES',
        teacherId: 't1',
        branchCode: 'CS',
        semester: 5,
        batchName: '2024-2028',
        academicYear: '2026-2027',
        isMainFaculty: true,
        isQpSetter: false,
      },
    ],
    attempts: [
      // 2022-2026 S8 regular
      { id: 'a1', studentId: 's_22cs1', registerNumber: 'NIE22CS001', subjectCode: 'CST402', semester: 8, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'A', gradePoint: 8.5, isPass: true },
      { id: 'a2', studentId: 's_22cs2', registerNumber: 'NIE22CS002', subjectCode: 'CST402', semester: 8, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'B', gradePoint: 7.0, isPass: true },
      // Supplementary attempt in S5 for DIVYA NAIR
      { id: 'a2_s5', studentId: 's_22cs2', registerNumber: 'NIE22CS002', subjectCode: 'CST301', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2024', academicYear: '2024-2025', grade: 'F', gradePoint: 0, isPass: false },
      { id: 'a3', studentId: 's_22me1', registerNumber: 'NIE22ME001', subjectCode: 'MET402', semester: 8, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'A+', gradePoint: 9.0, isPass: true },
      // 2023-2027 S5 regular
      { id: 'a4', studentId: 's_23ad1', registerNumber: 'NIE23AD001', subjectCode: 'ADT301', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'B+', gradePoint: 8.0, isPass: true },
      // 2024-2028 S3 regular
      { id: 'a5', studentId: 's_24cy1', registerNumber: 'NIE24CY001', subjectCode: 'CYT201', semester: 3, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'A', gradePoint: 8.5, isPass: true },
      // 2025-2029 S1 regular (with an extra duplicate subject attempt row to confirm dedup)
      { id: 'a6', studentId: 's_25me1', registerNumber: 'NIE25ME001', subjectCode: 'MAT101', semester: 1, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'A', gradePoint: 8.5, isPass: true },
      { id: 'a7', studentId: 's_25me1', registerNumber: 'NIE25ME001', subjectCode: 'PHT110', semester: 1, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'B+', gradePoint: 8.0, isPass: true },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(backup), ADMIN_USER).ok, true);

  // Template 1: omits Registered === 0 row (CST301) and reports omission note
  const t1 = dbService.getFacultyPerformanceHistory('t1');
  assert.ok(t1);
  assert.equal(t1?.rows.length, 1);
  assert.equal(t1?.rows[0].courseCode, 'CST402');
  assert.equal(t1?.rows[0].registered, 2);
  assert.equal(t1?.omittedNoResultsCount, 1);
  assert.ok(t1?.omittedCourseNote.includes('CST301'));
  const t1Spec = buildTemplate1Spec(t1!);
  const row4 = t1Spec.rows.find((r) => r.rowIndex === 4);
  assert.ok(String(row4?.cells[1]?.value || '').includes('CST301'));

  // Template 2: CS before ME ordering, S5 backlog placed in s5 (not s1), PENDING-CS-1 excluded
  const t2 = dbService.getSupplementaryStatus('2022-2026');
  assert.equal(t2.rows.length, 3);
  assert.deepEqual(
    t2.rows.map((r) => r.registerNumber),
    ['NIE22CS001', 'NIE22CS002', 'NIE22ME001']
  );
  const divyaRow = t2.rows.find((r) => r.registerNumber === 'NIE22CS002');
  assert.equal(divyaRow?.s1, 0);
  assert.equal(divyaRow?.s5, 1);

  // Template 3 for AY 2025-26: combined CS row when no division data exists (no double count!) + 4 cohorts
  const t3 = dbService.getProgramSemesterWise('2025-26');
  const csBlocks = t3.programBlocks.filter((b) => b.programName.includes('Computer Science'));
  assert.equal(csBlocks.length, 1);
  assert.ok(csBlocks[0].programName.includes('Section data missing'));
  const csS8 = csBlocks[0].rows.find((r) => r.batch === '2022-26' && r.semester === 'S8');
  assert.equal(csS8?.registered, 2);
  assert.equal(csS8?.passed, 2);

  const adS5 = t3.programBlocks.find((b) => b.programName.includes('Artificial'))?.rows.find((r) => r.batch === '2023-27' && r.semester === 'S5');
  const cyS3 = t3.programBlocks.find((b) => b.programName.includes('Cyber'))?.rows.find((r) => r.batch === '2024-28' && r.semester === 'S3');
  const meS1 = t3.programBlocks.find((b) => b.programName.includes('Mechanical'))?.rows.find((r) => r.batch === '2025-29' && r.semester === 'S1');
  assert.equal(adS5?.registered, 1);
  assert.equal(cyS3?.registered, 1);
  assert.equal(meS1?.registered, 1);

  // When CS division data exists (A Batch / B Batch), split cleanly without double counting
  dbService.updateStudentDetails('s_22cs1', { division: 'A Batch' }, ADMIN_USER);
  dbService.updateStudentDetails('s_22cs2', { division: 'B Batch' }, ADMIN_USER);
  const t3Split = dbService.getProgramSemesterWise('2025-26');
  const csA = t3Split.programBlocks.find((b) => b.programName === 'Computer Science Engg A Batch');
  const csB = t3Split.programBlocks.find((b) => b.programName === 'Computer Science Engg B Batch');
  assert.equal(csA?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S8')?.registered, 1);
  assert.equal(csB?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S8')?.registered, 1);

  // Template 4: contiguous 2012-2016..2022-2026 including 2017-2021 & 2018-2022; S8 regular & zero-supply match T3
  const t4 = dbService.getGraduationStatistics();
  const batches = t4.map((b) => b.batch);
  assert.ok(batches.includes('2012-2016'));
  assert.ok(batches.includes('2017-2021'));
  assert.ok(batches.includes('2018-2022'));
  assert.ok(batches.includes('2022-2026'));
  const b2022 = t4.find((b) => b.batch === '2022-2026');
  const csStat = b2022?.branchStats.find((s) => s.programCode === 'CS');
  assert.equal(csStat?.registeredS8, 2); // Matches T3 S8 CS total
  assert.equal(csStat?.graduatedZeroSupply, 1); // Only NIE22CS001 has 0 backlogs

  // Template 5: S1 ME 2025-2029 lists ONLY its S1 courses (MAT101, PHT110), NOT all DB subjects (excludes CST402, MET402, CST301)
  const t5 = dbService.getCourseWiseFacultyWisePerformance(1, 'Mechanical Engineering', 'ME', '2025-2029', '2025-2026');
  assert.deepEqual(
    t5.courseRows.map((r) => r.courseCode),
    ['MAT101', 'PHT110']
  );
  assert.equal(t5.overall.registered, 1);
  assert.ok(t5.courseRows.every((r) => r.registered <= 1));
});

test('6. V2 audit migration restores T3/T4/T1 totals, resolves supp via regular attempts, fixes T5 toppers/SUB9/PHT swap & lateral Match Review', () => {
  const meStudents = Array.from({ length: 12 }, (_, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    return {
      id: `s_me_${num}`,
      registerNumber: `NIE22ME${num}`,
      name: `ME STUDENT ${num}`,
      branchCode: 'ME',
      batchName: '2022-2026',
      admissionType: 'regular',
      currentCgpa: 0,
      totalBacklogs: 0,
      totalCoursesRegistered: 0,
      status: 'graduated',
      backlogsBySemester: {},
    };
  });

  const csStudents = [
    {
      id: 's_cs_001',
      registerNumber: 'NIE22CS001',
      name: 'CS TOPPER ONE',
      branchCode: 'CS',
      batchName: '2022-2026',
      admissionType: 'regular',
      currentCgpa: 6.0, // stale 6.0 fallback
      totalBacklogs: 0,
      totalCoursesRegistered: 0,
      status: 'graduated',
      backlogsBySemester: {},
    },
    {
      id: 's_cs_002',
      registerNumber: 'NIE22CS002',
      name: 'CS STUDENT TWO',
      branchCode: 'CS',
      batchName: '2022-2026',
      admissionType: 'regular',
      currentCgpa: 6.0,
      totalBacklogs: 0,
      totalCoursesRegistered: 0,
      status: 'graduated',
      backlogsBySemester: {},
    },
  ];

  const v2DirtyBackup = {
    batches: [
      { id: 'b22', name: '2022-2026', admissionYear: 2022, graduationYear: 2026, regulationScheme: '2019' },
      { id: 'b23', name: '2023-2027', admissionYear: 2023, graduationYear: 2027, regulationScheme: '2019' },
    ],
    students: [
      ...meStudents,
      ...csStudents,
      // Bare register number placeholders & lateral students
      {
        id: 's_lat_26',
        registerNumber: 'LNIE22MC026',
        name: 'LNIE22MC026',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral_entry',
        currentCgpa: 9.8, // must NOT appear in MC S1 toppers
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_lat_28',
        registerNumber: 'LNIE22MC028',
        name: 'LNIE22MC028',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral_entry',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_mc_reg_1',
        registerNumber: 'NIE22MC005',
        name: 'MC REGULAR TOPPER',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_pend_alex',
        registerNumber: 'PENDING-Nir/22/015/CSE',
        admissionNumber: 'Nir/22/015/CSE',
        name: 'ALEX T S',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 's_pend_abhinav',
        registerNumber: 'PENDING-22LMCTR 001',
        admissionNumber: '22LMCTR 001',
        name: 'ABHINAV B MENON',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral_entry',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 's_ce_outsider',
        registerNumber: 'NIE22CE001',
        name: 'CE OUTSIDER',
        branchCode: 'CE',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 9.9,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_cross_batch',
        registerNumber: 'NIE19MC003',
        name: 'ABHINAV M B',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
    ],
    // Subjects ALL corrupted to semester: 1 (root cause that broke T3/T4/T1 & dumped 164 backlogs into S1)
    subjects: [
      { id: 'sub_met205', code: 'MET205', name: 'METALLURGY & MATERIAL SCIENCE', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'CS' },
      { id: 'sub_cst401', code: 'CST401', name: 'ARTIFICIAL INTELLIGENCE', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_cst402', code: 'CST402', name: 'DISTRIBUTED COMPUTING', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_pht100', code: 'PHT100', name: 'ENGINEERING PHYSICS A', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_cyt100', code: 'CYT100', name: 'ENGINEERING CHEMISTRY', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_sub9', code: 'SUB9', name: 'JUNK ROW FROM PDF FOOTER', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    ],
    teachers: [
      {
        id: 't_aswin',
        name: 'Mr Aswin N Varghese',
        ktuFacultyId: 'KTU-F1234',
        departmentCode: 'ME',
        email: '',
        phone: '',
        isActive: true,
      },
    ],
    allocations: [
      {
        id: 'alloc_aswin_met205',
        subjectCode: 'MET205',
        subjectName: 'METALLURGY & MATERIAL SCIENCE',
        teacherId: 't_aswin',
        branchCode: 'CS', // wrong branch
        semester: 1, // wrong sem
        batchName: '2022-2026',
        academicYear: '2022-2023', // wrong AY (must be 2023-2024 for 2022-2026 S3!)
        isMainFaculty: true,
        isQpSetter: true,
      },
    ],
    attempts: [
      // 12 ME 2022-2026 students take MET205 (S3 regular) -> gradePoints corrupted as 6
      ...meStudents.map((s, idx) => ({
        id: `att_met205_${idx}`,
        studentId: s.id,
        registerNumber: s.registerNumber,
        subjectCode: 'MET205',
        semester: 3,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Dec 2023',
        academicYear: '2023-2024',
        grade: 'A+',
        gradePoint: 6, // corrupt hardcoded 6
        isPass: true,
      })),
      // ME 2022-2026 S8 + S7 + S2 CYT100
      {
        id: 'att_me_s8',
        studentId: 's_me_001',
        registerNumber: 'NIE22ME001',
        subjectCode: 'MET402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'O',
        gradePoint: 6,
        isPass: true,
      },
      // CS 2022-2026 S7 & S8
      {
        id: 'att_cs1_s7',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'CST401',
        semester: 7,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Nov 2025',
        academicYear: '2025-2026',
        grade: 'O',
        gradePoint: 6,
        isPass: true,
      },
      {
        id: 'att_cs1_s8',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'CST402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'A+',
        gradePoint: 6,
        isPass: true,
      },
      {
        id: 'att_cs2_s8',
        studentId: 's_cs_002',
        registerNumber: 'NIE22CS002',
        subjectCode: 'CST402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'B',
        gradePoint: 6,
        isPass: true,
      },
      // S1 PHT100 regular + S2 CYT100 regular + CYT100 supplementary stuck at semester 1!
      {
        id: 'att_cs1_s1_pht',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jan 2023',
        academicYear: '2022-2023',
        grade: 'A',
        gradePoint: 8.5,
        isPass: true,
      },
      {
        id: 'att_cs1_s2_cyt_reg',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'CYT100',
        semester: 2,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jun 2023',
        academicYear: '2022-2023',
        grade: 'P',
        gradePoint: 5,
        isPass: true,
      },
      {
        id: 'att_cs2_s2_cyt_reg',
        studentId: 's_cs_002',
        registerNumber: 'NIE22CS002',
        subjectCode: 'CYT100',
        semester: 2,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jun 2023',
        academicYear: '2022-2023',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      {
        id: 'att_cs2_cyt_supp',
        studentId: 's_cs_002',
        registerNumber: 'NIE22CS002',
        subjectCode: 'CYT100',
        semester: 1, // corrupt S1 on supplementary!
        attemptNumber: 2,
        attemptType: 'supplementary',
        examMonthYear: 'Dec 2023',
        academicYear: '2023-2024',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      // MC regular S1 vs Lateral S1 + Cross-batch NIE19MC003 S1
      {
        id: 'att_mc_reg_s1',
        studentId: 's_mc_reg_1',
        registerNumber: 'NIE22MC005',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jan 2023',
        academicYear: '2022-2023',
        grade: 'A+',
        gradePoint: 6,
        isPass: true,
      },
      {
        id: 'att_mc_lat_s1',
        studentId: 's_lat_26',
        registerNumber: 'LNIE22MC026',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jan 2023',
        academicYear: '2022-2023',
        grade: 'O',
        gradePoint: 10,
        isPass: true,
      },
      {
        id: 'att_ce_s8',
        studentId: 's_ce_outsider',
        registerNumber: 'NIE22CE001',
        subjectCode: 'CET402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'O',
        gradePoint: 10,
        isPass: true,
      },
      {
        id: 'att_cross_s1',
        studentId: 's_cross_batch',
        registerNumber: 'NIE19MC003',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Dec 2019',
        academicYear: '2019-2020',
        grade: 'B',
        gradePoint: 6.5,
        isPass: true,
      },
      // Junk SUB9 attempt
      {
        id: 'att_junk_sub9',
        studentId: 's_me_001',
        registerNumber: 'NIE22ME001',
        subjectCode: 'SUB9',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'P',
        gradePoint: 5,
        isPass: true,
      },
    ],
  };

  const res = dbService.restoreFromBackupJson(JSON.stringify(v2DirtyBackup), ADMIN_USER);
  assert.equal(res.ok, true);

  // 1. Pre-migration backup + notice before/after stats
  const notice = dbService.getDataAuditMigrationNotice();
  assert.ok(notice);
  assert.ok(notice?.beforeStats && notice?.afterStats);
  assert.ok(notice!.removedJunkCourses.includes('SUB9'));
  assert.equal(dbService.getSubjects().some((s) => s.code === 'SUB9'), false);
  assert.equal(dbService.getAttempts().some((a) => a.subjectCode === 'SUB9'), false);

  // 2. Supplementary CYT100 resolved to S2 (not S1!), moving Template 2 backlog to S2
  const cytSubj = dbService.getSubjects().find((s) => s.code === 'CYT100');
  const phtSubj = dbService.getSubjects().find((s) => s.code === 'PHT100');
  assert.equal(cytSubj?.semester, 2);
  assert.equal(phtSubj?.semester, 1);
  assert.equal(dbService.getAttempts().find((a) => a.id === 'att_cs2_cyt_supp')?.semester, 2);
  const t2 = dbService.getSupplementaryStatus('2022-2026');
  const cs2Row = t2.rows.find((r) => r.registerNumber === 'NIE22CS002');
  assert.equal(cs2Row?.s1, 0);
  assert.equal(cs2Row?.s2, 1);

  // 3. Template 3 & Template 4 restored S7/S8 totals and match identically
  const t3 = dbService.getProgramSemesterWise('2025-26');
  const csBlock = t3.programBlocks.find((b) => b.programName.includes('Computer Science'));
  assert.equal(csBlock?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S7')?.registered, 1);
  assert.equal(csBlock?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S8')?.registered, 2);
  const t4 = dbService.getGraduationStatistics();
  const b22 = t4.find((b) => b.batch === '2022-2026');
  assert.equal(b22?.branchStats.find((b) => b.programCode === 'CS')?.registeredS8, 2);
  assert.equal(b22?.branchStats.find((b) => b.programCode === 'ME')?.registeredS8, 1);

  // 4. Template 1 for Mr Aswin N Varghese restores MET205 (12 registered, 2023-24)
  const t1 = dbService.getFacultyPerformanceHistory('t_aswin');
  assert.ok(t1);
  assert.equal(t1?.rows.length, 1);
  assert.equal(t1?.rows[0].courseCode, 'MET205');
  assert.equal(t1?.rows[0].registered, 12);
  assert.equal(t1?.rows[0].ay, '2023-2024');

  // 5. Template 5: strict SGPA (O=10, A+=9, B=6.5, no 6.00 fallback), excludes SUB9 & CE outsider, excludes lateral LNIE22MC026 from S1 toppers
  const t5CsS8 = dbService.getCourseWiseFacultyWisePerformance(8, 'Computer Science & Engineering', 'CS', '2022-2026', '2025-2026');
  assert.equal(t5CsS8.toppers[0].name, 'CS TOPPER ONE');
  assert.equal(t5CsS8.toppers[0].sgpa, 9); // A+ = 9.0, NOT 6!

  const t5McS1 = dbService.getCourseWiseFacultyWisePerformance(1, 'Mechatronics Engineering', 'MC', '2022-2026', '2022-2023');
  assert.equal(t5McS1.toppers[0].name, 'MC REGULAR TOPPER'); // LNIE22MC026 excluded from S1 toppers!
  assert.equal(t5McS1.toppers.some((t) => t.name.includes('LNIE22MC026')), false);
  assert.equal(t5McS1.coursesWithoutAllocation.includes('PHT100'), true);

  // 6. Bare reg-no placeholders & non-standard PENDING-* records surfaced cleanly in Match Review
  const proposals = dbService.getExistingPendingMatchProposals();
  const alexProp = proposals.find((p) => p.pendingStudent.registerNumber === 'PENDING-Nir/22/015/CSE');
  const abhinavProp = proposals.find((p) => p.pendingStudent.registerNumber === 'PENDING-22LMCTR 001');
  assert.ok(alexProp);
  assert.ok(abhinavProp);
  assert.equal(abhinavProp?.candidates.some((c) => c.registerNumber === 'LNIE22MC026'), true);
  assert.equal(abhinavProp?.candidates.some((c) => c.registerNumber === 'LNIE22MC028'), true);

  // 7. NIE19MC003 untouched & listed in audit evidence
  assert.equal(dbService.getStudents().find((s) => s.registerNumber === 'NIE19MC003')?.batchName, '2022-2026');
  assert.equal(dbService.inspectCrossBatchMismatchEvidence().some((e) => e.registerNumber === 'NIE19MC003'), true);
});

test('7. Acceptance targets for Templates 3, 4, 1, and 2 pass with all subjects S1/UNASSIGNED, all regular AY 2022-2023, and supp S1', () => {
  const makeCohort = (
    idPrefix: string,
    regPrefix: string,
    branchCode: string,
    batchName: string,
    count: number
  ) =>
    Array.from({ length: count }, (_, i) => {
      const num = String(i + 1).padStart(3, '0');
      return {
        id: `${idPrefix}_${num}`,
        registerNumber: `${regPrefix}${num}`,
        name: `${branchCode} STUDENT ${num}`,
        branchCode,
        batchName,
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      };
    });

  const ce22 = makeCohort('ce22', 'NIE22CE', 'CE', '2022-2026', 6);
  const cs22 = makeCohort('cs22', 'NIE22CS', 'CS', '2022-2026', 50);
  const mc22 = makeCohort('mc22', 'NIE22MC', 'MC', '2022-2026', 14);
  const me22 = makeCohort('me22', 'NIE22ME', 'ME', '2022-2026', 12); // 12 take MET205 S3; 11 sit S7/S8
  const me21 = makeCohort('me21', 'NIE21ME', 'ME', '2021-2025', 1);

  const pendingExcluded = {
    id: 'pend_cs_999',
    registerNumber: 'PENDING-CS-999',
    admissionNumber: '22CS999',
    name: 'EXCLUDED PENDING STUDENT',
    branchCode: 'CS',
    batchName: '2022-2026',
    admissionType: 'regular',
    currentCgpa: 0,
    totalBacklogs: 0,
    totalCoursesRegistered: 0,
    status: 'active',
    backlogsBySemester: {},
  };

  // All subjects intentionally stored at semester: 1, branchCode: 'UNASSIGNED'
  const subjects = [
    { id: 's_cet401', code: 'CET401', name: 'STRUCTURAL DESIGN', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_cet402', code: 'CET402', name: 'QUANTITY SURVEYING', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_cst401', code: 'CST401', name: 'ARTIFICIAL INTELLIGENCE', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_cst402', code: 'CST402', name: 'DISTRIBUTED COMPUTING', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_mct401', code: 'MCT401', name: 'INDUSTRIAL AUTOMATION', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_mct402', code: 'MCT402', name: 'ROBOTICS', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_met401', code: 'MET401', name: 'DESIGN OF MACHINE ELEMENTS', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_met402', code: 'MET402', name: 'MECHATRONICS', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_met205', code: 'MET205', name: 'METALLURGY & MATERIAL SCIENCE', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_mel204', code: 'MEL204', name: 'MACHINE TOOLS LAB', semester: 1, credits: 2, scheme: '2019', isLab: true, branchCode: 'UNASSIGNED' },
    { id: 's_met301', code: 'MET301', name: 'MECHANICS OF MACHINERY', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    { id: 's_cyt100', code: 'CYT100', name: 'ENGINEERING CHEMISTRY', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
  ];

  const attempts: Array<Record<string, unknown>> = [];
  const pushReg = (
    stu: { id: string; registerNumber: string },
    subjectCode: string,
    semester: number,
    pass: boolean,
    idxKey: string
  ) => {
    attempts.push({
      id: `att_${idxKey}`,
      studentId: stu.id,
      registerNumber: stu.registerNumber,
      subjectCode,
      semester,
      attemptNumber: 1,
      attemptType: 'regular',
      examMonthYear: 'Dec 2022',
      academicYear: '2022-2023', // EVERY regular attempt stored with stale 2022-2023!
      grade: pass ? 'B+' : 'F',
      gradePoint: pass ? 8 : 0,
      isPass: pass,
    });
  };

  // CE 2022-2026: S7 reg 6 / pass 6; S8 reg 5 / pass 5
  ce22.forEach((s, i) => pushReg(s, 'CET401', 7, true, `ce_s7_${i}`));
  ce22.slice(0, 5).forEach((s, i) => pushReg(s, 'CET402', 8, true, `ce_s8_${i}`));

  // CS 2022-2026: S7 reg 50 / pass 44 (6 fail); S8 reg 50 / pass 41 (9 fail)
  cs22.forEach((s, i) => pushReg(s, 'CST401', 7, i < 44, `cs_s7_${i}`));
  cs22.forEach((s, i) => pushReg(s, 'CST402', 8, i < 41, `cs_s8_${i}`));
  // Excluded PENDING student with regular S7/S8 attempts must NOT inflate counts above 50
  pushReg(pendingExcluded, 'CST401', 7, true, 'pend_s7');
  pushReg(pendingExcluded, 'CST402', 8, true, 'pend_s8');

  // MC 2022-2026: S7 reg 14 / pass 14; S8 reg 14 / pass 13 (1 fail)
  mc22.forEach((s, i) => pushReg(s, 'MCT401', 7, true, `mc_s7_${i}`));
  mc22.forEach((s, i) => pushReg(s, 'MCT402', 8, i < 13, `mc_s8_${i}`));

  // ME 2022-2026: S7 reg 11 / pass 10 (1 fail); S8 reg 11 / pass 10 (1 fail)
  me22.slice(0, 11).forEach((s, i) => pushReg(s, 'MET401', 7, i < 10, `me_s7_${i}`));
  me22.slice(0, 11).forEach((s, i) => pushReg(s, 'MET402', 8, i < 10, `me_s8_${i}`));

  // ME 2021-2025: S8 reg 1
  pushReg(me21[0], 'MET402', 8, true, 'me21_s8');

  // Mr Aswin N Varghese (KTU-F9057): MET205 (12 reg, 7 pass, 5 fail = 58.33%) + MEL204 (1 reg) + MET301 (0 reg omitted)
  me22.forEach((s, i) => pushReg(s, 'MET205', 3, i < 7, `aswin_met205_${i}`));
  pushReg(me22[0], 'MEL204', 4, true, 'aswin_mel204_0');

  // CS S2 CYT100 regular + supplementary attempt stored wrongly as semester: 1
  pushReg(cs22[0], 'CYT100', 2, false, 'cs0_cyt100_s2_reg');
  attempts.push({
    id: 'att_cs0_cyt100_supp',
    studentId: cs22[0].id,
    registerNumber: cs22[0].registerNumber,
    subjectCode: 'CYT100',
    semester: 1, // stored wrongly as 1!
    attemptNumber: 2,
    attemptType: 'supplementary',
    examMonthYear: 'Dec 2023',
    academicYear: '2022-2023',
    grade: 'F',
    gradePoint: 0,
    isPass: false,
  });

  // One of the 5 MET205 S3 failures clears via supplementary sitting; 4 remain active S3 backlogs
  attempts.push({
    id: 'att_me7_met205_supp_pass',
    studentId: me22[7].id,
    registerNumber: me22[7].registerNumber,
    subjectCode: 'MET205',
    semester: 1,
    attemptNumber: 2,
    attemptType: 'supplementary',
    examMonthYear: 'May 2024',
    academicYear: '2023-2024',
    grade: 'C',
    gradePoint: 6,
    isPass: true,
  });
  // Another CS S7 failure clears CST401 in supp; another CS student fails S8 only
  attempts.push({
    id: 'att_cs44_cst401_supp_pass',
    studentId: cs22[44].id,
    registerNumber: cs22[44].registerNumber,
    subjectCode: 'CST401',
    semester: 1,
    attemptNumber: 2,
    attemptType: 'supplementary',
    examMonthYear: 'May 2026',
    academicYear: '2025-2026',
    grade: 'P',
    gradePoint: 5,
    isPass: true,
  });

  const userBackupShape = {
    batches: [
      { id: 'b21', name: '2021-2025', admissionYear: 2021, graduationYear: 2025, regulationScheme: '2019' },
      { id: 'b22', name: '2022-2026', admissionYear: 2022, graduationYear: 2026, regulationScheme: '2019' },
    ],
    students: [...ce22, ...cs22, ...mc22, ...me22, ...me21, pendingExcluded],
    subjects,
    teachers: [
      {
        id: 't_aswin_9057',
        name: 'Mr Aswin N Varghese',
        ktuFacultyId: 'KTU-F9057',
        departmentCode: 'ME',
        contactNumber: '',
        email: '',
      },
    ],
    allocations: [
      {
        id: 'al_aswin_met205',
        subjectCode: 'MET205',
        subjectName: 'METALLURGY & MATERIAL SCIENCE',
        teacherId: 't_aswin_9057',
        branchCode: 'ME',
        semester: 1, // wrong alloc semester! Must still match by courseCode+batch+branch!
        batchName: '2022-2026',
        academicYear: '2022-2023', // wrong alloc AY! Must derive 2023-2024 from batch+sem!
        isMainFaculty: true,
        isQpSetter: true,
      },
      {
        id: 'al_aswin_mel204',
        subjectCode: 'MEL204',
        subjectName: 'MACHINE TOOLS LAB',
        teacherId: 't_aswin_9057',
        branchCode: 'ME',
        semester: 1, // wrong alloc semester!
        batchName: '2022-2026',
        academicYear: '2022-2023',
        isMainFaculty: true,
        isQpSetter: false,
      },
      {
        id: 'al_aswin_met301_empty',
        subjectCode: 'MET301',
        subjectName: 'MECHANICS OF MACHINERY',
        teacherId: 't_aswin_9057',
        branchCode: 'ME',
        semester: 5,
        batchName: '2022-2026',
        academicYear: '2024-2025',
        isMainFaculty: true,
        isQpSetter: false,
      },
    ],
    attempts,
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(userBackupShape), ADMIN_USER).ok, true);

  // Template 3: AY 2025-26 -> exact 2022-26 S7 & S8 targets
  const t3 = dbService.getProgramSemesterWise('2025-26');
  assert.ok(t3.totalCollegeReg > 0, 'Template 3 totalCollegeReg must not be 0');
  const getT3Row = (progSubstr: string, batch: string, sem: string) => {
    const blk = t3.programBlocks.find((b) => b.programName.includes(progSubstr));
    return blk?.rows.find((r) => r.batch === batch && r.semester === sem);
  };
  assert.deepEqual(
    { reg: getT3Row('Civil', '2022-26', 'S7')?.registered, pass: getT3Row('Civil', '2022-26', 'S7')?.passed },
    { reg: 6, pass: 6 }
  );
  assert.deepEqual(
    { reg: getT3Row('Civil', '2022-26', 'S8')?.registered, pass: getT3Row('Civil', '2022-26', 'S8')?.passed },
    { reg: 5, pass: 5 }
  );
  assert.deepEqual(
    { reg: getT3Row('Computer Science', '2022-26', 'S7')?.registered, pass: getT3Row('Computer Science', '2022-26', 'S7')?.passed },
    { reg: 50, pass: 44 }
  );
  assert.deepEqual(
    { reg: getT3Row('Computer Science', '2022-26', 'S8')?.registered, pass: getT3Row('Computer Science', '2022-26', 'S8')?.passed },
    { reg: 50, pass: 41 }
  );
  assert.deepEqual(
    { reg: getT3Row('Mechatronics', '2022-26', 'S7')?.registered, pass: getT3Row('Mechatronics', '2022-26', 'S7')?.passed },
    { reg: 14, pass: 14 }
  );
  assert.deepEqual(
    { reg: getT3Row('Mechatronics', '2022-26', 'S8')?.registered, pass: getT3Row('Mechatronics', '2022-26', 'S8')?.passed },
    { reg: 14, pass: 13 }
  );
  assert.deepEqual(
    { reg: getT3Row('Mechanical', '2022-26', 'S7')?.registered, pass: getT3Row('Mechanical', '2022-26', 'S7')?.passed },
    { reg: 11, pass: 10 }
  );
  assert.deepEqual(
    { reg: getT3Row('Mechanical', '2022-26', 'S8')?.registered, pass: getT3Row('Mechanical', '2022-26', 'S8')?.passed },
    { reg: 11, pass: 10 }
  );
  const sumRowsReg = t3.programBlocks.reduce(
    (s, b) => s + b.rows.reduce((sr, r) => sr + r.registered, 0),
    0
  );
  assert.equal(t3.totalCollegeReg, sumRowsReg);
  assert.equal(t3.totalCollegeReg, 161);
  assert.equal(t3.totalCollegePass, 143);

  // Template 4: 2022-2026 exact S8 targets matching T3 S8, plus 2021-2025 ME = 1
  const t4 = dbService.getGraduationStatistics();
  const b22 = t4.find((b) => b.batch === '2022-2026');
  assert.ok(b22);
  assert.equal(b22!.batchTotal.registeredS8, 80);
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'CE')?.registeredS8, 5);
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'CS')?.registeredS8, 50);
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'MC')?.registeredS8, 14);
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'ME')?.registeredS8, 11);
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'AD')?.registeredS8, 0);
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'CY')?.registeredS8, 0);
  // Zero-supply count reflects cleared CST401 supplementary and still-active backlogs
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'CE')?.graduatedZeroSupply, 5);
  assert.equal(b22!.branchStats.find((s) => s.programCode === 'MC')?.graduatedZeroSupply, 13);
  const b21 = t4.find((b) => b.batch === '2021-2025');
  assert.equal(b21?.branchStats.find((s) => s.programCode === 'ME')?.registeredS8, 1);
  assert.equal(b21?.batchTotal.registeredS8, 1);

  // Template 1: Mr Aswin N Varghese (KTU-F9057)
  const t1 = dbService.getFacultyPerformanceHistory('t_aswin_9057');
  assert.ok(t1);
  assert.equal(t1!.rows.length, 2);
  const met205Row = t1!.rows.find((r) => r.courseCode === 'MET205');
  const mel204Row = t1!.rows.find((r) => r.courseCode === 'MEL204');
  assert.ok(met205Row);
  assert.equal(met205Row!.batch, '2022-2026');
  assert.equal(met205Row!.ay, '2023-2024');
  assert.equal(met205Row!.registered, 12);
  assert.equal(met205Row!.appeared, 12);
  assert.equal(met205Row!.pass, 7);
  assert.equal(met205Row!.fail, 5);
  assert.equal(met205Row!.passWrtRegistered, 58.33);
  assert.ok(mel204Row);
  assert.equal(mel204Row!.registered, 1);
  assert.equal(t1!.omittedNoResultsCount, 1);
  assert.ok(t1!.omittedCourses.some((c) => c.includes('MET301')));

  // Template 2: 2022-2026 places CYT100 backlog into S2 (not S1) and MET205 into S3
  const t2 = dbService.getSupplementaryStatus('2022-2026');
  assert.ok(t2.rows.length > 0);
  const cs1 = t2.rows.find((r) => r.registerNumber === 'NIE22CS001');
  assert.equal(cs1?.s1, 0);
  assert.equal(cs1?.s2, 1);
  const me8 = t2.rows.find((r) => r.registerNumber === 'NIE22ME008'); // cleared MET205 in supp
  const me9 = t2.rows.find((r) => r.registerNumber === 'NIE22ME009'); // failed MET205, no pass
  assert.equal(me8?.s3, 0);
  assert.equal(me9?.s3, 1);
  assert.equal(me9?.s1, 0);
});

test('8. Supplementary resolution a->b->c->d chain, swappable 1x0 guard, Template 2 Unknown note & subject name fill', () => {
  const backup = {
    version: 3,
    batches: [{ id: 'b22', name: '2022-2026', startYear: 2022, endYear: 2026, active: true }],
    subjects: [
      { id: 'sub_cel203', code: 'CEL203', name: 'CEL203', branchCode: 'CE', semester: 1 },
      { id: 'sub_met205', code: 'MET205', name: 'MET205', branchCode: 'ME', semester: 1 },
      { id: 'sub_est130', code: 'EST130', name: 'BASICS OF ELECTRICAL AND ELECTRONICS ENGINEERING', branchCode: 'UNASSIGNED', semester: 'Unknown' },
      { id: 'sub_esl130', code: 'ESL130', name: 'ELECTRICAL & ELECTRONICS WORKSHOP', branchCode: 'UNASSIGNED', semester: 'Unknown' },
      { id: 'sub_cel331', code: 'CEL331', name: 'STRUCTURAL ANALYSIS LAB', branchCode: 'CE', semester: 1 },
      { id: 'sub_mel332', code: 'MEL332', name: 'COMPUTER AIDED DESIGN & ANALYSIS LAB', branchCode: 'ME', semester: 1 },
      { id: 'sub_ceq413', code: 'CEQ413', name: 'SEMINAR', branchCode: 'CE', semester: 1 },
    ],
    teachers: [{ id: 't1', ktuFacultyId: 'KTU-F1', name: 'Prof Civil', departmentCode: 'CE', active: true }],
    allocations: [
      // Course Book knows CET206 = S4
      { id: 'al_cet206', teacherId: 't1', subjectCode: 'CET206', batchName: '2022-2026', branchCode: 'CE', semester: 4, academicYear: '2023-2024', isQpSetter: false },
    ],
    students: [
      { id: 's_ce1', registerNumber: 'NIE22CE001', admissionNumber: 'A1', name: 'CE STUDENT 1', branchCode: 'CE', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      { id: 's_ce2', registerNumber: 'NIE22CE002', admissionNumber: 'A2', name: 'CE STUDENT 2', branchCode: 'CE', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      { id: 's_me1', registerNumber: 'NIE22ME001', admissionNumber: 'A3', name: 'ME STUDENT 1', branchCode: 'ME', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
    ],
    attempts: [
      // Rule a: own regular attempt for CST301 = S5 on s_ce1 (stored supp as 1)
      { id: 'a_own_reg', studentId: 's_ce1', registerNumber: 'NIE22CE001', subjectCode: 'CST301', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Nov 2024', academicYear: '2024-2025', grade: 'F', gradePoint: 0, isPass: false },
      { id: 'a_own_supp', studentId: 's_ce1', registerNumber: 'NIE22CE001', subjectCode: 'CST301', semester: 1, attemptNumber: 2, attemptType: 'supplementary', examMonthYear: 'May 2025', academicYear: '2024-2025', grade: 'F', gradePoint: 0, isPass: false },
      // Rule b: batch mode for EST130 = S2 (from s_ce2's regular S2)
      { id: 'a_est130_peer', studentId: 's_ce2', registerNumber: 'NIE22CE002', subjectCode: 'EST130', semester: 2, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Jul 2023', academicYear: '2022-2023', grade: 'B', gradePoint: 7, isPass: true },
      { id: 'a_est130_supp', studentId: 's_ce1', registerNumber: 'NIE22CE001', subjectCode: 'EST130', semester: 1, attemptNumber: 1, attemptType: 'supplementary', examMonthYear: 'Dec 2023', academicYear: '2023-2024', grade: 'F', gradePoint: 0, isPass: false },
      // Swappable 1x0 with NO regular attempts anywhere -> MUST stay Unknown (ESL130)
      { id: 'a_esl130_unk', studentId: 's_ce1', registerNumber: 'NIE22CE001', subjectCode: 'ESL130', semester: 1, attemptNumber: 1, attemptType: 'supplementary', examMonthYear: 'Dec 2023', academicYear: '2023-2024', grade: 'F', gradePoint: 0, isPass: false },
      // Rule c: Course Book knows CET206 = S4
      { id: 'a_cet206_book', studentId: 's_ce1', registerNumber: 'NIE22CE001', subjectCode: 'CET206', semester: 1, attemptNumber: 1, attemptType: 'supplementary', examMonthYear: 'Nov 2024', academicYear: '2024-2025', grade: 'F', gradePoint: 0, isPass: false },
      // Rule d: KTU 2019 pattern: CEL331 = S5, MEL332 = S6, CEQ413 = S7
      { id: 'a_cel331_code', studentId: 's_ce1', registerNumber: 'NIE22CE001', subjectCode: 'CEL331', semester: 1, attemptNumber: 1, attemptType: 'supplementary', examMonthYear: 'May 2025', academicYear: '2024-2025', grade: 'F', gradePoint: 0, isPass: false },
      { id: 'a_mel332_code', studentId: 's_me1', registerNumber: 'NIE22ME001', subjectCode: 'MEL332', semester: 1, attemptNumber: 1, attemptType: 'supplementary', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'F', gradePoint: 0, isPass: false },
      { id: 'a_ceq413_code', studentId: 's_ce1', registerNumber: 'NIE22CE001', subjectCode: 'CEQ413', semester: 1, attemptNumber: 1, attemptType: 'supplementary', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'F', gradePoint: 0, isPass: false },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(backup), ADMIN_USER).ok, true);

  const byId = new Map(dbService.getAttempts().map((a) => [a.id, a]));
  assert.equal(byId.get('a_own_supp')?.semester, 5);
  assert.equal(byId.get('a_own_supp')?.semesterSource, 'regular_attempt');

  assert.equal(byId.get('a_est130_supp')?.semester, 2);
  assert.equal(byId.get('a_est130_supp')?.semesterSource, 'batch_mode');

  assert.equal(byId.get('a_esl130_unk')?.semester, 'Unknown');
  assert.equal(byId.get('a_esl130_unk')?.semesterSource, 'unknown');

  assert.equal(byId.get('a_cet206_book')?.semester, 4);
  assert.equal(byId.get('a_cet206_book')?.semesterSource, 'course_book');

  assert.equal(byId.get('a_cel331_code')?.semester, 5);
  assert.equal(byId.get('a_cel331_code')?.semesterSource, 'ktu_code_pattern');
  assert.equal(byId.get('a_mel332_code')?.semester, 6);
  assert.equal(byId.get('a_mel332_code')?.semesterSource, 'ktu_code_pattern');
  assert.equal(byId.get('a_ceq413_code')?.semester, 7);
  assert.equal(byId.get('a_ceq413_code')?.semesterSource, 'ktu_code_pattern');

  // Subject names auto-filled & shared subjects expanded onto individual branches (no COMMON)
  assert.equal(dbService.getSubjects().some((s) => s.branchCode === 'COMMON'), false);
  const subs = new Map(dbService.getSubjects().map((s) => [`${s.code}|${s.branchCode}`, s]));
  assert.equal(subs.get('CEL203|CE')?.name, 'SURVEYING LAB');
  assert.equal(subs.get('MET205|ME')?.name, 'METALLURGY & MATERIAL SCIENCE');
  assert.equal(subs.get('EST130|CE')?.semester, 2);
  assert.equal(subs.get('EST130|CS')?.branchCode, 'CS');
  assert.equal(subs.get('ESL130|CE')?.branchCode, 'CE');

  // Summary breakdown
  const summary = dbService.getSupplementaryResolutionSummary();
  assert.equal(summary.bySource.regular_attempt, 1);
  assert.equal(summary.bySource.batch_mode, 1);
  assert.equal(summary.bySource.course_book, 1);
  assert.equal(summary.bySource.ktu_code_pattern, 3);
  assert.equal(summary.unknownCount, 1);
  assert.equal(summary.ruleDItems.length, 3);

  // Template 2 counts Unknown ONLY in totalSupply, NOT in S1..S8, and prints note under table
  const t2 = dbService.getSupplementaryStatus('2022-2026', 'CE');
  assert.equal(t2.diagnostics.unknownSemBacklogs, 1);
  const ce1Row = t2.rows.find((r) => r.registerNumber === 'NIE22CE001');
  assert.ok(ce1Row);
  assert.equal(ce1Row!.s1, 0);
  assert.equal(ce1Row!.s2, 1);
  assert.equal(ce1Row!.s4, 1);
  assert.equal(ce1Row!.s5, 2);
  assert.equal(ce1Row!.s7, 1);
  // totalSupply = 1(S2) + 1(S4) + 2(S5) + 1(S7) + 1(Unknown ESL130) = 6
  assert.equal(ce1Row!.totalSupply, 6);

  const t2Spec = buildTemplate2Spec({ ...t2, unknownSemBacklogs: t2.diagnostics.unknownSemBacklogs });
  const hasNote = t2Spec.rows.some((r) =>
    Object.values(r.cells).some((c) =>
      String(c.value || '').includes('Note: 1 supplementary papers with unresolved semester')
    )
  );
  assert.equal(hasNote, true);
});

test('9. Duplicate student pairing: strictly 1 PENDING-* + 1 unlinked PDF, sequence match wins over name, Excel name & admNo win', () => {
  const backup = {
    version: 3,
    batches: [{ id: 'b22', name: '2022-2026', startYear: 2022, endYear: 2026, active: true }],
    subjects: [{ id: 's1', code: 'CST301', name: 'FLAT', branchCode: 'CS', semester: 5 }],
    teachers: [],
    allocations: [],
    students: [
      // Linked already (has admissionNumber) -> NEVER paired
      { id: 'pdf_linked', registerNumber: 'NIE22MC010', admissionNumber: '22MCTR010', name: 'ARJUN ASHOK', branchCode: 'MC', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      // Two PDF-only students with similar/identical names -> NEVER paired with each other
      { id: 'pdf_a', registerNumber: 'NIE22ME001', admissionNumber: '', name: 'ARUN KUMAR', branchCode: 'ME', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      { id: 'pdf_b', registerNumber: 'NIE22ME002', admissionNumber: '', name: 'ARUN KUMAR', branchCode: 'ME', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      // Sequence priority: PENDING 22MCTR011 (ANANDHU S) must prefer NIE22MC011 over fuzzy same-name NIE22MC099
      { id: 'pend_seq', registerNumber: 'PENDING-MC-22MCTR011', admissionNumber: '22MCTR011', name: 'ANANDHU S', branchCode: 'MC', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      { id: 'pdf_seq', registerNumber: 'NIE22MC011', admissionNumber: '', name: 'ANANDHU', branchCode: 'MC', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      { id: 'pdf_name_only', registerNumber: 'NIE22MC099', admissionNumber: '', name: 'ANANDHU S', branchCode: 'MC', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
    ],
    attempts: [
      { id: 'att_seq', studentId: 'pdf_seq', registerNumber: 'NIE22MC011', subjectCode: 'CST301', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Nov 2024', academicYear: '2024-2025', grade: 'B', gradePoint: 7, isPass: true },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(backup), ADMIN_USER).ok, true);

  const preview = dbService.getCleanupPreview();
  const groups = preview.duplicateStudentGroups;

  // Linked student NEVER included; two PDF students NEVER paired together
  assert.equal(groups.some((g) => g.students.some((s) => s.id === 'pdf_linked')), false);
  assert.equal(groups.some((g) => g.students.every((s) => !s.registerNumber.startsWith('PENDING-'))), false);

  // Every group is strictly 1 PENDING-* + 1 unlinked PDF
  assert.equal(groups.length, 1);
  const g = groups[0];
  assert.equal(g.students.length, 2);
  assert.equal(g.students.some((s) => s.id === 'pend_seq'), true);
  assert.equal(g.students.some((s) => s.id === 'pdf_seq'), true);
  assert.equal(g.keeperId, 'pdf_seq');
  assert.equal(g.nameAfterMerge, 'ANANDHU S');
  assert.equal(g.admNoAfterMerge, '22MCTR011');

  // Execute merge: PDF keeper retains NIE22MC011 & results, Excel name & admNo win
  const mergeRes = dbService.mergeDuplicateStudents('pdf_seq', ['pend_seq'], ADMIN_USER);
  assert.equal(mergeRes.ok, true);
  const kept = dbService.getStudents().find((s) => s.id === 'pdf_seq');
  assert.ok(kept);
  assert.equal(kept!.registerNumber, 'NIE22MC011');
  assert.equal(kept!.name, 'ANANDHU S');
  assert.equal(kept!.admissionNumber, '22MCTR011');
  assert.equal(dbService.getStudents().some((s) => s.id === 'pend_seq'), false);
  assert.equal(dbService.getAttempts().some((a) => a.studentId === 'pdf_seq'), true);
});

test('10. Cross-batch supplementary-only records excluded from stored batch T2/T3/T4 until resolved', () => {
  const backup = {
    version: 3,
    batches: [{ id: 'b22', name: '2022-2026', startYear: 2022, endYear: 2026, active: true }],
    subjects: [
      { id: 's_s8', code: 'MCT402', name: 'MECHATRONICS SYSTEM', branchCode: 'MC', semester: 8 },
      { id: 's_s3', code: 'MCT201', name: 'MECHANICS', branchCode: 'MC', semester: 3 },
    ],
    teachers: [],
    allocations: [],
    students: [
      // Normal 2022-2026 regular student
      { id: 's_reg22', registerNumber: 'NIE22MC001', admissionNumber: 'A1', name: 'REGULAR MC', branchCode: 'MC', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      // Cross-batch supplementary-only (stored in 2022-2026, reg NIE21MC001)
      { id: 's_cross21', registerNumber: 'NIE21MC001', admissionNumber: '', name: 'ARUN CROSS', branchCode: 'MC', batchName: '2022-2026', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
    ],
    attempts: [
      { id: 'att_reg22', studentId: 's_reg22', registerNumber: 'NIE22MC001', subjectCode: 'MCT402', semester: 8, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'A', gradePoint: 8, isPass: true },
      { id: 'att_cross21_supp', studentId: 's_cross21', registerNumber: 'NIE21MC001', subjectCode: 'MCT201', semester: 3, attemptNumber: 1, attemptType: 'supplementary', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'F', gradePoint: 0, isPass: false },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(backup), ADMIN_USER).ok, true);

  // Never auto-modified
  const crossBefore = dbService.getStudents().find((s) => s.id === 's_cross21');
  assert.equal(crossBefore?.batchName, '2022-2026');

  // Review queue lists NIE21MC001 as supplementary-only
  const reviewItems = dbService.getCrossBatchReviewItems();
  assert.equal(reviewItems.some((r) => r.registerNumber === 'NIE21MC001' && r.isSupplementaryOnly), true);

  // Unresolved cross-batch supplementary-only is excluded from stored batch Template 2
  const t2Before = dbService.getSupplementaryStatus('2022-2026', 'MC');
  assert.equal(t2Before.rows.some((r) => r.registerNumber === 'NIE21MC001'), false);

  // Resolve -> 'keep_stored': now included in 2022-2026 Template 2
  assert.equal(dbService.resolveCrossBatchStudent('s_cross21', 'keep_stored', ADMIN_USER).ok, true);
  const t2Keep = dbService.getSupplementaryStatus('2022-2026', 'MC');
  assert.equal(t2Keep.rows.some((r) => r.registerNumber === 'NIE21MC001'), true);

  // Resolve -> 'unlink_reg_batch': moved to 2021-2025
  assert.equal(dbService.resolveCrossBatchStudent('s_cross21', 'unlink_reg_batch', ADMIN_USER).ok, true);
  const crossUnlinked = dbService.getStudents().find((s) => s.id === 's_cross21');
  assert.equal(crossUnlinked?.batchName, '2021-2025');
  assert.equal(dbService.getSupplementaryStatus('2021-2025', 'MC').rows.some((r) => r.registerNumber === 'NIE21MC001'), true);
});

test('11. Per-branch COMMON course teacher coverage, zero-result provenance & legacy backup cleanup', () => {
  // Seed legacy bloat key in localStorage
  memStorage.setItem('KTU_DATA_AUDIT_MIGRATION_BACKUP_V3', '{"huge":true}');
  cleanupLegacyLocalStorageBackups();
  assert.equal(memStorage.getItem('KTU_DATA_AUDIT_MIGRATION_BACKUP_V3'), null);

  const backup = {
    version: 3,
    batches: [{ id: 'b25', name: '2025-2029', startYear: 2025, endYear: 2029, active: true }],
    subjects: [
      { id: 'sub_mat101', code: 'MAT101', name: 'LINEAR ALGEBRA AND CALCULUS', branchCode: 'COMMON', semester: 1 },
    ],
    teachers: [
      { id: 't_math_cs', ktuFacultyId: 'KTU-M1', name: 'Dr Math CS', departmentCode: 'CS', active: true },
    ],
    allocations: [
      // Teacher assigned ONLY to CS for MAT101 — ME is still missing a teacher
      { id: 'al_cs', teacherId: 't_math_cs', subjectCode: 'MAT101', batchName: '2025-2029', branchCode: 'CS', semester: 1, academicYear: '2025-2026', isQpSetter: false },
    ],
    students: [
      { id: 's_cs', registerNumber: 'NIE25CS001', admissionNumber: 'A1', name: 'CS STU', branchCode: 'CS', batchName: '2025-2029', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0, createdByFileName: 'cs_2025.xlsx' },
      { id: 's_me', registerNumber: 'NIE25ME001', admissionNumber: 'A2', name: 'ME STU', branchCode: 'ME', batchName: '2025-2029', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0, createdByFileName: 'me_2025.xlsx' },
      { id: 's_me2', registerNumber: 'NIE25ME002', admissionNumber: 'A3', name: 'ME STU 2', branchCode: 'ME', batchName: '2025-2029', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0, createdByFileName: 'me_2025.xlsx' },
    ],
    attempts: [
      { id: 'a_cs', studentId: 's_cs', registerNumber: 'NIE25CS001', subjectCode: 'MAT101', semester: 1, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'B', gradePoint: 7, isPass: true },
      { id: 'a_me', studentId: 's_me', registerNumber: 'NIE25ME001', subjectCode: 'MAT101', semester: 1, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'B', gradePoint: 7, isPass: true },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(backup), ADMIN_USER).ok, true);

  const diag = dbService.getLiveDiagnosticReport();
  // CS has MAT101 teacher, ME offering of MAT101 has no teacher
  assert.equal(diag.teacherIssues.coursesWithNoTeacher.count, 1);
  assert.equal(diag.teacherIssues.coursesWithNoTeacher.samples[0]?.code, 'MAT101');
  assert.equal(diag.teacherIssues.coursesWithNoTeacher.samples[0]?.branchCode, 'ME');
  assert.equal(diag.teacherIssues.coursesWithNoTeacher.samples[0]?.batchName, '2025-2029');

  // Zero-result provenance shows s_me2 from me_2025.xlsx
  assert.equal(diag.zeroResultGroups.length, 1);
  assert.equal(diag.zeroResultGroups[0]?.createdByFileName, 'me_2025.xlsx');
  assert.equal(diag.zeroResultGroups[0]?.count, 1);
});

test('12. Zero-buttons rule: no extra buttons added to Data Verification, Match Review, or App views', () => {
  const root = process.cwd();
  const countButtons = (relPath: string) => {
    const src = fs.readFileSync(path.join(root, relPath), 'utf8');
    return (src.match(/<button\b/g) || []).length;
  };
  assert.equal(countButtons('src/App.tsx'), 2);
  assert.equal(countButtons('src/components/views/MatchReviewPanel.tsx'), 8);
  assert.equal(countButtons('src/components/views/DiagnosticCleanupPanel.tsx'), 21);
  assert.equal(countButtons('src/components/views/PrincipalOfficeView.tsx'), 2);
});

test('13. Removing COMMON adds individual branch rows, resolves per-branch S1/S2, and isolates faculty assignments', () => {
  const backup = {
    version: 3,
    batches: [{ id: 'b25', name: '2025-2029', startYear: 2025, endYear: 2029, active: true }],
    subjects: [
      { id: 'sub_est130_common', code: 'EST130', name: 'EST130', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'COMMON' },
      { id: 'sub_mat101_common', code: 'MAT101', name: 'MAT101', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'COMMON' },
    ],
    teachers: [
      { id: 't_cs_prof', ktuFacultyId: 'KTU-F101', name: 'Prof CS', departmentCode: 'CS', active: true },
      { id: 't_me_prof', ktuFacultyId: 'KTU-F202', name: 'Prof ME', departmentCode: 'ME', active: true },
    ],
    allocations: [],
    students: [
      { id: 's_cs', registerNumber: 'NIE25CS001', admissionNumber: 'A1', name: 'CS STUDENT', branchCode: 'CS', batchName: '2025-2029', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
      { id: 's_me', registerNumber: 'NIE25ME001', admissionNumber: 'A2', name: 'ME STUDENT', branchCode: 'ME', batchName: '2025-2029', admissionType: 'regular', status: 'Active', backlogsBySemester: {}, totalBacklogs: 0, cgpa: 0 },
    ],
    attempts: [
      // CS takes EST130 in S1, ME takes EST130 in S2
      { id: 'a_est_cs', studentId: 's_cs', registerNumber: 'NIE25CS001', subjectCode: 'EST130', semester: 1, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'B', gradePoint: 7, isPass: true },
      { id: 'a_est_me', studentId: 's_me', registerNumber: 'NIE25ME001', subjectCode: 'EST130', semester: 2, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'A', gradePoint: 8.5, isPass: true },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(backup), ADMIN_USER).ok, true);

  const allSubs = dbService.getSubjects();
  assert.equal(allSubs.some((s) => s.branchCode === 'COMMON'), false);

  const matBranches = allSubs.filter((s) => s.code === 'MAT101').map((s) => s.branchCode).sort();
  assert.deepEqual(matBranches, ['AD', 'CE', 'CS', 'CY', 'MC', 'ME']);

  // Per-branch S1 vs S2 preserved independently on EST130
  const estCs = allSubs.find((s) => s.code === 'EST130' && s.branchCode === 'CS');
  const estMe = allSubs.find((s) => s.code === 'EST130' && s.branchCode === 'ME');
  assert.equal(estCs?.semester, 1);
  assert.equal(estMe?.semester, 2);

  // Assigning CS faculty to MAT101 must NOT leak onto ME's MAT101 row
  const matCs = allSubs.find((s) => s.code === 'MAT101' && s.branchCode === 'CS')!;
  const matMe = allSubs.find((s) => s.code === 'MAT101' && s.branchCode === 'ME')!;
  assert.equal(dbService.adminUpdateField('subjects', matCs.id, 'facultyId', 't_cs_prof', ADMIN_USER).ok, true);
  assert.equal(dbService.getPrimaryAllocationForSubject('MAT101', 'CS')?.teacherId, 't_cs_prof');
  assert.equal(dbService.getPrimaryAllocationForSubject('MAT101', 'ME'), undefined);

  assert.equal(dbService.adminUpdateField('subjects', matMe.id, 'facultyId', 't_me_prof', ADMIN_USER).ok, true);
  assert.equal(dbService.getPrimaryAllocationForSubject('MAT101', 'ME')?.teacherId, 't_me_prof');
  assert.equal(dbService.getPrimaryAllocationForSubject('MAT101', 'CS')?.teacherId, 't_cs_prof');

  // Data Grid validation allows same course code on distinct branches, rejects COMMON and same-branch duplicates
  const draftRows = allSubs as unknown as Record<string, unknown>[];
  assert.equal(validateTableCell('subjects', matCs.id, 'code', 'MAT101', draftRows), null);
  assert.ok(validateTableCell('subjects', matCs.id, 'branchCode', 'COMMON', draftRows));
  assert.ok(validateTableCell('subjects', matMe.id, 'branchCode', 'CS', draftRows));
});

test('14. Register Number as primary key: optional/duplicate admissionNumber allowed, Excel RegNo-only classification, and duplicate regNo consolidation', () => {
  // 1. Seed initial student with a conflicting/shared optional admissionNumber and placeholder name
  const seedBackup = {
    version: 3,
    batches: [{ id: 'b22', name: '2022-2026', startYear: 2022, endYear: 2026, active: true }],
    subjects: [{ id: 'sub_cst301', code: 'CST301', name: 'FORMAL LANGUAGES', branchCode: 'CS', semester: 5 }],
    teachers: [],
    allocations: [],
    students: [
      {
        id: 's_cs_001',
        registerNumber: 'NIE22CS001',
        admissionNumber: 'SHARED-ADM-01',
        name: 'STUDENT NIE22CS001',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        status: 'Active',
        backlogsBySemester: {},
        totalBacklogs: 0,
        cgpa: 0,
      },
      {
        id: 's_cs_002',
        registerNumber: 'NIE22CS002',
        admissionNumber: 'OLD-ADM-WRONG',
        name: 'STUDENT NIE22CS002',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        status: 'Active',
        backlogsBySemester: {},
        totalBacklogs: 0,
        cgpa: 0,
      },
    ],
    attempts: [],
  };
  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(seedBackup), ADMIN_USER).ok, true);

  // 2. Excel upload with Register Number ONLY (no Admission Number column):
  //    - Should update NIE22CS001 cleanly while preserving or ignoring optional Adm No
  //    - Should create NIE22CS003 with blank Adm No and classify as excel_list (NOT otherPdf)
  const excelPreview = validateAndBuildPreview(
    {
      fileName: 'cs_2022_regonly.xlsx',
      fileSize: 512,
      fileHash: sha256('cs_2022_regonly'),
      sheetNames: ['Sheet1'],
      headers: ['Register Number', 'Student Name', 'Branch', 'Batch'],
      rawRows: [
        {
          sheetName: 'Sheet1',
          excelRowNumber: 2,
          data: {
            'Register Number': 'nie22cs001',
            'Student Name': 'ANANYA MENON',
            Branch: 'CS',
            Batch: '2022-2026',
          },
        },
        {
          sheetName: 'Sheet1',
          excelRowNumber: 3,
          data: {
            'Register Number': 'NIE22CS003',
            'Student Name': 'RAHUL NAIR',
            Branch: 'CS',
            Batch: '2022-2026',
          },
        },
      ],
      detectedMapping: {
        registerNumber: 'Register Number',
        studentName: 'Student Name',
        branch: 'Branch',
        batch: 'Batch',
      },
      needsMapping: false,
    },
    {
      registerNumber: 'Register Number',
      studentName: 'Student Name',
      branch: 'Branch',
      batch: 'Batch',
    }
  );
  assert.equal(excelPreview.rows[0].status, 'update');
  assert.equal(excelPreview.rows[0].matchedStudentId, 's_cs_001');
  assert.equal(excelPreview.rows[1].status, 'new');
  assert.equal(excelPreview.rows[1].admissionNumber, '');

  const commitRes = dbService.commitStudentListImport({
    fileName: 'cs_2022_regonly.xlsx',
    fileHash: sha256('cs_2022_regonly'),
    fileSize: 512,
    operations: excelPreview.rows.map((r) => ({
      type: r.status === 'update' ? 'update' : 'create',
      targetStudentId: r.matchedStudentId,
      admissionNumber: r.admissionNumber,
      name: r.name,
      registerNumber: r.registerNumber,
      branchCode: r.branchCode,
      batchName: r.batchName,
    })),
    adminUser: ADMIN_USER,
  });
  assert.equal(commitRes.updated, 1);
  assert.equal(commitRes.created, 1);

  const diagAfterExcel = dbService.getLiveDiagnosticReport();
  assert.equal(diagAfterExcel.studentsByOrigin.otherPdf.count, 0);
  assert.equal(diagAfterExcel.studentsByOrigin.excelList.count, 2); // NIE22CS001 updated + NIE22CS003 created by Excel even without admNo

  // 3. Conflicting/duplicate Admission Number in another Excel upload does NOT fail when Register Number matches!
  const dupAdmPreview = validateAndBuildPreview(
    {
      fileName: 'cs_2022_adm_conflict.xlsx',
      fileSize: 512,
      fileHash: sha256('cs_2022_adm_conflict'),
      sheetNames: ['Sheet1'],
      headers: ['Register Number', 'Admission Number', 'Student Name', 'Branch', 'Batch'],
      rawRows: [
        {
          sheetName: 'Sheet1',
          excelRowNumber: 2,
          data: {
            'Register Number': 'NIE22CS002',
            // Intentionally matches NIE22CS001's SHARED-ADM-01 — Register No must win cleanly
            'Admission Number': 'SHARED-ADM-01',
            'Student Name': 'DEEPTHI K',
            Branch: 'CS',
            Batch: '2022-2026',
          },
        },
        {
          sheetName: 'Sheet1',
          excelRowNumber: 3,
          data: {
            'Register Number': 'NIE22CS004',
            // Duplicate optional admissionNumber inside same Excel sheet — must still pass!
            'Admission Number': 'SHARED-ADM-01',
            'Student Name': 'VARUN P',
            Branch: 'CS',
            Batch: '2022-2026',
          },
        },
      ],
      detectedMapping: {
        registerNumber: 'Register Number',
        admissionNumber: 'Admission Number',
        studentName: 'Student Name',
        branch: 'Branch',
        batch: 'Batch',
      },
      needsMapping: false,
    },
    {
      registerNumber: 'Register Number',
      admissionNumber: 'Admission Number',
      studentName: 'Student Name',
      branch: 'Branch',
      batch: 'Batch',
    }
  );
  assert.equal(dupAdmPreview.rows[0].status, 'update');
  assert.equal(dupAdmPreview.rows[0].matchedStudentId, 's_cs_002');
  assert.equal(dupAdmPreview.rows[1].status, 'new');
  assert.equal(dupAdmPreview.rows[1].error, undefined);

  // 4. Grid validation & admin CRUD allow duplicate/blank admissionNumber, still enforce registerNumber uniqueness
  const studentRows = dbService.getStudents() as unknown as Record<string, unknown>[];
  assert.equal(validateTableCell('students', 's_cs_002', 'admissionNumber', 'SHARED-ADM-01', studentRows), null);
  assert.equal(validateTableCell('students', 's_cs_002', 'admissionNumber', '', studentRows), null);
  assert.ok(validateTableCell('students', 's_cs_002', 'registerNumber', 'NIE22CS001', studentRows));

  const createBlankAdmRes = dbService.adminCreateRow(
    'students',
    {
      registerNumber: 'NIE22CS005',
      name: 'BLANK ADM STUDENT',
      branchCode: 'CS',
      batchName: '2022-2026',
      admissionNumber: '',
    },
    ADMIN_USER
  );
  assert.equal(createBlankAdmRes.ok, true);

  const dupAdmUpdateRes = dbService.adminUpdateField('students', 's_cs_002', 'admissionNumber', 'SHARED-ADM-01', ADMIN_USER);
  assert.equal(dupAdmUpdateRes.ok, true);

  // 5. Restoring a dirty backup with duplicate non-PENDING students sharing normalized registerNumber consolidates them automatically
  const dupRegBackup = {
    version: 3,
    batches: [{ id: 'b22', name: '2022-2026', startYear: 2022, endYear: 2026, active: true }],
    subjects: [
      { id: 'sub_cst301', code: 'CST301', name: 'FLAT', branchCode: 'CS', semester: 5 },
      { id: 'sub_cst303', code: 'CST303', name: 'CN', branchCode: 'CS', semester: 5 },
    ],
    teachers: [],
    allocations: [],
    students: [
      {
        id: 'stu_keep',
        registerNumber: 'NIE22CS010',
        admissionNumber: '',
        name: 'STUDENT NIE22CS010',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        status: 'Active',
        backlogsBySemester: {},
        totalBacklogs: 0,
        cgpa: 0,
      },
      {
        id: 'stu_dup',
        registerNumber: ' nie22cs010 ',
        admissionNumber: 'ADM-010',
        name: 'SNEHA VARMA',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        status: 'Active',
        backlogsBySemester: {},
        totalBacklogs: 0,
        cgpa: 0,
      },
    ],
    attempts: [
      { id: 'att_1', studentId: 'stu_keep', registerNumber: 'NIE22CS010', subjectCode: 'CST301', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Nov 2024', academicYear: '2024-2025', grade: 'B', gradePoint: 7, isPass: true },
      { id: 'att_2', studentId: 'stu_dup', registerNumber: 'NIE22CS010', subjectCode: 'CST303', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Nov 2024', academicYear: '2024-2025', grade: 'A', gradePoint: 8.5, isPass: true },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(dupRegBackup), ADMIN_USER).ok, true);
  const afterStudents = dbService.getStudents().filter((s) => s.registerNumber.replace(/\s+/g, '').toUpperCase() === 'NIE22CS010');
  assert.equal(afterStudents.length, 1);
  assert.equal(afterStudents[0].name, 'SNEHA VARMA');
  assert.equal(afterStudents[0].admissionNumber, 'ADM-010');
  const afterAtts = dbService.getAttempts().filter((a) => a.studentId === afterStudents[0].id);
  assert.equal(afterAtts.length, 2);
});

test('15. Course Book PDF parser extracts multi-part Slot D faculty, page-split slots, wrapped KTU IDs, and uncorrupted emails', () => {
  const realCourseBookText = [
    '--- PAGE 1 ---',
    'APJ Abdul Kalam Technological University',
    'Course Book Details For',
    'NIRMALA COLLEGE OF ENGINEERING TECHNOLOGY AND MANAGEMENT',
    'Program B.Tech Branch COMPUTER SCIENCE AND ENGINEERING',
    'Semester S1 Academic Year 2022-2023 Degree Type Regular',
    'Slot C Course Code EST110 Course Name ENGINEERING GRAPHICS',
    'Page No: 1',
    '--- PAGE 2 ---',
    'Name of Faculty Contact Number Email Name and Year of Batch Main Faculty QP Setter',
    'Dr JOBIN M V(KTU- F3996) 949513045 8 jobin027@gma il.com 1 (2022 - 2023) Yes',
    'Slot D Course Code EST130 Course Name BASICS OF ELECTRICAL AND ELECTRONICS ENGINEERING-Part I-BASICS OF ELECTRICAL',
    'Name of Faculty Contact Number Email Name and Year of Batch Main Faculty QP Setter',
    'Mrs NAVYA M V(KTU\uFFFDF5796) 984640677 2 navyamv@yah oo.in 1 (2022 - 2023) Yes',
    'Course Code EST130 Course Name BASICS OF ELECTRICAL AND ELECTRONICS ENGINEERING-Part II-BASICS OF ELECTRONICS',
    'Name of Faculty Contact Number Email Name and Year of Batch Main Faculty QP Setter',
    'Ms RESHMA K R(KTU- F12110) 974444419 3 reshmadath@ gmail.com 1 (2022 - 2023) No',
    'Slot E Course Code HUN101 Course Name LIFE SKILLS',
    'Name of Faculty Contact Number Email Name and Year of Batch Main Faculty QP Setter',
    'Mrs REMADEVI RADHAKRISHNAN(KT U-F28596) 980981479 5 rema.nice@nir malacollege.ed u.in 1 (2022 - 2023) Yes',
    'Slot S Course Code CYL120 Course Name ENGINEERING CHEMISTRY LAB',
    'Page No: 2',
    '--- PAGE 3 ---',
    'Name of Faculty Contact Number Email Name and Year of Batch Main Faculty QP Setter',
    'Ms SREELEKHA T S(KTU-F45078) 996112067 4 sreelekha.nice @nirmalacolle ge.edu.in 1 (2022 - 2023) Yes',
  ].join('\n');

  const res = parsePdfTextAndIngest({
    fileName: 'Course_Book_Report_S1_CS.pdf',
    fileHash: sha256(realCourseBookText),
    fileSize: 4096,
    text: realCourseBookText,
    adminUser: ADMIN_USER,
  });

  assert.equal(res.fileType, 'course_book');
  assert.equal(res.teachersAdded, 5);
  assert.equal(res.recordsParsed, 5);

  const byKtu = new Map(dbService.getTeachers().map((t) => [t.ktuFacultyId, t]));
  assert.equal(byKtu.get('KTU-F3996')?.name, 'Dr JOBIN M V');
  assert.equal(byKtu.get('KTU-F3996')?.email, 'jobin027@gmail.com');
  assert.equal(byKtu.get('KTU-F3996')?.contactNumber, '9495130458');

  assert.equal(byKtu.get('KTU-F5796')?.name, 'Mrs NAVYA M V');
  assert.equal(byKtu.get('KTU-F5796')?.email, 'navyamv@yahoo.in');

  // Previously dropped Part II faculty in Slot D must be extracted & linked
  assert.equal(byKtu.get('KTU-F12110')?.name, 'Ms RESHMA K R');
  assert.equal(byKtu.get('KTU-F12110')?.email, 'reshmadath@gmail.com');
  assert.equal(byKtu.get('KTU-F12110')?.contactNumber, '9744444193');

  // Wrapped KT U-F28596 & multi-line email
  assert.equal(byKtu.get('KTU-F28596')?.name, 'Mrs REMADEVI RADHAKRISHNAN');
  assert.equal(byKtu.get('KTU-F28596')?.email, 'rema.nice@nirmalacollege.edu.in');

  // Multi-line email on page-split Slot S
  assert.equal(byKtu.get('KTU-F45078')?.name, 'Ms SREELEKHA T S');
  assert.equal(byKtu.get('KTU-F45078')?.email, 'sreelekha.nice@nirmalacollege.edu.in');

  const estAllocs = dbService.getAllocations().filter((a) => a.subjectCode === 'EST130' && a.branchCode === 'CS');
  assert.equal(estAllocs.length, 2);
  assert.equal(estAllocs.find((a) => a.teacherId === byKtu.get('KTU-F5796')!.id)?.isMainFaculty, true);
  assert.equal(estAllocs.find((a) => a.teacherId === byKtu.get('KTU-F12110')!.id)?.isMainFaculty, false);
  assert.equal(estAllocs.every((a) => a.isQpSetter === false), true);
  assert.equal(dbService.getSubjects().find((s) => s.code === 'EST130' && s.branchCode === 'CS')?.name, 'BASICS OF ELECTRICAL AND ELECTRONICS ENGINEERING');
});

test('16. Grade Card PDF parser preserves S1 on unseeded queues, matches official KTU 2019 SGPA/credits, and isolates malformed rows', () => {
  dbService.clearAllData();

  const realGradeCardText = [
    'APJ Abdul Kalam Technological University',
    'Semester Grade Card Report',
    'Institution : NIRMALA COLLEGE OF ENGINEERING TECHNOLOGY AND MANAGEMENT',
    'Branch : MECHATRONICS ENGINEERING Semester : S1',
    'MAT101 - LINEAR ALGEBRA AND CALCULUS EST100 - ENGINEERING MECHANICS PHT110 - ENGINEERING PHYSICS B',
    'EST120 - BASICS OF CIVIL AND MECHANICAL ENGINEERING HUN101 - LIFE SKILLS PHL120 - ENGINEERING PHYSICS LAB',
    'ESL120 - CIVIL AND MECHANICAL WORKSHOP',
    'Student MAT10 1 EST100 PHT110 EST120 HUN10 1 PHL120 ESL120 Earned Credits Cumilat ive Credits SGPA CGPA',
    'NIE22MC016-HALEEL K N AB AB AB P P C+ B+ 6.0 6.0 2.18 2.18',
    'NIE22MC013-ATHUL KRISHNA K S P P D D P A A 17.0 17.0 6.09 6.09',
    'NIE22MC004-ABINAV M B F F F F P B B+ 2.0 2.0 0.91 0.91',
    'NIE22MC021-PRAYAG PREMAN C+ D B+ C+ P A+ A+ 17.0 17.0 7.29 7.29',
    'NIE22MC020- PRAVEENKRISHNA C P D F C C P A C 14.0 14.0 5.35 5.35',
    'NIE22MC010-ARJUN ASHOK C+ P C D P A S 17.0 17.0 6.65 6.65',
  ].join(' ');

  // 1. Unseeded ingestion (Match Review queue) preserves S1 on swappable 1xx courses & sets canonical credits
  const unseeded = parsePdfTextAndIngest({
    fileName: 'coursewiseReport_MC_S1.pdf',
    fileHash: sha256(realGradeCardText),
    fileSize: 2048,
    text: realGradeCardText,
    adminUser: ADMIN_USER,
  });
  assert.equal(unseeded.fileType, 'semester_grade_card');
  assert.equal(unseeded.recordsParsed, 6);
  assert.equal(unseeded.queuedForReview, 6);

  const subByCode = new Map(dbService.getSubjects().map((s) => [s.code, s]));
  assert.equal(subByCode.get('EST100')?.semester, 1);
  assert.equal(subByCode.get('EST100')?.credits, 3);
  assert.equal(subByCode.get('HUN101')?.semester, 1);
  assert.equal(subByCode.get('HUN101')?.credits, 0);
  assert.equal(subByCode.get('PHL120')?.semester, 1);
  assert.equal(subByCode.get('PHL120')?.credits, 1);
  assert.equal(subByCode.get('ESL120')?.semester, 1);
  assert.equal(subByCode.get('ESL120')?.credits, 1);

  // 2. Seeded ingestion computes exact KTU 2019 SGPA & Earned Credits matching official Grade Card
  const seededStudents = ['NIE22MC016', 'NIE22MC013', 'NIE22MC004', 'NIE22MC021', 'NIE22MC020', 'NIE22MC010'].map(
    (reg, idx) => ({
      id: `mc_s_${idx}`,
      registerNumber: reg,
      name: reg,
      branchCode: 'MC',
      batchName: '2022-2026',
      admissionType: 'regular',
      status: 'active',
      currentCgpa: 0,
      totalBacklogs: 0,
      backlogsBySemester: {},
      totalCoursesRegistered: 0,
    })
  );
  assert.equal(
    dbService.restoreFromBackupJson(
      JSON.stringify({ students: seededStudents, subjects: [], attempts: [], teachers: [], allocations: [], uploadedFiles: [], pdfReviewQueue: [], auditLogs: [] }),
      ADMIN_USER
    ).ok,
    true
  );

  const seeded = parsePdfTextAndIngest({
    fileName: 'coursewiseReport_MC_S1.pdf',
    fileHash: sha256(realGradeCardText + '_seeded'),
    fileSize: 2048,
    text: realGradeCardText,
    adminUser: ADMIN_USER,
  });
  assert.equal(seeded.matchedExisting, 6);
  assert.equal(seeded.attemptsAdded, 42);

  const sumByReg = new Map(dbService.getSemesterSummaries().map((sm) => [sm.registerNumber, sm]));
  assert.equal(sumByReg.get('NIE22MC016')?.regularSgpa, 2.18);
  assert.equal(sumByReg.get('NIE22MC013')?.regularSgpa, 6.09);
  assert.equal(sumByReg.get('NIE22MC004')?.regularSgpa, 0.91);
  assert.equal(sumByReg.get('NIE22MC021')?.regularSgpa, 7.29);
  assert.equal(sumByReg.get('NIE22MC020')?.regularSgpa, 5.35);
  assert.equal(sumByReg.get('NIE22MC010')?.regularSgpa, 6.65);

  const arjunS1Credits = dbService
    .getAttempts()
    .filter((a) => a.registerNumber === 'NIE22MC010')
    .reduce((acc, a) => acc + Number(a.earnedCredits || 0), 0);
  const abinavS1Credits = dbService
    .getAttempts()
    .filter((a) => a.registerNumber === 'NIE22MC004')
    .reduce((acc, a) => acc + Number(a.earnedCredits || 0), 0);
  assert.equal(arjunS1Credits, 17);
  assert.equal(abinavS1Credits, 2);
});

test('17. University Result Sheet parser isolates adjacent students, parses (Absent), classifies mixed (R,S) cohorts, and deduplicates repeated sections', () => {
  dbService.clearAllData();

  const spaceJoinedResultText = [
    'APJ ABDUL KALAM TECHNOLOGICAL UNIVERSITY Exam Centre: NIRMALA COLLEGE OF ENGINEERING.',
    'B.Tech S1 (R,S) Exam Dec 2022 (2019 scheme) (S1 Result)',
    'MECHANICAL ENGINEERING[Full Time] (Generated on 11/07/2023 12:50 PM)',
    'Register No Course Code (Grade)',
    'NIE19ME002 MAT101(F)',
    'NIE19ME006 MAT101(F), CYT100(F), EST120(P)',
    'NIE22ME002 MAT101(F), PHT110(F), EST100(F), EST120(F), HUN101(P), PHL120(B), ESL120(P)',
    'CIVIL ENGINEERING[Full Time] (Generated on 11/07/2023 12:50 PM)',
    'Register No Course Code (Grade)',
    'NIE21CE001 MAT101(Absent), PHT110(F), EST110(F)',
    'NIE22CE003 MAT101(F), PHT110(F), EST100(F), EST120(F), HUN101(F), PHL120(B), ESL120(FE)',
    'COMPUTER SCIENCE & ENGINEERING[Full Time] (Generated on 11/07/2023 12:50 PM)',
    'Register No Course Code (Grade)',
    'NIE21CS016 MAT101(Absent), PHT100(F)',
    'NIE22CS011 MAT101(C+), CYT100(F), EST110(D), EST130(D), HUN101(P), CYL120(S), ESL130(S)',
    // Duplicate CS section repeated later in PDF
    'COMPUTER SCIENCE & ENGINEERING[Full Time] (Generated on 11/07/2023 12:50 PM)',
    'Register No Course Code (Grade)',
    'NIE21CS016 MAT101(Absent), PHT100(F)',
    'NIE22CS011 MAT101(C+), CYT100(F), EST110(D), EST130(D), HUN101(P), CYL120(S), ESL130(S)',
  ].join(' ');

  const res = parsePdfTextAndIngest({
    fileName: 'result_NIE.pdf',
    fileHash: sha256(spaceJoinedResultText),
    fileSize: 8192,
    text: spaceJoinedResultText,
    adminUser: ADMIN_USER,
  });

  assert.equal(res.fileType, 'university_result');
  assert.equal(res.queuedForReview, 7);
  assert.equal(res.recordsParsed, 30);

  const byReg = new Map(dbService.getPdfReviewQueue().map((q) => [q.registerNumber, q]));

  // Adjacent rows must NEVER merge into NIE19ME002
  assert.equal(byReg.get('NIE19ME002')?.attempts.length, 1);
  assert.equal(byReg.get('NIE19ME006')?.attempts.length, 3);
  assert.equal(byReg.get('NIE19ME006')?.attempts[0].attemptType, 'supplementary');

  // Lowercase (Absent) preserved on BOTH students without truncating following subjects
  assert.deepEqual(
    byReg.get('NIE21CE001')?.attempts.map((a) => `${a.subjectCode}:${a.grade}`),
    ['MAT101:Absent', 'PHT110:F', 'EST110:F']
  );
  assert.deepEqual(
    byReg.get('NIE21CS016')?.attempts.map((a) => `${a.subjectCode}:${a.grade}`),
    ['MAT101:Absent', 'PHT100:F']
  );

  // Regular Dec 2022 S1 cohort (NIE22*) classified as regular S1 with AY 2022-2023
  assert.equal(byReg.get('NIE22ME002')?.attempts.length, 7);
  assert.equal(byReg.get('NIE22ME002')?.attempts.every((a) => a.attemptType === 'regular' && a.semester === 1), true);
  assert.equal(byReg.get('NIE22CS011')?.attempts.length, 7); // Duplicate CS page deduplicated cleanly!
  assert.equal(byReg.get('NIE22CS011')?.attempts.every((a) => a.attemptType === 'regular' && a.semester === 1), true);
});


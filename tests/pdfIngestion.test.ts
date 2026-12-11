/**
 * Unit tests for multi-step PDF semester parsing fallback & idempotent duplicate ingestion prevention.
 * Run with: npx tsx --test tests/pdfIngestion.test.ts
 */

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  extractSemesterFromText,
  extractSemesterFromFilename,
  extractSemesterFromMetadata,
  inferSemesterFromDates,
  extractSemesterWithFallback,
  formatSemesterLabel,
} from '../src/services/semesterParser';
import { dbService } from '../src/services/db';
import { parsePdfTextAndIngest } from '../src/services/pdfParser';

const ADMIN_USER = { id: 'u_test_admin', name: 'Test Admin' };

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function seedStudent(regNo: string, name: string, branchCode: 'CS' | 'ME' | 'AD' | 'CE' | 'CY' | 'MC' = 'CS', batchName = '2022-2026') {
  dbService.addIngestedData({
    students: [
      {
        id: `stu_${regNo}`,
        registerNumber: regNo,
        name,
        branchCode,
        batchName,
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
    ],
    file: {
      id: `seed_${regNo}`,
      fileName: 'seed_students.xlsx',
      fileHash: sha256(`seed_${regNo}`),
      fileType: 'student_list',
      sizeBytes: 128,
      recordsParsed: 1,
      status: 'success',
      uploadedAt: new Date().toISOString(),
    },
    adminUser: ADMIN_USER,
  });
}

beforeEach(() => {
  dbService.clearAllData();
});

test('1. extractSemesterWithFallback extracts semester from PDF body text (numeric, word, Roman)', () => {
  assert.equal(extractSemesterFromText('Course Book Details For S4 - Computer Science'), 4);
  assert.equal(extractSemesterFromText('Semester: S6\nBranch: Civil Engineering'), 6);
  assert.equal(extractSemesterFromText('B.Tech 3rd Semester Examination'), 3);
  assert.equal(extractSemesterFromText('Semester: VII'), 7);

  const res = extractSemesterWithFallback({
    text: 'APJ Abdul Kalam Technological University\nSemester Grade Card Report\nSemester: S5\n',
    fileName: 'report.pdf',
  });
  assert.equal(res.semester, 5);
  assert.equal(res.semesterNumber, 5);
  assert.equal(res.source, 'body_text');
  assert.equal(res.confidence, 'high');
  assert.equal(res.warning, undefined);
});

test('2. extractSemesterWithFallback falls back to PDF filename when body lacks semester info', () => {
  assert.equal(extractSemesterFromFilename('CSE_S4_GradeCard_2024.pdf'), 4);
  assert.equal(extractSemesterFromFilename('ktu-sem-3-results.pdf'), 3);
  assert.equal(extractSemesterFromFilename('5th_sem_course_book.pdf'), 5);

  const res = extractSemesterWithFallback({
    text: 'APJ Abdul Kalam Technological University\nBranch: Computer Science',
    fileName: '2022_CSE_S4_Results.pdf',
  });
  assert.equal(res.semester, 4);
  assert.equal(res.source, 'filename');
  assert.equal(res.confidence, 'medium');
  assert.equal(res.warning, undefined);
});

test('3. extractSemesterWithFallback falls back to document metadata when body & filename lack semester', () => {
  assert.equal(extractSemesterFromMetadata({ Title: 'B.Tech S6 Supplementary Results' }), 6);
  assert.equal(extractSemesterFromMetadata({ subject: 'Sem 2 Course Book' }), 2);

  const res = extractSemesterWithFallback({
    text: 'APJ Abdul Kalam Technological University\nResult Sheet',
    fileName: 'download_12345.pdf',
    metadata: { Title: 'KTU B.Tech S6 Grade Card', Subject: 'Computer Science' },
  });
  assert.equal(res.semester, 6);
  assert.equal(res.source, 'metadata');
  assert.equal(res.confidence, 'medium');
  assert.equal(res.warning, undefined);
});

test('4. extractSemesterWithFallback infers semester from exam date + admission/batch year when other clues are absent', () => {
  // Admission batch 2022 (NIE22CS...) + Exam held May 2024 -> Academic start 2023 (yearOffset=1) + even (May) = S4
  assert.equal(
    inferSemesterFromDates('Result Published: May 2024\nNIE22CS001 PHT100(B)', 'batch_upload.pdf'),
    4
  );

  // Admission batch 2022 + Exam held Dec 2023 -> Academic start 2023 (yearOffset=1) + odd (Dec) = S3
  const res = extractSemesterWithFallback({
    text: 'Exam Held in December 2023\nNIE22CS001 MAT201(A)\nNIE22CS002 MAT201(B+)',
    fileName: 'results.pdf',
    metadata: null,
  });
  assert.equal(res.semester, 3);
  assert.equal(res.source, 'inferred_date');
  assert.equal(res.confidence, 'medium');
});

test('5. extractSemesterWithFallback & PDF ingestion safely assign "Unknown" and log a warning when no semester info exists', () => {
  seedStudent('NIE22CS001', 'AARON THOMAS', 'CS', '2022-2026');

  const warningsLogged: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warningsLogged.push(args.map(String).join(' '));
  };

  try {
    const rawPdfText = [
      'Exam Centre: Nirmala College of Engineering',
      'Course Code (Grade)',
      'NIE22CS001 EST130(B+), PHT100(A)',
    ].join('\n');

    const parseResult = parsePdfTextAndIngest({
      fileName: 'unlabeled_results.pdf',
      fileHash: sha256(rawPdfText),
      fileSize: 2048,
      text: rawPdfText,
      metadata: null,
      adminUser: ADMIN_USER,
    });

    assert.equal(parseResult.semester, 'Unknown');
    assert.equal(parseResult.semesterSource, 'fallback');
    assert.equal(parseResult.attemptsAdded, 2);
    assert.ok(parseResult.warnings.some((w) => w.includes('Assigned safe default "Unknown"')));
    assert.ok(warningsLogged.some((w) => w.includes('Assigned safe default "Unknown"')));

    const savedAttempts = dbService.getAttempts();
    assert.equal(savedAttempts.length, 2);
    assert.equal(savedAttempts[0].semester, 'Unknown');
    assert.equal(formatSemesterLabel(savedAttempts[0].semester), 'Unknown');

    // Verify standing calculation didn't crash and didn't falsely create an S1 summary
    const student = dbService.getStudents().find((s) => s.registerNumber === 'NIE22CS001');
    assert.ok(student);
    assert.equal(student!.totalCoursesRegistered, 2);
    assert.ok(student!.currentCgpa > 0);
    const liveStanding = dbService.computeLiveStudentStanding(savedAttempts, '2022-2026');
    assert.equal(liveStanding.semesters.length, 0);
    assert.equal(liveStanding.totalCourses, 2);
  } finally {
    console.warn = origWarn;
  }
});

test('6. Uploading the exact same PDF twice is idempotent and creates zero duplicate entries', () => {
  seedStudent('NIE22CS001', 'AARON THOMAS', 'CS', '2022-2026');
  seedStudent('NIE22CS002', 'ANJALI MENON', 'CS', '2022-2026');

  const gradeCardText = [
    'APJ ABDUL KALAM TECHNOLOGICAL UNIVERSITY',
    'Semester Grade Card Report',
    'Branch: Computer Science and Engineering Semester: S3 Exam Month: December 2023',
    'MAT201 CST201 CST203 CST205',
    'NIE22CS001-AARON THOMAS A B+ B A 4.0 4.0 8.10 8.10',
    'NIE22CS002-ANJALI MENON O A+ A B+ 4.0 4.0 8.90 8.90',
  ].join('\n');
  const fileHash = sha256(gradeCardText);

  // First ingestion
  const firstRun = parsePdfTextAndIngest({
    fileName: 'CSE_S3_GradeCard.pdf',
    fileHash,
    fileSize: 4096,
    text: gradeCardText,
    adminUser: ADMIN_USER,
  });

  assert.equal(firstRun.duplicateHandled, false);
  assert.equal(firstRun.recordsParsed, 2);
  assert.equal(firstRun.attemptsAdded, 8);
  assert.equal(dbService.getAttempts().length, 8);
  const uploadedAfterFirst = dbService.getUploadedFiles().length;

  // Second ingestion of identical PDF bytes / hash
  const secondRun = parsePdfTextAndIngest({
    fileName: 'CSE_S3_GradeCard_copy.pdf',
    fileHash,
    fileSize: 4096,
    text: gradeCardText,
    adminUser: ADMIN_USER,
  });

  assert.equal(secondRun.duplicateHandled, true);
  assert.equal(secondRun.recordsParsed, 0);
  assert.equal(secondRun.attemptsAdded, 0);
  assert.equal(secondRun.attemptsSkippedDuplicate, 2);
  assert.ok(secondRun.message && /Duplicate PDF skipped/i.test(secondRun.message));

  // Verify database state is completely unchanged
  assert.equal(dbService.getAttempts().length, 8);
  assert.equal(dbService.getUploadedFiles().length, uploadedAfterFirst);
});

test('7. Composite key deduplication prevents duplicate ResultAttempt rows even with a different file hash or forceReingest', () => {
  seedStudent('NIE22CS001', 'AARON THOMAS', 'CS', '2022-2026');

  const pdfA = [
    'Exam Centre: Nirmala College of Engineering',
    'Semester: S3',
    'Month & Year: Dec 2023',
    'Course Code (Grade)',
    'NIE22CS001 MAT201(B), CST201(A)',
  ].join('\n');

  const first = parsePdfTextAndIngest({
    fileName: 's3_result_v1.pdf',
    fileHash: sha256(pdfA),
    fileSize: 1024,
    text: pdfA,
    adminUser: ADMIN_USER,
  });
  assert.equal(first.attemptsAdded, 2);
  assert.equal(dbService.getAttempts().length, 2);

  // Re-upload same logical records in a newly exported PDF (different bytes -> different SHA-256)
  // MAT201(B) is identical (skipped), CST201(A+) is updated (grade upgraded after revaluation)
  const pdfB = [
    'Exam Centre: Nirmala College of Engineering',
    'Semester: S3',
    'Month & Year: Dec 2023',
    'Course Code (Grade)',
    'NIE22CS001 MAT201(B), CST201(A+)',
  ].join('\n');

  const second = parsePdfTextAndIngest({
    fileName: 's3_result_v2_updated.pdf',
    fileHash: sha256(pdfB),
    fileSize: 1050,
    text: pdfB,
    adminUser: ADMIN_USER,
  });

  assert.equal(second.duplicateHandled, false);
  assert.equal(second.attemptsAdded, 0);
  assert.equal(second.attemptsUpdated, 1);
  assert.equal(second.attemptsSkippedDuplicate, 1);
  assert.equal(dbService.getAttempts().length, 2);
  const cst201 = dbService.getAttempts().find((a) => a.subjectCode === 'CST201');
  assert.equal(cst201?.grade, 'A+');

  // Force re-ingest same file A with identical data skips duplicates via composite key
  const forced = parsePdfTextAndIngest({
    fileName: 's3_result_v1.pdf',
    fileHash: sha256(pdfA),
    fileSize: 1024,
    text: pdfA,
    adminUser: ADMIN_USER,
    forceReingest: true,
  });
  assert.equal(forced.attemptsAdded, 0);
  assert.equal(dbService.getAttempts().length, 2);
});

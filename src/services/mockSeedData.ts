/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Batch, Subject, Teacher, TeacherAllocation, Student, ResultAttempt, AuditLog } from '../types';

export const INITIAL_BATCHES: Batch[] = [
  { id: 'b1', name: '2012-2016', admissionYear: 2012, graduationYear: 2016, regulationScheme: '2015' },
  { id: 'b2', name: '2013-2017', admissionYear: 2013, graduationYear: 2017, regulationScheme: '2015' },
  { id: 'b3', name: '2014-2018', admissionYear: 2014, graduationYear: 2018, regulationScheme: '2015' },
  { id: 'b4', name: '2015-2019', admissionYear: 2015, graduationYear: 2019, regulationScheme: '2015' },
  { id: 'b5', name: '2016-2020', admissionYear: 2016, graduationYear: 2020, regulationScheme: '2015' },
  { id: 'b6', name: '2017-2021', admissionYear: 2017, graduationYear: 2021, regulationScheme: '2015' },
  { id: 'b7', name: '2018-2022', admissionYear: 2018, graduationYear: 2022, regulationScheme: '2015' },
  { id: 'b8', name: '2019-2023', admissionYear: 2019, graduationYear: 2023, regulationScheme: '2019' },
  { id: 'b9', name: '2020-2024', admissionYear: 2020, graduationYear: 2024, regulationScheme: '2019' },
  { id: 'b10', name: '2021-2025', admissionYear: 2021, graduationYear: 2025, regulationScheme: '2019' },
  { id: 'b11', name: '2022-2026', admissionYear: 2022, graduationYear: 2026, regulationScheme: '2019' },
  { id: 'b12', name: '2023-2027', admissionYear: 2023, graduationYear: 2027, regulationScheme: '2019' },
  { id: 'b13', name: '2024-2028', admissionYear: 2024, graduationYear: 2028, regulationScheme: '2024' },
  { id: 'b14', name: '2025-2029', admissionYear: 2025, graduationYear: 2029, regulationScheme: '2024' },
  { id: 'b15', name: '2026-2030', admissionYear: 2026, graduationYear: 2030, regulationScheme: '2024' },
];

export const DEFAULT_CURRENT_BATCHES: string[] = [
  '2023-2027',
  '2024-2028',
  '2025-2029',
  '2026-2030',
];

// Seed student/teacher/subject/attempt collections intentionally empty so fake data is never auto-created.
export const INITIAL_SUBJECTS: Subject[] = [];
export const INITIAL_TEACHERS: Teacher[] = [];
export const INITIAL_ALLOCATIONS: TeacherAllocation[] = [];
export const INITIAL_STUDENTS: Student[] = [];
export const INITIAL_ATTEMPTS: ResultAttempt[] = [];
export const INITIAL_AUDIT_LOGS: AuditLog[] = [];

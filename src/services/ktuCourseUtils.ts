/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BranchCode, SemesterValue, StudentBranchCode } from '../types';

export interface KtuCourseMeta {
  code: string;
  name: string;
  semester: number | null;
  branchCode: BranchCode | 'COMMON';
}

export const KTU_COURSE_CODE_REGEX = /^[A-Z]{3}[0-9]{3}$/;

export function isValidKtuCourseCode(courseCode: string | undefined | null): boolean {
  return KTU_COURSE_CODE_REGEX.test(String(courseCode || '').trim().toUpperCase());
}

const ROMAN_SEM_MAP: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
};

export function parseNumericSemester(sem: unknown): number | null {
  if (typeof sem === 'number' && Number.isInteger(sem) && sem >= 1 && sem <= 8) {
    return sem;
  }
  const clean = String(sem ?? '').trim().toUpperCase();
  if (!clean) return null;
  const m = /^(?:SEM(?:ESTER)?[\s\-:]*)?S?0?([1-8])$/.exec(clean);
  if (m) return parseInt(m[1], 10);
  if (clean in ROMAN_SEM_MAP) return ROMAN_SEM_MAP[clean];
  return null;
}

/**
 * Canonical KTU 2019-scheme (and shared) course metadata.
 * Shared S1/S2 & mandatory humanities/math/science courses map to branchCode: 'COMMON'.
 * Group A/B swappable first-year courses use semester: null so actual regular attempts decide S1 vs S2.
 */
export const KTU_STANDARD_SUBJECT_CATALOG: Record<string, KtuCourseMeta> = {
  // S1 / S2 Common Core (Group A & Group B)
  MAT101: { code: 'MAT101', name: 'LINEAR ALGEBRA AND CALCULUS', semester: 1, branchCode: 'COMMON' },
  MAT102: { code: 'MAT102', name: 'VECTOR CALCULUS, DIFFERENTIAL EQUATIONS AND TRANSFORMS', semester: 2, branchCode: 'COMMON' },
  PHT100: { code: 'PHT100', name: 'ENGINEERING PHYSICS A', semester: null, branchCode: 'COMMON' },
  PHT110: { code: 'PHT110', name: 'ENGINEERING PHYSICS B', semester: null, branchCode: 'COMMON' },
  CYT100: { code: 'CYT100', name: 'ENGINEERING CHEMISTRY', semester: null, branchCode: 'COMMON' },
  EST100: { code: 'EST100', name: 'ENGINEERING MECHANICS', semester: null, branchCode: 'COMMON' },
  EST110: { code: 'EST110', name: 'ENGINEERING GRAPHICS', semester: null, branchCode: 'COMMON' },
  EST120: { code: 'EST120', name: 'BASICS OF CIVIL & MECHANICAL ENGINEERING', semester: null, branchCode: 'COMMON' },
  EST130: { code: 'EST130', name: 'BASICS OF ELECTRICAL & ELECTRONICS ENGINEERING', semester: null, branchCode: 'COMMON' },
  EST102: { code: 'EST102', name: 'PROGRAMMING IN C', semester: 2, branchCode: 'COMMON' },
  HUN101: { code: 'HUN101', name: 'LIFE SKILLS', semester: 1, branchCode: 'COMMON' },
  HUN102: { code: 'HUN102', name: 'PROFESSIONAL COMMUNICATION', semester: 2, branchCode: 'COMMON' },
  PHL120: { code: 'PHL120', name: 'ENGINEERING PHYSICS LAB', semester: null, branchCode: 'COMMON' },
  CYL120: { code: 'CYL120', name: 'ENGINEERING CHEMISTRY LAB', semester: null, branchCode: 'COMMON' },
  ESL120: { code: 'ESL120', name: 'CIVIL & MECHANICAL WORKSHOP', semester: null, branchCode: 'COMMON' },
  ESL130: { code: 'ESL130', name: 'ELECTRICAL & ELECTRONICS WORKSHOP', semester: null, branchCode: 'COMMON' },

  // Shared S3–S8 Common Math, Humanities & Mandatory Non-Credit Courses
  MAT201: { code: 'MAT201', name: 'PARTIAL DIFFERENTIAL EQUATION AND COMPLEX ANALYSIS', semester: 3, branchCode: 'COMMON' },
  MAT202: { code: 'MAT202', name: 'PROBABILITY, STATISTICS AND NUMERICAL METHODS', semester: 4, branchCode: 'COMMON' },
  MAT203: { code: 'MAT203', name: 'DISCRETE MATHEMATICAL STRUCTURES', semester: 3, branchCode: 'COMMON' },
  MAT204: { code: 'MAT204', name: 'PROBABILITY, RANDOM PROCESSES AND NUMERICAL METHODS', semester: 4, branchCode: 'COMMON' },
  MAT206: { code: 'MAT206', name: 'GRAPH THEORY', semester: 4, branchCode: 'COMMON' },
  MCN201: { code: 'MCN201', name: 'SUSTAINABLE ENGINEERING', semester: 3, branchCode: 'COMMON' },
  MCN202: { code: 'MCN202', name: 'CONSTITUTION OF INDIA', semester: 4, branchCode: 'COMMON' },
  HUT200: { code: 'HUT200', name: 'PROFESSIONAL ETHICS', semester: 3, branchCode: 'COMMON' },
  HUT300: { code: 'HUT300', name: 'INDUSTRIAL ECONOMICS & FOREIGN TRADE', semester: 5, branchCode: 'COMMON' },
  HUT310: { code: 'HUT310', name: 'MANAGEMENT FOR ENGINEERS', semester: 6, branchCode: 'COMMON' },
  MCN301: { code: 'MCN301', name: 'DISASTER MANAGEMENT', semester: 5, branchCode: 'COMMON' },
  MCN401: { code: 'MCN401', name: 'INDUSTRIAL SAFETY ENGINEERING', semester: 7, branchCode: 'COMMON' },
};

export const KTU_2019_CORE_SUBJECT_NAMES: Record<string, string> = {
  // Civil Engineering (CE)
  CET201: 'MECHANICS OF SOLIDS',
  CET202: 'ENGINEERING GEOLOGY',
  CET203: 'FLUID MECHANICS AND HYDRAULICS',
  CET204: 'GEOTECHNICAL ENGINEERING I',
  CET205: 'SURVEYING AND GEOMATICS',
  CET206: 'TRANSPORTATION ENGINEERING',
  CEL201: 'CIVIL ENGINEERING PLANNING AND DRAFTING LAB',
  CEL202: 'MATERIAL TESTING LAB I',
  CEL203: 'SURVEYING LAB',
  CEL204: 'FLUID MECHANICS LAB',
  CET301: 'STRUCTURAL ANALYSIS I',
  CET302: 'STRUCTURAL ANALYSIS II',
  CET303: 'DESIGN OF CONCRETE STRUCTURES',
  CET304: 'ENVIRONMENTAL ENGINEERING',
  CET305: 'GEOTECHNICAL ENGINEERING II',
  CET306: 'DESIGN OF HYDRAULIC STRUCTURES',
  CEL331: 'MATERIALS TESTING LAB II',
  CEL332: 'TRANSPORTATION ENGINEERING LAB',
  CEQ413: 'SEMINAR',
  CET401: 'DESIGN OF STEEL STRUCTURES',
  CET402: 'QUANTITY SURVEYING AND VALUATION',

  // Computer Science & Engineering (CS)
  CST201: 'DISCRETE MATHEMATICAL STRUCTURES',
  CST202: 'COMPUTER ORGANIZATION AND ARCHITECTURE',
  CST203: 'LOGIC SYSTEM DESIGN',
  CST204: 'DATABASE MANAGEMENT SYSTEMS',
  CST205: 'OBJECT ORIENTED PROGRAMMING USING JAVA',
  CST206: 'OPERATING SYSTEMS',
  CSL201: 'DATA STRUCTURES LAB',
  CSL202: 'DIGITAL LAB',
  CSL203: 'OBJECT ORIENTED PROGRAMMING LAB',
  CSL204: 'OPERATING SYSTEMS LAB',
  CST301: 'FORMAL LANGUAGES AND AUTOMATA THEORY',
  CST302: 'COMPILER DESIGN',
  CST303: 'COMPUTER NETWORKS',
  CST304: 'COMPUTER GRAPHICS AND IMAGE PROCESSING',
  CST305: 'SYSTEM SOFTWARE',
  CST306: 'ALGORITHM ANALYSIS AND DESIGN',
  CST307: 'MICROPROCESSORS AND MICROCONTROLLERS',
  CST308: 'COMPREHENSIVE COURSE WORK',
  CST309: 'MANAGEMENT OF SOFTWARE SYSTEMS',
  CSL331: 'SYSTEM SOFTWARE AND MICROPROCESSORS LAB',
  CSL332: 'NETWORKING LAB',
  CSQ413: 'SEMINAR',
  CST401: 'ARTIFICIAL INTELLIGENCE',
  CST402: 'DISTRIBUTED COMPUTING',

  // Mechanical Engineering (ME)
  MET201: 'MECHANICS OF SOLIDS',
  MET202: 'ENGINEERING THERMODYNAMICS',
  MET203: 'MECHANICS OF FLUIDS',
  MET204: 'MANUFACTURING PROCESS',
  MET205: 'METALLURGY & MATERIAL SCIENCE',
  MET206: 'FLUID MACHINERY',
  MEL201: 'COMPUTER AIDED MACHINE DRAWING',
  MEL202: 'FM & HM LAB',
  MEL203: 'MATERIALS TESTING LAB',
  MEL204: 'MACHINE TOOLS LAB I',
  MET301: 'MECHANICS OF MACHINERY',
  MET302: 'HEAT & MASS TRANSFER',
  MET303: 'MACHINE TOOLS & METROLOGY',
  MET304: 'DYNAMICS & DESIGN OF MACHINERY',
  MET305: 'INDUSTRIAL & SYSTEMS ENGINEERING',
  MET306: 'ADVANCED MANUFACTURING ENGINEERING',
  MEL331: 'MACHINE TOOLS LAB II',
  MEL332: 'COMPUTER AIDED DESIGN & ANALYSIS LAB',
  MEQ413: 'SEMINAR',
  MET401: 'DESIGN OF MACHINE ELEMENTS',
  MET402: 'MECHATRONICS',

  // Mechatronics Engineering (MC)
  MCT201: 'ENGINEERING MECHANICS',
  MCT202: 'CIRCUITS AND NETWORKS',
  MCT203: 'FLUID MECHANICS AND MACHINERY',
  MCT204: 'ANALOG ELECTRONICS',
  MCT205: 'METALLURGY & MATERIAL SCIENCE',
  MCT206: 'DIGITAL ELECTRONICS',
  MCL201: 'FLUID MECHANICS LAB',
  MCL202: 'ANALOG ELECTRONICS LAB',
  MCL203: 'DIGITAL ELECTRONICS LAB',
  MCL204: 'MACHINE TOOLS LAB',
  MCT301: 'CONTROL SYSTEMS',
  MCT302: 'MICROPROCESSORS AND MICROCONTROLLERS',
  MCT303: 'SENSOR TECHNOLOGY',
  MCT304: 'HYDRAULICS AND PNEUMATICS',
  MCT305: 'ROBOTICS',
  MCT306: 'INDUSTRIAL AUTOMATION',
  MCL331: 'MICROPROCESSOR & MICROCONTROLLER LAB',
  MCL332: 'ROBOTICS AND AUTOMATION LAB',
  MCQ413: 'SEMINAR',
  MCT401: 'COMPUTER INTEGRATED MANUFACTURING',
  MCT402: 'MEMS AND MICROSYSTEMS',
};

export const KTU_STANDARD_SUBJECT_NAMES: Record<string, string> = {
  ...KTU_2019_CORE_SUBJECT_NAMES,
  ...Object.fromEntries(
    Object.entries(KTU_STANDARD_SUBJECT_CATALOG).map(([k, v]) => [k, v.name])
  ),
};

export const KTU_CANONICAL_CREDITS: Record<string, number> = {
  MAT101: 4,
  MAT102: 4,
  PHT100: 4,
  PHT110: 4,
  CYT100: 4,
  EST100: 3,
  EST110: 3,
  EST120: 4,
  EST130: 4,
  EST102: 4,
  HUN101: 0,
  HUN102: 0,
  PHL120: 1,
  CYL120: 1,
  ESL120: 1,
  ESL130: 1,
  MCN201: 0,
  MCN202: 0,
  MCN301: 0,
  MCN401: 0,
  HUT200: 2,
  HUT300: 3,
  HUT310: 3,
};

export function getCanonicalKnownCredits(courseCode: string | undefined | null): number | null {
  const code = String(courseCode || '').trim().toUpperCase();
  if (!code) return null;
  if (code in KTU_CANONICAL_CREDITS) return KTU_CANONICAL_CREDITS[code];
  if (/^MCN\d{3}$/.test(code)) return 0;
  return null;
}

export function getDefaultKtuCourseCredits(courseCode: string | undefined | null): number {
  const code = String(courseCode || '').trim().toUpperCase();
  if (!code) return 4;
  const known = getCanonicalKnownCredits(code);
  if (known !== null) return known;
  if (/^[A-Z]{2}Q\d{3}$/.test(code)) return 2; // Seminar
  if (/^[A-Z]{2}L1\d{2}$/.test(code)) return 1; // S1/S2 Labs
  if (/^[A-Z]{2}L[2-9]\d{2}$/.test(code) || code.includes('L')) return 2; // S3-S8 Labs
  return 4;
}

/**
 * Normalize AY string to full YYYY-YYYY (e.g. '2023-24' -> '2023-2024').
 */
export function normalizeAcademicYearFull(ay: string | undefined | null): string {
  const clean = String(ay || '').trim();
  if (!clean || /^unassigned$/i.test(clean) || /^unknown$/i.test(clean)) return 'Unassigned';
  const full = clean.match(/^(20\d{2})\s*[-–\/]\s*(20\d{2})$/);
  if (full) {
    return `${full[1]}-${full[2]}`;
  }
  const short = clean.match(/^(20\d{2})\s*[-–\/]\s*(\d{2})$/);
  if (short) {
    const startCentury = short[1].slice(0, 2);
    return `${short[1]}-${startCentury}${short[2]}`;
  }
  return clean;
}

/**
 * Format AY string to short YYYY-YY (e.g. '2023-2024' -> '2023-24').
 */
export function formatAcademicYearShort(ay: string | undefined | null): string {
  const full = normalizeAcademicYearFull(ay);
  const m = full.match(/^(20\d{2})-(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[3]}` : full;
}

export function academicYearsEqual(a: string | undefined | null, b: string | undefined | null): boolean {
  const na = normalizeAcademicYearFull(a);
  const nb = normalizeAcademicYearFull(b);
  if (na === 'Unassigned' || nb === 'Unassigned') return false;
  return na === nb;
}

/**
 * Derive exact Academic Year from cohort batch + semester.
 * Example: Batch '2023-2027':
 *   S1 / S2 -> '2023-2024'
 *   S3 / S4 -> '2024-2025'
 *   S5 / S6 -> '2025-2026'
 *   S7 / S8 -> '2026-2027'
 */
export function computeAcademicYearForBatchSem(
  batchName: string | undefined | null,
  semester: SemesterValue | null | undefined
): string | null {
  if (!batchName || /^unassigned$/i.test(batchName.trim())) return null;
  if (typeof semester !== 'number' || !Number.isInteger(semester) || semester < 1 || semester > 8) {
    return null;
  }
  const m = batchName.trim().match(/^(20\d{2})\s*[-–]/);
  if (!m) return null;
  const admYr = parseInt(m[1], 10);
  if (Number.isNaN(admYr) || admYr < 2000 || admYr > 2099) return null;
  const yrOffset = Math.floor((semester - 1) / 2);
  const ayStart = admYr + yrOffset;
  return `${ayStart}-${ayStart + 1}`;
}

/**
 * Derive Academic Year from exam month/year string (e.g., 'June 2024' -> '2023-2024', 'Dec 2023' -> '2023-2024').
 */
export function deriveAcademicYearFromExamSession(examSession: string | undefined | null): string | null {
  const clean = String(examSession || '').trim();
  if (!clean || /^unknown/i.test(clean)) return null;
  const m = clean.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/i
  );
  if (!m) return null;
  const monthToken = m[1].slice(0, 3).toLowerCase();
  const year = parseInt(m[2], 10);
  const firstHalfMonths = new Set(['jan', 'feb', 'mar', 'apr', 'may', 'jun']);
  if (firstHalfMonths.has(monthToken)) {
    return `${year - 1}-${year}`;
  }
  return `${year}-${year + 1}`;
}

/**
 * Infer BranchCode or 'COMMON' purely from a KTU course code (internal helper for shared-course detection
 * and avoiding faculty department bias from shared math/science/humanities papers).
 */
export function inferBranchFromCourseCode(courseCode: string | undefined | null): BranchCode | 'COMMON' | null {
  const code = String(courseCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return null;

  const catalogHit = KTU_STANDARD_SUBJECT_CATALOG[code];
  if (catalogHit) return catalogHit.branchCode;

  // Common S1/S2 & non-branch courses
  if (/^(MA|PH|ES|HU)/.test(code)) return 'COMMON';
  if (/^CY[TL]1\d{2}$/.test(code)) return 'COMMON'; // CYT100, CYL120 = Engineering Chemistry (Common)
  if (/^MCN\d{3}$/.test(code)) return 'COMMON'; // MCN201, MCN202, MCN301, MCN401 = Mandatory Non-Credit Common

  // 2024 KTU scheme prefixes containing embedded department token (e.g. PCCST301, GBMAT101, UCEST105)
  if (/^[A-Z]{2}(MAT|PHT|PHL|CYT1|CYL1|EST|ESL|HUN|HUT|MCN)\d*/.test(code)) {
    if (!/CY[TL][2-9]/.test(code)) return 'COMMON';
  }
  if (/^(?:[A-Z]{2})?(?:CS|CST|CSL|CSD|CSQ|CSR|CSP|CSI)\d/.test(code)) return 'CS';
  if (/^(?:[A-Z]{2})?(?:CE|CET|CEL|CED|CEQ|CER|CEP|CEI)\d/.test(code)) return 'CE';
  if (/^(?:[A-Z]{2})?(?:ME|MET|MEL|MED|MEQ|MER|MEP|MEI)\d/.test(code)) return 'ME';
  if (/^(?:[A-Z]{2})?(?:MC[TLDPQR]|MR[TLDPQR]|MCTR)\d/.test(code)) return 'MC';
  if (/^(?:[A-Z]{2})?(?:AD|AI|ADT|ADL|ADD|ADQ|ADR|ADP)\d/.test(code)) return 'AD';
  if (/^(?:[A-Z]{2})?(?:CY[TLDPQR][2-9]|CC[TLDPQR]?)\d/.test(code)) return 'CY';

  // Broader prefix matches
  if (code.startsWith('CS')) return 'CS';
  if (code.startsWith('CE')) return 'CE';
  if (code.startsWith('ME')) return 'ME';
  if (code.startsWith('MR') || (code.startsWith('MC') && !code.startsWith('MCN'))) return 'MC';
  if (code.startsWith('AD')) return 'AD';
  if (code.startsWith('CC')) return 'CY';
  if (code.startsWith('CY') && !/^CY[TL]1/.test(code)) return 'CY';

  return null;
}

/**
 * Returns true if the KTU course code is a shared/non-branch course (S1/S2 common, MAT/PHT/CYT1/EST/HUN/MCN).
 */
export function isSharedCommonCourse(courseCode: string | undefined | null): boolean {
  return inferBranchFromCourseCode(courseCode) === 'COMMON';
}

/**
 * Valid semester pair implied by the course code's level digit (e.g. 1xx -> [1,2], 2xx -> [3,4], 3xx -> [5,6], 4xx -> [7,8]).
 */
export function getValidSemesterPairForCourseCode(courseCode: string | undefined | null): [number, number] | null {
  const code = String(courseCode || '').trim().toUpperCase();
  const m = /^[A-Z]{2,5}(\d)(\d{2})$/.exec(code);
  if (!m) return null;
  const yr = parseInt(m[1], 10);
  if (yr === 1) return [1, 2];
  if (yr === 2) return [3, 4];
  if (yr === 3) return [5, 6];
  if (yr === 4) return [7, 8];
  return null;
}

/**
 * Common first-year Group A/B swappable courses (can be S1 or S2 depending on branch/group).
 * Must NEVER be guessed from the course code digit rule — resolve from regular attempts or batch mode only.
 */
export const COMMON_FIRST_YEAR_SWAPPABLE_CODES = new Set<string>([
  'EST100',
  'EST110',
  'EST120',
  'EST130',
  'ESL120',
  'ESL130',
  'PHT100',
  'PHT110',
  'CYT100',
  'PHL120',
  'CYL120',
]);

export function isCommonFirstYearSwappableCode(courseCode: string | undefined | null): boolean {
  const code = String(courseCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return false;
  if (COMMON_FIRST_YEAR_SWAPPABLE_CODES.has(code)) return true;
  // Also guard any 1xx common course ending in 0 (except MAT101/EST102/HUN101/HUN102)
  const m = /^(EST|ESL|PHT|PHL|CYT|CYL)1([0-9]{2})$/.exec(code);
  if (m && m[2].endsWith('0')) return true;
  return false;
}

/**
 * Infer semester (1-8) using KTU 2019 course code digit pattern:
 * - First digit = year (1 = S1/S2, 2 = S3/S4, 3 = S5/S6, 4 = S7/S8)
 * - Last digit odd = first semester of pair, even = second semester of pair
 * - Common first-year swappable codes ending in 0 (EST100..EST130, ESL120..ESL130, PHT100, PHT110, CYT100) return null.
 */
export function inferSemesterFromKtu2019Pattern(courseCode: string | undefined | null): number | null {
  const code = String(courseCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return null;
  if (isCommonFirstYearSwappableCode(code)) return null;

  const catalogHit = KTU_STANDARD_SUBJECT_CATALOG[code];
  if (catalogHit && catalogHit.semester !== null) return catalogHit.semester;

  const m = /^[A-Z]{2,5}(\d)(\d{2})$/.exec(code);
  if (!m) return null;
  const yr = parseInt(m[1], 10);
  const num = parseInt(m[2], 10);

  if (yr === 1) {
    if (num % 10 === 0) return null;
    return num % 2 === 1 ? 1 : 2;
  }
  if (yr === 2) {
    return num % 2 === 1 ? 3 : 4;
  }
  if (yr === 3) {
    return num % 2 === 1 ? 5 : 6;
  }
  if (yr === 4) {
    return num % 2 === 1 ? 7 : 8;
  }
  return null;
}

/**
 * Infer exact semester (1-8) from course code when unambiguous, otherwise null.
 */
export function inferSemesterFromCourseCode(courseCode: string | undefined | null): number | null {
  return inferSemesterFromKtu2019Pattern(courseCode);
}

/**
 * Resolve final Subject semester & branchCode combining regular attempts mode, allocations, PDF header, and course code rules.
 * Never silently defaults unknown subjects to semester 1.
 */
export function resolveSubjectSemesterAndBranch(
  courseCode: string,
  options: {
    regularModeSemester?: SemesterValue | null;
    currentSemester?: SemesterValue | null;
    headerSemester?: SemesterValue | null;
    allocationSemester?: SemesterValue | null;
    currentBranch?: StudentBranchCode | string | null;
    allocationBranch?: StudentBranchCode | string | null;
  } = {}
): { semester: SemesterValue; branchCode: StudentBranchCode } {
  const code = String(courseCode || '').trim().toUpperCase();
  const inferredBranch = inferBranchFromCourseCode(code);
  const validPair = getValidSemesterPairForCourseCode(code);
  const inferredSem = inferSemesterFromCourseCode(code);

  const isValidSemForCode = (sem: SemesterValue | null | undefined): sem is number => {
    const parsed = parseNumericSemester(sem);
    if (parsed === null) return false;
    if (!validPair) return true;
    return parsed === validPair[0] || parsed === validPair[1];
  };

  let resolvedSem: SemesterValue = 'Unknown';
  const regMode = parseNumericSemester(options.regularModeSemester);
  const allocSem = parseNumericSemester(options.allocationSemester);
  const headerSem = parseNumericSemester(options.headerSemester);
  const curSem = parseNumericSemester(options.currentSemester);

  if (regMode !== null && isValidSemForCode(regMode)) {
    resolvedSem = regMode;
  } else if (allocSem !== null && isValidSemForCode(allocSem)) {
    resolvedSem = allocSem;
  } else if (headerSem !== null && isValidSemForCode(headerSem)) {
    resolvedSem = headerSem;
  } else if (curSem !== null && isValidSemForCode(curSem)) {
    resolvedSem = curSem;
  } else if (inferredSem !== null) {
    resolvedSem = inferredSem;
  } else if (curSem !== null && !validPair) {
    resolvedSem = curSem;
  }

  let resolvedBranch: StudentBranchCode = 'UNASSIGNED';
  if (inferredBranch && inferredBranch !== 'COMMON') {
    resolvedBranch = inferredBranch;
  } else {
    const candidates = [options.allocationBranch, options.currentBranch];
    for (const cand of candidates) {
      const upper = String(cand || '').trim().toUpperCase();
      if (upper && upper !== 'UNASSIGNED' && upper !== 'COMMON') {
        resolvedBranch = (upper === 'CC' ? 'CY' : upper) as StudentBranchCode;
        break;
      }
    }
  }

  return { semester: resolvedSem, branchCode: resolvedBranch };
}

// =============================================================================
// Student Name Trailing Grade-Token Stripper (Item C.1)
// =============================================================================

const STRONG_GRADE_TOKENS = new Set([
  'FE',
  'F',
  'AB',
  'ABSENT',
  'TBP*',
  'A+',
  'B+',
  'C+',
]);

const ALL_GRADE_TOKENS = new Set([
  'O',
  'S',
  'A+',
  'A',
  'B+',
  'B',
  'C+',
  'C',
  'D',
  'P',
  'FE',
  'F',
  'AB',
  'ABSENT',
  'TBP*',
]);

const PASSING_SINGLE_CHAR_GRADES = new Set(['O', 'S', 'A', 'B', 'C', 'D', 'P']);

/**
 * Strip trailing exam grade tokens from student names (e.g. from PDF grade-card scrapes)
 * while preserving genuine student initials (e.g. 'ANTO P B', 'ASHOK V J', 'MEERA KRISHNA M S').
 */
export function stripTrailingGradesFromStudentName(rawName: string | undefined | null): string {
  const collapsed = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (/^Student\s*\(/i.test(collapsed)) return collapsed;

  const tokens = collapsed.split(' ');
  if (tokens.length <= 1) return collapsed;

  // Walk backwards from end to find maximal suffix made of grade tokens (or stray dash/ellipsis placeholders)
  let tailStart = tokens.length;
  for (let i = tokens.length - 1; i >= 1; i--) {
    const cleanTok = tokens[i].replace(/[,;]+$/g, '').toUpperCase();
    if (ALL_GRADE_TOKENS.has(cleanTok) || cleanTok === '-' || cleanTok === '--' || cleanTok === '...') {
      tailStart = i;
    } else {
      break;
    }
  }

  if (tailStart >= tokens.length) return collapsed;

  const candidateTail = tokens.slice(tailStart).map((t) => t.replace(/[,;]+$/g, '').toUpperCase());
  const strongCount = candidateTail.filter((t) => STRONG_GRADE_TOKENS.has(t)).length;
  const nonDashCount = candidateTail.filter((t) => t !== '-' && t !== '--' && t !== '...').length;

  // Must have at least 1 unmistakable grade token (FE, AB, Absent, TBP*, A+, B+, C+) OR >= 2 grade tokens with at least one F
  const hasUnmistakable = candidateTail.some((t) => t !== 'F' && STRONG_GRADE_TOKENS.has(t));
  const hasMultipleWithF = nonDashCount >= 2 && candidateTail.includes('F');
  if (!hasUnmistakable && !hasMultipleWithF) {
    return collapsed;
  }

  // Protect genuine 2-letter initials before the grade run:
  // Case 1: Prev word was a 1-char initial NOT in ALL_GRADE_TOKENS (e.g. 'M' in 'MEERA KRISHNA M S FE ...')
  // and candidateTail[0] is a single passing grade letter ('S').
  let cut = tailStart;
  if (
    cut >= 2 &&
    tokens[cut - 1].replace(/\./g, '').length === 1 &&
    PASSING_SINGLE_CHAR_GRADES.has(candidateTail[0])
  ) {
    cut += 1;
  } else if (
    // Case 2: Both candidateTail[0] & candidateTail[1] are single-char passing letters (e.g. 'P B' in 'ANTO P B FE FE FE FE')
    // followed immediately by a multi-token strong-grade run starting with F/FE/AB/TBP*/A+/B+/C+ (e.g. 'FE FE FE FE')
    cut >= 1 &&
    tokens[cut - 1].replace(/\./g, '').length >= 2 &&
    candidateTail.length >= 3 &&
    PASSING_SINGLE_CHAR_GRADES.has(candidateTail[0]) &&
    PASSING_SINGLE_CHAR_GRADES.has(candidateTail[1]) &&
    STRONG_GRADE_TOKENS.has(candidateTail[2])
  ) {
    cut += 2;
  }

  // Ensure the remaining tail actually starts at or contains strong grades
  const finalTail = tokens.slice(cut).map((t) => t.replace(/[,;]+$/g, '').toUpperCase());
  if (finalTail.length === 0) return collapsed;
  const finalHasStrong = finalTail.some((t) => STRONG_GRADE_TOKENS.has(t));
  if (!finalHasStrong) return collapsed;

  const cleaned = tokens.slice(0, cut).join(' ').replace(/[\s\-:]+$/, '').trim();
  return cleaned || collapsed;
}

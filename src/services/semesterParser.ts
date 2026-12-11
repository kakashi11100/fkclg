/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type SemesterValue = number | 'Unknown' | 'Unassigned';

export type SemesterDetectionSource =
  | 'body_text'
  | 'filename'
  | 'metadata'
  | 'inferred_date'
  | 'fallback';

export interface SemesterExtractionResult {
  semester: SemesterValue;
  semesterNumber: number | null;
  source: SemesterDetectionSource;
  confidence: 'high' | 'medium' | 'none';
  warning?: string;
}

export interface PdfDocumentMetadataLike {
  title?: string;
  subject?: string;
  keywords?: string;
  author?: string;
  creationDate?: string;
  modDate?: string;
  [key: string]: unknown;
}

export interface ExtractSemesterOptions {
  text?: string;
  fileName?: string;
  metadata?: PdfDocumentMetadataLike | null;
  defaultValue?: 'Unknown' | 'Unassigned';
}

const ORDINAL_MAP: Record<string, number> = {
  '1st': 1,
  first: 1,
  one: 1,
  i: 1,
  '2nd': 2,
  second: 2,
  two: 2,
  ii: 2,
  '3rd': 3,
  third: 3,
  three: 3,
  iii: 3,
  '4th': 4,
  fourth: 4,
  four: 4,
  iv: 4,
  '5th': 5,
  fifth: 5,
  five: 5,
  v: 5,
  '6th': 6,
  sixth: 6,
  six: 6,
  vi: 6,
  '7th': 7,
  seventh: 7,
  seven: 7,
  vii: 7,
  '8th': 8,
  eighth: 8,
  eight: 8,
  viii: 8,
};

const MONTH_INDEX_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function parseValidSemesterNumber(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (/^[1-8]$/.test(cleaned)) return parseInt(cleaned, 10);
  if (cleaned in ORDINAL_MAP) return ORDINAL_MAP[cleaned];
  return null;
}

/**
 * Step 1: Primary text/regex extraction from body or metadata text.
 */
export function extractSemesterFromText(text: string): number | null {
  const input = String(text || '');
  if (!input.trim()) return null;

  // 1. Course Book Details For S3 / Semester: S3 / Sem - 4 / Semester 3
  const patterns: RegExp[] = [
    /(?:Course\s+Book\s+Details\s+For|Semester\s+Grade\s+Card\s+Report(?:\s+For)?)\s*[:\-]?\s*S?([1-8])\b/i,
    /(?:Semester|Sem(?:ester)?)\s*[:\-\.]?\s*S?([1-8])\b/i,
    /\bB\.?\s*Tech\s+(?:Degree\s+)?S([1-8])\b/i,
    /\bS([1-8])\s*(?:\([A-Z,\s]+\)\s*)?(?:Exam(?:ination)?|Result(?:s)?|Grade\s*Card|Course\s*Book)\b/i,
    /\b(1st|2nd|3rd|[4-8]th|first|second|third|fourth|fifth|sixth|seventh|eighth)\s+(?:Semester|Sem)\b/i,
    /(?:Semester|Sem)\s*[:\-\.]?\s*(VIII|VII|VI|IV|V|III|II|I)\b/i,
    /\b(VIII|VII|VI|IV|V|III|II|I)\s+(?:Semester|Sem)\b/i,
  ];

  for (const rx of patterns) {
    const m = input.match(rx);
    if (m) {
      const n = parseValidSemesterNumber(m[1]);
      if (n !== null) return n;
    }
  }

  return null;
}

/**
 * Step 2a: Secondary clue extraction from PDF filename (e.g., "S3_Result.pdf", "cse-sem-4.pdf").
 */
export function extractSemesterFromFilename(fileName: string): number | null {
  const clean = String(fileName || '').replace(/\.[^.]+$/, '');
  if (!clean.trim()) return null;

  const patterns: RegExp[] = [
    /(?:^|[\s_\-\.\(\[])(?:Semester|Sem)[\s_\-\.]*S?([1-8])(?=$|[\s_\-\.\)\]])/i,
    /(?:^|[\s_\-\.\(\[])S([1-8])(?=$|[\s_\-\.\)\]])/i,
    /(?:^|[\s_\-\.\(\[])(1st|2nd|3rd|[4-8]th|first|second|third|fourth|fifth|sixth|seventh|eighth)[\s_\-\.]*(?:Semester|Sem)(?=$|[\s_\-\.\)\]])/i,
    /(?:^|[\s_\-\.\(\[])(?:Semester|Sem)[\s_\-\.]*(VIII|VII|VI|IV|V|III|II|I)(?=$|[\s_\-\.\)\]])/i,
  ];

  for (const rx of patterns) {
    const m = clean.match(rx);
    if (m) {
      const n = parseValidSemesterNumber(m[1]);
      if (n !== null) return n;
    }
  }

  return null;
}

/**
 * Step 2b: Secondary clue extraction from PDF document metadata dictionary.
 */
export function extractSemesterFromMetadata(
  metadata?: PdfDocumentMetadataLike | null
): number | null {
  if (!metadata || typeof metadata !== 'object') return null;

  const candidateFields = [
    metadata.title,
    metadata.subject,
    metadata.keywords,
    typeof metadata.Title === 'string' ? metadata.Title : undefined,
    typeof metadata.Subject === 'string' ? metadata.Subject : undefined,
    typeof metadata.Keywords === 'string' ? metadata.Keywords : undefined,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  for (const fieldVal of candidateFields) {
    const fromText = extractSemesterFromText(fieldVal);
    if (fromText !== null) return fromText;
    const fromNameLike = extractSemesterFromFilename(fieldVal);
    if (fromNameLike !== null) return fromNameLike;
  }

  return null;
}

function parsePdfDateString(raw: string): { year: number; month: number } | null {
  const s = String(raw || '').trim();
  if (!s) return null;

  // PDF standard date format: D:YYYYMMDD...
  const pdfD = /^D:(20\d{2})(\d{2})/.exec(s);
  if (pdfD) {
    const yr = parseInt(pdfD[1], 10);
    const mo = parseInt(pdfD[2], 10);
    if (mo >= 1 && mo <= 12) return { year: yr, month: mo };
  }

  // ISO / YYYY-MM-DD or YYYY/MM
  const iso = /\b(20\d{2})[-\/](\d{1,2})(?:[-\/]\d{1,2})?\b/.exec(s);
  if (iso) {
    const yr = parseInt(iso[1], 10);
    const mo = parseInt(iso[2], 10);
    if (mo >= 1 && mo <= 12) return { year: yr, month: mo };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /\b\d{1,2}[-\/](\d{1,2})[-\/](20\d{2})\b/.exec(s);
  if (dmy) {
    const mo = parseInt(dmy[1], 10);
    const yr = parseInt(dmy[2], 10);
    if (mo >= 1 && mo <= 12) return { year: yr, month: mo };
  }

  return null;
}

function extractAdmissionYear(text: string, fileName: string): number | null {
  // 1. Explicit Batch: 2022-2026 or 2022-26
  const batchMatch = /\bBatch\s*[:\-]?\s*(20\d{2})\s*[-–]\s*(?:\d{2,4})\b/i.exec(text);
  if (batchMatch) {
    const yr = parseInt(batchMatch[1], 10);
    if (yr >= 2010 && yr <= 2040) return yr;
  }

  // 2. Dominant admission year from register numbers (e.g. NIE22CS001 -> 2022)
  const counts = new Map<number, number>();
  const regRx = /\bL?NIE(\d{2})[A-Z]{2,3}\d{1,4}\b/gi;
  let m;
  while ((m = regRx.exec(text)) !== null) {
    const yr = 2000 + parseInt(m[1], 10);
    if (yr >= 2010 && yr <= 2040) {
      counts.set(yr, (counts.get(yr) || 0) + 1);
    }
  }
  if (counts.size > 0) {
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0];
  }

  // 3. Batch range in filename e.g. 2022-2026
  const fileBatch = /\b(20\d{2})[-–](20\d{2})\b/.exec(fileName);
  if (fileBatch) {
    const y1 = parseInt(fileBatch[1], 10);
    const y2 = parseInt(fileBatch[2], 10);
    if (y2 - y1 === 4) return y1;
  }

  return null;
}

function extractDocumentExamDate(
  text: string,
  metadata?: PdfDocumentMetadataLike | null
): { year: number; month: number } | null {
  // Prefer explicit month + year near Exam/Result/Session/Held headings
  const examDateRx =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(20\d{2})\b/i;
  const m = examDateRx.exec(text);
  if (m) {
    const mo = MONTH_INDEX_MAP[m[1].toLowerCase()];
    const yr = parseInt(m[2], 10);
    if (mo && yr >= 2010 && yr <= 2040) return { year: yr, month: mo };
  }

  const bodyNumericDate = parsePdfDateString(text);
  if (bodyNumericDate) return bodyNumericDate;

  if (metadata) {
    const metaDate =
      parsePdfDateString(String(metadata.creationDate || '')) ||
      parsePdfDateString(String(metadata.modDate || ''));
    if (metaDate) return metaDate;
  }

  return null;
}

/**
 * Step 2c: Infer semester (1..8) from document dates, academic year, and student admission year.
 */
export function inferSemesterFromDates(
  text: string,
  fileName: string = '',
  metadata?: PdfDocumentMetadataLike | null
): number | null {
  const admYear = extractAdmissionYear(text, fileName);
  if (admYear === null) return null;

  const examDate = extractDocumentExamDate(text, metadata);
  if (examDate) {
    // KTU academic calendar: Jul-Jan -> Odd semester (S1,S3,S5,S7); Feb-Jun -> Even semester (S2,S4,S6,S8)
    const isEven = examDate.month >= 2 && examDate.month <= 6;
    const academicStart = examDate.month >= 7 ? examDate.year : examDate.year - 1;
    const yearOffset = academicStart - admYear;
    if (yearOffset >= 0 && yearOffset <= 3) {
      const candidate = yearOffset * 2 + (isEven ? 2 : 1);
      if (candidate >= 1 && candidate <= 8) return candidate;
    }
  }

  // Check Academic Year + course code year digits (e.g. 2023-2024 with adm 2022 + even/odd clues if unambiguous)
  const ayMatch = /Academic\s*Year\s*[:\-]?\s*(20\d{2})\s*[-–]\s*(?:20\d{2}|\d{2})/i.exec(text);
  if (ayMatch) {
    const ayStart = parseInt(ayMatch[1], 10);
    const yearOffset = ayStart - admYear;
    if (yearOffset >= 0 && yearOffset <= 3) {
      if (/\bOdd\s+Sem/i.test(text)) return yearOffset * 2 + 1;
      if (/\bEven\s+Sem/i.test(text)) return yearOffset * 2 + 2;
    }
  }

  return null;
}

/**
 * Multi-step PDF semester detection fallback chain:
 * 1. Primary text/regex extraction from PDF body
 * 2. Secondary clues: PDF filename -> document metadata -> date/batch inference
 * 3. Safe fallback ('Unknown' or 'Unassigned') + warning log so ingestion never crashes
 */
export function extractSemesterWithFallback(
  options: ExtractSemesterOptions
): SemesterExtractionResult {
  const text = String(options.text || '');
  const fileName = String(options.fileName || '');
  const metadata = options.metadata || null;
  const fallbackValue = options.defaultValue || 'Unknown';

  // Step 1: Primary extraction from PDF body text
  const fromBody = extractSemesterFromText(text);
  if (fromBody !== null) {
    return {
      semester: fromBody,
      semesterNumber: fromBody,
      source: 'body_text',
      confidence: 'high',
    };
  }

  // Step 2a: Secondary clue - PDF filename
  const fromFilename = extractSemesterFromFilename(fileName);
  if (fromFilename !== null) {
    return {
      semester: fromFilename,
      semesterNumber: fromFilename,
      source: 'filename',
      confidence: 'medium',
    };
  }

  // Step 2b: Secondary clue - Document metadata
  const fromMetadata = extractSemesterFromMetadata(metadata);
  if (fromMetadata !== null) {
    return {
      semester: fromMetadata,
      semesterNumber: fromMetadata,
      source: 'metadata',
      confidence: 'medium',
    };
  }

  // Step 2c: Secondary clue - Infer from dates + admission/batch year
  const fromDates = inferSemesterFromDates(text, fileName, metadata);
  if (fromDates !== null) {
    return {
      semester: fromDates,
      semesterNumber: fromDates,
      source: 'inferred_date',
      confidence: 'medium',
    };
  }

  // Step 3: Safe fallback + warning
  const label = fileName || 'uploaded PDF';
  const warning = `Could not detect semester from PDF body, filename, metadata, or dates for "${label}". Assigned safe default "${fallbackValue}".`;
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(`[SemesterParser] ${warning}`);
  }

  return {
    semester: fallbackValue,
    semesterNumber: null,
    source: 'fallback',
    confidence: 'none',
    warning,
  };
}

export function isNumericSemester(sem: unknown): sem is number {
  return typeof sem === 'number' && Number.isInteger(sem) && sem >= 1 && sem <= 8;
}

export function formatSemesterLabel(sem: unknown): string {
  if (typeof sem === 'number' && Number.isInteger(sem) && sem >= 1 && sem <= 8) {
    return `S${sem}`;
  }
  const s = String(sem ?? '').trim();
  if (/^[1-8]$/.test(s)) return `S${s}`;
  if (/^S[1-8]$/i.test(s)) return s.toUpperCase();
  if (s === 'Unknown' || s === 'Unassigned') return s;
  return 'Unknown';
}

export function semesterSortKey(sem: unknown): number {
  if (typeof sem === 'number' && Number.isInteger(sem) && sem >= 1 && sem <= 8) {
    return sem;
  }
  const s = String(sem ?? '').trim();
  if (/^S?([1-8])$/i.test(s)) {
    return parseInt(s.replace(/^S/i, ''), 10);
  }
  return 99;
}

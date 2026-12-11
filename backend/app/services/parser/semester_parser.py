import logging
import re
from typing import Any, Dict, Optional, Tuple, Union

logger = logging.getLogger(__name__)

ORDINAL_MAP: Dict[str, int] = {
    "1st": 1,
    "first": 1,
    "one": 1,
    "i": 1,
    "2nd": 2,
    "second": 2,
    "two": 2,
    "ii": 2,
    "3rd": 3,
    "third": 3,
    "three": 3,
    "iii": 3,
    "4th": 4,
    "fourth": 4,
    "four": 4,
    "iv": 4,
    "5th": 5,
    "fifth": 5,
    "five": 5,
    "v": 5,
    "6th": 6,
    "sixth": 6,
    "six": 6,
    "vi": 6,
    "7th": 7,
    "seventh": 7,
    "seven": 7,
    "vii": 7,
    "8th": 8,
    "eighth": 8,
    "eight": 8,
    "viii": 8,
}

MONTH_INDEX_MAP: Dict[str, int] = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}


def _parse_valid_semester_token(raw: Optional[str]) -> Optional[int]:
    if not raw:
        return None
    cleaned = raw.strip().lower()
    if re.fullmatch(r"[1-8]", cleaned):
        return int(cleaned)
    return ORDINAL_MAP.get(cleaned)


def extract_semester_from_text(text: str) -> Optional[int]:
    if not text or not text.strip():
        return None

    patterns = [
        r"(?:Course\s+Book\s+Details\s+For|Semester\s+Grade\s+Card\s+Report(?:\s+For)?)\s*[:\-]?\s*S?([1-8])\b",
        r"(?:Semester|Sem(?:ester)?)\s*[:\-\.]?\s*S?([1-8])\b",
        r"\bB\.?\s*Tech\s+(?:Degree\s+)?S([1-8])\b",
        r"\bS([1-8])\s*(?:\([A-Z,\s]+\)\s*)?(?:Exam(?:ination)?|Result(?:s)?|Grade\s*Card|Course\s*Book)\b",
        r"\b(1st|2nd|3rd|[4-8]th|first|second|third|fourth|fifth|sixth|seventh|eighth)\s+(?:Semester|Sem)\b",
        r"(?:Semester|Sem)\s*[:\-\.]?\s*(VIII|VII|VI|IV|V|III|II|I)\b",
        r"\b(VIII|VII|VI|IV|V|III|II|I)\s+(?:Semester|Sem)\b",
    ]
    for rx in patterns:
        m = re.search(rx, text, flags=re.IGNORECASE)
        if m:
            n = _parse_valid_semester_token(m.group(1))
            if n is not None:
                return n
    return None


def extract_semester_from_filename(filename: str) -> Optional[int]:
    clean = re.sub(r"\.[^.]+$", "", str(filename or ""))
    if not clean.strip():
        return None

    patterns = [
        r"(?:^|[\s_\-\.\(\[])(?:Semester|Sem)[\s_\-\.]*S?([1-8])(?=$|[\s_\-\.\)\]])",
        r"(?:^|[\s_\-\.\(\[])S([1-8])(?=$|[\s_\-\.\)\]])",
        r"(?:^|[\s_\-\.\(\[])(1st|2nd|3rd|[4-8]th|first|second|third|fourth|fifth|sixth|seventh|eighth)[\s_\-\.]*(?:Semester|Sem)(?=$|[\s_\-\.\)\]])",
        r"(?:^|[\s_\-\.\(\[])(?:Semester|Sem)[\s_\-\.]*(VIII|VII|VI|IV|V|III|II|I)(?=$|[\s_\-\.\)\]])",
    ]
    for rx in patterns:
        m = re.search(rx, clean, flags=re.IGNORECASE)
        if m:
            n = _parse_valid_semester_token(m.group(1))
            if n is not None:
                return n
    return None


def extract_semester_from_metadata(metadata: Optional[Dict[str, Any]]) -> Optional[int]:
    if not metadata or not isinstance(metadata, dict):
        return None
    for key in ("Title", "title", "Subject", "subject", "Keywords", "keywords"):
        val = metadata.get(key)
        if isinstance(val, str) and val.strip():
            sem = extract_semester_from_text(val) or extract_semester_from_filename(val)
            if sem is not None:
                return sem
    return None


def _parse_date_year_month(raw: str) -> Optional[Tuple[int, int]]:
    s = str(raw or "").strip()
    if not s:
        return None

    pdf_d = re.match(r"^D:(20\d{2})(\d{2})", s)
    if pdf_d:
        yr, mo = int(pdf_d.group(1)), int(pdf_d.group(2))
        if 1 <= mo <= 12:
            return yr, mo

    iso = re.search(r"\b(20\d{2})[-/](\d{1,2})(?:[-/]\d{1,2})?\b", s)
    if iso:
        yr, mo = int(iso.group(1)), int(iso.group(2))
        if 1 <= mo <= 12:
            return yr, mo

    dmy = re.search(r"\b\d{1,2}[-/](\d{1,2})[-/](20\d{2})\b", s)
    if dmy:
        mo, yr = int(dmy.group(1)), int(dmy.group(2))
        if 1 <= mo <= 12:
            return yr, mo

    return None


def _extract_admission_year(text: str, filename: str) -> Optional[int]:
    batch_m = re.search(r"\bBatch\s*[:\-]?\s*(20\d{2})\s*[-–]\s*\d{2,4}\b", text, flags=re.IGNORECASE)
    if batch_m:
        yr = int(batch_m.group(1))
        if 2010 <= yr <= 2040:
            return yr

    reg_counts: Dict[int, int] = {}
    for m in re.finditer(r"\bL?NIE(\d{2})[A-Z]{2,3}\d{1,4}\b", text, flags=re.IGNORECASE):
        yr = 2000 + int(m.group(1))
        if 2010 <= yr <= 2040:
            reg_counts[yr] = reg_counts.get(yr, 0) + 1
    if reg_counts:
        return max(reg_counts.items(), key=lambda kv: kv[1])[0]

    file_batch = re.search(r"\b(20\d{2})[-–](20\d{2})\b", filename)
    if file_batch:
        y1, y2 = int(file_batch.group(1)), int(file_batch.group(2))
        if y2 - y1 == 4:
            return y1

    return None


def _extract_exam_year_month(
    text: str, metadata: Optional[Dict[str, Any]]
) -> Optional[Tuple[int, int]]:
    m = re.search(
        r"\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(20\d{2})\b",
        text,
        flags=re.IGNORECASE,
    )
    if m:
        mo = MONTH_INDEX_MAP.get(m.group(1).lower())
        yr = int(m.group(2))
        if mo and 2010 <= yr <= 2040:
            return yr, mo

    numeric_date = _parse_date_year_month(text)
    if numeric_date:
        return numeric_date

    if metadata:
        for key in ("CreationDate", "creationDate", "ModDate", "modDate"):
            val = metadata.get(key)
            if isinstance(val, str):
                parsed = _parse_date_year_month(val)
                if parsed:
                    return parsed
    return None


def infer_semester_from_dates(
    text: str, filename: str = "", metadata: Optional[Dict[str, Any]] = None
) -> Optional[int]:
    adm_yr = _extract_admission_year(text, filename)
    if adm_yr is None:
        return None

    exam_ym = _extract_exam_year_month(text, metadata)
    if exam_ym:
        exam_yr, exam_mo = exam_ym
        is_even = 2 <= exam_mo <= 6
        academic_start = exam_yr if exam_mo >= 7 else exam_yr - 1
        year_offset = academic_start - adm_yr
        if 0 <= year_offset <= 3:
            candidate = year_offset * 2 + (2 if is_even else 1)
            if 1 <= candidate <= 8:
                return candidate

    ay_m = re.search(
        r"Academic\s*Year\s*[:\-]?\s*(20\d{2})\s*[-–]\s*(?:20\d{2}|\d{2})",
        text,
        flags=re.IGNORECASE,
    )
    if ay_m:
        ay_start = int(ay_m.group(1))
        year_offset = ay_start - adm_yr
        if 0 <= year_offset <= 3:
            if re.search(r"\bOdd\s+Sem", text, flags=re.IGNORECASE):
                return year_offset * 2 + 1
            if re.search(r"\bEven\s+Sem", text, flags=re.IGNORECASE):
                return year_offset * 2 + 2

    return None


def extract_semester_with_fallback(
    text: str,
    filename: str = "",
    metadata: Optional[Dict[str, Any]] = None,
    default_value: str = "Unknown",
) -> Dict[str, Any]:
    from_body = extract_semester_from_text(text)
    if from_body is not None:
        return {
            "semester": from_body,
            "semester_number": from_body,
            "source": "body_text",
            "confidence": "high",
            "warning": None,
        }

    from_file = extract_semester_from_filename(filename)
    if from_file is not None:
        return {
            "semester": from_file,
            "semester_number": from_file,
            "source": "filename",
            "confidence": "medium",
            "warning": None,
        }

    from_meta = extract_semester_from_metadata(metadata)
    if from_meta is not None:
        return {
            "semester": from_meta,
            "semester_number": from_meta,
            "source": "metadata",
            "confidence": "medium",
            "warning": None,
        }

    from_dates = infer_semester_from_dates(text, filename, metadata)
    if from_dates is not None:
        return {
            "semester": from_dates,
            "semester_number": from_dates,
            "source": "inferred_date",
            "confidence": "medium",
            "warning": None,
        }

    label = filename or "uploaded PDF"
    warning = (
        f'Could not detect semester from PDF body, filename, metadata, or dates for "{label}". '
        f'Assigned safe default "{default_value}".'
    )
    logger.warning("[SemesterParser] %s", warning)
    return {
        "semester": default_value,
        "semester_number": None,
        "source": "fallback",
        "confidence": "none",
        "warning": warning,
    }

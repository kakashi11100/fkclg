import csv
import io
import re
from typing import Any, Dict, List, Optional, Tuple
import openpyxl

REG_NO_REGEX = re.compile(r"^L?NIE\d{2}[A-Z]{2,3}\d{1,4}$")
SHORT_ROLL_REGEX = re.compile(r"^(\d{2})L?([A-Z]{2,6})\d{1,4}$")

VALID_BRANCH_CODES = {"AD", "CE", "CS", "CY", "MC", "ME"}

ADM_HEADER_ALIASES = {
    "admissionnumber",
    "admissionno",
    "admno",
    "admnumber",
    "admissionid",
    "rollno",
    "rollnumber",
    "roll",
}

NAME_HEADER_ALIASES = {
    "studentname",
    "studentsname",
    "nameofthestudent",
    "nameofstudent",
    "name",
    "fullname",
    "candidatename",
}

REG_HEADER_ALIASES = {
    "registernumber",
    "registerno",
    "regno",
    "kturegisternumber",
    "kturegno",
    "universityregisternumber",
    "universityregno",
}

BRANCH_HEADER_ALIASES = {
    "branch",
    "branchcode",
    "department",
    "dept",
    "program",
    "programme",
}

BATCH_HEADER_ALIASES = {
    "batch",
    "batchname",
    "academicyear",
    "year",
}


def is_spreadsheet_filename(filename: str) -> bool:
    lower = (filename or "").lower()
    return lower.endswith(".xlsx") or lower.endswith(".xls") or lower.endswith(".csv")


def normalize_header(header: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(header or "").lower())


def normalize_name(name: str) -> str:
    return re.sub(r"\s+", " ", str(name or "").strip()).lower()


def _match_branch_string(val: str) -> Optional[str]:
    clean = str(val or "").strip().upper()
    if not clean:
        return None
    if clean in {"CC", "CY", "CSCY"} or "CYBER" in clean or re.search(r"\b(?:CY|CC|CSCY)\b", clean):
        return "CY"
    if clean in VALID_BRANCH_CODES:
        return clean
    if clean in {"AI&DS", "AIDS"} or "ARTIFICIAL" in clean or "DATA SCIENCE" in clean or re.search(r"\bAD\b", clean):
        return "AD"
    if "MECHATRONICS" in clean or re.search(r"\b(?:MC|MCTR)\b", clean):
        return "MC"
    if "MECHANICAL" in clean or re.search(r"\b(?:ME|MECH)\b", clean):
        return "ME"
    if "CIVIL" in clean or re.search(r"\bCE\b", clean):
        return "CE"
    if clean in {"CSE", "CSEA", "CSEB"} or "COMPUTER SCIENCE" in clean or re.search(r"\bCSE?\b", clean):
        return "CS"
    return None


def _extract_reg_branch_token(reg_no: str) -> Optional[str]:
    clean = re.sub(r"\s+", "", str(reg_no or "").strip().upper())
    m = re.match(r"^L?NIE\d{2}([A-Z]{2,3})\d{1,4}$", clean)
    if not m:
        return None
    return _match_branch_string(m.group(1))


def normalize_branch_code(raw_branch: str = "", reg_no: str = "") -> Optional[str]:
    from_reg = _extract_reg_branch_token(reg_no)
    clean_raw = str(raw_branch or "").strip().upper()
    mapped_raw = _match_branch_string(clean_raw)
    if mapped_raw == "CY" or clean_raw == "CC":
        return "CY"
    if from_reg == "CY" and (not clean_raw or clean_raw in {"UNASSIGNED", "CC", "CY"}):
        return "CY"
    if not clean_raw or clean_raw == "UNASSIGNED":
        return from_reg
    return mapped_raw or (clean_raw if clean_raw in VALID_BRANCH_CODES else from_reg)


def infer_branch_code(
    raw_branch: str = "",
    reg_no: str = "",
    sheet_name: str = "",
    adm_or_roll: str = "",
) -> Optional[str]:
    if raw_branch:
        from_col = _match_branch_string(raw_branch)
        if from_col:
            return from_col

    from_reg = _extract_reg_branch_token(reg_no)
    if from_reg:
        return from_reg

    if sheet_name:
        from_sheet = _match_branch_string(sheet_name)
        if from_sheet:
            return from_sheet

    if adm_or_roll:
        m = SHORT_ROLL_REGEX.match(adm_or_roll.strip().upper())
        if m:
            from_roll = _match_branch_string(m.group(2))
            if from_roll:
                return from_roll

    return None


def infer_batch_name(
    raw_batch: str = "",
    reg_no: str = "",
    adm_or_roll: str = "",
) -> Optional[str]:
    if raw_batch and raw_batch.strip():
        trimmed = raw_batch.strip()
        short_match = re.match(r"^(20\d{2})\s*-\s*(\d{2})$", trimmed)
        if short_match:
            return f"{short_match.group(1)}-20{short_match.group(2)}"
        full_match = re.match(r"^(20\d{2})\s*-\s*(20\d{2})$", trimmed)
        if full_match:
            return f"{full_match.group(1)}-{full_match.group(2)}"
        return trimmed

    clean_reg = re.sub(r"\s+", "", str(reg_no or "").strip().upper())
    reg_m = re.match(r"^L?NIE(\d{2})[A-Z]{2,3}\d{1,4}$", clean_reg)
    if reg_m:
        yy = int(reg_m.group(1))
        return f"20{yy}-20{yy + 4}"

    if adm_or_roll:
        m = SHORT_ROLL_REGEX.match(adm_or_roll.strip().upper())
        if m:
            yy = int(m.group(1))
            if 10 <= yy <= 40:
                return f"20{yy}-20{yy + 4}"

    return None


def _find_best_header_row_index(matrix: List[List[str]]) -> int:
    limit = min(len(matrix), 15)
    best_score = -1
    best_idx = -1

    for i in range(limit):
        row = matrix[i]
        non_empty = [str(c or "").strip() for c in row if str(c or "").strip()]
        if not non_empty:
            continue

        score = 0
        for cell_text in non_empty:
            norm = normalize_header(cell_text)
            if norm in ADM_HEADER_ALIASES or norm in NAME_HEADER_ALIASES:
                score += 10
            elif norm in REG_HEADER_ALIASES:
                score += 5
            elif norm in BRANCH_HEADER_ALIASES or norm in BATCH_HEADER_ALIASES:
                score += 3

        if score > best_score:
            best_score = score
            best_idx = i

    if best_score >= 10:
        return best_idx

    for i in range(limit):
        non_empty = [c for c in matrix[i] if str(c or "").strip()]
        if len(non_empty) >= 2:
            return i
    for i, row in enumerate(matrix):
        if any(str(c or "").strip() for c in row):
            return i
    return -1


class StudentListParser:
    @staticmethod
    def _extract_sheets(
        content: bytes,
        filename: str,
    ) -> List[Tuple[str, List[List[str]], List[Tuple[int, int, int, int]]]]:
        """
        Returns list of (sheet_name, matrix, merged_ranges_0indexed) where merged ranges are
        (min_row, max_row, min_col, max_col) 0-indexed.
        """
        lower = filename.lower()
        if lower.endswith(".csv"):
            text = content.decode("utf-8-sig", errors="replace")
            reader = csv.reader(io.StringIO(text))
            matrix = [[str(c or "").strip() for c in row] for row in reader]
            return [("CSV", matrix, [])]

        if lower.endswith(".xls") and not lower.endswith(".xlsx"):
            try:
                import pandas as pd  # type: ignore

                xl = pd.ExcelFile(io.BytesIO(content))
                sheets_out: List[Tuple[str, List[List[str]], List[Tuple[int, int, int, int]]]] = []
                for sname in xl.sheet_names:
                    df = xl.parse(sname, header=None, dtype=str).fillna("")
                    matrix = [[str(c or "").strip() for c in row] for row in df.values.tolist()]
                    sheets_out.append((str(sname), matrix, []))
                return sheets_out
            except Exception as exc:
                raise ValueError(
                    f"Unable to parse legacy .xls file '{filename}'. Please ensure pandas/xlrd is installed or upload .xlsx/.csv. ({exc})"
                )

        # Default: .xlsx via openpyxl (iterate ALL worksheets + preserve merged cell ranges)
        wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=False)
        sheets_out = []
        for ws in wb.worksheets:
            matrix: List[List[str]] = []
            for row in ws.iter_rows(values_only=True):
                matrix.append([str(c).strip() if c is not None else "" for c in row])
            merges: List[Tuple[int, int, int, int]] = []
            for rng in ws.merged_cells.ranges:
                merges.append((rng.min_row - 1, rng.max_row - 1, rng.min_col - 1, rng.max_col - 1))
            sheets_out.append((ws.title, matrix, merges))
        wb.close()
        return sheets_out

    @staticmethod
    def parse_raw(
        content: bytes,
        filename: str,
        custom_mapping: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        sheets = StudentListParser._extract_sheets(content, filename)
        if not sheets:
            raise ValueError(f"Spreadsheet '{filename}' contains no worksheets.")

        all_headers: List[str] = []
        all_headers_set = set()
        all_raw_rows: List[Dict[str, Any]] = []
        parsed_sheets: List[str] = []

        for sheet_name, matrix, merges in sheets:
            if not matrix:
                continue

            header_row_idx = _find_best_header_row_index(matrix)
            if header_row_idx == -1:
                continue

            raw_header_row = matrix[header_row_idx]
            col_indices: List[Tuple[int, str]] = []
            used_names = set()

            for idx, cell in enumerate(raw_header_row):
                label = str(cell or "").strip()
                if label:
                    unique_label = label
                    suffix = 2
                    while unique_label in used_names:
                        unique_label = f"{label} ({suffix})"
                        suffix += 1
                    used_names.add(unique_label)
                    col_indices.append((idx, unique_label))
                    if unique_label not in all_headers_set:
                        all_headers_set.add(unique_label)
                        all_headers.append(unique_label)

            if not col_indices:
                continue

            # Skip vertically merged header span (e.g. A1:A2 & B1:B2)
            skip_merged_until = header_row_idx
            for min_r, max_r, min_c, _ in merges:
                if min_r <= header_row_idx < max_r and min_c < 3:
                    if max_r > skip_merged_until:
                        skip_merged_until = max_r

            sheet_row_count = 0
            for r in range(header_row_idx + 1, len(matrix)):
                row_arr = matrix[r]
                if r <= skip_merged_until:
                    first_two_blank = all(
                        (row_arr[c_idx].strip() if c_idx < len(row_arr) else "") == ""
                        for c_idx, _ in col_indices[:2]
                    )
                    if first_two_blank:
                        continue

                row_obj: Dict[str, str] = {}
                has_content = False
                for c_idx, header in col_indices:
                    val = row_arr[c_idx].strip() if c_idx < len(row_arr) else ""
                    row_obj[header] = val
                    if val != "":
                        has_content = True

                if has_content:
                    all_raw_rows.append({
                        "sheet_name": sheet_name,
                        "excel_row_number": r + 1,
                        "data": row_obj,
                    })
                    sheet_row_count += 1

            if sheet_row_count > 0:
                parsed_sheets.append(sheet_name)

        if not all_headers or not all_raw_rows:
            raise ValueError(f"Spreadsheet '{filename}' has no valid data rows across any worksheet.")

        # Auto-detect columns case-insensitively ignoring spaces and punctuation
        detected: Dict[str, Optional[str]] = {
            "admission_number": None,
            "student_name": None,
            "register_number": None,
            "branch": None,
            "batch": None,
        }

        for h in all_headers:
            norm = normalize_header(h)
            if not detected["admission_number"] and norm in ADM_HEADER_ALIASES:
                detected["admission_number"] = h
            elif not detected["student_name"] and norm in NAME_HEADER_ALIASES:
                detected["student_name"] = h
            elif not detected["register_number"] and norm in REG_HEADER_ALIASES:
                detected["register_number"] = h
            elif not detected["branch"] and norm in BRANCH_HEADER_ALIASES:
                detected["branch"] = h
            elif not detected["batch"] and norm in BATCH_HEADER_ALIASES:
                detected["batch"] = h

        if custom_mapping:
            for key in ["admission_number", "student_name", "register_number", "branch", "batch"]:
                camel_key = {
                    "admission_number": "admissionNumber",
                    "student_name": "studentName",
                    "register_number": "registerNumber",
                    "branch": "branch",
                    "batch": "batch",
                }[key]
                mapped_val = custom_mapping.get(key) or custom_mapping.get(camel_key)
                if mapped_val and mapped_val in all_headers:
                    detected[key] = mapped_val

        needs_mapping = not (detected["admission_number"] and detected["student_name"])

        return {
            "sheet_names": parsed_sheets,
            "headers": all_headers,
            "raw_rows": all_raw_rows,
            "mapping": detected,
            "needs_mapping": needs_mapping,
        }

import os
import re
import pdfplumber
from typing import Dict, Any, List
from app.services.parser.student_list_parser import normalize_branch_code
from app.services.parser.semester_parser import extract_semester_with_fallback

_TRAILING_GRADE_TOKEN_RE = re.compile(
    r"(?:\s+(?:O|S|A\+|A|B\+|B|C\+|C|D|P|FE|F|AB|ABSENT|TBP\*?|WITHHELD))+$",
    flags=re.IGNORECASE,
)


def _strip_trailing_grades(raw_name: str) -> str:
    s = re.sub(r"\s+", " ", str(raw_name or "")).strip()
    while s:
        updated = _TRAILING_GRADE_TOKEN_RE.sub("", s).strip()
        if updated == s:
            break
        s = updated
    return s


class GradeCardParser:
    @staticmethod
    def parse(file_path: str) -> Dict[str, Any]:
        records = []
        metadata: Dict[str, Any] = {}
        warnings: List[str] = []

        with pdfplumber.open(file_path) as pdf:
            full_text = "\n".join(page.extract_text() or "" for page in pdf.pages)
            pdf_meta = getattr(pdf, "metadata", None) or {}

            # Extract metadata
            branch_match = re.search(r"Branch\s*:\s*([A-Za-z\s&\.()\-]+)", full_text)
            metadata["branch"] = branch_match.group(1).strip() if branch_match else "MECHANICAL ENGINEERING"
            metadata["branch_code"] = normalize_branch_code(metadata["branch"]) or "UNASSIGNED"

            sem_res = extract_semester_with_fallback(
                full_text,
                filename=os.path.basename(file_path),
                metadata=pdf_meta,
            )
            metadata["semester"] = sem_res["semester"]
            metadata["semester_source"] = sem_res["source"]
            if sem_res.get("warning"):
                warnings.append(sem_res["warning"])

            # Extract student rows
            # Pattern: NIE22ME004-ANTO P B F F F F P B C 2.0 2.0 0.82 0.82
            row_pattern = re.compile(
                r"(L?NIE[0-9]{2}[A-Z]{2,3}[0-9]{1,4})-([A-Za-z\s\.]+?)\s+([O|S|A\+|A|B\+|B|C\+|C|D|P|FE|F|AB|Absent|TBP\*\-\s]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)"
            )

            course_codes = ["MAT101", "PHT110", "EST110", "EST100", "EST120", "HUN101", "PHL120", "ESL120"]

            for match in row_pattern.finditer(full_text):
                reg_no = match.group(1).strip().upper()
                name = _strip_trailing_grades(match.group(2).strip())
                grades = match.group(3).strip().split()
                earned_credits = float(match.group(4))
                cum_credits = float(match.group(5))
                sgpa = float(match.group(6))
                cgpa = float(match.group(7))

                grade_map = {}
                for idx, g in enumerate(grades):
                    if g in ("-", "--"):
                        continue
                    code = course_codes[idx] if idx < len(course_codes) else f"SUB_{idx+1}"
                    grade_map[code] = "Absent" if g == "AB" else g

                records.append({
                    "register_number": reg_no,
                    "student_name": name,
                    "branch_code": normalize_branch_code(metadata["branch"], reg_no) or "UNASSIGNED",
                    "grades": grade_map,
                    "earned_credits": earned_credits,
                    "cum_credits": cum_credits,
                    "sgpa": sgpa,
                    "cgpa": cgpa,
                })

        return {
            "metadata": metadata,
            "records": records,
            "warnings": warnings,
        }

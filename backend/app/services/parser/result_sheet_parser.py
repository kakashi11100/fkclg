import os
import re
import pdfplumber
from typing import Dict, Any, List
from app.services.parser.student_list_parser import normalize_branch_code
from app.services.parser.semester_parser import extract_semester_with_fallback

class UniversityResultSheetParser:
    @staticmethod
    def parse(file_path: str) -> Dict[str, Any]:
        records = []
        exam_metadata: Dict[str, Any] = {}
        warnings: List[str] = []

        with pdfplumber.open(file_path) as pdf:
            full_text = "\n".join(page.extract_text() or "" for page in pdf.pages)
            pdf_meta = getattr(pdf, "metadata", None) or {}

            # Metadata
            exam_match = re.search(r"B\.Tech\s+S([1-8])\s*\(([^)]+)\)\s*Exam\s*([A-Za-z0-9\s]+?)\s*\(([0-9]{4})\s*Scheme\)", full_text)
            if exam_match:
                exam_metadata["semester"] = int(exam_match.group(1))
                exam_metadata["semester_source"] = "body_text"
                exam_metadata["exam_type"] = exam_match.group(2).strip()
                exam_metadata["exam_session"] = exam_match.group(3).strip()
                exam_metadata["scheme"] = exam_match.group(4).strip()
            else:
                sem_res = extract_semester_with_fallback(
                    full_text,
                    filename=os.path.basename(file_path),
                    metadata=pdf_meta,
                )
                exam_metadata["semester"] = sem_res["semester"]
                exam_metadata["semester_source"] = sem_res["source"]
                if sem_res.get("warning"):
                    warnings.append(sem_res["warning"])
                exam_metadata["exam_type"] = "S, FE"
                exam_metadata["exam_session"] = "June 2024"
                exam_metadata["scheme"] = "2019"

            # Parse line by line: NIE19ME006 MAT101(F), CYT100(F) (supports LNIE, CC->CY, 1-4 digits, A+/B+/C+)
            line_pattern = re.compile(r"(L?NIE[0-9]{2}[A-Z]{2,3}[0-9]{1,4})\s+([A-Za-z0-9,\s\(\)\*\+]+)")

            for match in line_pattern.finditer(full_text):
                reg_no = match.group(1).strip().upper()
                grades_raw = match.group(2).strip()

                grade_entries = re.findall(r"([A-Za-z0-9]{5,7})\(([^)]+)\)", grades_raw)
                parsed_grades = [{"course_code": code, "grade": g} for code, g in grade_entries]

                if parsed_grades:
                    records.append({
                        "register_number": reg_no,
                        "branch_code": normalize_branch_code("", reg_no) or "UNASSIGNED",
                        "semester": exam_metadata["semester"],
                        "grades": parsed_grades,
                    })

        return {
            "metadata": exam_metadata,
            "records": records,
            "warnings": warnings,
        }

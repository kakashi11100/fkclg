import os
import re
import pdfplumber
from typing import Dict, Any, List
from app.services.parser.student_list_parser import normalize_branch_code
from app.services.parser.semester_parser import extract_semester_with_fallback

def _clean_corrupted_faculty_name(raw_name: str) -> str:
    s = re.sub(r"\s+", " ", str(raw_name or "")).strip()
    if not s:
        return ""

    qp_match = re.match(r"^.*\bQP\s*Setter\b[\s:\-\|]*", s, flags=re.IGNORECASE)
    if qp_match:
        s = s[qp_match.end():].strip()
    elif re.search(r"\bName\s+of\s+Faculty\b", s, flags=re.IGNORECASE):
        s = re.sub(r"^.*\bName\s+of\s+Faculty\b[\s:\-\|]*", "", s, flags=re.IGNORECASE).strip()
    elif re.match(
        r"^\s*\b(?:Course\s*Name|Course\s*Code|Name\s+and\s+Year\s+of\s+Batch|Contact\s*Number|Email|Main\s*Faculty)\b",
        s,
        flags=re.IGNORECASE,
    ):
        s = re.sub(
            r"^\s*(?:\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty)\b[\s:\-\|]*)+",
            "",
            s,
            flags=re.IGNORECASE,
        ).strip()

    s = re.sub(r"^(?:Yes|No)\s+", "", s, flags=re.IGNORECASE)
    s = re.sub(
        r"\s+\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty|QP\s*Setter|Page\s*No|Slot)\b.*$",
        "",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"\s*\(KTU-F[0-9]+\).*$", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s+[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+.*$", "", s)
    s = re.sub(r"\s+\b\d{10}\b.*$", "", s)
    s = re.sub(
        r"\b(?:Course\s*Name|Course\s*Code|Name\s+of\s+Faculty|Contact\s*Number|Email|Name\s+and\s+Year\s+of\s+Batch|Main\s*Faculty|QP\s*Setter)\b",
        " ",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"^[\s:\-\|]+|[\s:\-\|]+$", "", s)
    return re.sub(r"\s+", " ", s).strip()


class CourseBookParser:
    @staticmethod
    def parse(file_path: str) -> Dict[str, Any]:
        allocations = []
        metadata: Dict[str, Any] = {}
        warnings: List[str] = []

        with pdfplumber.open(file_path) as pdf:
            full_text = "\n".join(page.extract_text() or "" for page in pdf.pages)
            pdf_meta = getattr(pdf, "metadata", None) or {}

            branch_match = re.search(r"Branch\s*[:\-]?\s*([A-Za-z\s&\.()\-]+?)(?:Semester|Sem|Academic|$)", full_text, flags=re.IGNORECASE)
            metadata["branch"] = branch_match.group(1).strip() if branch_match else "COMPUTER SCIENCE AND ENGINEERING"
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

            ay_match = re.search(r"Academic Year\s+([0-9]{4}-[0-9]{4})", full_text)
            metadata["academic_year"] = ay_match.group(1).strip() if ay_match else "2022-2023"

            # Parse slots
            slot_blocks = re.split(r"Slot\s+[A-Z]", full_text)
            for block in slot_blocks:
                code_match = re.search(r"Course Code\s+([A-Za-z0-9]{5,7})", block)
                name_match = re.search(r"Course Name\s+([A-Za-z\s\-]+?)(Name of Faculty|Page No|$)", block)
                qp_segment = re.search(r"\bQP\s*Setter\b[\s:\-\|]*(.+)$", block, flags=re.IGNORECASE | re.DOTALL)
                faculty_search = qp_segment.group(1) if qp_segment else block
                faculty_match = re.search(r"([A-Za-z\.\s]+)\((KTU-F[0-9]+)\)", faculty_search)
                phone_match = re.search(r"([0-9]{10})", block)
                email_match = re.search(r"([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)", block)

                if code_match and faculty_match:
                    cleaned_faculty = _clean_corrupted_faculty_name(faculty_match.group(1))
                    if not cleaned_faculty:
                        continue
                    allocations.append({
                        "course_code": code_match.group(1).strip(),
                        "course_name": name_match.group(1).strip() if name_match else code_match.group(1).strip(),
                        "faculty_name": cleaned_faculty,
                        "ktu_faculty_id": faculty_match.group(2).strip(),
                        "contact_number": phone_match.group(1) if phone_match else "",
                        "email": email_match.group(1) if email_match else "",
                        "is_main_faculty": "Yes" in block,
                        "is_qp_setter": "QP Setter" in block,
                    })

        return {
            "metadata": metadata,
            "allocations": allocations,
            "warnings": warnings,
        }

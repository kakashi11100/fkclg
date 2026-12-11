import re
import uuid
from typing import Any, Dict, List, Literal, Optional, Set, Union
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel
from sqlalchemy import asc, desc, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_role
from app.core.database import get_db
from app.core.security import get_password_hash
from app.models.academic import Batch, Branch, Subject
from app.models.audit import AuditLog, UploadedFile
from app.models.faculty import Teacher, TeacherSubjectAllocation
from app.models.result import ResultAttempt, StudentSemesterSummary
from app.models.student import Student, StudentEffectiveCourse
from app.models.user import User
from app.services.grading_engine import GradingEngine
from app.services.result_merger import ResultMerger

router = APIRouter()

REG_NO_PATTERN = re.compile(r"^NIE\d{2}[A-Z]{2,3}\d{3}$")
COURSE_CODE_PATTERN = re.compile(r"^[A-Z]{3}[0-9]{3}$")
VALID_GRADES = {"O", "A+", "A", "B+", "B", "C+", "C", "D", "P", "F", "FE", "Absent", "TBP*"}
VALID_SCHEMES = {"2015", "2019", "2024"}
VALID_ROLES = {"admin", "principal"}
VALID_ATTEMPT_TYPES = {"regular", "supplementary", "revaluation"}
VALID_STUDENT_STATUSES = {"active", "graduated", "discontinued"}
VALID_ADMISSION_TYPES = {"regular", "lateral_entry"}

TABLE_ALIASES: Dict[str, str] = {
    "batches": "batches",
    "branches": "branches",
    "students": "students",
    "subjects": "subjects",
    "teachers": "teachers",
    "allocations": "teacher_subject_allocations",
    "teacher_subject_allocations": "teacher_subject_allocations",
    "result_attempts": "result_attempts",
    "results": "result_attempts",
    "semester_summaries": "student_semester_summaries",
    "student_semester_summaries": "student_semester_summaries",
    "uploaded_files": "uploaded_files",
    "users": "users",
}

TABLE_CONFIGS: Dict[str, Dict[str, Any]] = {
    "batches": {
        "model": Batch,
        "pk_type": "int",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {"name", "admission_year", "graduation_year", "regulation_scheme"},
        "update_fields": {"name", "admission_year", "graduation_year", "regulation_scheme"},
        "search_fields": ["name", "regulation_scheme"],
    },
    "branches": {
        "model": Branch,
        "pk_type": "int",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {"code", "name", "division"},
        "update_fields": {"code", "name", "division"},
        "search_fields": ["code", "name", "division"],
    },
    "students": {
        "model": Student,
        "pk_type": "uuid",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {
            "register_number",
            "admission_number",
            "name",
            "branch_id",
            "batch_id",
            "admission_type",
            "status",
        },
        "update_fields": {
            "register_number",
            "admission_number",
            "name",
            "branch_id",
            "batch_id",
            "admission_type",
            "status",
        },
        "search_fields": ["register_number", "admission_number", "name"],
    },
    "subjects": {
        "model": Subject,
        "pk_type": "int",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {"code", "name", "semester", "credits", "scheme", "is_lab"},
        "update_fields": {"code", "name", "semester", "credits", "scheme", "is_lab"},
        "search_fields": ["code", "name", "scheme"],
    },
    "teachers": {
        "model": Teacher,
        "pk_type": "int",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {"ktu_faculty_id", "name", "department_id", "contact_number", "email", "is_active"},
        "update_fields": {"ktu_faculty_id", "name", "department_id", "contact_number", "email", "is_active"},
        "search_fields": ["ktu_faculty_id", "name", "email", "contact_number"],
    },
    "teacher_subject_allocations": {
        "model": TeacherSubjectAllocation,
        "pk_type": "int",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {
            "teacher_id",
            "subject_id",
            "branch_id",
            "batch_id",
            "academic_year",
            "semester",
            "is_main_faculty",
            "is_qp_setter",
        },
        "update_fields": {
            "teacher_id",
            "subject_id",
            "branch_id",
            "batch_id",
            "academic_year",
            "semester",
            "is_main_faculty",
            "is_qp_setter",
        },
        "search_fields": ["academic_year"],
    },
    "result_attempts": {
        "model": ResultAttempt,
        "pk_type": "int",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {
            "student_id",
            "subject_id",
            "semester",
            "academic_year",
            "exam_month_year",
            "attempt_type",
            "grade",
        },
        "update_fields": {
            "subject_id",
            "semester",
            "academic_year",
            "exam_month_year",
            "attempt_type",
            "grade",
        },
        "search_fields": ["academic_year", "exam_month_year", "grade"],
    },
    "student_semester_summaries": {
        "model": StudentSemesterSummary,
        "pk_type": "int",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {
            "student_id",
            "semester",
            "regular_sgpa",
            "effective_sgpa",
            "cgpa",
            "total_registered",
            "total_passed",
            "active_backlogs",
            "has_all_pass",
        },
        "update_fields": {
            "regular_sgpa",
            "effective_sgpa",
            "cgpa",
            "total_registered",
            "total_passed",
            "active_backlogs",
            "has_all_pass",
        },
        "search_fields": [],
    },
    "uploaded_files": {
        "model": UploadedFile,
        "pk_type": "uuid",
        "can_create": False,
        "can_update": False,
        "can_delete": True,
        "create_fields": set(),
        "update_fields": set(),
        "search_fields": ["file_name", "file_type", "status"],
    },
    "users": {
        "model": User,
        "pk_type": "uuid",
        "can_create": True,
        "can_update": True,
        "can_delete": True,
        "create_fields": {"username", "email", "full_name", "role", "is_active", "password"},
        "update_fields": {"full_name", "role", "is_active", "password"},
        "search_fields": ["username", "email", "full_name", "role"],
    },
}


class BulkActionRequest(BaseModel):
    action: Literal["delete", "update"]
    ids: List[Union[int, str]]
    updates: Optional[Dict[str, Any]] = None
    cascade: bool = False


def resolve_table(table: str) -> str:
    if table in ("audit_logs", "audit"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="audit_logs is strictly immutable and read-only.",
        )
    canonical = TABLE_ALIASES.get(table)
    if not canonical or canonical not in TABLE_CONFIGS:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Table '{table}' is not in the admin whitelist.",
        )
    return canonical


def parse_pk(pk_raw: Union[int, str], pk_type: str) -> Any:
    if pk_type == "uuid":
        try:
            return uuid.UUID(str(pk_raw))
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Invalid UUID: {pk_raw}")
    try:
        return int(pk_raw)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"Invalid integer ID: {pk_raw}")


def serialize_row(table: str, obj: Any) -> Dict[str, Any]:
    if table == "batches":
        return {
            "id": obj.id,
            "name": obj.name,
            "admission_year": obj.admission_year,
            "graduation_year": obj.graduation_year,
            "regulation_scheme": obj.regulation_scheme,
        }
    if table == "branches":
        return {
            "id": obj.id,
            "code": obj.code,
            "name": obj.name,
            "division": obj.division,
        }
    if table == "students":
        return {
            "id": str(obj.id),
            "register_number": obj.register_number,
            "admission_number": obj.admission_number,
            "name": obj.name,
            "branch_id": obj.branch_id,
            "batch_id": obj.batch_id,
            "admission_type": obj.admission_type,
            "status": obj.status,
            "current_cgpa": float(obj.current_cgpa),
            "total_backlogs": obj.total_backlogs,
            "created_at": obj.created_at.isoformat() if obj.created_at else None,
        }
    if table == "subjects":
        return {
            "id": obj.id,
            "code": obj.code,
            "name": obj.name,
            "semester": obj.semester,
            "credits": float(obj.credits),
            "scheme": obj.scheme,
            "is_lab": obj.is_lab,
        }
    if table == "teachers":
        return {
            "id": obj.id,
            "ktu_faculty_id": obj.ktu_faculty_id,
            "name": obj.name,
            "department_id": obj.department_id,
            "contact_number": obj.contact_number,
            "email": obj.email,
            "is_active": obj.is_active,
        }
    if table == "teacher_subject_allocations":
        return {
            "id": obj.id,
            "teacher_id": obj.teacher_id,
            "subject_id": obj.subject_id,
            "branch_id": obj.branch_id,
            "batch_id": obj.batch_id,
            "academic_year": obj.academic_year,
            "semester": obj.semester,
            "is_main_faculty": obj.is_main_faculty,
            "is_qp_setter": obj.is_qp_setter,
        }
    if table == "result_attempts":
        return {
            "id": obj.id,
            "student_id": str(obj.student_id),
            "subject_id": obj.subject_id,
            "semester": obj.semester,
            "academic_year": obj.academic_year,
            "exam_month_year": obj.exam_month_year,
            "attempt_type": obj.attempt_type,
            "grade": obj.grade,
            "grade_point": obj.grade_point,
            "is_pass": obj.is_pass,
            "earned_credits": float(obj.earned_credits),
            "source_file_id": str(obj.source_file_id) if obj.source_file_id else None,
            "created_at": obj.created_at.isoformat() if obj.created_at else None,
        }
    if table == "student_semester_summaries":
        return {
            "id": obj.id,
            "student_id": str(obj.student_id),
            "semester": obj.semester,
            "regular_sgpa": float(obj.regular_sgpa) if obj.regular_sgpa is not None else None,
            "effective_sgpa": float(obj.effective_sgpa) if obj.effective_sgpa is not None else None,
            "cgpa": float(obj.cgpa) if obj.cgpa is not None else None,
            "total_registered": obj.total_registered,
            "total_passed": obj.total_passed,
            "active_backlogs": obj.active_backlogs,
            "has_all_pass": obj.has_all_pass,
        }
    if table == "uploaded_files":
        return {
            "id": str(obj.id),
            "file_name": obj.file_name,
            "file_hash": obj.file_hash,
            "file_type": obj.file_type,
            "file_size_bytes": obj.file_size_bytes,
            "parsed_records": obj.parsed_records,
            "status": obj.status,
            "uploaded_at": obj.uploaded_at.isoformat() if obj.uploaded_at else None,
        }
    if table == "users":
        # Never expose password_hash
        return {
            "id": str(obj.id),
            "username": obj.username,
            "email": obj.email,
            "full_name": obj.full_name,
            "role": obj.role,
            "is_active": obj.is_active,
            "created_at": obj.created_at.isoformat() if obj.created_at else None,
            "last_login_at": obj.last_login_at.isoformat() if obj.last_login_at else None,
        }
    return {}


async def get_dependencies(db: AsyncSession, table: str, pk: Any) -> Dict[str, int]:
    deps: Dict[str, int] = {}
    if table == "batches":
        stu_count = (await db.execute(select(func.count(Student.id)).where(Student.batch_id == pk))).scalar() or 0
        alloc_count = (await db.execute(select(func.count(TeacherSubjectAllocation.id)).where(TeacherSubjectAllocation.batch_id == pk))).scalar() or 0
        if stu_count:
            deps["students"] = stu_count
        if alloc_count:
            deps["teacher_subject_allocations"] = alloc_count
    elif table == "branches":
        stu_count = (await db.execute(select(func.count(Student.id)).where(Student.branch_id == pk))).scalar() or 0
        t_count = (await db.execute(select(func.count(Teacher.id)).where(Teacher.department_id == pk))).scalar() or 0
        alloc_count = (await db.execute(select(func.count(TeacherSubjectAllocation.id)).where(TeacherSubjectAllocation.branch_id == pk))).scalar() or 0
        if stu_count:
            deps["students"] = stu_count
        if t_count:
            deps["teachers"] = t_count
        if alloc_count:
            deps["teacher_subject_allocations"] = alloc_count
    elif table == "students":
        att_count = (await db.execute(select(func.count(ResultAttempt.id)).where(ResultAttempt.student_id == pk))).scalar() or 0
        sum_count = (await db.execute(select(func.count(StudentSemesterSummary.id)).where(StudentSemesterSummary.student_id == pk))).scalar() or 0
        if att_count:
            deps["result_attempts"] = att_count
        if sum_count:
            deps["student_semester_summaries"] = sum_count
    elif table == "subjects":
        att_count = (await db.execute(select(func.count(ResultAttempt.id)).where(ResultAttempt.subject_id == pk))).scalar() or 0
        alloc_count = (await db.execute(select(func.count(TeacherSubjectAllocation.id)).where(TeacherSubjectAllocation.subject_id == pk))).scalar() or 0
        if att_count:
            deps["result_attempts"] = att_count
        if alloc_count:
            deps["teacher_subject_allocations"] = alloc_count
    elif table == "teachers":
        alloc_count = (await db.execute(select(func.count(TeacherSubjectAllocation.id)).where(TeacherSubjectAllocation.teacher_id == pk))).scalar() or 0
        if alloc_count:
            deps["teacher_subject_allocations"] = alloc_count
    elif table == "uploaded_files":
        att_count = (await db.execute(select(func.count(ResultAttempt.id)).where(ResultAttempt.source_file_id == pk))).scalar() or 0
        if att_count:
            deps["result_attempts"] = att_count
    return deps


async def validate_and_apply(
    db: AsyncSession,
    table: str,
    payload: Dict[str, Any],
    allowed_fields: Set[str],
    existing_obj: Any = None,
    current_user: Optional[User] = None,
    ip_address: Optional[str] = None,
) -> tuple[Dict[str, Any], Set[uuid.UUID]]:
    unexpected = set(payload.keys()) - allowed_fields
    if unexpected:
        raise HTTPException(
            status_code=400,
            detail=f"Fields not allowed for '{table}': {sorted(unexpected)}",
        )

    cleaned: Dict[str, Any] = {}
    affected_students: Set[uuid.UUID] = set()

    if table == "batches":
        if "name" in payload:
            name = str(payload["name"]).strip()
            if not name:
                raise HTTPException(status_code=400, detail="Batch name is required")
            dup_stmt = select(Batch).where(func.lower(Batch.name) == name.lower())
            if existing_obj:
                dup_stmt = dup_stmt.where(Batch.id != existing_obj.id)
            if (await db.execute(dup_stmt)).scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"Duplicate batch name '{name}'")
            cleaned["name"] = name
        if "admission_year" in payload:
            cleaned["admission_year"] = int(payload["admission_year"])
        if "graduation_year" in payload:
            cleaned["graduation_year"] = int(payload["graduation_year"])
        adm_yr = cleaned.get("admission_year", getattr(existing_obj, "admission_year", None))
        grad_yr = cleaned.get("graduation_year", getattr(existing_obj, "graduation_year", None))
        if adm_yr is not None and grad_yr is not None and grad_yr <= adm_yr:
            raise HTTPException(status_code=400, detail="graduation_year must be after admission_year")
        if "regulation_scheme" in payload:
            scheme = str(payload["regulation_scheme"]).strip()
            if scheme not in VALID_SCHEMES:
                raise HTTPException(status_code=400, detail="regulation_scheme must be 2015, 2019, or 2024")
            cleaned["regulation_scheme"] = scheme

    elif table == "branches":
        if "code" in payload:
            code = str(payload["code"]).strip().upper()
            if not re.match(r"^[A-Z0-9]{2,10}$", code):
                raise HTTPException(status_code=400, detail="Branch code must be 2-10 uppercase alphanumeric chars")
            dup_stmt = select(Branch).where(func.upper(Branch.code) == code)
            if existing_obj:
                dup_stmt = dup_stmt.where(Branch.id != existing_obj.id)
            if (await db.execute(dup_stmt)).scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"Duplicate branch code '{code}'")
            cleaned["code"] = code
        if "name" in payload:
            name = str(payload["name"]).strip()
            if not name:
                raise HTTPException(status_code=400, detail="Branch name is required")
            cleaned["name"] = name
        if "division" in payload:
            cleaned["division"] = str(payload["division"]).strip() if payload["division"] is not None else None

    elif table == "students":
        if "register_number" in payload:
            reg = str(payload["register_number"]).strip().upper()
            if not REG_NO_PATTERN.match(reg):
                raise HTTPException(status_code=400, detail="register_number must match NIE##XX###")
            dup_stmt = select(Student).where(func.upper(Student.register_number) == reg)
            if existing_obj:
                dup_stmt = dup_stmt.where(Student.id != existing_obj.id)
            if (await db.execute(dup_stmt)).scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"Duplicate register_number '{reg}'")
            cleaned["register_number"] = reg
        if "admission_number" in payload:
            adm = str(payload["admission_number"]).strip() if payload["admission_number"] else None
            if adm:
                dup_stmt = select(Student).where(func.lower(Student.admission_number) == adm.lower())
                if existing_obj:
                    dup_stmt = dup_stmt.where(Student.id != existing_obj.id)
                if (await db.execute(dup_stmt)).scalar_one_or_none():
                    raise HTTPException(status_code=409, detail=f"Duplicate admission_number '{adm}'")
            cleaned["admission_number"] = adm
        if "name" in payload:
            name = str(payload["name"]).strip()
            if not name:
                raise HTTPException(status_code=400, detail="Student name is required")
            cleaned["name"] = name
        if "branch_id" in payload:
            bid = int(payload["branch_id"])
            if not (await db.execute(select(Branch).where(Branch.id == bid))).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Referenced branch_id does not exist")
            cleaned["branch_id"] = bid
        if "batch_id" in payload:
            bat_id = int(payload["batch_id"])
            if not (await db.execute(select(Batch).where(Batch.id == bat_id))).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Referenced batch_id does not exist")
            cleaned["batch_id"] = bat_id
        if "admission_type" in payload:
            at = str(payload["admission_type"]).strip()
            if at not in VALID_ADMISSION_TYPES:
                raise HTTPException(status_code=400, detail="Invalid admission_type")
            cleaned["admission_type"] = at
        if "status" in payload:
            st = str(payload["status"]).strip()
            if st not in VALID_STUDENT_STATUSES:
                raise HTTPException(status_code=400, detail="Invalid student status")
            cleaned["status"] = st

    elif table == "subjects":
        if "code" in payload:
            code = str(payload["code"]).strip().upper()
            if not COURSE_CODE_PATTERN.match(code):
                raise HTTPException(status_code=400, detail="Course code must match [A-Z]{3}[0-9]{3}")
            cleaned["code"] = code
        if "name" in payload:
            name = str(payload["name"]).strip()
            if not name:
                raise HTTPException(status_code=400, detail="Subject name is required")
            cleaned["name"] = name
        if "semester" in payload:
            sem = int(payload["semester"])
            if sem < 1 or sem > 8:
                raise HTTPException(status_code=400, detail="Semester must be between 1 and 8")
            cleaned["semester"] = sem
        if "credits" in payload:
            cr = float(payload["credits"])
            if cr <= 0 or cr > 20:
                raise HTTPException(status_code=400, detail="Credits must be > 0 and <= 20")
            cleaned["credits"] = cr
        if "scheme" in payload:
            scheme = str(payload["scheme"]).strip()
            if scheme not in VALID_SCHEMES:
                raise HTTPException(status_code=400, detail="Scheme must be 2015, 2019, or 2024")
            cleaned["scheme"] = scheme
        if "is_lab" in payload:
            cleaned["is_lab"] = bool(payload["is_lab"])

        target_code = cleaned.get("code", getattr(existing_obj, "code", None))
        target_scheme = cleaned.get("scheme", getattr(existing_obj, "scheme", "2019"))
        if target_code:
            dup_stmt = select(Subject).where(
                func.upper(Subject.code) == target_code,
                Subject.scheme == target_scheme,
            )
            if existing_obj:
                dup_stmt = dup_stmt.where(Subject.id != existing_obj.id)
            if (await db.execute(dup_stmt)).scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"Duplicate course code '{target_code}' in scheme {target_scheme}")

    elif table == "teachers":
        if "ktu_faculty_id" in payload:
            fid = str(payload["ktu_faculty_id"]).strip().upper() if payload["ktu_faculty_id"] else None
            if fid:
                dup_stmt = select(Teacher).where(func.upper(Teacher.ktu_faculty_id) == fid)
                if existing_obj:
                    dup_stmt = dup_stmt.where(Teacher.id != existing_obj.id)
                if (await db.execute(dup_stmt)).scalar_one_or_none():
                    raise HTTPException(status_code=409, detail=f"Duplicate ktu_faculty_id '{fid}'")
            cleaned["ktu_faculty_id"] = fid
        if "name" in payload:
            name = str(payload["name"]).strip()
            if not name:
                raise HTTPException(status_code=400, detail="Teacher name is required")
            cleaned["name"] = name
        if "department_id" in payload:
            if payload["department_id"] is not None:
                did = int(payload["department_id"])
                if not (await db.execute(select(Branch).where(Branch.id == did))).scalar_one_or_none():
                    raise HTTPException(status_code=400, detail="Referenced department_id does not exist")
                cleaned["department_id"] = did
            else:
                cleaned["department_id"] = None
        if "contact_number" in payload:
            cleaned["contact_number"] = str(payload["contact_number"]).strip() if payload["contact_number"] else None
        if "email" in payload:
            cleaned["email"] = str(payload["email"]).strip() if payload["email"] else None
        if "is_active" in payload:
            cleaned["is_active"] = bool(payload["is_active"])

    elif table == "teacher_subject_allocations":
        if "teacher_id" in payload:
            tid = int(payload["teacher_id"])
            if not (await db.execute(select(Teacher).where(Teacher.id == tid))).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Referenced teacher_id does not exist")
            cleaned["teacher_id"] = tid
        if "subject_id" in payload:
            sid = int(payload["subject_id"])
            if not (await db.execute(select(Subject).where(Subject.id == sid))).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Referenced subject_id does not exist")
            cleaned["subject_id"] = sid
        if "branch_id" in payload:
            bid = int(payload["branch_id"])
            if not (await db.execute(select(Branch).where(Branch.id == bid))).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Referenced branch_id does not exist")
            cleaned["branch_id"] = bid
        if "batch_id" in payload:
            bat_id = int(payload["batch_id"])
            if not (await db.execute(select(Batch).where(Batch.id == bat_id))).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Referenced batch_id does not exist")
            cleaned["batch_id"] = bat_id
        if "academic_year" in payload:
            ay = str(payload["academic_year"]).strip()
            if not ay:
                raise HTTPException(status_code=400, detail="academic_year is required")
            cleaned["academic_year"] = ay
        if "semester" in payload:
            sem = int(payload["semester"])
            if sem < 1 or sem > 8:
                raise HTTPException(status_code=400, detail="Semester must be 1-8")
            cleaned["semester"] = sem
        if "is_main_faculty" in payload:
            cleaned["is_main_faculty"] = bool(payload["is_main_faculty"])
        if "is_qp_setter" in payload:
            cleaned["is_qp_setter"] = bool(payload["is_qp_setter"])

    elif table == "result_attempts":
        stu_id = uuid.UUID(str(payload["student_id"])) if "student_id" in payload else existing_obj.student_id
        student = (await db.execute(select(Student).where(Student.id == stu_id))).scalar_one_or_none()
        if not student:
            raise HTTPException(status_code=400, detail="Referenced student_id does not exist")
        if "student_id" in payload:
            cleaned["student_id"] = stu_id

        subj_id = int(payload["subject_id"]) if "subject_id" in payload else existing_obj.subject_id
        subject = (await db.execute(select(Subject).where(Subject.id == subj_id))).scalar_one_or_none()
        if not subject:
            raise HTTPException(status_code=400, detail="Referenced subject_id does not exist")
        if "subject_id" in payload:
            cleaned["subject_id"] = subj_id

        if "semester" in payload:
            sem = int(payload["semester"])
            if sem < 1 or sem > 8:
                raise HTTPException(status_code=400, detail="Semester must be 1-8")
            cleaned["semester"] = sem
        if "academic_year" in payload:
            cleaned["academic_year"] = str(payload["academic_year"]).strip()
        if "exam_month_year" in payload:
            cleaned["exam_month_year"] = str(payload["exam_month_year"]).strip()
        if "attempt_type" in payload:
            at = str(payload["attempt_type"]).strip()
            if at not in VALID_ATTEMPT_TYPES:
                raise HTTPException(status_code=400, detail="Invalid attempt_type")
            cleaned["attempt_type"] = at

        grade = str(payload["grade"]).strip() if "grade" in payload else existing_obj.grade
        if "grade" in payload:
            if grade not in VALID_GRADES:
                raise HTTPException(status_code=400, detail="Invalid grade")
            cleaned["grade"] = grade

        if "grade" in payload or "subject_id" in payload or existing_obj is None:
            batch = (await db.execute(select(Batch).where(Batch.id == student.batch_id))).scalar_one_or_none()
            scheme = batch.regulation_scheme if batch else "2019"
            info = GradingEngine.get_grade_info(grade, scheme)
            cleaned["grade_point"] = int(info["points"])
            cleaned["is_pass"] = bool(info["is_pass"])
            cleaned["earned_credits"] = float(subject.credits) if info["is_pass"] else 0.0

        affected_students.add(stu_id)

    elif table == "student_semester_summaries":
        if "student_id" in payload:
            stu_id = uuid.UUID(str(payload["student_id"]))
            if not (await db.execute(select(Student).where(Student.id == stu_id))).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Referenced student_id does not exist")
            cleaned["student_id"] = stu_id
        if "semester" in payload:
            sem = int(payload["semester"])
            if sem < 1 or sem > 8:
                raise HTTPException(status_code=400, detail="Semester must be 1-8")
            cleaned["semester"] = sem
        for gpa_col in ("regular_sgpa", "effective_sgpa", "cgpa"):
            if gpa_col in payload and payload[gpa_col] is not None:
                val = float(payload[gpa_col])
                if val < 0 or val > 10:
                    raise HTTPException(status_code=400, detail=f"{gpa_col} must be 0-10")
                cleaned[gpa_col] = val
        for int_col in ("total_registered", "total_passed", "active_backlogs"):
            if int_col in payload:
                val = int(payload[int_col])
                if val < 0:
                    raise HTTPException(status_code=400, detail=f"{int_col} must be >= 0")
                cleaned[int_col] = val
        if "has_all_pass" in payload:
            cleaned["has_all_pass"] = bool(payload["has_all_pass"])

    elif table == "users":
        if "username" in payload:
            uname = str(payload["username"]).strip()
            if not uname:
                raise HTTPException(status_code=400, detail="Username is required")
            dup_stmt = select(User).where(func.lower(User.username) == uname.lower())
            if existing_obj:
                dup_stmt = dup_stmt.where(User.id != existing_obj.id)
            if (await db.execute(dup_stmt)).scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"Duplicate username '{uname}'")
            cleaned["username"] = uname
        if "email" in payload:
            email = str(payload["email"]).strip()
            if "@" not in email:
                raise HTTPException(status_code=400, detail="Valid email is required")
            dup_stmt = select(User).where(func.lower(User.email) == email.lower())
            if existing_obj:
                dup_stmt = dup_stmt.where(User.id != existing_obj.id)
            if (await db.execute(dup_stmt)).scalar_one_or_none():
                raise HTTPException(status_code=409, detail=f"Duplicate email '{email}'")
            cleaned["email"] = email
        if "full_name" in payload:
            fn = str(payload["full_name"]).strip()
            if not fn:
                raise HTTPException(status_code=400, detail="full_name is required")
            cleaned["full_name"] = fn
        if "role" in payload:
            role = str(payload["role"]).strip()
            if role not in VALID_ROLES:
                raise HTTPException(status_code=400, detail="Role must be 'admin' or 'principal'")
            cleaned["role"] = role
        if "is_active" in payload:
            cleaned["is_active"] = bool(payload["is_active"])
        if "password" in payload:
            pw = str(payload["password"])
            if len(pw) < 6:
                raise HTTPException(status_code=400, detail="Password must be at least 6 characters")
            cleaned["password_hash"] = get_password_hash(pw)

    return cleaned, affected_students


async def run_side_effect_recalculations(
    db: AsyncSession,
    table: str,
    obj: Any,
    changed_fields: Set[str],
    affected_students: Set[uuid.UUID],
    current_user: User,
    ip_address: Optional[str],
):
    if table == "subjects" and changed_fields.intersection({"credits", "semester", "scheme"}):
        att_res = await db.execute(select(ResultAttempt).where(ResultAttempt.subject_id == obj.id))
        attempts = att_res.scalars().all()
        for att in attempts:
            expected_credits = float(obj.credits) if att.is_pass else 0.0
            if float(att.earned_credits) != expected_credits:
                db.add(
                    AuditLog(
                        user_id=current_user.id,
                        action="UPDATE",
                        table_name="result_attempts",
                        record_id=str(att.id),
                        column_name="earned_credits",
                        old_value=str(att.earned_credits),
                        new_value=str(expected_credits),
                        ip_address=ip_address,
                    )
                )
                att.earned_credits = expected_credits
            if att.semester != obj.semester:
                db.add(
                    AuditLog(
                        user_id=current_user.id,
                        action="UPDATE",
                        table_name="result_attempts",
                        record_id=str(att.id),
                        column_name="semester",
                        old_value=str(att.semester),
                        new_value=str(obj.semester),
                        ip_address=ip_address,
                    )
                )
                att.semester = obj.semester
            affected_students.add(att.student_id)

    elif table == "batches" and "regulation_scheme" in changed_fields:
        stu_res = await db.execute(select(Student).where(Student.batch_id == obj.id))
        batch_students = stu_res.scalars().all()
        for st in batch_students:
            att_res = await db.execute(select(ResultAttempt).where(ResultAttempt.student_id == st.id))
            for att in att_res.scalars().all():
                subj = (await db.execute(select(Subject).where(Subject.id == att.subject_id))).scalar_one_or_none()
                info = GradingEngine.get_grade_info(att.grade, obj.regulation_scheme)
                new_pts = int(info["points"])
                new_pass = bool(info["is_pass"])
                new_cr = float(subj.credits) if (new_pass and subj) else 0.0
                if att.grade_point != new_pts or att.is_pass != new_pass or float(att.earned_credits) != new_cr:
                    db.add(
                        AuditLog(
                            user_id=current_user.id,
                            action="UPDATE",
                            table_name="result_attempts",
                            record_id=str(att.id),
                            column_name="scheme_recalc",
                            old_value=f"pts={att.grade_point},pass={att.is_pass},cr={att.earned_credits}",
                            new_value=f"pts={new_pts},pass={new_pass},cr={new_cr}",
                            ip_address=ip_address,
                        )
                    )
                    att.grade_point = new_pts
                    att.is_pass = new_pass
                    att.earned_credits = new_cr
            affected_students.add(st.id)

    await db.flush()
    for stu_id in affected_students:
        await ResultMerger.recalculate_student_effective_result(db, stu_id, commit=False)


async def perform_delete_single(
    db: AsyncSession,
    table: str,
    pk: Any,
    cascade: bool,
    current_user: User,
    ip_address: Optional[str],
) -> Set[uuid.UUID]:
    cfg = TABLE_CONFIGS[table]
    model = cfg["model"]
    obj = (await db.execute(select(model).where(model.id == pk))).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail=f"Record '{pk}' not found in '{table}'")

    deps = await get_dependencies(db, table, pk)
    if deps and not cascade:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "message": "Record has dependent data. Confirm delete with cascade=true.",
                "dependencies": deps,
            },
        )

    affected_students: Set[uuid.UUID] = set()

    if cascade:
        if table == "batches":
            stu_ids = [r[0] for r in (await db.execute(select(Student.id).where(Student.batch_id == pk))).all()]
            if stu_ids:
                await db.execute(delete(ResultAttempt).where(ResultAttempt.student_id.in_(stu_ids)))
                await db.execute(delete(StudentEffectiveCourse).where(StudentEffectiveCourse.student_id.in_(stu_ids)))
                await db.execute(delete(StudentSemesterSummary).where(StudentSemesterSummary.student_id.in_(stu_ids)))
                await db.execute(delete(Student).where(Student.id.in_(stu_ids)))
            await db.execute(delete(TeacherSubjectAllocation).where(TeacherSubjectAllocation.batch_id == pk))
        elif table == "branches":
            stu_ids = [r[0] for r in (await db.execute(select(Student.id).where(Student.branch_id == pk))).all()]
            if stu_ids:
                await db.execute(delete(ResultAttempt).where(ResultAttempt.student_id.in_(stu_ids)))
                await db.execute(delete(StudentEffectiveCourse).where(StudentEffectiveCourse.student_id.in_(stu_ids)))
                await db.execute(delete(StudentSemesterSummary).where(StudentSemesterSummary.student_id.in_(stu_ids)))
                await db.execute(delete(Student).where(Student.id.in_(stu_ids)))
            await db.execute(delete(TeacherSubjectAllocation).where(TeacherSubjectAllocation.branch_id == pk))
            await db.execute(delete(Teacher).where(Teacher.department_id == pk))
        elif table == "students":
            await db.execute(delete(ResultAttempt).where(ResultAttempt.student_id == pk))
            await db.execute(delete(StudentEffectiveCourse).where(StudentEffectiveCourse.student_id == pk))
            await db.execute(delete(StudentSemesterSummary).where(StudentSemesterSummary.student_id == pk))
        elif table == "subjects":
            stu_rows = (await db.execute(select(ResultAttempt.student_id).where(ResultAttempt.subject_id == pk))).all()
            affected_students.update(r[0] for r in stu_rows)
            await db.execute(delete(ResultAttempt).where(ResultAttempt.subject_id == pk))
            await db.execute(delete(StudentEffectiveCourse).where(StudentEffectiveCourse.subject_id == pk))
            await db.execute(delete(TeacherSubjectAllocation).where(TeacherSubjectAllocation.subject_id == pk))
        elif table == "teachers":
            await db.execute(delete(TeacherSubjectAllocation).where(TeacherSubjectAllocation.teacher_id == pk))
        elif table == "uploaded_files":
            stu_rows = (await db.execute(select(ResultAttempt.student_id).where(ResultAttempt.source_file_id == pk))).all()
            affected_students.update(r[0] for r in stu_rows)
            await db.execute(delete(ResultAttempt).where(ResultAttempt.source_file_id == pk))

    if table == "result_attempts":
        affected_students.add(obj.student_id)

    snapshot = serialize_row(table, obj)
    await db.delete(obj)
    db.add(
        AuditLog(
            user_id=current_user.id,
            action="DELETE",
            table_name=table,
            record_id=str(pk),
            old_value=str(snapshot),
            new_value="",
            ip_address=ip_address,
        )
    )
    return affected_students


@router.get("/{table}")
async def list_table_records(
    table: str,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=500),
    search: Optional[str] = None,
    batch_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    semester: Optional[int] = None,
    sort_by: Optional[str] = None,
    sort_dir: Literal["asc", "desc"] = "asc",
    current_user: User = Depends(require_role(["admin", "principal"])),
    db: AsyncSession = Depends(get_db),
):
    canonical = resolve_table(table)
    cfg = TABLE_CONFIGS[canonical]
    model = cfg["model"]

    stmt = select(model)

    if batch_id is not None and hasattr(model, "batch_id"):
        stmt = stmt.where(model.batch_id == batch_id)
    if branch_id is not None and hasattr(model, "branch_id"):
        stmt = stmt.where(model.branch_id == branch_id)
    elif branch_id is not None and hasattr(model, "department_id"):
        stmt = stmt.where(model.department_id == branch_id)
    if semester is not None and hasattr(model, "semester"):
        stmt = stmt.where(model.semester == semester)

    if search and cfg["search_fields"]:
        pattern = f"%{search.strip()}%"
        conditions = [getattr(model, f).ilike(pattern) for f in cfg["search_fields"] if hasattr(model, f)]
        if conditions:
            stmt = stmt.where(or_(*conditions))

    count_stmt = select(func.count()).select_from(stmt.subquery())
    total = (await db.execute(count_stmt)).scalar() or 0

    if sort_by and hasattr(model, sort_by) and sort_by != "password_hash":
        order_fn = desc if sort_dir == "desc" else asc
        stmt = stmt.order_by(order_fn(getattr(model, sort_by)))

    stmt = stmt.offset(skip).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()

    return {
        "table": canonical,
        "total": total,
        "skip": skip,
        "limit": limit,
        "items": [serialize_row(canonical, r) for r in rows],
    }


@router.post("/{table}", status_code=status.HTTP_201_CREATED)
async def create_table_record(
    table: str,
    payload: Dict[str, Any],
    request: Request,
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db),
):
    canonical = resolve_table(table)
    cfg = TABLE_CONFIGS[canonical]
    if not cfg["can_create"]:
        raise HTTPException(status_code=status.HTTP_405_METHOD_NOT_ALLOWED, detail=f"Creating rows in '{canonical}' is not allowed.")

    ip_address = request.client.host if request.client else None
    cleaned, affected_students = await validate_and_apply(
        db,
        canonical,
        payload,
        cfg["create_fields"],
        existing_obj=None,
        current_user=current_user,
        ip_address=ip_address,
    )

    model = cfg["model"]
    obj = model(**cleaned)
    db.add(obj)
    await db.flush()

    db.add(
        AuditLog(
            user_id=current_user.id,
            action="INSERT",
            table_name=canonical,
            record_id=str(obj.id),
            old_value="",
            new_value=str(serialize_row(canonical, obj)),
            ip_address=ip_address,
        )
    )

    for stu_id in affected_students:
        await ResultMerger.recalculate_student_effective_result(db, stu_id, commit=False)

    await db.commit()
    await db.refresh(obj)
    return {"status": "created", "table": canonical, "item": serialize_row(canonical, obj)}


@router.patch("/{table}/{record_id}")
async def update_table_record(
    table: str,
    record_id: str,
    payload: Dict[str, Any],
    request: Request,
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db),
):
    canonical = resolve_table(table)
    cfg = TABLE_CONFIGS[canonical]
    if not cfg["can_update"]:
        raise HTTPException(status_code=status.HTTP_405_METHOD_NOT_ALLOWED, detail=f"Updating rows in '{canonical}' is not allowed.")

    pk = parse_pk(record_id, cfg["pk_type"])
    model = cfg["model"]
    obj = (await db.execute(select(model).where(model.id == pk))).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail=f"Record '{record_id}' not found in '{canonical}'")

    ip_address = request.client.host if request.client else None
    cleaned, affected_students = await validate_and_apply(
        db,
        canonical,
        payload,
        cfg["update_fields"],
        existing_obj=obj,
        current_user=current_user,
        ip_address=ip_address,
    )

    changed_fields: Set[str] = set()
    for field, new_val in cleaned.items():
        if field == "password_hash":
            obj.password_hash = new_val
            changed_fields.add("password")
            db.add(
                AuditLog(
                    user_id=current_user.id,
                    action="UPDATE",
                    table_name=canonical,
                    record_id=str(obj.id),
                    column_name="password",
                    old_value="[REDACTED]",
                    new_value="[RESET]",
                    ip_address=ip_address,
                )
            )
            continue

        old_val = getattr(obj, field)
        if old_val != new_val:
            db.add(
                AuditLog(
                    user_id=current_user.id,
                    action="UPDATE",
                    table_name=canonical,
                    record_id=str(obj.id),
                    column_name=field,
                    old_value=str(old_val) if old_val is not None else "",
                    new_value=str(new_val) if new_val is not None else "",
                    ip_address=ip_address,
                )
            )
            setattr(obj, field, new_val)
            changed_fields.add(field)

    await run_side_effect_recalculations(
        db,
        canonical,
        obj,
        changed_fields,
        affected_students,
        current_user,
        ip_address,
    )

    await db.commit()
    await db.refresh(obj)
    return {"status": "updated", "table": canonical, "item": serialize_row(canonical, obj)}


@router.delete("/{table}/{record_id}")
async def delete_table_record(
    table: str,
    record_id: str,
    request: Request,
    cascade: bool = Query(False),
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db),
):
    canonical = resolve_table(table)
    cfg = TABLE_CONFIGS[canonical]
    if not cfg["can_delete"]:
        raise HTTPException(status_code=status.HTTP_405_METHOD_NOT_ALLOWED, detail=f"Deleting rows in '{canonical}' is not allowed.")

    pk = parse_pk(record_id, cfg["pk_type"])
    ip_address = request.client.host if request.client else None
    affected_students = await perform_delete_single(db, canonical, pk, cascade, current_user, ip_address)

    await db.flush()
    for stu_id in affected_students:
        await ResultMerger.recalculate_student_effective_result(db, stu_id, commit=False)

    await db.commit()
    return {"status": "deleted", "table": canonical, "id": record_id}


@router.post("/{table}/bulk")
async def bulk_table_action(
    table: str,
    req: BulkActionRequest,
    request: Request,
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db),
):
    canonical = resolve_table(table)
    cfg = TABLE_CONFIGS[canonical]
    if not req.ids:
        raise HTTPException(status_code=400, detail="No record IDs provided for bulk action.")

    ip_address = request.client.host if request.client else None
    model = cfg["model"]
    all_affected_students: Set[uuid.UUID] = set()

    if req.action == "delete":
        if not cfg["can_delete"]:
            raise HTTPException(status_code=status.HTTP_405_METHOD_NOT_ALLOWED, detail=f"Bulk delete not allowed on '{canonical}'.")
        for raw_id in req.ids:
            pk = parse_pk(raw_id, cfg["pk_type"])
            affected = await perform_delete_single(db, canonical, pk, req.cascade, current_user, ip_address)
            all_affected_students.update(affected)
        await db.flush()
        for stu_id in all_affected_students:
            await ResultMerger.recalculate_student_effective_result(db, stu_id, commit=False)
        await db.commit()
        return {"status": "bulk_deleted", "table": canonical, "count": len(req.ids)}

    if req.action == "update":
        if not cfg["can_update"]:
            raise HTTPException(status_code=status.HTTP_405_METHOD_NOT_ALLOWED, detail=f"Bulk edit not allowed on '{canonical}'.")
        if not req.updates:
            raise HTTPException(status_code=400, detail="updates payload required for bulk update.")

        updated_count = 0
        for raw_id in req.ids:
            pk = parse_pk(raw_id, cfg["pk_type"])
            obj = (await db.execute(select(model).where(model.id == pk))).scalar_one_or_none()
            if not obj:
                continue

            cleaned, affected_students = await validate_and_apply(
                db,
                canonical,
                req.updates,
                cfg["update_fields"],
                existing_obj=obj,
                current_user=current_user,
                ip_address=ip_address,
            )

            changed_fields: Set[str] = set()
            for field, new_val in cleaned.items():
                if field == "password_hash":
                    obj.password_hash = new_val
                    changed_fields.add("password")
                    db.add(
                        AuditLog(
                            user_id=current_user.id,
                            action="UPDATE",
                            table_name=canonical,
                            record_id=str(obj.id),
                            column_name="password",
                            old_value="[REDACTED]",
                            new_value="[RESET]",
                            ip_address=ip_address,
                        )
                    )
                    continue
                old_val = getattr(obj, field)
                if old_val != new_val:
                    db.add(
                        AuditLog(
                            user_id=current_user.id,
                            action="UPDATE",
                            table_name=canonical,
                            record_id=str(obj.id),
                            column_name=field,
                            old_value=str(old_val) if old_val is not None else "",
                            new_value=str(new_val) if new_val is not None else "",
                            ip_address=ip_address,
                        )
                    )
                    setattr(obj, field, new_val)
                    changed_fields.add(field)

            await run_side_effect_recalculations(
                db,
                canonical,
                obj,
                changed_fields,
                affected_students,
                current_user,
                ip_address,
            )
            updated_count += 1

        await db.commit()
        return {"status": "bulk_updated", "table": canonical, "count": updated_count}

    raise HTTPException(status_code=400, detail="Unsupported bulk action")


class BatchSaveOperation(BaseModel):
    action: Literal["create", "update", "delete"]
    id: Optional[Union[int, str]] = None
    temp_id: Optional[str] = None
    data: Optional[Dict[str, Any]] = None
    cascade: bool = False


class BatchSaveRequest(BaseModel):
    operations: List[BatchSaveOperation]


@router.post("/{table}/batch-save")
async def batch_save_table_changes(
    table: str,
    req: BatchSaveRequest,
    request: Request,
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db),
):
    """
    Executes a batch of cell updates, row creations, and deletions in a single atomic DB transaction.
    Rolls back all changes if any operation fails validation or dependency checks.
    """
    canonical = resolve_table(table)
    cfg = TABLE_CONFIGS[canonical]
    if not req.operations:
        return {"status": "no_changes", "table": canonical, "created": [], "updated": [], "deleted": []}

    ip_address = request.client.host if request.client else None
    model = cfg["model"]
    created_items: List[Dict[str, Any]] = []
    updated_items: List[Dict[str, Any]] = []
    deleted_ids: List[str] = []
    all_affected_students: Set[uuid.UUID] = set()

    try:
        for idx, op in enumerate(req.operations):
            if op.action == "create":
                if not cfg["can_create"]:
                    raise HTTPException(
                        status_code=status.HTTP_405_METHOD_NOT_ALLOWED,
                        detail=f"Creating rows in '{canonical}' is not allowed.",
                    )
                payload = op.data or {}
                cleaned, affected_students = await validate_and_apply(
                    db,
                    canonical,
                    payload,
                    cfg["create_fields"],
                    existing_obj=None,
                    current_user=current_user,
                    ip_address=ip_address,
                )
                obj = model(**cleaned)
                db.add(obj)
                await db.flush()
                db.add(
                    AuditLog(
                        user_id=current_user.id,
                        action="INSERT",
                        table_name=canonical,
                        record_id=str(obj.id),
                        old_value="",
                        new_value=str(serialize_row(canonical, obj)),
                        ip_address=ip_address,
                    )
                )
                all_affected_students.update(affected_students)
                if canonical == "result_attempts":
                    all_affected_students.add(obj.student_id)
                serialized = serialize_row(canonical, obj)
                if op.temp_id:
                    serialized["temp_id"] = op.temp_id
                created_items.append(serialized)

            elif op.action == "update":
                if not cfg["can_update"]:
                    raise HTTPException(
                        status_code=status.HTTP_405_METHOD_NOT_ALLOWED,
                        detail=f"Updating rows in '{canonical}' is not allowed.",
                    )
                if op.id is None:
                    raise HTTPException(status_code=400, detail=f"Operation #{idx + 1}: id is required for update.")
                pk = parse_pk(op.id, cfg["pk_type"])
                obj = (await db.execute(select(model).where(model.id == pk))).scalar_one_or_none()
                if not obj:
                    raise HTTPException(status_code=404, detail=f"Record '{op.id}' not found in '{canonical}'.")

                payload = op.data or {}
                cleaned, affected_students = await validate_and_apply(
                    db,
                    canonical,
                    payload,
                    cfg["update_fields"],
                    existing_obj=obj,
                    current_user=current_user,
                    ip_address=ip_address,
                )
                changed_fields: Set[str] = set()
                for field, new_val in cleaned.items():
                    if field == "password_hash":
                        obj.password_hash = new_val
                        changed_fields.add("password")
                        db.add(
                            AuditLog(
                                user_id=current_user.id,
                                action="UPDATE",
                                table_name=canonical,
                                record_id=str(obj.id),
                                column_name="password",
                                old_value="[REDACTED]",
                                new_value="[RESET]",
                                ip_address=ip_address,
                            )
                        )
                        continue
                    old_val = getattr(obj, field)
                    if old_val != new_val:
                        db.add(
                            AuditLog(
                                user_id=current_user.id,
                                action="UPDATE",
                                table_name=canonical,
                                record_id=str(obj.id),
                                column_name=field,
                                old_value=str(old_val) if old_val is not None else "",
                                new_value=str(new_val) if new_val is not None else "",
                                ip_address=ip_address,
                            )
                        )
                        setattr(obj, field, new_val)
                        changed_fields.add(field)

                await run_side_effect_recalculations(
                    db,
                    canonical,
                    obj,
                    changed_fields,
                    affected_students,
                    current_user,
                    ip_address,
                )
                all_affected_students.update(affected_students)
                if canonical == "result_attempts":
                    all_affected_students.add(obj.student_id)
                updated_items.append(serialize_row(canonical, obj))

            elif op.action == "delete":
                if not cfg["can_delete"]:
                    raise HTTPException(
                        status_code=status.HTTP_405_METHOD_NOT_ALLOWED,
                        detail=f"Deleting rows in '{canonical}' is not allowed.",
                    )
                if op.id is None:
                    raise HTTPException(status_code=400, detail=f"Operation #{idx + 1}: id is required for delete.")
                pk = parse_pk(op.id, cfg["pk_type"])
                affected = await perform_delete_single(db, canonical, pk, op.cascade, current_user, ip_address)
                all_affected_students.update(affected)
                deleted_ids.append(str(op.id))

        await db.flush()
        for stu_id in all_affected_students:
            await ResultMerger.recalculate_student_effective_result(db, stu_id, commit=False)

        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return {
        "status": "saved",
        "table": canonical,
        "created": created_items,
        "updated": updated_items,
        "deleted": deleted_ids,
    }

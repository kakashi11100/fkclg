import uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select, update, or_
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.models.user import User
from app.models.student import Student
from app.models.result import ResultAttempt
from app.models.faculty import Teacher
from app.models.audit import AuditLog
from app.api.deps import require_role
from app.services.result_merger import ResultMerger
from app.services.grading_engine import GradingEngine

router = APIRouter()

class GradeUpdateRequest(BaseModel):
    grade: str

class StudentUpdateRequest(BaseModel):
    name: Optional[str] = None
    admission_number: Optional[str] = None
    status: Optional[str] = None

@router.get("/results")
async def get_results(
    skip: int = 0,
    limit: int = 50,
    branch: Optional[str] = None,
    current_user: User = Depends(require_role(["admin", "principal"])),
    db: AsyncSession = Depends(get_db)
):
    stmt = select(ResultAttempt).offset(skip).limit(limit)
    res = await db.execute(stmt)
    attempts = res.scalars().all()
    return [{
        "id": a.id,
        "student_id": str(a.student_id),
        "subject_id": a.subject_id,
        "semester": a.semester,
        "academic_year": a.academic_year,
        "exam_month_year": a.exam_month_year,
        "attempt_type": a.attempt_type,
        "grade": a.grade,
        "grade_point": a.grade_point,
        "is_pass": a.is_pass,
        "earned_credits": float(a.earned_credits),
    } for a in attempts]

@router.patch("/results/{attempt_id}")
async def update_result_grade(
    attempt_id: int,
    req: GradeUpdateRequest,
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db)
):
    stmt = select(ResultAttempt).where(ResultAttempt.id == attempt_id)
    res = await db.execute(stmt)
    attempt = res.scalar_one_or_none()
    if not attempt:
        raise HTTPException(status_code=404, detail="Attempt not found")

    old_grade = attempt.grade
    info = GradingEngine.get_grade_info(req.grade)

    attempt.grade = req.grade
    attempt.grade_point = int(info["points"])
    attempt.is_pass = info["is_pass"]

    # Log to audit trail
    audit = AuditLog(
        user_id=current_user.id,
        action="UPDATE",
        table_name="result_attempts",
        record_id=str(attempt.id),
        column_name="grade",
        old_value=old_grade,
        new_value=req.grade,
    )
    db.add(audit)
    await db.commit()

    # Recompute student effective standing
    await ResultMerger.recalculate_student_effective_result(db, attempt.student_id)

    return {"status": "success", "new_grade": req.grade, "is_pass": attempt.is_pass}

@router.get("/students")
async def get_students(
    skip: int = 0,
    limit: int = 50,
    search: Optional[str] = Query(None, description="Search by admission_number, register_number, or name"),
    current_user: User = Depends(require_role(["admin", "principal"])),
    db: AsyncSession = Depends(get_db)
):
    stmt = select(Student)
    if search:
        pattern = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Student.register_number.ilike(pattern),
                Student.admission_number.ilike(pattern),
                Student.name.ilike(pattern),
            )
        )
    stmt = stmt.offset(skip).limit(limit)
    res = await db.execute(stmt)
    students = res.scalars().all()
    return [{
        "id": str(s.id),
        "register_number": s.register_number,
        "admission_number": s.admission_number,
        "name": s.name,
        "branch_id": s.branch_id,
        "batch_id": s.batch_id,
        "status": s.status,
        "current_cgpa": float(s.current_cgpa),
        "total_backlogs": s.total_backlogs,
    } for s in students]

@router.patch("/students/{student_id}")
async def update_student(
    student_id: str,
    req: StudentUpdateRequest,
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db)
):
    stmt = select(Student).where(Student.id == uuid.UUID(student_id))
    res = await db.execute(stmt)
    student = res.scalar_one_or_none()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    if req.name is not None and req.name != student.name:
        db.add(AuditLog(
            user_id=current_user.id,
            action="UPDATE",
            table_name="students",
            record_id=str(student.id),
            column_name="name",
            old_value=student.name,
            new_value=req.name,
        ))
        student.name = req.name

    if req.admission_number is not None and req.admission_number != student.admission_number:
        db.add(AuditLog(
            user_id=current_user.id,
            action="UPDATE",
            table_name="students",
            record_id=str(student.id),
            column_name="admission_number",
            old_value=student.admission_number or "",
            new_value=req.admission_number,
        ))
        student.admission_number = req.admission_number

    if req.status is not None and req.status != student.status:
        db.add(AuditLog(
            user_id=current_user.id,
            action="UPDATE",
            table_name="students",
            record_id=str(student.id),
            column_name="status",
            old_value=student.status,
            new_value=req.status,
        ))
        student.status = req.status

    await db.commit()
    return {"status": "success", "id": str(student.id), "admission_number": student.admission_number}

@router.get("/audit-logs")
async def get_audit_logs(
    skip: int = 0,
    limit: int = 100,
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db)
):
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc()).offset(skip).limit(limit)
    res = await db.execute(stmt)
    logs = res.scalars().all()
    return [{
        "id": log.id,
        "user_id": str(log.user_id),
        "action": log.action,
        "table_name": log.table_name,
        "record_id": log.record_id,
        "column_name": log.column_name,
        "old_value": log.old_value,
        "new_value": log.new_value,
        "timestamp": log.created_at.isoformat(),
    } for log in logs]

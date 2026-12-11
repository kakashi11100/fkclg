import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, BigInteger, Integer, SmallInteger, String, Numeric, Boolean, DateTime, ForeignKey, Index, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import Base

class ResultAttempt(Base):
    __tablename__ = "result_attempts"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    student_id = Column(UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False, index=True)
    semester = Column(SmallInteger, nullable=False)
    academic_year = Column(String(15), nullable=False) # e.g. "2022-2023"
    exam_month_year = Column(String(20), nullable=False) # e.g. "Dec 2022", "June 2024"
    attempt_type = Column(String(15), nullable=False, default="regular") # "regular", "supplementary", "revaluation"
    grade = Column(String(10), nullable=False) # "O", "A+", "A", "B+", "B", "C", "P", "F", "FE", "Absent", "TBP*"
    grade_point = Column(SmallInteger, nullable=False, default=0)
    is_pass = Column(Boolean, nullable=False, default=False)
    earned_credits = Column(Numeric(3, 1), nullable=False, default=0.0)
    source_file_id = Column(UUID(as_uuid=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    student = relationship("Student", back_populates="attempts")
    subject = relationship("Subject")

    __table_args__ = (
        Index("idx_attempts_student_subject", "student_id", "subject_id", "created_at"),
        Index("idx_attempts_exam_lookup", "academic_year", "semester", "subject_id"),
    )

class StudentSemesterSummary(Base):
    __tablename__ = "student_semester_summaries"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    student_id = Column(UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True)
    semester = Column(SmallInteger, nullable=False)
    regular_sgpa = Column(Numeric(4, 2), nullable=True)
    effective_sgpa = Column(Numeric(4, 2), nullable=True)
    cgpa = Column(Numeric(4, 2), nullable=True)
    total_registered = Column(SmallInteger, nullable=False, default=0)
    total_passed = Column(SmallInteger, nullable=False, default=0)
    active_backlogs = Column(SmallInteger, nullable=False, default=0)
    has_all_pass = Column(Boolean, nullable=False, default=False)

    student = relationship("Student", back_populates="summaries")

    __table_args__ = (
        UniqueConstraint("student_id", "semester", name="uq_student_semester"),
    )

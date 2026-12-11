import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, Integer, SmallInteger, String, Numeric, Boolean, DateTime, ForeignKey, Index
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import Base

class Student(Base):
    __tablename__ = "students"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    register_number = Column(String(20), unique=True, nullable=False, index=True) # e.g. "NIE22ME004"
    admission_number = Column(String(30), unique=True, nullable=True, index=True) # e.g. "ADM2022001"
    name = Column(String(150), nullable=False)
    branch_id = Column(Integer, ForeignKey("branches.id"), nullable=False, index=True)
    batch_id = Column(Integer, ForeignKey("batches.id"), nullable=False, index=True)
    admission_type = Column(String(20), default="regular", nullable=False) # "regular" or "lateral_entry"
    status = Column(String(20), default="active", nullable=False) # "active", "graduated", "discontinued"
    current_cgpa = Column(Numeric(4, 2), default=0.00, nullable=False)
    total_backlogs = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    batch = relationship("Batch", back_populates="students")
    branch = relationship("Branch", back_populates="students")
    attempts = relationship("ResultAttempt", back_populates="student", cascade="all, delete-orphan")
    effective_courses = relationship("StudentEffectiveCourse", back_populates="student", cascade="all, delete-orphan")
    summaries = relationship("StudentSemesterSummary", back_populates="student", cascade="all, delete-orphan")

    __table_args__ = (
        Index("idx_students_batch_branch", "batch_id", "branch_id"),
    )

class StudentEffectiveCourse(Base):
    __tablename__ = "student_effective_courses"

    student_id = Column(UUID(as_uuid=True), ForeignKey("students.id", ondelete="CASCADE"), primary_key=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), primary_key=True)
    latest_attempt_id = Column(Integer, nullable=True)
    best_grade = Column(String(10), nullable=False)
    is_cleared = Column(Boolean, default=False, nullable=False)
    attempts_count = Column(SmallInteger, default=1, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    student = relationship("Student", back_populates="effective_courses")

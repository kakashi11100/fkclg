from sqlalchemy import Column, Integer, SmallInteger, String, Boolean, ForeignKey, Index
from sqlalchemy.orm import relationship
from app.core.database import Base

class Teacher(Base):
    __tablename__ = "teachers"

    id = Column(Integer, primary_key=True, autoincrement=True)
    ktu_faculty_id = Column(String(30), unique=True, nullable=True, index=True) # e.g. "KTU-F38689"
    name = Column(String(120), nullable=False)
    department_id = Column(Integer, ForeignKey("branches.id"), nullable=True)
    contact_number = Column(String(25), nullable=True)
    email = Column(String(120), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)

    allocations = relationship("TeacherSubjectAllocation", back_populates="teacher")

class TeacherSubjectAllocation(Base):
    __tablename__ = "teacher_subject_allocations"

    id = Column(Integer, primary_key=True, autoincrement=True)
    teacher_id = Column(Integer, ForeignKey("teachers.id"), nullable=False, index=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False, index=True)
    branch_id = Column(Integer, ForeignKey("branches.id"), nullable=False)
    batch_id = Column(Integer, ForeignKey("batches.id"), nullable=False)
    academic_year = Column(String(15), nullable=False, index=True) # e.g. "2022-2023"
    semester = Column(SmallInteger, nullable=False)
    is_main_faculty = Column(Boolean, default=True, nullable=False)
    is_qp_setter = Column(Boolean, default=False, nullable=False)

    teacher = relationship("Teacher", back_populates="allocations")
    subject = relationship("Subject")
    branch = relationship("Branch")
    batch = relationship("Batch")

    __table_args__ = (
        Index("idx_allocation_lookup", "teacher_id", "academic_year", "subject_id"),
    )

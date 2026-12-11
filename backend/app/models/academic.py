from sqlalchemy import Column, Integer, SmallInteger, String, Numeric, Boolean, UniqueConstraint
from sqlalchemy.orm import relationship
from app.core.database import Base

class Batch(Base):
    __tablename__ = "batches"

    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String(20), unique=True, nullable=False, index=True) # e.g. "2022-2026"
    admission_year = Column(Integer, nullable=False)
    graduation_year = Column(Integer, nullable=False)
    regulation_scheme = Column(String(10), nullable=False, default="2019") # "2015", "2019", "2024"

    students = relationship("Student", back_populates="batch")

class Branch(Base):
    __tablename__ = "branches"

    id = Column(Integer, primary_key=True, autoincrement=True)
    code = Column(String(10), unique=True, nullable=False, index=True) # "ME", "CS", "CE", "AD", "CY", "MC"
    name = Column(String(100), nullable=False)
    division = Column(String(20), nullable=True) # e.g. "A Batch", "B Batch"

    students = relationship("Student", back_populates="branch")

class Subject(Base):
    __tablename__ = "subjects"

    id = Column(Integer, primary_key=True, autoincrement=True)
    code = Column(String(20), nullable=False, index=True) # e.g. "MAT101"
    name = Column(String(150), nullable=False)
    semester = Column(SmallInteger, nullable=False) # 1 to 8
    credits = Column(Numeric(3, 1), nullable=False, default=4.0)
    scheme = Column(String(10), nullable=False, default="2019")
    is_lab = Column(Boolean, default=False, nullable=False)

    __table_args__ = (
        UniqueConstraint("code", "scheme", name="uq_subject_code_scheme"),
    )

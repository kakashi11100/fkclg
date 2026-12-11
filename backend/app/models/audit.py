import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, BigInteger, Integer, String, Text, DateTime, ForeignKey, Index
from sqlalchemy.dialects.postgresql import UUID, JSONB
from app.core.database import Base

class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False, index=True)
    action = Column(String(20), nullable=False) # "INSERT", "UPDATE", "DELETE", "BULK_INGEST"
    table_name = Column(String(50), nullable=False, index=True)
    record_id = Column(String(50), nullable=False)
    column_name = Column(String(50), nullable=True)
    old_value = Column(Text, nullable=True)
    new_value = Column(Text, nullable=True)
    ip_address = Column(String(45), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    __table_args__ = (
        Index("idx_audit_table_record", "table_name", "record_id", "created_at"),
    )

class UploadedFile(Base):
    __tablename__ = "uploaded_files"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    file_name = Column(String(255), nullable=False)
    file_hash = Column(String(64), unique=True, nullable=False, index=True) # SHA-256
    file_type = Column(String(30), nullable=False) # "semester_grade_card", "university_result", "course_book"
    file_size_bytes = Column(BigInteger, nullable=False)
    storage_path = Column(String(500), nullable=False)
    uploaded_by = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    parsed_records = Column(Integer, default=0, nullable=False)
    status = Column(String(20), default="pending", nullable=False) # "pending", "success", "failed", "warning"
    error_log = Column(JSONB, nullable=True)
    uploaded_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

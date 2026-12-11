import hashlib
import json
import os
import uuid
import io
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, UploadFile, File, Form, HTTPException, Query, status
from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.storage import get_storage_service
from app.models.user import User
from app.models.academic import Batch, Branch
from app.models.student import Student
from app.models.audit import UploadedFile, AuditLog
from app.api.deps import require_role
from app.services.parser import (
    classify_pdf_layout,
    GradeCardParser,
    UniversityResultSheetParser,
    CourseBookParser,
    StudentListParser,
    is_spreadsheet_filename,
)
from app.services.parser.student_list_parser import (
    REG_NO_REGEX,
    SHORT_ROLL_REGEX,
    infer_branch_code,
    infer_batch_name,
    normalize_branch_code,
    normalize_header,
    normalize_name,
)

router = APIRouter()


@router.post("/upload")
async def upload_pdf(
    file: UploadFile = File(...),
    force: bool = Query(False, description="Force re-ingestion and bypass duplicate check"),
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db)
):
    res = await process_single_pdf(file, current_user, db, force=force)
    return res


@router.post("/upload-students")
async def upload_students_spreadsheet(
    file: UploadFile = File(...),
    force: bool = Query(False, description="Force re-ingestion and bypass duplicate check"),
    confirm: bool = Query(True, description="Set false to validate & preview before committing"),
    create_unmatched: bool = Query(True, description="Create new student records for unmatched Excel rows"),
    column_mapping: Optional[str] = Form(None, description="Optional JSON column mapping"),
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db)
):
    if not is_spreadsheet_filename(file.filename or ""):
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Expected .xlsx, .xls, or .csv"
        )
    parsed_mapping: Optional[Dict[str, str]] = None
    if column_mapping:
        try:
            parsed_mapping = json.loads(column_mapping)
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON in column_mapping")

    return await process_student_list_file(
        file=file,
        current_user=current_user,
        db=db,
        force=force,
        confirm=confirm,
        create_unmatched=create_unmatched,
        column_mapping=parsed_mapping,
    )


@router.post("/upload-batch")
async def upload_multiple_files(
    files: List[UploadFile] = File(...),
    force: bool = Query(False, description="Force re-ingestion and bypass duplicate check"),
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db)
):
    results = []
    success_count = 0
    duplicate_count = 0
    error_count = 0

    for file in files:
        fname = (file.filename or "").lower()
        is_pdf = fname.endswith(".pdf")
        is_excel = is_spreadsheet_filename(fname)

        if not is_pdf and not is_excel:
            results.append({"filename": file.filename, "status": "skipped", "reason": "Unsupported file extension"})
            continue

        try:
            if is_excel:
                res = await process_student_list_file(file, current_user, db, force=force, confirm=True)
            else:
                res = await process_single_pdf(file, current_user, db, force=force)
            results.append(res)
            if isinstance(res, dict) and res.get("status") == "duplicate":
                duplicate_count += 1
            else:
                success_count += 1
        except HTTPException as e:
            if e.status_code == 409:
                duplicate_count += 1
                results.append({"filename": file.filename, "status": "duplicate", "detail": e.detail})
            else:
                error_count += 1
                results.append({"filename": file.filename, "status": "error", "detail": e.detail})
        except Exception as e:
            error_count += 1
            results.append({"filename": file.filename, "status": "error", "detail": str(e)})

    return {
        "total_files": len(files),
        "successful": success_count,
        "duplicates": duplicate_count,
        "errors": error_count,
        "file_details": results,
    }


@router.post("/clear-history")
async def clear_ingestion_history(
    current_user: User = Depends(require_role(["admin"])),
    db: AsyncSession = Depends(get_db)
):
    await db.execute(delete(UploadedFile))
    audit = AuditLog(
        user_id=current_user.id,
        action="DELETE",
        table_name="uploaded_files",
        record_id="all",
        new_value="Cleared all uploaded file checksum history",
    )
    db.add(audit)
    await db.commit()
    return {"status": "success", "message": "All ingestion history and checksums cleared"}


BRANCH_FULL_NAMES: Dict[str, str] = {
    "AD": "Artificial Intelligence & Data Science",
    "CE": "Civil Engineering",
    "CS": "Computer Science & Engineering",
    "CY": "Cyber Security",
    "MC": "Mechatronics Engineering",
    "ME": "Mechanical Engineering",
}


async def _ensure_branch_and_batch(
    db: AsyncSession,
    branches_by_code: Dict[str, Branch],
    batches_by_name: Dict[str, Batch],
    branch_code: str,
    batch_name: str,
) -> tuple[int, int]:
    norm_code = normalize_branch_code(branch_code) or branch_code.strip().upper()
    if norm_code not in branches_by_code:
        br = Branch(code=norm_code, name=BRANCH_FULL_NAMES.get(norm_code, norm_code))
        db.add(br)
        await db.flush()
        branches_by_code[norm_code] = br

    if batch_name not in batches_by_name:
        try:
            parts = batch_name.split("-")
            adm_yr = int(parts[0])
            grad_yr = int(parts[1]) if len(parts) > 1 else adm_yr + 4
        except Exception:
            adm_yr, grad_yr = 2022, 2026
        scheme = "2024" if adm_yr >= 2024 else ("2019" if adm_yr >= 2019 else "2015")
        bt = Batch(
            name=batch_name,
            admission_year=adm_yr,
            graduation_year=grad_yr,
            regulation_scheme=scheme,
        )
        db.add(bt)
        await db.flush()
        batches_by_name[batch_name] = bt

    return branches_by_code[norm_code].id, batches_by_name[batch_name].id


async def process_student_list_file(
    file: UploadFile,
    current_user: User,
    db: AsyncSession,
    force: bool = False,
    confirm: bool = True,
    create_unmatched: bool = True,
    column_mapping: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    content = await file.read()
    # Compute SHA-256 strictly on raw file bytes
    file_hash = hashlib.sha256(content).hexdigest()

    # Duplicate check: ONLY treat as duplicate if matching hash exists AND parsed_records > 0 AND status is success/Ingested
    stmt = (
        select(UploadedFile)
        .where(
            UploadedFile.file_hash == file_hash,
            UploadedFile.parsed_records > 0,
            UploadedFile.status.in_(["success", "Ingested"])
        )
    )
    res = await db.execute(stmt)
    existing_file = res.scalar_one_or_none()
    if existing_file and not force:
        date_str = existing_file.uploaded_at.strftime("%d/%m/%Y, %H:%M:%S") if existing_file.uploaded_at else "a previous session"
        raise HTTPException(
            status_code=409,
            detail=f"Duplicate file: matches previously ingested '{existing_file.file_name}' uploaded on {date_str}"
        )

    try:
        parsed_sheet = StudentListParser.parse_raw(content, file.filename or "students.xlsx", column_mapping)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))

    if parsed_sheet["needs_mapping"]:
        return {
            "status": "needs_mapping",
            "filename": file.filename,
            "sheet_names": parsed_sheet.get("sheet_names", []),
            "headers": parsed_sheet["headers"],
            "detected_mapping": parsed_sheet["mapping"],
            "sample_rows": [r["data"] for r in parsed_sheet["raw_rows"][:3]],
        }

    mapping = parsed_sheet["mapping"]
    raw_rows = parsed_sheet["raw_rows"]

    def get_mapped_cell(row_data: Dict[str, str], header_name: Optional[str]) -> str:
        if not header_name:
            return ""
        if header_name in row_data:
            return str(row_data[header_name] or "").strip()
        target_norm = normalize_header(header_name)
        for key, val in row_data.items():
            if normalize_header(key) == target_norm:
                return str(val or "").strip()
        return ""

    # Load existing students, branches, batches
    students_res = await db.execute(select(Student))
    existing_students: List[Student] = list(students_res.scalars().all())
    by_reg_map: Dict[str, Student] = {s.register_number.upper(): s for s in existing_students if s.register_number}
    by_adm_map: Dict[str, Student] = {s.admission_number.upper(): s for s in existing_students if s.admission_number}

    branches_res = await db.execute(select(Branch))
    branches_by_code: Dict[str, Branch] = {b.code.upper(): b for b in branches_res.scalars().all()}
    branches_by_id: Dict[int, Branch] = {b.id: b for b in branches_by_code.values()}

    batches_res = await db.execute(select(Batch))
    batches_by_name: Dict[str, Batch] = {b.name: b for b in batches_res.scalars().all()}
    batches_by_id: Dict[int, Batch] = {b.id: b for b in batches_by_name.values()}

    seen_adm: Dict[str, str] = {}
    seen_reg: Dict[str, str] = {}

    preview_rows: List[Dict[str, Any]] = []
    operations: List[Dict[str, Any]] = []

    counts = {"total": 0, "new": 0, "updated": 0, "skipped": 0, "review": 0, "error": 0}

    for raw_entry in raw_rows:
        sheet_name: str = raw_entry["sheet_name"]
        row_num: int = raw_entry["excel_row_number"]
        raw: Dict[str, str] = raw_entry["data"]

        adm_no = get_mapped_cell(raw, mapping["admission_number"])
        student_name = " ".join(get_mapped_cell(raw, mapping["student_name"]).split())
        reg_col = mapping.get("register_number")
        branch_col = mapping.get("branch")
        batch_col = mapping.get("batch")

        raw_reg = get_mapped_cell(raw, reg_col).upper() if reg_col else ""
        raw_branch = get_mapped_cell(raw, branch_col) if branch_col else ""
        raw_batch = get_mapped_cell(raw, batch_col) if batch_col else ""

        if not adm_no and not student_name and not raw_reg:
            continue

        counts["total"] += 1
        inferred_branch = infer_branch_code(raw_branch, raw_reg, sheet_name, adm_no)
        branch_code = normalize_branch_code(inferred_branch or raw_branch, raw_reg) or "UNASSIGNED"
        inferred_batch = infer_batch_name(raw_batch, raw_reg, adm_no)
        batch_name = inferred_batch or "2022-2026"

        errors: List[str] = []
        if not adm_no:
            errors.append("Blank Admission / Roll Number")
        else:
            adm_key = adm_no.upper()
            if adm_key in seen_adm:
                errors.append(f"Duplicate Admission/Roll Number in file (first seen at {seen_adm[adm_key]})")
            else:
                seen_adm[adm_key] = f"{sheet_name} row #{row_num}"

        if not student_name:
            errors.append("Blank Student Name")

        if raw_reg:
            if not REG_NO_REGEX.match(raw_reg):
                errors.append("Invalid Register Number format (expected NIE##XX###)")
            elif raw_reg in seen_reg:
                errors.append(f"Duplicate Register Number in file (first seen at {seen_reg[raw_reg]})")
            else:
                seen_reg[raw_reg] = f"{sheet_name} row #{row_num}"

        if errors:
            counts["error"] += 1
            preview_rows.append({
                "sheet_name": sheet_name,
                "row_number": row_num,
                "admission_number": adm_no,
                "student_name": student_name,
                "register_number": raw_reg,
                "branch": branch_code,
                "batch": batch_name,
                "status": "error",
                "errors": errors,
                "reason": "; ".join(errors),
            })
            continue

        inferred_reg = f"NIE{adm_no.upper()}" if (not raw_reg and SHORT_ROLL_REGEX.match(adm_no.upper())) else ""
        by_reg = by_reg_map.get(raw_reg) if raw_reg else (by_reg_map.get(inferred_reg) if inferred_reg else None)
        by_adm = by_adm_map.get(adm_no.upper())

        if by_reg and by_adm and by_reg.id != by_adm.id:
            msg = f"Conflict: Register No matches {by_reg.name}, Admission No matches {by_adm.name}"
            counts["error"] += 1
            preview_rows.append({
                "sheet_name": sheet_name,
                "row_number": row_num,
                "admission_number": adm_no,
                "student_name": student_name,
                "register_number": raw_reg,
                "branch": branch_code,
                "batch": batch_name,
                "status": "error",
                "errors": [msg],
                "reason": msg,
            })
            continue

        matched = by_reg or by_adm
        if matched:
            eff_new_reg = raw_reg or inferred_reg
            next_reg = eff_new_reg if (eff_new_reg and matched.register_number.startswith("PENDING-")) else matched.register_number
            matched_branch_obj = branches_by_id.get(matched.branch_id)
            matched_batch_obj = batches_by_id.get(matched.batch_id)
            next_branch = inferred_branch or (matched_branch_obj.code if matched_branch_obj else branch_code)
            next_batch = inferred_batch or (matched_batch_obj.name if matched_batch_obj else batch_name)

            is_identical = (
                matched.name == student_name
                and (matched.admission_number or "") == adm_no
                and matched.register_number == next_reg
                and (not matched_branch_obj or matched_branch_obj.code == next_branch)
                and (not matched_batch_obj or matched_batch_obj.name == next_batch)
            )
            if is_identical:
                counts["skipped"] += 1
                preview_rows.append({
                    "sheet_name": sheet_name,
                    "row_number": row_num,
                    "admission_number": adm_no,
                    "student_name": student_name,
                    "register_number": matched.register_number,
                    "branch": next_branch,
                    "batch": next_batch,
                    "status": "skip",
                    "errors": [],
                    "reason": "Already up to date",
                })
            else:
                counts["updated"] += 1
                preview_rows.append({
                    "sheet_name": sheet_name,
                    "row_number": row_num,
                    "admission_number": adm_no,
                    "student_name": student_name,
                    "register_number": next_reg,
                    "branch": next_branch,
                    "batch": next_batch,
                    "status": "update",
                    "errors": [],
                    "reason": "Matched existing student",
                })
                operations.append({
                    "type": "update",
                    "student": matched,
                    "admission_number": adm_no,
                    "name": student_name,
                    "register_number": next_reg,
                    "branch_code": next_branch if inferred_branch else None,
                    "batch_name": next_batch if inferred_batch else None,
                })
            continue

        # Not matched by reg_no or admission_number
        if raw_reg:
            counts["new"] += 1
            preview_rows.append({
                "sheet_name": sheet_name,
                "row_number": row_num,
                "admission_number": adm_no,
                "student_name": student_name,
                "register_number": raw_reg,
                "branch": branch_code,
                "batch": batch_name,
                "status": "new",
                "errors": [],
                "reason": "New student record",
            })
            operations.append({
                "type": "create",
                "admission_number": adm_no,
                "name": student_name,
                "register_number": raw_reg,
                "branch_code": branch_code,
                "batch_name": batch_name,
            })
        else:
            # Excel has only admission/roll number and no register number -> exact name match against PDF students
            target_norm = normalize_name(student_name)
            exact_matches = [s for s in existing_students if normalize_name(s.name) == target_norm]
            if len(exact_matches) == 1:
                target = exact_matches[0]
                if target.admission_number and target.admission_number.upper() != adm_no.upper():
                    counts["review"] += 1
                    preview_rows.append({
                        "sheet_name": sheet_name,
                        "row_number": row_num,
                        "admission_number": adm_no,
                        "student_name": student_name,
                        "register_number": "",
                        "branch": branch_code,
                        "batch": batch_name,
                        "status": "review",
                        "errors": [],
                        "reason": f"Name matched {target.register_number}, which already has Admission No {target.admission_number}",
                    })
                else:
                    target_br_obj = branches_by_id.get(target.branch_id)
                    target_bt_obj = batches_by_id.get(target.batch_id)
                    eff_branch = inferred_branch or (target_br_obj.code if target_br_obj else branch_code)
                    eff_batch = inferred_batch or (target_bt_obj.name if target_bt_obj else batch_name)
                    counts["updated"] += 1
                    preview_rows.append({
                        "sheet_name": sheet_name,
                        "row_number": row_num,
                        "admission_number": adm_no,
                        "student_name": student_name,
                        "register_number": target.register_number,
                        "branch": eff_branch,
                        "batch": eff_batch,
                        "status": "update",
                        "errors": [],
                        "reason": f"Linked by exact name match to {target.register_number}",
                    })
                    operations.append({
                        "type": "update",
                        "student": target,
                        "admission_number": adm_no,
                        "name": student_name,
                        "register_number": target.register_number,
                        "branch_code": eff_branch if inferred_branch else None,
                        "batch_name": eff_batch if inferred_batch else None,
                    })
            elif len(exact_matches) > 1:
                counts["review"] += 1
                preview_rows.append({
                    "sheet_name": sheet_name,
                    "row_number": row_num,
                    "admission_number": adm_no,
                    "student_name": student_name,
                    "register_number": "",
                    "branch": branch_code,
                    "batch": batch_name,
                    "status": "review",
                    "errors": [],
                    "reason": f"Ambiguous: {len(exact_matches)} students share name '{student_name}'",
                })
            else:
                counts["review"] += 1
                if create_unmatched:
                    counts["new"] += 1
                    operations.append({
                        "type": "create",
                        "admission_number": adm_no,
                        "name": student_name,
                        "register_number": "",
                        "branch_code": branch_code,
                        "batch_name": batch_name,
                    })
                preview_rows.append({
                    "sheet_name": sheet_name,
                    "row_number": row_num,
                    "admission_number": adm_no,
                    "student_name": student_name,
                    "register_number": "",
                    "branch": branch_code,
                    "batch": batch_name,
                    "status": "review",
                    "errors": [],
                    "reason": (
                        "Unmatched in PDF results (flagged for review — creating new student record)"
                        if create_unmatched
                        else "Unmatched: no Register No and no exact name match in PDF results (flagged for review)"
                    ),
                })

    if not confirm:
        return {
            "status": "preview",
            "filename": file.filename,
            "file_hash": file_hash,
            "sheet_names": parsed_sheet.get("sheet_names", []),
            "counts": counts,
            "rows": preview_rows,
        }

    if len(operations) == 0:
        raise HTTPException(
            status_code=400,
            detail=f"No valid new or updated student records to commit from '{file.filename}'. Hash was not registered."
        )

    # Save raw spreadsheet to storage abstraction
    storage = get_storage_service()
    rel_path = f"raw_spreadsheets/{file_hash[:8]}_{file.filename}"
    file_path = storage.save_file(io.BytesIO(content), rel_path)

    # Commit operations & record audit logs per student
    created_count = 0
    updated_count = 0

    for op in operations:
        if op["type"] == "update":
            st: Student = op["student"]
            old_val = json.dumps({
                "admission_number": st.admission_number,
                "name": st.name,
                "register_number": st.register_number,
            })
            st.name = op["name"]
            st.admission_number = op["admission_number"]
            if op.get("register_number"):
                st.register_number = op["register_number"]
            if op.get("branch_code") or op.get("batch_name"):
                cur_br = branches_by_id.get(st.branch_id)
                cur_bt = batches_by_id.get(st.batch_id)
                eff_br_code = normalize_branch_code(op.get("branch_code") or (cur_br.code if cur_br else "UNASSIGNED")) or "UNASSIGNED"
                eff_bt_name = op.get("batch_name") or (cur_bt.name if cur_bt else "2022-2026")
                br_id, bt_id = await _ensure_branch_and_batch(
                    db, branches_by_code, batches_by_name, eff_br_code, eff_bt_name
                )
                branches_by_id[br_id] = branches_by_code[eff_br_code]
                batches_by_id[bt_id] = batches_by_name[eff_bt_name]
                st.branch_id = br_id
                st.batch_id = bt_id

            new_val = json.dumps({
                "admission_number": st.admission_number,
                "name": st.name,
                "register_number": st.register_number,
                "source_file": file.filename,
            })
            db.add(AuditLog(
                user_id=current_user.id,
                action="UPDATE",
                table_name="students",
                record_id=str(st.id),
                column_name="student_list_import",
                old_value=old_val,
                new_value=new_val,
            ))
            updated_count += 1
        elif op["type"] == "create":
            br_id, bt_id = await _ensure_branch_and_batch(
                db, branches_by_code, batches_by_name, op["branch_code"], op["batch_name"]
            )
            eff_reg = op["register_number"] or f"PENDING-{op['admission_number'][:12]}"
            new_student = Student(
                id=uuid.uuid4(),
                register_number=eff_reg,
                admission_number=op["admission_number"],
                name=op["name"],
                branch_id=br_id,
                batch_id=bt_id,
                admission_type="regular",
                status="active",
            )
            db.add(new_student)
            await db.flush()

            new_val = json.dumps({
                "admission_number": new_student.admission_number,
                "name": new_student.name,
                "register_number": new_student.register_number,
                "source_file": file.filename,
            })
            db.add(AuditLog(
                user_id=current_user.id,
                action="INSERT",
                table_name="students",
                record_id=str(new_student.id),
                column_name="student_list_import",
                old_value="",
                new_value=new_val,
            ))
            created_count += 1

    total_committed = created_count + updated_count

    # Only save SHA-256 hash AFTER records are committed
    if existing_file and force:
        await db.execute(delete(UploadedFile).where(UploadedFile.file_hash == file_hash))

    uploaded_record = UploadedFile(
        file_name=file.filename,
        file_hash=file_hash,
        file_type="student_list",
        file_size_bytes=len(content),
        storage_path=file_path,
        uploaded_by=current_user.id,
        parsed_records=total_committed,
        status="success",
    )
    db.add(uploaded_record)
    await db.flush()

    db.add(AuditLog(
        user_id=current_user.id,
        action="BULK_INGEST",
        table_name="uploaded_files",
        record_id=str(uploaded_record.id),
        new_value=f"Imported student list {file.filename} ({created_count} created, {updated_count} updated)",
    ))

    await db.commit()

    return {
        "status": "success",
        "file_id": str(uploaded_record.id),
        "filename": file.filename,
        "document_type": "student_list",
        "records_parsed": total_committed,
        "created": created_count,
        "updated": updated_count,
        "counts": counts,
    }


async def process_single_pdf(file: UploadFile, current_user: User, db: AsyncSession, force: bool = False):
    content = await file.read()
    # Compute SHA-256 strictly on file bytes
    file_hash = hashlib.sha256(content).hexdigest()

    # Check duplicate: ONLY reject if a matching hash exists AND parsed_records > 0 AND status is success/Ingested
    stmt = (
        select(UploadedFile)
        .where(
            UploadedFile.file_hash == file_hash,
            UploadedFile.parsed_records > 0,
            UploadedFile.status.in_(["success", "Ingested"])
        )
    )
    res = await db.execute(stmt)
    existing = res.scalar_one_or_none()
    if existing and not force:
        date_str = existing.uploaded_at.strftime("%d/%m/%Y, %H:%M:%S") if existing.uploaded_at else "a previous session"
        return {
            "status": "duplicate",
            "duplicate_handled": True,
            "file_id": str(existing.id),
            "filename": file.filename,
            "existing_filename": existing.file_name,
            "document_type": existing.file_type,
            "records_parsed": 0,
            "records_skipped": existing.parsed_records,
            "message": f"Duplicate PDF handled: matches previously ingested '{existing.file_name}' uploaded on {date_str}; skipped insertion.",
        }

    # Save to storage abstraction
    storage = get_storage_service()
    rel_path = f"raw_pdfs/{file_hash[:8]}_{file.filename}"
    file_path = storage.save_file(io.BytesIO(content), rel_path)

    # Classify & Parse
    doc_type = classify_pdf_layout(file_path)
    records_parsed = 0
    warnings: List[str] = []

    if doc_type == "course_book":
        parsed = CourseBookParser.parse(file_path)
        records_parsed = len(parsed.get("allocations", []))
        warnings = list(parsed.get("warnings", []))
    elif doc_type == "semester_grade_card":
        parsed = GradeCardParser.parse(file_path)
        records_parsed = len(parsed.get("records", []))
        warnings = list(parsed.get("warnings", []))
    else:
        parsed = UniversityResultSheetParser.parse(file_path)
        records_parsed = len(parsed.get("records", []))
        warnings = list(parsed.get("warnings", []))

    if records_parsed <= 0:
        raise HTTPException(
            status_code=400,
            detail=f"Parsing completed with 0 records found in '{file.filename}'. Hash was not registered."
        )

    # Only save file hash and metadata to database AFTER parsing succeeds and records > 0
    if existing and force:
        await db.execute(delete(UploadedFile).where(UploadedFile.file_hash == file_hash))

    uploaded_record = UploadedFile(
        file_name=file.filename,
        file_hash=file_hash,
        file_type=doc_type,
        file_size_bytes=len(content),
        storage_path=file_path,
        uploaded_by=current_user.id,
        parsed_records=records_parsed,
        status="success",
    )
    db.add(uploaded_record)

    # Audit log
    audit = AuditLog(
        user_id=current_user.id,
        action="BULK_INGEST",
        table_name="uploaded_files",
        record_id=str(uploaded_record.id),
        new_value=f"Ingested {file.filename} with {records_parsed} records ({doc_type})",
    )
    db.add(audit)
    await db.commit()

    return {
        "status": "success",
        "duplicate_handled": False,
        "file_id": str(uploaded_record.id),
        "filename": file.filename,
        "document_type": doc_type,
        "records_parsed": records_parsed,
        "warnings": warnings,
    }

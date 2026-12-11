from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from typing import Optional, List, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.models.user import User
from app.api.deps import require_role
from app.services.excel_exporter import ExcelReportExporter

router = APIRouter()

class Template1Request(BaseModel):
    teacher_id: Optional[Any] = None
    teacher_name: str
    ktu_faculty_id: Optional[str] = ""
    department: Optional[str] = ""
    rows: List[Dict[str, Any]]

class Template2Request(BaseModel):
    batch: str
    branch: Optional[str] = "All Branches"
    updated_on: Optional[str] = None
    rows: List[Dict[str, Any]]
    distribution: Dict[str, Any]

class Template3Request(BaseModel):
    academic_year: Optional[str] = "2025-26"
    program_blocks: List[Dict[str, Any]]
    total_college_reg: Optional[int] = 0
    total_college_pass: Optional[int] = 0
    college_overall_pass_percent: Optional[float] = 0.0

class Template4Request(BaseModel):
    updated_on: Optional[str] = None
    batches: List[Dict[str, Any]]

class Template5Request(BaseModel):
    semester: str
    program: str
    academic_year: Optional[str] = "2025-2026"
    batch: Optional[str] = "2022-2026"
    course_rows: List[Dict[str, Any]]
    overall: Dict[str, Any]
    toppers: List[Dict[str, Any]]
    backlog_distribution: Dict[str, Any]

@router.post("/template-1")
async def generate_template_1(
    req: Template1Request,
    current_user: User = Depends(require_role(["principal", "admin"]))
):
    stream = ExcelReportExporter.generate_template_1(req.dict())
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=Template_1_Faculty_History.xlsx"}
    )

@router.post("/template-2")
async def generate_template_2(
    req: Template2Request,
    current_user: User = Depends(require_role(["principal", "admin"]))
):
    stream = ExcelReportExporter.generate_template_2(req.dict())
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=Template_2_Supplementary_Status_{req.batch}.xlsx"}
    )

@router.post("/template-3")
async def generate_template_3(
    req: Template3Request,
    current_user: User = Depends(require_role(["principal", "admin"]))
):
    stream = ExcelReportExporter.generate_template_3(req.dict())
    clean_ay = req.academic_year.replace("/", "-") if req.academic_year else "2025-2026"
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=Template_3_Program_Semester_Wise_{clean_ay}.xlsx"}
    )

@router.post("/template-4")
async def generate_template_4(
    req: Template4Request,
    current_user: User = Depends(require_role(["principal", "admin"]))
):
    stream = ExcelReportExporter.generate_template_4(req.dict())
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=Template_4_Graduation_Statistics.xlsx"}
    )

@router.post("/template-5")
async def generate_template_5(
    req: Template5Request,
    current_user: User = Depends(require_role(["principal", "admin"]))
):
    stream = ExcelReportExporter.generate_template_5(req.dict())
    clean_prog = req.program.replace(" ", "_")[:20]
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=Template_5_Course_Faculty_Wise_{req.semester}_{clean_prog}.xlsx"}
    )

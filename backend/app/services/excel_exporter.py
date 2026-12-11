import io
import math
import re
from datetime import datetime
from typing import Optional
import openpyxl
from openpyxl.styles import Font, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.page import PageMargins
from openpyxl.worksheet.pagebreak import Break

COLLEGE_TITLE_STANDARD = "NIRMALA COLLEGE OF ENGINEERING TECHNOLOGY AND MANAGEMENT"
COLLEGE_TITLE_T3 = "NIRMALA COLLEGE OF ENGINEERING & MANAGEMENT"

BLACK_THIN_SIDE = Side(style="thin", color="000000")
ALL_BORDERS = {"top": True, "right": True, "bottom": True, "left": True}


def _format_short_batch(val: str) -> str:
    if not val:
        return ""
    return re.sub(r"^(\d{4})-(\d{2})(\d{2})$", r"\1-\3", str(val))


def _format_long_batch(val: str) -> str:
    if not val:
        return ""
    return re.sub(r"^(\d{4})-(\d{2})$", r"\1-20\2", str(val))


def _format_percent_ratio(numerator, denominator, fallback_percent=None) -> str:
    try:
        den = float(denominator if denominator is not None else 0)
    except (TypeError, ValueError):
        return "-"
    if not math.isfinite(den) or den <= 0:
        return "-"
    try:
        num = float(numerator) if numerator is not None else None
    except (TypeError, ValueError):
        num = None
    if num is not None and math.isfinite(num):
        return f"{(num / den) * 100:.2f}%"
    if fallback_percent is not None:
        try:
            fb = float(str(fallback_percent).replace("%", "").strip())
            if math.isfinite(fb):
                return f"{fb:.2f}%"
        except (TypeError, ValueError):
            pass
    return "-"


def _today_ddmmyyyy(override_date=None) -> str:
    if override_date:
        return str(override_date)
    return datetime.now().strftime("%d/%m/%Y")


def _clean_faculty_name(raw_name: str) -> str:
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
    s = re.sub(r"^[\s:\-\|]+|[\s:\-\|]+$", "", s)
    return re.sub(r"\s+", " ", s).strip()


def _clean_faculty_list(raw_assigned: str) -> str:
    seen = {}
    for part in str(raw_assigned or "").split(","):
        cleaned = _clean_faculty_name(part) or part.strip()
        if cleaned:
            key = cleaned.lower()
            if key not in seen:
                seen[key] = cleaned
    return ", ".join(sorted(seen.values(), key=lambda x: x.lower()))


def _get_row(rows_map: dict, row_idx: int, height: Optional[float] = None) -> dict:
    if row_idx not in rows_map:
        rows_map[row_idx] = {"rowIndex": row_idx, "height": height, "cells": {}}
    elif height is not None and rows_map[row_idx].get("height") is None:
        rows_map[row_idx]["height"] = height
    return rows_map[row_idx]


def _set_box_borders(rows_map: dict, start_row: int, start_col: int, end_row: int, end_col: int):
    for r in range(start_row, end_row + 1):
        row_obj = _get_row(rows_map, r)
        for c in range(start_col, end_col + 1):
            prev = row_obj["cells"].get(c, {"value": ""})
            merged_border = {**ALL_BORDERS, **(prev.get("border") or {})}
            row_obj["cells"][c] = {**prev, "border": merged_border}


def _to_openpyxl_border(b: Optional[dict]) -> Optional[Border]:
    if not b:
        return None
    kwargs = {}
    if b.get("top"):
        kwargs["top"] = BLACK_THIN_SIDE
    if b.get("right"):
        kwargs["right"] = BLACK_THIN_SIDE
    if b.get("bottom"):
        kwargs["bottom"] = BLACK_THIN_SIDE
    if b.get("left"):
        kwargs["left"] = BLACK_THIN_SIDE
    return Border(**kwargs) if kwargs else None


def render_spec_to_openpyxl(spec: dict) -> io.BytesIO:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = spec["sheetName"][:31]

    ws.page_setup.orientation = (
        ws.ORIENTATION_LANDSCAPE if spec["orientation"] == "landscape" else ws.ORIENTATION_PORTRAIT
    )
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.page_margins = PageMargins(
        left=0.35, right=0.35, top=0.4, bottom=0.4, header=0.2, footer=0.2
    )
    if spec.get("printTitleRows"):
        ws.print_title_rows = spec["printTitleRows"]

    for col_idx, width in enumerate(spec["colWidths"], 1):
        ws.column_dimensions[get_column_letter(col_idx)].width = width

    for row_spec in spec["rows"]:
        r_idx = row_spec["rowIndex"]
        if row_spec.get("height"):
            ws.row_dimensions[r_idx].height = row_spec["height"]
        for c_idx, cell_spec in row_spec["cells"].items():
            cell = ws.cell(row=r_idx, column=int(c_idx), value=cell_spec.get("value", ""))
            cell.font = Font(
                name="Arial",
                size=cell_spec.get("fontSize", 9.5),
                bold=bool(cell_spec.get("bold", False)),
                italic=bool(cell_spec.get("italic", False)),
                color="000000",
            )
            cell.alignment = Alignment(
                horizontal=cell_spec.get("align", "center"),
                vertical=cell_spec.get("valign", "middle"),
                wrap_text=bool(cell_spec.get("wrapText", False)),
            )
            border_obj = _to_openpyxl_border(cell_spec.get("border"))
            if border_obj:
                cell.border = border_obj

    for m in spec["merges"]:
        ws.merge_cells(
            start_row=m["startRow"],
            start_column=m["startCol"],
            end_row=m["endRow"],
            end_column=m["endCol"],
        )

    for break_row in spec.get("pageBreaks", []):
        ws.row_breaks.append(Break(id=break_row))

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    return output


def build_template_1_spec(data: dict) -> dict:
    num_cols = 14
    col_widths = [6.5, 10.5, 11, 12.5, 34, 10, 10, 8.5, 8.5, 8.5, 10, 13, 13, 15]
    rows_map: dict = {}
    merges: list = []

    r1 = _get_row(rows_map, 1, 22)
    r1["cells"][1] = {"value": COLLEGE_TITLE_STANDARD, "bold": True, "fontSize": 13, "align": "center", "valign": "middle"}
    merges.append({"startRow": 1, "startCol": 1, "endRow": 1, "endCol": 14})

    r2 = _get_row(rows_map, 2, 20)
    r2["cells"][1] = {"value": "RESULT ANALYSIS - Faculty Performance History", "bold": True, "fontSize": 11, "align": "center", "valign": "middle"}
    merges.append({"startRow": 2, "startCol": 1, "endRow": 2, "endCol": 14})

    teacher_obj = data.get("teacher", {})
    raw_teacher_name = data.get("teacher_name", teacher_obj.get("name", ""))
    teacher_name = _clean_faculty_name(raw_teacher_name) or raw_teacher_name
    faculty_id = data.get("ktu_faculty_id", teacher_obj.get("ktuFacultyId", ""))
    disp_teacher = f"{teacher_name} ({faculty_id})" if faculty_id else teacher_name
    dept = data.get("department", teacher_obj.get("departmentCode", ""))

    r3 = _get_row(rows_map, 3, 20)
    r3["cells"][1] = {"value": f"Name of the Faculty: {disp_teacher}", "bold": True, "fontSize": 10, "align": "left", "valign": "middle"}
    r3["cells"][10] = {"value": f"Dept. {dept}".strip(), "bold": True, "fontSize": 10, "align": "left", "valign": "middle"}
    merges.extend([
        {"startRow": 3, "startCol": 1, "endRow": 3, "endCol": 9},
        {"startRow": 3, "startCol": 10, "endRow": 3, "endCol": 14},
    ])

    omitted_note = data.get("omittedCourseNote") or data.get("omitted_course_note")
    if omitted_note:
        r4 = _get_row(rows_map, 4, 16)
        r4["cells"][1] = {
            "value": f"Note: {omitted_note}",
            "italic": True,
            "fontSize": 8.5,
            "align": "left",
            "valign": "middle",
        }
        merges.append({"startRow": 4, "startCol": 1, "endRow": 4, "endCol": 14})
    else:
        _get_row(rows_map, 4, 8)

    r5 = _get_row(rows_map, 5, 22)
    r6 = _get_row(rows_map, 6, 28)
    r5["cells"][1] = {"value": "SL.\nNO", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][2] = {"value": "Batch", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][3] = {"value": "AY", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][4] = {"value": "Course\nCode", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][5] = {"value": "Course Name", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][6] = {"value": "Number of students", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][12] = {"value": "Pass %", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][14] = {"value": "Remarks", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}

    r6["cells"][6] = {"value": "Registered", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][7] = {"value": "Appeared", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][8] = {"value": "Absent", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][9] = {"value": "Pass", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][10] = {"value": "Fail", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][11] = {"value": "With held", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][12] = {"value": "w.r.t.\nRegistered", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][13] = {"value": "w.r.t.\nAppeared", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}

    merges.extend([
        {"startRow": 5, "startCol": 1, "endRow": 6, "endCol": 1},
        {"startRow": 5, "startCol": 2, "endRow": 6, "endCol": 2},
        {"startRow": 5, "startCol": 3, "endRow": 6, "endCol": 3},
        {"startRow": 5, "startCol": 4, "endRow": 6, "endCol": 4},
        {"startRow": 5, "startCol": 5, "endRow": 6, "endCol": 5},
        {"startRow": 5, "startCol": 6, "endRow": 5, "endCol": 11},
        {"startRow": 5, "startCol": 12, "endRow": 5, "endCol": 13},
        {"startRow": 5, "startCol": 14, "endRow": 6, "endCol": 14},
    ])
    _set_box_borders(rows_map, 5, 1, 6, 14)

    raw_rows = data.get("rows", []) or []
    source_rows = [item for item in raw_rows if int(item.get("registered", 0) or 0) > 0]
    total_rows = max(20, len(source_rows))
    page_breaks: list = []

    for i in range(total_rows):
        row_idx = 7 + i
        row = _get_row(rows_map, row_idx, 19)
        row["cells"][1] = {"value": i + 1, "fontSize": 9.5, "align": "center", "valign": "middle"}
        if i < len(source_rows):
            item = source_rows[i]
            reg = item.get("registered", 0)
            app = item.get("appeared", 0)
            passed = item.get("pass", 0)
            p_reg = item.get("pass_wrt_registered", item.get("pass_wrt_reg", item.get("passWrtRegistered")))
            p_app = item.get("pass_wrt_appeared", item.get("pass_wrt_app", item.get("passWrtAppeared")))
            row["cells"][2] = {"value": _format_short_batch(item.get("batch", "")), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][3] = {"value": _format_short_batch(item.get("ay", "")), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][4] = {"value": item.get("course_code", item.get("courseCode", "")), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][5] = {"value": item.get("course_name", item.get("courseName", "")), "fontSize": 9.5, "align": "left", "valign": "middle", "wrapText": True}
            row["cells"][6] = {"value": reg, "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][7] = {"value": app, "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][8] = {"value": item.get("absent", 0), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][9] = {"value": passed, "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][10] = {"value": item.get("fail", 0), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][11] = {"value": item.get("withheld", 0), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][12] = {"value": _format_percent_ratio(passed, reg, p_reg), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][13] = {"value": _format_percent_ratio(passed, app, p_app), "fontSize": 9.5, "align": "center", "valign": "middle"}
            row["cells"][14] = {"value": item.get("remarks", "") or "", "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}

        if (i + 1) % 20 == 0 and (i + 1) < total_rows:
            page_breaks.append(row_idx)

    _set_box_borders(rows_map, 7, 1, 6 + total_rows, 14)

    return {
        "sheetName": "Faculty Performance History",
        "orientation": "landscape",
        "numCols": num_cols,
        "colWidths": col_widths,
        "printTitleRows": "5:6",
        "pageBreaks": page_breaks,
        "rows": sorted(rows_map.values(), key=lambda r: r["rowIndex"]),
        "merges": merges,
    }


def build_template_2_spec(data: dict) -> dict:
    num_cols = 14
    col_widths = [6, 15, 25, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 4.5, 6.5, 11, 8.5]
    rows_map: dict = {}
    merges: list = []

    r1 = _get_row(rows_map, 1, 22)
    r1["cells"][1] = {"value": COLLEGE_TITLE_STANDARD, "bold": True, "fontSize": 12, "align": "center", "valign": "middle"}
    merges.append({"startRow": 1, "startCol": 1, "endRow": 1, "endCol": 14})

    r2 = _get_row(rows_map, 2, 19)
    r2["cells"][1] = {"value": "RESULT ANALYSIS - Supplementary status", "bold": True, "fontSize": 10.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": 2, "startCol": 1, "endRow": 2, "endCol": 14})

    branch_val = (data.get("branch", data.get("branchCode", "All Branches")) or "All Branches").strip()
    branch_upper = branch_val.upper()
    branch_full_labels = {
        "AD": "Artificial Intelligence & Data Science (AD)",
        "CE": "Civil Engineering (CE)",
        "CS": "Computer Science & Engineering (CS)",
        "CY": "Cyber Security (CY)",
        "CC": "Cyber Security (CY)",
        "MC": "Mechatronics Engineering (MC)",
        "ME": "Mechanical Engineering (ME)",
    }
    if branch_upper in ("ALL", "ALL BRANCHES"):
        branch_text = "B.Tech All Branches"
    else:
        branch_text = f"B.Tech {branch_full_labels.get(branch_upper, branch_val)}"
    batch_name = data.get("batch", data.get("batchName", ""))

    r3 = _get_row(rows_map, 3, 18)
    r3["cells"][1] = {"value": f"Program: {branch_text}", "bold": True, "fontSize": 9.5, "align": "left", "valign": "middle"}
    r3["cells"][10] = {"value": f"Batch: {batch_name}", "bold": True, "fontSize": 9.5, "align": "right", "valign": "middle"}
    merges.extend([
        {"startRow": 3, "startCol": 1, "endRow": 3, "endCol": 9},
        {"startRow": 3, "startCol": 10, "endRow": 3, "endCol": 14},
    ])

    r4 = _get_row(rows_map, 4, 17)
    r4["cells"][1] = {"value": f"(Updated as on {_today_ddmmyyyy(data.get('updated_on', data.get('updatedOn')))})", "bold": False, "fontSize": 9.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": 4, "startCol": 1, "endRow": 4, "endCol": 14})

    _get_row(rows_map, 5, 6)

    r6 = _get_row(rows_map, 6, 20)
    r7 = _get_row(rows_map, 7, 20)
    r6["cells"][1] = {"value": "SL.\nNO", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][2] = {"value": "Register Number", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][3] = {"value": "Name of the student", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][4] = {"value": "Number of supplementary papers", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    for i in range(1, 9):
        r7["cells"][3 + i] = {"value": f"S{i}", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    r7["cells"][12] = {"value": "Total", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    r6["cells"][13] = {"value": "Total No.\nof courses", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][14] = {"value": "C.G.P.A.", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}

    merges.extend([
        {"startRow": 6, "startCol": 1, "endRow": 7, "endCol": 1},
        {"startRow": 6, "startCol": 2, "endRow": 7, "endCol": 2},
        {"startRow": 6, "startCol": 3, "endRow": 7, "endCol": 3},
        {"startRow": 6, "startCol": 4, "endRow": 6, "endCol": 12},
        {"startRow": 6, "startCol": 13, "endRow": 7, "endCol": 13},
        {"startRow": 6, "startCol": 14, "endRow": 7, "endCol": 14},
    ])
    _set_box_borders(rows_map, 6, 1, 7, 14)

    source_rows = data.get("rows", []) or []
    total_rows = max(30, math.ceil(len(source_rows) / 30) * 30 if source_rows else 30)
    page_breaks: list = []

    for i in range(total_rows):
        row_idx = 8 + i
        row = _get_row(rows_map, row_idx, 17)
        row["cells"][1] = {"value": i + 1, "fontSize": 8.5, "align": "center", "valign": "middle"}
        if i < len(source_rows):
            s = source_rows[i]
            row["cells"][2] = {"value": s.get("reg_no", s.get("registerNumber", "")), "fontSize": 8.5, "align": "center", "valign": "middle"}
            row["cells"][3] = {"value": s.get("name", ""), "fontSize": 8.5, "align": "left", "valign": "middle", "wrapText": True}
            for k in range(1, 9):
                row["cells"][3 + k] = {"value": s.get(f"s{k}", 0), "fontSize": 8.5, "align": "center", "valign": "middle"}
            row["cells"][12] = {"value": s.get("total_supply", s.get("totalSupply", 0)), "fontSize": 8.5, "align": "center", "valign": "middle"}
            row["cells"][13] = {"value": s.get("total_courses", s.get("totalCourses", 0)), "fontSize": 8.5, "align": "center", "valign": "middle"}
            cgpa_raw = s.get("cgpa", 0)
            try:
                cgpa_num = float(cgpa_raw) if cgpa_raw is not None else 0.0
            except (TypeError, ValueError):
                cgpa_num = 0.0
            row["cells"][14] = {"value": f"{cgpa_num:.2f}" if cgpa_num > 0 else "-", "fontSize": 8.5, "align": "center", "valign": "middle"}

        if (i + 1) % 30 == 0 and (i + 1) < total_rows:
            page_breaks.append(row_idx)

    _set_box_borders(rows_map, 8, 1, 7 + total_rows, 14)

    cur_row = 8 + total_rows
    _get_row(rows_map, cur_row, 10)
    cur_row += 1

    st_head = _get_row(rows_map, cur_row, 22)
    st_head["cells"][1] = {"value": "Status", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    st_head["cells"][3] = {"value": "0 (NIL / ALL PASS)", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    for i in range(1, 9):
        st_head["cells"][3 + i] = {"value": i, "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    st_head["cells"][12] = {"value": "Total", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": cur_row, "startCol": 1, "endRow": cur_row, "endCol": 2})

    dist = data.get("distribution", {}) or {}
    st_val = _get_row(rows_map, cur_row + 1, 22)
    st_val["cells"][1] = {"value": "Number of students with supply papers", "bold": True, "fontSize": 8.5, "align": "left", "valign": "middle", "wrapText": True}
    st_val["cells"][3] = {"value": dist.get("0", 0), "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    for i in range(1, 9):
        st_val["cells"][3 + i] = {"value": dist.get(str(i), 0), "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    st_val["cells"][12] = {"value": dist.get("total", len(source_rows)), "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": cur_row + 1, "startCol": 1, "endRow": cur_row + 1, "endCol": 2})
    _set_box_borders(rows_map, cur_row, 1, cur_row + 1, 12)

    cur_row += 2
    _get_row(rows_map, cur_row, 10)
    cur_row += 1

    ap_title = _get_row(rows_map, cur_row, 17)
    ap_title["cells"][1] = {"value": "Action Plans:", "bold": True, "fontSize": 9, "align": "left", "valign": "middle"}
    merges.append({"startRow": cur_row, "startCol": 1, "endRow": cur_row, "endCol": 14})

    action_lines = [
        "1. Ensure that 5 all pass students do not get any supplementary till S8",
        "2. Support the students to clear the supplementary papers in the next chance.",
        "3. Class Tutors shall prepare the Plan for achieving graduation % not less than 75%",
    ]
    for idx, line in enumerate(action_lines):
        r = _get_row(rows_map, cur_row + 1 + idx, 16)
        r["cells"][1] = {"value": line, "fontSize": 9, "align": "left", "valign": "middle", "wrapText": True}
        merges.append({"startRow": cur_row + 1 + idx, "startCol": 1, "endRow": cur_row + 1 + idx, "endCol": 14})

    cur_row += 4
    _get_row(rows_map, cur_row, 18)
    _get_row(rows_map, cur_row + 1, 18)
    cur_row += 2

    sig_sign = _get_row(rows_map, cur_row, 17)
    sig_sign["cells"][1] = {"value": "Sign", "bold": True, "fontSize": 9.5, "align": "left", "valign": "middle"}
    merges.append({"startRow": cur_row, "startCol": 1, "endRow": cur_row, "endCol": 4})

    sig_name = _get_row(rows_map, cur_row + 1, 17)
    sig_name["cells"][1] = {"value": "Name", "bold": True, "fontSize": 9.5, "align": "left", "valign": "middle"}
    sig_name["cells"][6] = {"value": "KTU Coordinator", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    sig_name["cells"][11] = {"value": "Principal", "bold": True, "fontSize": 9.5, "align": "right", "valign": "middle"}
    merges.extend([
        {"startRow": cur_row + 1, "startCol": 1, "endRow": cur_row + 1, "endCol": 4},
        {"startRow": cur_row + 1, "startCol": 6, "endRow": cur_row + 1, "endCol": 9},
        {"startRow": cur_row + 1, "startCol": 11, "endRow": cur_row + 1, "endCol": 14},
    ])

    return {
        "sheetName": "Supplementary Status",
        "orientation": "portrait",
        "numCols": num_cols,
        "colWidths": col_widths,
        "printTitleRows": "6:7",
        "pageBreaks": page_breaks,
        "rows": sorted(rows_map.values(), key=lambda r: r["rowIndex"]),
        "merges": merges,
    }


def build_template_3_spec(data: dict) -> dict:
    num_cols = 8
    col_widths = [6.5, 9, 30, 12, 10, 20, 18, 12]
    rows_map: dict = {}
    merges: list = []

    r1 = _get_row(rows_map, 1, 22)
    r1["cells"][1] = {"value": COLLEGE_TITLE_T3, "bold": True, "fontSize": 13, "align": "center", "valign": "middle"}
    merges.append({"startRow": 1, "startCol": 1, "endRow": 1, "endCol": 8})

    r2 = _get_row(rows_map, 2, 20)
    r2["cells"][1] = {"value": "Result Analysis - Program & Semester wise", "bold": True, "fontSize": 11.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": 2, "startCol": 1, "endRow": 2, "endCol": 8})

    ay = data.get("academic_year", data.get("academicYear", "2025-26"))
    r3 = _get_row(rows_map, 3, 19)
    r3["cells"][1] = {"value": f"AY  {_format_short_batch(ay)}", "bold": True, "fontSize": 11, "align": "center", "valign": "middle"}
    merges.append({"startRow": 3, "startCol": 1, "endRow": 3, "endCol": 8})

    _get_row(rows_map, 4, 8)

    r5 = _get_row(rows_map, 5, 22)
    r6 = _get_row(rows_map, 6, 36)
    r5["cells"][1] = {"value": "SI\nNo:", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][2] = {"value": "Program", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][4] = {"value": "Batch", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][5] = {"value": "Semester", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][6] = {"value": "Number of students", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][6] = {"value": "Registered for the examination (Regular)", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][7] = {"value": "Successfully passed", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][8] = {"value": "Pass %", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}

    merges.extend([
        {"startRow": 5, "startCol": 1, "endRow": 6, "endCol": 1},
        {"startRow": 5, "startCol": 2, "endRow": 6, "endCol": 3},
        {"startRow": 5, "startCol": 4, "endRow": 6, "endCol": 4},
        {"startRow": 5, "startCol": 5, "endRow": 6, "endCol": 5},
        {"startRow": 5, "startCol": 6, "endRow": 5, "endCol": 7},
        {"startRow": 5, "startCol": 8, "endRow": 6, "endCol": 8},
    ])
    _set_box_borders(rows_map, 5, 1, 6, 8)

    cur_row = 7
    sl_no = 1
    program_blocks = data.get("program_blocks", data.get("programBlocks", [])) or []
    for prog in program_blocks:
        prog_rows = prog.get("rows", []) or []
        if not prog_rows:
            continue
        start_row = cur_row
        raw_prog_name = prog.get("program_name", prog.get("programName", ""))
        clean_prog_name = re.sub(r"^B\.?\s*Tech\s+", "", raw_prog_name, flags=re.IGNORECASE).strip()

        for idx, b in enumerate(prog_rows):
            row = _get_row(rows_map, cur_row, 17)
            row["cells"][1] = {"value": b.get("sl_no", b.get("slNo", sl_no)), "fontSize": 9, "align": "center", "valign": "middle"}
            if idx == 0:
                row["cells"][2] = {"value": "B Tech", "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
                row["cells"][3] = {"value": clean_prog_name, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
            reg = b.get("registered", 0)
            passed = b.get("passed", 0)
            p_pct = b.get("pass_percent", b.get("passPercent"))
            row["cells"][4] = {"value": _format_short_batch(b.get("batch", "")), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][5] = {"value": b.get("semester", ""), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][6] = {"value": reg, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][7] = {"value": passed, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][8] = {"value": _format_percent_ratio(passed, reg, p_pct), "fontSize": 9, "align": "center", "valign": "middle"}
            sl_no += 1
            cur_row += 1

        end_row = cur_row - 1
        if end_row > start_row:
            merges.extend([
                {"startRow": start_row, "startCol": 2, "endRow": end_row, "endCol": 2},
                {"startRow": start_row, "startCol": 3, "endRow": end_row, "endCol": 3},
            ])

    while sl_no <= 48:
        row = _get_row(rows_map, cur_row, 17)
        row["cells"][1] = {"value": sl_no, "fontSize": 9, "align": "center", "valign": "middle"}
        sl_no += 1
        cur_row += 1

    total_reg = data.get("total_college_reg", data.get("totalCollegeReg", 0))
    total_pass = data.get("total_college_pass", data.get("totalCollegePass", 0))
    overall_pct = data.get("college_overall_pass_percent", data.get("collegeOverallPassPercent"))

    avg_row = _get_row(rows_map, cur_row, 20)
    avg_row["cells"][1] = {"value": "", "fontSize": 9.5, "align": "center", "valign": "middle"}
    avg_row["cells"][2] = {"value": "Avg. percentage", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    avg_row["cells"][6] = {"value": total_reg, "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    avg_row["cells"][7] = {"value": total_pass, "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    avg_row["cells"][8] = {"value": _format_percent_ratio(total_pass, total_reg, overall_pct), "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": cur_row, "startCol": 2, "endRow": cur_row, "endCol": 5})

    _set_box_borders(rows_map, 7, 1, cur_row, 8)

    cur_row += 1
    _get_row(rows_map, cur_row, 14)
    _get_row(rows_map, cur_row + 1, 14)
    cur_row += 2

    for idx, line in enumerate(["Prof. M D Sreekumar", "Principal", "Nirmala College of Engineering"]):
        r = _get_row(rows_map, cur_row + idx, 16)
        r["cells"][1] = {"value": line, "bold": True, "fontSize": 9.5, "align": "left", "valign": "middle"}
        merges.append({"startRow": cur_row + idx, "startCol": 1, "endRow": cur_row + idx, "endCol": 4})

    return {
        "sheetName": "Program & Semester Wise",
        "orientation": "landscape",
        "numCols": num_cols,
        "colWidths": col_widths,
        "printTitleRows": "5:6",
        "pageBreaks": [],
        "rows": sorted(rows_map.values(), key=lambda r: r["rowIndex"]),
        "merges": merges,
    }


def build_template_4_spec(data: dict) -> dict:
    num_cols = 7
    col_widths = [7, 13, 38, 8, 18, 22, 15]
    rows_map: dict = {}
    merges: list = []

    r1 = _get_row(rows_map, 1, 22)
    r1["cells"][1] = {"value": COLLEGE_TITLE_STANDARD, "bold": True, "fontSize": 13, "align": "center", "valign": "middle"}
    merges.append({"startRow": 1, "startCol": 1, "endRow": 1, "endCol": 7})

    r2 = _get_row(rows_map, 2, 20)
    r2["cells"][1] = {"value": "RESULT ANALYSIS - Graduation Statics", "bold": True, "fontSize": 11, "align": "center", "valign": "middle"}
    merges.append({"startRow": 2, "startCol": 1, "endRow": 2, "endCol": 7})

    r3 = _get_row(rows_map, 3, 18)
    r3["cells"][1] = {"value": f"(Updated as on {_today_ddmmyyyy(data.get('updated_on', data.get('updatedOn')))})", "bold": False, "fontSize": 10, "align": "center", "valign": "middle"}
    merges.append({"startRow": 3, "startCol": 1, "endRow": 3, "endCol": 7})

    _get_row(rows_map, 4, 8)

    r5 = _get_row(rows_map, 5, 22)
    r6 = _get_row(rows_map, 6, 28)
    r5["cells"][1] = {"value": "SL. NO", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][2] = {"value": "Batch", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][3] = {"value": "Program", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][5] = {"value": "Number of students", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][5] = {"value": "Registered for S8", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][6] = {"value": "Graduated\n(Zero supply)", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][7] = {"value": "Graduation\n%", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle", "wrapText": True}

    merges.extend([
        {"startRow": 5, "startCol": 1, "endRow": 6, "endCol": 1},
        {"startRow": 5, "startCol": 2, "endRow": 6, "endCol": 2},
        {"startRow": 5, "startCol": 3, "endRow": 6, "endCol": 4},
        {"startRow": 5, "startCol": 5, "endRow": 5, "endCol": 6},
        {"startRow": 5, "startCol": 7, "endRow": 6, "endCol": 7},
    ])
    _set_box_borders(rows_map, 5, 1, 6, 7)

    cur_row = 7
    sl_no = 1
    batches = data.get("batches", data.get("rows", [])) or []
    for b_group in batches:
        b_name = _format_long_batch(b_group.get("batch", ""))
        for st in b_group.get("branch_stats", b_group.get("branchStats", [])) or []:
            prog_label = st.get("program", "")
            prog_code = st.get("program_code", st.get("programCode", ""))
            if not prog_code:
                m = re.match(r"^(.*?)\s*\(([^)]+)\)\s*$", prog_label)
                if m:
                    prog_label = m.group(1).strip()
                    prog_code = m.group(2).strip()
            if str(prog_code).strip().upper() in {"EEE", "ECE"}:
                continue
            reg_s8 = st.get("registered_s8", st.get("registeredS8", 0))
            grad_zero = st.get("graduated_zero_supply", st.get("graduatedZeroSupply", 0))
            g_pct = st.get("graduation_percent", st.get("graduationPercent"))

            row = _get_row(rows_map, cur_row, 18)
            row["cells"][1] = {"value": sl_no, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][2] = {"value": _format_long_batch(st.get("batch", b_name)), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][3] = {"value": prog_label, "fontSize": 9, "align": "left", "valign": "middle", "wrapText": True}
            row["cells"][4] = {"value": prog_code, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][5] = {"value": reg_s8, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][6] = {"value": grad_zero, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][7] = {"value": _format_percent_ratio(grad_zero, reg_s8, g_pct), "fontSize": 9, "align": "center", "valign": "middle"}
            sl_no += 1
            cur_row += 1

        bt = b_group.get("batch_total", b_group.get("batchTotal", {})) or {}
        bt_reg = bt.get("registered_s8", bt.get("registeredS8", 0))
        bt_grad = bt.get("graduated_zero_supply", bt.get("graduatedZeroSupply", 0))
        bt_pct = bt.get("graduation_percent", bt.get("graduationPercent"))

        sub_row = _get_row(rows_map, cur_row, 19)
        sub_row["cells"][1] = {"value": "", "fontSize": 9, "align": "center", "valign": "middle"}
        sub_row["cells"][2] = {"value": b_name, "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
        sub_row["cells"][3] = {"value": "Total", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
        sub_row["cells"][5] = {"value": bt_reg, "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
        sub_row["cells"][6] = {"value": bt_grad, "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
        sub_row["cells"][7] = {"value": _format_percent_ratio(bt_grad, bt_reg, bt_pct), "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
        merges.append({"startRow": cur_row, "startCol": 3, "endRow": cur_row, "endCol": 4})
        cur_row += 1

    while (cur_row - 7) < 29:
        row = _get_row(rows_map, cur_row, 18)
        row["cells"][1] = {"value": sl_no, "fontSize": 9, "align": "center", "valign": "middle"}
        sl_no += 1
        cur_row += 1

    _set_box_borders(rows_map, 7, 1, cur_row - 1, 7)

    _get_row(rows_map, cur_row, 14)
    _get_row(rows_map, cur_row + 1, 14)
    cur_row += 2

    sig1 = _get_row(rows_map, cur_row, 17)
    sig1["cells"][1] = {"value": "Sign", "bold": True, "fontSize": 9.5, "align": "left", "valign": "middle"}
    merges.append({"startRow": cur_row, "startCol": 1, "endRow": cur_row, "endCol": 2})

    sig2 = _get_row(rows_map, cur_row + 1, 17)
    sig2["cells"][1] = {"value": "Name", "bold": True, "fontSize": 9.5, "align": "left", "valign": "middle"}
    sig2["cells"][3] = {"value": "Academic Coordinator", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    sig2["cells"][6] = {"value": "Principal", "bold": True, "fontSize": 9.5, "align": "right", "valign": "middle"}
    merges.extend([
        {"startRow": cur_row + 1, "startCol": 1, "endRow": cur_row + 1, "endCol": 2},
        {"startRow": cur_row + 1, "startCol": 3, "endRow": cur_row + 1, "endCol": 5},
        {"startRow": cur_row + 1, "startCol": 6, "endRow": cur_row + 1, "endCol": 7},
    ])

    return {
        "sheetName": "Graduation Statistics",
        "orientation": "landscape",
        "numCols": num_cols,
        "colWidths": col_widths,
        "printTitleRows": "5:6",
        "pageBreaks": [],
        "rows": sorted(rows_map.values(), key=lambda r: r["rowIndex"]),
        "merges": merges,
    }


def build_template_5_spec(data: dict) -> dict:
    num_cols = 13
    col_widths = [6, 12, 30, 22, 9.5, 9.5, 8, 8, 8, 9, 11.5, 11.5, 12]
    rows_map: dict = {}
    merges: list = []

    r1 = _get_row(rows_map, 1, 22)
    r1["cells"][1] = {"value": COLLEGE_TITLE_STANDARD, "bold": True, "fontSize": 12.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": 1, "startCol": 1, "endRow": 1, "endCol": 13})

    r2 = _get_row(rows_map, 2, 19)
    r2["cells"][1] = {"value": "RESULT ANALYSIS - Course wise Faculty wise Performance", "bold": True, "fontSize": 10.5, "align": "center", "valign": "middle"}
    merges.append({"startRow": 2, "startCol": 1, "endRow": 2, "endCol": 13})

    sem_val = data.get("semester", "")
    prog_val = data.get("program", "")
    ay_val = data.get("ay", data.get("academic_year", ""))
    batch_val = data.get("batch", data.get("batch_name", ""))

    r3 = _get_row(rows_map, 3, 18)
    r3["cells"][1] = {"value": f"Semester: {sem_val}", "bold": True, "fontSize": 9.5, "align": "left", "valign": "middle"}
    r3["cells"][3] = {"value": f"Program: {prog_val}", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    r3["cells"][6] = {"value": f"AY: {ay_val}", "bold": True, "fontSize": 9.5, "align": "center", "valign": "middle"}
    r3["cells"][10] = {"value": f"Batch: {batch_val}", "bold": True, "fontSize": 9.5, "align": "right", "valign": "middle"}
    merges.extend([
        {"startRow": 3, "startCol": 1, "endRow": 3, "endCol": 2},
        {"startRow": 3, "startCol": 3, "endRow": 3, "endCol": 5},
        {"startRow": 3, "startCol": 6, "endRow": 3, "endCol": 9},
        {"startRow": 3, "startCol": 10, "endRow": 3, "endCol": 13},
    ])

    _get_row(rows_map, 4, 6)

    r5 = _get_row(rows_map, 5, 20)
    r6 = _get_row(rows_map, 6, 26)
    r5["cells"][1] = {"value": "Sl\nNo.", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][2] = {"value": "Course\nCode", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][3] = {"value": "Course Title", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][4] = {"value": "Faculty assigned", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][5] = {"value": "Number of students", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][5] = {"value": "Registered", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][6] = {"value": "Appeared", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][7] = {"value": "Absent", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][8] = {"value": "Pass", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][9] = {"value": "Fail", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][10] = {"value": "With\nheld", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][11] = {"value": "Pass %", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][11] = {"value": "w.r.t.\nRegistered", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r6["cells"][12] = {"value": "w.r.t.\nAppeared", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    r5["cells"][13] = {"value": "Remarks", "bold": True, "fontSize": 9, "align": "center", "valign": "middle", "wrapText": True}

    merges.extend([
        {"startRow": 5, "startCol": 1, "endRow": 6, "endCol": 1},
        {"startRow": 5, "startCol": 2, "endRow": 6, "endCol": 2},
        {"startRow": 5, "startCol": 3, "endRow": 6, "endCol": 3},
        {"startRow": 5, "startCol": 4, "endRow": 6, "endCol": 4},
        {"startRow": 5, "startCol": 5, "endRow": 5, "endCol": 10},
        {"startRow": 5, "startCol": 11, "endRow": 5, "endCol": 12},
        {"startRow": 5, "startCol": 13, "endRow": 6, "endCol": 13},
    ])
    _set_box_borders(rows_map, 5, 1, 6, 13)

    source_courses = data.get("course_rows", data.get("courseRows", [])) or []
    total_course_rows = max(8, len(source_courses))
    for i in range(total_course_rows):
        row_idx = 7 + i
        row = _get_row(rows_map, row_idx, 19)
        row["cells"][1] = {"value": i + 1, "fontSize": 9, "align": "center", "valign": "middle"}
        if i < len(source_courses):
            item = source_courses[i]
            reg = item.get("registered", 0)
            app = item.get("appeared", 0)
            passed = item.get("pass", 0)
            p_reg = item.get("pass_wrt_registered", item.get("passWrtRegistered"))
            p_app = item.get("pass_wrt_appeared", item.get("passWrtAppeared"))
            row["cells"][2] = {"value": item.get("course_code", item.get("courseCode", "")), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][3] = {"value": item.get("course_title", item.get("courseTitle", "")), "fontSize": 9, "align": "left", "valign": "middle", "wrapText": True}
            row["cells"][4] = {"value": _clean_faculty_list(item.get("faculty_assigned", item.get("facultyAssigned", ""))), "fontSize": 9, "align": "left", "valign": "middle", "wrapText": True}
            row["cells"][5] = {"value": reg, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][6] = {"value": app, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][7] = {"value": item.get("absent", 0), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][8] = {"value": passed, "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][9] = {"value": item.get("fail", 0), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][10] = {"value": item.get("withheld", 0), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][11] = {"value": _format_percent_ratio(passed, reg, p_reg), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][12] = {"value": _format_percent_ratio(passed, app, p_app), "fontSize": 9, "align": "center", "valign": "middle"}
            row["cells"][13] = {"value": item.get("remarks", "") or "", "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}

    _set_box_borders(rows_map, 7, 1, 6 + total_course_rows, 13)

    cur_row = 7 + total_course_rows

    # Block 1: Status Table
    st_head = _get_row(rows_map, cur_row, 22)
    st_head["cells"][1] = {"value": "Status", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    st_head["cells"][3] = {"value": "0 (NIL / ALL PASS)", "bold": True, "fontSize": 8.5, "align": "center", "valign": "middle", "wrapText": True}
    for i in range(1, 9):
        st_head["cells"][4 + i] = {"value": i, "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    st_head["cells"][13] = {"value": "Total", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    merges.extend([
        {"startRow": cur_row, "startCol": 1, "endRow": cur_row, "endCol": 2},
        {"startRow": cur_row, "startCol": 3, "endRow": cur_row, "endCol": 4},
    ])

    b_dist = data.get("backlog_distribution", data.get("backlogDistribution", {})) or {}
    st_val = _get_row(rows_map, cur_row + 1, 22)
    st_val["cells"][1] = {"value": "Number of students with supply papers", "bold": True, "fontSize": 8.5, "align": "left", "valign": "middle", "wrapText": True}
    st_val["cells"][3] = {"value": b_dist.get("0", 0), "fontSize": 9, "align": "center", "valign": "middle"}
    for i in range(1, 9):
        st_val["cells"][4 + i] = {"value": b_dist.get(str(i), 0), "fontSize": 9, "align": "center", "valign": "middle"}
    st_val["cells"][13] = {"value": b_dist.get("total", 0), "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    merges.extend([
        {"startRow": cur_row + 1, "startCol": 1, "endRow": cur_row + 1, "endCol": 2},
        {"startRow": cur_row + 1, "startCol": 3, "endRow": cur_row + 1, "endCol": 4},
    ])
    _set_box_borders(rows_map, cur_row, 1, cur_row + 1, 13)

    cur_row += 2

    # Block 2: Overall Performance Table
    ov_head = _get_row(rows_map, cur_row, 20)
    ov_head["cells"][1] = {"value": "Overall Performance", "bold": True, "fontSize": 9, "align": "left", "valign": "middle"}
    for s in range(1, 9):
        ov_head["cells"][4 + s] = {"value": f"S{s}", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    ov_head["cells"][13] = {"value": "Remarks", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    merges.append({"startRow": cur_row, "startCol": 1, "endRow": cur_row, "endCol": 4})

    sem_match = re.search(r"\d+", str(sem_val))
    sem_num = min(8, max(1, int(sem_match.group(0)))) if sem_match else 1
    active_sem_col = 4 + sem_num

    ov = data.get("overall", {}) or {}
    ov_reg = ov.get("registered", 0)
    ov_app = ov.get("appeared", 0)
    ov_cleared = ov.get("cleared_all", ov.get("clearedAll", 0))
    ov_pct = ov.get("class_all_pass_percent", ov.get("classAllPassPercent"))

    overall_rows = [
        ("Number of students registered for the semester examination", ov_reg, False),
        ("Number of students appeared for all the examinations", ov_app, False),
        ("Number of students cleared all the courses", ov_cleared, False),
        ("Class ALL Pass percentage", _format_percent_ratio(ov_cleared, ov_reg, ov_pct), True),
    ]
    for idx, (label, val, is_bold) in enumerate(overall_rows):
        r_idx = cur_row + 1 + idx
        row = _get_row(rows_map, r_idx, 19)
        row["cells"][1] = {"value": label, "fontSize": 9, "align": "left", "valign": "middle", "wrapText": True}
        row["cells"][active_sem_col] = {"value": val, "bold": is_bold, "fontSize": 9, "align": "center", "valign": "middle"}
        merges.append({"startRow": r_idx, "startCol": 1, "endRow": r_idx, "endCol": 4})

    _set_box_borders(rows_map, cur_row, 1, cur_row + 4, 13)
    cur_row += 5

    # Block 3: Class Toppers + Signature Box
    top_head_row = cur_row
    top_head = _get_row(rows_map, top_head_row, 20)
    top_head["cells"][1] = {"value": "Class Toppers", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    top_head["cells"][3] = {"value": "Name of the Student", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    top_head["cells"][6] = {"value": "SGPA", "bold": True, "fontSize": 9, "align": "center", "valign": "middle"}
    top_head["cells"][9] = {"value": "Sign", "bold": True, "fontSize": 9, "align": "left", "valign": "middle"}
    merges.extend([
        {"startRow": top_head_row, "startCol": 1, "endRow": top_head_row, "endCol": 2},
        {"startRow": top_head_row, "startCol": 3, "endRow": top_head_row, "endCol": 5},
        {"startRow": top_head_row, "startCol": 6, "endRow": top_head_row, "endCol": 8},
        {"startRow": top_head_row, "startCol": 9, "endRow": top_head_row, "endCol": 13},
    ])

    toppers = data.get("toppers", []) or []
    for i in range(3):
        r_idx = top_head_row + 1 + i
        row = _get_row(rows_map, r_idx, 19)
        t = toppers[i] if i < len(toppers) else {}
        row["cells"][1] = {"value": i + 1, "fontSize": 9, "align": "center", "valign": "middle"}
        row["cells"][3] = {"value": t.get("name", ""), "fontSize": 9, "align": "left", "valign": "middle", "wrapText": True}
        sgpa_raw = t.get("sgpa", "")
        sgpa_str = ""
        if sgpa_raw not in (None, ""):
            try:
                sgpa_str = f"{float(sgpa_raw):.2f}"
            except (TypeError, ValueError):
                sgpa_str = ""
        row["cells"][6] = {"value": sgpa_str, "fontSize": 9, "align": "center", "valign": "middle"}

        if i == 0:
            row["cells"][9] = {"value": "Name", "bold": True, "fontSize": 9, "align": "left", "valign": "middle"}
            merges.append({"startRow": r_idx, "startCol": 9, "endRow": r_idx, "endCol": 13})
        elif i == 1:
            row["cells"][9] = {"value": "", "fontSize": 9, "align": "left", "valign": "middle"}
            merges.append({"startRow": r_idx, "startCol": 9, "endRow": r_idx, "endCol": 13})
        elif i == 2:
            row["cells"][9] = {"value": "KTU Coordinator", "bold": True, "fontSize": 9, "align": "center", "valign": "bottom"}
            row["cells"][12] = {"value": "Principal", "bold": True, "fontSize": 9, "align": "center", "valign": "bottom"}
            merges.extend([
                {"startRow": r_idx, "startCol": 9, "endRow": r_idx, "endCol": 11},
                {"startRow": r_idx, "startCol": 12, "endRow": r_idx, "endCol": 13},
            ])

        merges.extend([
            {"startRow": r_idx, "startCol": 1, "endRow": r_idx, "endCol": 2},
            {"startRow": r_idx, "startCol": 3, "endRow": r_idx, "endCol": 5},
            {"startRow": r_idx, "startCol": 6, "endRow": r_idx, "endCol": 8},
        ])

    _set_box_borders(rows_map, top_head_row, 1, top_head_row + 3, 8)

    for r in range(top_head_row, top_head_row + 4):
        row_obj = _get_row(rows_map, r)
        for c in range(9, 14):
            prev = row_obj["cells"].get(c, {"value": ""})
            row_obj["cells"][c] = {
                **prev,
                "border": {
                    "top": r == top_head_row,
                    "bottom": r == top_head_row + 3,
                    "left": c == 9,
                    "right": c == 13,
                },
            }

    return {
        "sheetName": "Course Wise Faculty Wise",
        "orientation": "landscape",
        "numCols": num_cols,
        "colWidths": col_widths,
        "printTitleRows": "5:6",
        "pageBreaks": [],
        "rows": sorted(rows_map.values(), key=lambda r: r["rowIndex"]),
        "merges": merges,
    }


class ExcelReportExporter:
    @staticmethod
    def generate_template_1(data: dict) -> io.BytesIO:
        return render_spec_to_openpyxl(build_template_1_spec(data))

    @staticmethod
    def generate_template_2(data: dict) -> io.BytesIO:
        return render_spec_to_openpyxl(build_template_2_spec(data))

    @staticmethod
    def generate_template_3(data: dict) -> io.BytesIO:
        return render_spec_to_openpyxl(build_template_3_spec(data))

    @staticmethod
    def generate_template_4(data: dict) -> io.BytesIO:
        return render_spec_to_openpyxl(build_template_4_spec(data))

    @staticmethod
    def generate_template_5(data: dict) -> io.BytesIO:
        return render_spec_to_openpyxl(build_template_5_spec(data))

import pdfplumber

def classify_pdf_layout(file_path: str) -> str:
    with pdfplumber.open(file_path) as pdf:
        first_page_text = pdf.pages[0].extract_text() or ""
        
        if "Course Book Details For" in first_page_text:
            return "course_book"
        elif "Semester Grade Card Report" in first_page_text:
            return "semester_grade_card"
        elif "Exam Centre" in first_page_text or "Course Code (Grade)" in first_page_text:
            return "university_result"
        return "university_result"

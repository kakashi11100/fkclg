import importlib.util
import logging
import os
import sys
import types
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
SEMESTER_PARSER_PATH = BACKEND_DIR / "app" / "services" / "parser" / "semester_parser.py"

spec = importlib.util.spec_from_file_location("semester_parser", str(SEMESTER_PARSER_PATH))
semester_parser = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(semester_parser)


class TestPythonSemesterFallback(unittest.TestCase):
    def test_extract_from_body_text(self):
        res = semester_parser.extract_semester_with_fallback(
            text="APJ Abdul Kalam Technological University\nSemester Grade Card Report\nSemester: S4",
            filename="report.pdf",
        )
        self.assertEqual(res["semester"], 4)
        self.assertEqual(res["source"], "body_text")
        self.assertEqual(res["confidence"], "high")
        self.assertIsNone(res["warning"])

    def test_extract_from_filename_fallback(self):
        res = semester_parser.extract_semester_with_fallback(
            text="APJ Abdul Kalam Technological University\nBranch: Computer Science",
            filename="2022_CSE_S6_GradeCard.pdf",
        )
        self.assertEqual(res["semester"], 6)
        self.assertEqual(res["source"], "filename")
        self.assertEqual(res["confidence"], "medium")
        self.assertIsNone(res["warning"])

    def test_extract_from_metadata_fallback(self):
        res = semester_parser.extract_semester_with_fallback(
            text="Result Sheet",
            filename="download.pdf",
            metadata={"Title": "KTU B.Tech Sem 5 Results", "Subject": "ME"},
        )
        self.assertEqual(res["semester"], 5)
        self.assertEqual(res["source"], "metadata")
        self.assertEqual(res["confidence"], "medium")
        self.assertIsNone(res["warning"])

    def test_infer_from_dates_and_batch(self):
        # NIE22 -> 2022 admission, May 2024 exam -> 2023-24 academic year, even sem -> S4
        res = semester_parser.extract_semester_with_fallback(
            text="Result Published: May 2024\nNIE22CS001 CST202(A)",
            filename="result_sheet.pdf",
            metadata={},
        )
        self.assertEqual(res["semester"], 4)
        self.assertEqual(res["source"], "inferred_date")
        self.assertEqual(res["confidence"], "medium")

    def test_unknown_safe_default_and_warning_logged(self):
        with self.assertLogs(semester_parser.logger, level=logging.WARNING) as cm:
            res = semester_parser.extract_semester_with_fallback(
                text="Exam Centre: Nirmala College\nNIE22CS001 CST301(B+)",
                filename="unlabeled_upload.pdf",
                metadata=None,
                default_value="Unknown",
            )
        self.assertEqual(res["semester"], "Unknown")
        self.assertIsNone(res["semester_number"])
        self.assertEqual(res["source"], "fallback")
        self.assertEqual(res["confidence"], "none")
        self.assertIn('Assigned safe default "Unknown"', res["warning"])
        self.assertTrue(any('Assigned safe default "Unknown"' in msg for msg in cm.output))


class TestPythonParserStubbedPdf(unittest.TestCase):
    def test_result_sheet_parser_unknown_semester_no_crash(self):
        # Stub pdfplumber/openpyxl so ResultSheetParser executes cleanly without optional wheels
        class _FakePage:
            def __init__(self, text):
                self._text = text

            def extract_text(self):
                return self._text

        class _FakePDF:
            def __init__(self, text, meta):
                self.pages = [_FakePage(text)]
                self.metadata = meta

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        saved_modules = {
            k: sys.modules.get(k)
            for k in ("pdfplumber", "openpyxl", "pandas", "xlrd")
        }
        try:
            fake_pdfplumber = types.ModuleType("pdfplumber")
            sample_text = (
                "Exam Centre: Nirmala College\n"
                "Course Code (Grade)\n"
                "NIE22CS001 CST301(B+), CST303(A)"
            )
            fake_pdfplumber.open = lambda _path: _FakePDF(sample_text, {})
            sys.modules["pdfplumber"] = fake_pdfplumber
            sys.modules.setdefault("openpyxl", types.ModuleType("openpyxl"))
            sys.modules.setdefault("pandas", types.ModuleType("pandas"))
            sys.modules.setdefault("xlrd", types.ModuleType("xlrd"))

            parser_path = BACKEND_DIR / "app" / "services" / "parser" / "result_sheet_parser.py"
            if str(BACKEND_DIR) not in sys.path:
                sys.path.insert(0, str(BACKEND_DIR))

            spec_r = importlib.util.spec_from_file_location("result_sheet_parser_test", str(parser_path))
            mod = importlib.util.module_from_spec(spec_r)
            assert spec_r and spec_r.loader
            spec_r.loader.exec_module(mod)

            parsed = mod.UniversityResultSheetParser.parse("/tmp/unlabeled_exam.pdf")
            self.assertEqual(parsed["metadata"]["semester"], "Unknown")
            self.assertEqual(parsed["metadata"]["semester_source"], "fallback")
            self.assertEqual(len(parsed["records"]), 1)
            self.assertEqual(parsed["records"][0]["semester"], "Unknown")
            self.assertEqual(len(parsed["records"][0]["grades"]), 2)
            self.assertEqual(parsed["records"][0]["grades"][0]["grade"], "B+")
            self.assertTrue(len(parsed["warnings"]) >= 1)
        finally:
            for k, orig in saved_modules.items():
                if orig is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = orig


if __name__ == "__main__":
    unittest.main()

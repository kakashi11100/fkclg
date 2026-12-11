from typing import Dict, Any

KTU_SCHEMES: Dict[str, Dict[str, Any]] = {
    "2019": {
        "grades": {
            "S": {"points": 10.0, "is_pass": True},
            "O": {"points": 10.0, "is_pass": True},
            "A+": {"points": 9.0, "is_pass": True},
            "A": {"points": 8.5, "is_pass": True},
            "B+": {"points": 8.0, "is_pass": True},
            "B": {"points": 7.0, "is_pass": True},
            "C+": {"points": 6.5, "is_pass": True},
            "C": {"points": 6.0, "is_pass": True},
            "D": {"points": 5.5, "is_pass": True},
            "P": {"points": 5.0, "is_pass": True},
            "F": {"points": 0.0, "is_pass": False},
            "FE": {"points": 0.0, "is_pass": False},
            "Absent": {"points": 0.0, "is_pass": False},
            "TBP*": {"points": 0.0, "is_pass": False, "is_withheld": True},
        },
        "pass_grade_threshold": "P",
        "total_credits": 160.0,
    },
    "2015": {
        "grades": {
            "O": {"points": 10.0, "is_pass": True},
            "A+": {"points": 9.0, "is_pass": True},
            "A": {"points": 8.5, "is_pass": True},
            "B+": {"points": 8.0, "is_pass": True},
            "B": {"points": 7.0, "is_pass": True},
            "C": {"points": 6.0, "is_pass": True},
            "P": {"points": 5.0, "is_pass": True},
            "F": {"points": 0.0, "is_pass": False},
            "Absent": {"points": 0.0, "is_pass": False},
            "TBP*": {"points": 0.0, "is_pass": False, "is_withheld": True},
        },
        "pass_grade_threshold": "P",
        "total_credits": 180.0,
    },
    "2024": {
        "grades": {
            "O": {"points": 10.0, "is_pass": True},
            "A+": {"points": 9.0, "is_pass": True},
            "A": {"points": 8.5, "is_pass": True},
            "B+": {"points": 8.0, "is_pass": True},
            "B": {"points": 7.0, "is_pass": True},
            "C": {"points": 6.0, "is_pass": True},
            "P": {"points": 5.0, "is_pass": True},
            "F": {"points": 0.0, "is_pass": False},
            "FE": {"points": 0.0, "is_pass": False},
            "Absent": {"points": 0.0, "is_pass": False},
            "TBP*": {"points": 0.0, "is_pass": False, "is_withheld": True},
        },
        "pass_grade_threshold": "P",
        "total_credits": 160.0,
    }
}

class GradingEngine:
    @staticmethod
    def get_grade_info(grade: str, scheme: str = "2019") -> Dict[str, Any]:
        scheme_data = KTU_SCHEMES.get(scheme, KTU_SCHEMES["2019"])
        clean_grade = grade.strip()
        if clean_grade in scheme_data["grades"]:
            return scheme_data["grades"][clean_grade]
        # Fallback for 'AB'
        if clean_grade in ("AB", "ab"):
            return scheme_data["grades"]["Absent"]
        return {"points": 0.0, "is_pass": False}

    @staticmethod
    def calculate_sgpa(subject_points_and_credits: list[tuple[float, float]]) -> float:
        total_credit_points = sum(points * credits for points, credits in subject_points_and_credits)
        total_credits = sum(credits for _, credits in subject_points_and_credits)
        if total_credits == 0:
            return 0.0
        return round(total_credit_points / total_credits, 2)

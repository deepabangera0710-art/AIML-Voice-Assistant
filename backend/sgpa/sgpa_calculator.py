"""VTU 2022 Scheme SGPA calculation engine."""

from backend.sgpa.grading_system import convert_marks_to_grade
from backend.sgpa.subject_database import SubjectSpec, get_semester_catalog


def calculate_sgpa(
    semester: int,
    marks_by_code: dict[str, float],
    selected_optional: SubjectSpec | None = None,
    cie_see_by_code: dict[str, tuple[float, float]] | None = None,
) -> dict:
    """Compute VTU 2022 SGPA = sum(Ci * Gi) / sum(Ci), excluding zero-credit subjects."""
    catalog = get_semester_catalog(semester)
    if not catalog or not catalog.compulsory_subjects:
        raise ValueError(f"Semester {semester} subject master is not configured yet.")

    rows = []
    total_credits = 0
    total_weighted_points = 0

    for subj in catalog.compulsory_subjects:
        if subj.course_code not in marks_by_code:
            raise ValueError(f"Missing marks for {subj.course_code} ({subj.subject_name}).")

        cie_val = see_val = None
        if cie_see_by_code and subj.course_code in cie_see_by_code:
            cie_val, see_val = cie_see_by_code[subj.course_code]

        grade_res = convert_marks_to_grade(
            marks_by_code[subj.course_code],
            max_marks=subj.max_marks,
            cie=cie_val,
            see=see_val,
            max_cie=subj.max_cie,
            max_see=subj.max_see,
        )

        # Exclude zero-credit subjects from SGPA denominator
        weighted = subj.credits * grade_res.grade_points
        if subj.credits > 0:
            total_credits += subj.credits
            total_weighted_points += weighted

        rows.append({
            "course_code": subj.course_code,
            "subject_name": subj.subject_name,
            "credits": subj.credits,
            "marks": grade_res.marks,
            "cie": grade_res.cie,
            "see": grade_res.see,
            "grade": grade_res.grade,
            "grade_points": grade_res.grade_points,
            "weighted_points": weighted,
            "passed": grade_res.passed,
        })

    if total_credits <= 0:
        raise ValueError("Total applicable credits must be greater than zero.")

    sgpa = round(total_weighted_points / total_credits, 2)

    return {
        "semester": semester,
        "scheme": catalog.scheme,
        "optional_subject": (
            {
                "course_code": selected_optional.course_code,
                "subject_name": selected_optional.subject_name,
                "credits": selected_optional.credits,
            }
            if selected_optional
            else None
        ),
        "subjects": rows,
        "total_credits": total_credits,
        "total_weighted_points": total_weighted_points,
        "sgpa": sgpa,
    }

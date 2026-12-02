"""VTU 2022 Scheme marks validation and grade-point conversion."""

from dataclasses import dataclass


@dataclass(frozen=True)
class GradeResult:
    marks: float
    grade: str
    grade_points: int
    passed: bool
    cie: float | None = None
    see: float | None = None


# VTU 2022 Scheme: (min_inclusive_marks, letter_grade, grade_point)
_VTU_2022_BANDS: tuple[tuple[int, str, int], ...] = (
    (90, "O", 10),
    (80, "A+", 9),
    (70, "A", 8),
    (60, "B+", 7),
    (55, "B", 6),
    (50, "C", 5),
    (40, "P", 4),
    (0, "F", 0),
)


def convert_marks_to_grade(
    marks: float,
    *,
    max_marks: int = 100,
    cie: float | None = None,
    see: float | None = None,
    max_cie: int = 50,
    max_see: int = 50,
) -> GradeResult:
    """Convert total marks (or CIE + SEE) into VTU 2022 letter grade and grade points.

    Raises ValueError when marks are negative or exceed the applicable maximum.
    """
    if cie is not None and see is not None:
        if cie < 0 or cie > max_cie:
            raise ValueError(f"CIE marks must be between 0 and {max_cie}.")
        if see < 0 or see > max_see:
            raise ValueError(f"SEE marks must be between 0 and {max_see}.")
        total = round(cie + see, 2)
        if total > max_marks:
            raise ValueError(f"Total marks ({total}) cannot exceed {max_marks}.")
        # VTU 2022 passing minimums: 40% in CIE, 35% in SEE, and 40% overall
        min_cie = 0.40 * max_cie
        min_see = 0.35 * max_see
        if cie < min_cie or see < min_see or total < 0.40 * max_marks:
            return GradeResult(marks=total, grade="F", grade_points=0, passed=False, cie=cie, see=see)
        effective_pct = (total / max_marks) * 100.0
        for threshold, letter, gp in _VTU_2022_BANDS:
            if effective_pct >= threshold:
                return GradeResult(marks=total, grade=letter, grade_points=gp, passed=gp > 0, cie=cie, see=see)
        return GradeResult(marks=total, grade="F", grade_points=0, passed=False, cie=cie, see=see)

    if marks < 0 or marks > max_marks:
        raise ValueError(f"Marks must be between 0 and {max_marks}.")

    effective_pct = (marks / max_marks) * 100.0
    for threshold, letter, gp in _VTU_2022_BANDS:
        if effective_pct >= threshold:
            return GradeResult(marks=round(marks, 2), grade=letter, grade_points=gp, passed=gp > 0)
    return GradeResult(marks=round(marks, 2), grade="F", grade_points=0, passed=False)

"""Configurable VTU 2022 Scheme subject master database."""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class SubjectSpec:
    course_code: str
    subject_name: str
    credits: int
    course_type: str = "compulsory"  # "compulsory" | "optional"
    max_marks: int = 100
    max_cie: int = 50
    max_see: int = 50
    aliases: tuple[str, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class SemesterCatalog:
    semester: int
    scheme: str
    compulsory_subjects: tuple[SubjectSpec, ...] = field(default_factory=tuple)
    optional_subjects: tuple[SubjectSpec, ...] = field(default_factory=tuple)


# Configurable semester-wise catalog (Semesters 1-8 supported; Semester 5 populated).
SEMESTER_CATALOGS: dict[int, SemesterCatalog] = {
    1: SemesterCatalog(semester=1, scheme="VTU 2022"),
    2: SemesterCatalog(semester=2, scheme="VTU 2022"),
    3: SemesterCatalog(semester=3, scheme="VTU 2022"),
    4: SemesterCatalog(semester=4, scheme="VTU 2022"),
    5: SemesterCatalog(
        semester=5,
        scheme="VTU 2022",
        compulsory_subjects=(
            SubjectSpec(
                course_code="BCS501",
                subject_name="Software Engineering and Project Management (SEPM)",
                credits=3,
                course_type="compulsory",
                aliases=("sepm", "software engineering", "software engineering and project management"),
            ),
            SubjectSpec(
                course_code="BCS502",
                subject_name="Computer Networks (CN)",
                credits=4,
                course_type="compulsory",
                aliases=("cn", "computer networks"),
            ),
            SubjectSpec(
                course_code="BCS503",
                subject_name="Theory of Computation (TOC)",
                credits=4,
                course_type="compulsory",
                aliases=("toc", "theory of computation"),
            ),
            SubjectSpec(
                course_code="BAIL304",
                subject_name="Data Visualisation Lab (DVL)",
                credits=1,
                course_type="compulsory",
                aliases=("dvl", "data visualisation lab", "data visualization lab"),
            ),
            SubjectSpec(
                course_code="BAI515E",
                subject_name="Exploratory Data Analysis (EDA)",
                credits=3,
                course_type="compulsory",
                aliases=("eda", "exploratory data analysis"),
            ),
            SubjectSpec(
                course_code="BAI586",
                subject_name="Mini Project (MP)",
                credits=2,
                course_type="compulsory",
                aliases=("mp", "mini project"),
            ),
            SubjectSpec(
                course_code="BRMK557",
                subject_name="Research Methodology and IPR (RM)",
                credits=3,
                course_type="compulsory",
                aliases=("rm", "ipr", "research methodology", "research methodology and ipr"),
            ),
            SubjectSpec(
                course_code="BCS508",
                subject_name="Environmental Studies and E-Waste Management (EVS)",
                credits=2,
                course_type="compulsory",
                aliases=("evs", "environmental studies", "e-waste management"),
            ),
        ),
        optional_subjects=(
            SubjectSpec(
                course_code="BNSK559",
                subject_name="National Service Scheme (NSS)",
                credits=0,
                course_type="optional",
                aliases=("nss", "national service scheme"),
            ),
            SubjectSpec(
                course_code="BPEK559",
                subject_name="Physical Education (Sports and Athletics)",
                credits=0,
                course_type="optional",
                aliases=("physical education", "sports", "athletics", "sports and athletics", "pe"),
            ),
            SubjectSpec(
                course_code="BYOK559",
                subject_name="Yoga",
                credits=0,
                course_type="optional",
                aliases=("yoga",),
            ),
        ),
    ),
    6: SemesterCatalog(semester=6, scheme="VTU 2022"),
    7: SemesterCatalog(semester=7, scheme="VTU 2022"),
    8: SemesterCatalog(semester=8, scheme="VTU 2022"),
}


def get_semester_catalog(semester: int) -> SemesterCatalog | None:
    """Return the SemesterCatalog for a semester number, or None if invalid."""
    return SEMESTER_CATALOGS.get(semester)


def get_available_semesters() -> list[int]:
    """Return semester numbers that have compulsory subjects configured."""
    return [sem for sem, cat in sorted(SEMESTER_CATALOGS.items()) if cat.compulsory_subjects]


def match_optional_subject(semester: int, text: str) -> SubjectSpec | None:
    """Match a spoken/typed optional subject name or code for the given semester."""
    cat = get_semester_catalog(semester)
    if not cat or not cat.optional_subjects:
        return None
    q = " ".join(text.lower().strip().split())
    for opt in cat.optional_subjects:
        if opt.course_code.lower() in q or opt.subject_name.lower() in q:
            return opt
        for alias in opt.aliases:
            if alias in q:
                return opt
    return None

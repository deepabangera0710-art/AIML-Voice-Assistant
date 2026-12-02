"""Tests for VTU 2022 Voice-Based SGPA Calculator."""

from fastapi.testclient import TestClient

from backend.main import app
from backend.sgpa.grading_system import convert_marks_to_grade
from backend.sgpa.sgpa_calculator import calculate_sgpa
from backend.sgpa.subject_database import get_semester_catalog, match_optional_subject


def test_semester_5_subject_master():
    cat = get_semester_catalog(5)
    assert cat is not None
    assert len(cat.compulsory_subjects) == 8
    assert sum(s.credits for s in cat.compulsory_subjects) == 22
    codes = {s.course_code: s.credits for s in cat.compulsory_subjects}
    assert codes == {
        "BCS501": 3,
        "BCS502": 4,
        "BCS503": 4,
        "BAIL304": 1,
        "BAI515E": 3,
        "BAI586": 2,
        "BRMK557": 3,
        "BCS508": 2,
    }
    opt_codes = {s.course_code: s.credits for s in cat.optional_subjects}
    assert opt_codes == {"BNSK559": 0, "BPEK559": 0, "BYOK559": 0}


def test_vtu_2022_grading_and_validation():
    assert convert_marks_to_grade(95).grade == "O"
    assert convert_marks_to_grade(95).grade_points == 10
    assert convert_marks_to_grade(85).grade == "A+"
    assert convert_marks_to_grade(85).grade_points == 9
    assert convert_marks_to_grade(72).grade == "A"
    assert convert_marks_to_grade(65).grade == "B+"
    assert convert_marks_to_grade(57).grade == "B"
    assert convert_marks_to_grade(52).grade == "C"
    assert convert_marks_to_grade(44).grade == "P"
    assert convert_marks_to_grade(35).grade == "F"
    assert convert_marks_to_grade(35).grade_points == 0

    # CIE + SEE rule: 40% CIE (20/50), 35% SEE (18/50)
    assert convert_marks_to_grade(60, cie=42, see=18).passed is True
    assert convert_marks_to_grade(55, cie=40, see=15).grade == "F"

    for bad in (-1, 101):
        try:
            convert_marks_to_grade(bad)
            assert False, f"Expected ValueError for {bad}"
        except ValueError:
            pass


def test_manual_sgpa_calculation():
    marks = {
        "BCS501": 85,   # 3 * 9 = 27
        "BCS502": 75,   # 4 * 8 = 32
        "BCS503": 92,   # 4 * 10 = 40
        "BAIL304": 88,  # 1 * 9 = 9
        "BAI515E": 65,  # 3 * 7 = 21
        "BAI586": 90,   # 2 * 10 = 20
        "BRMK557": 72,  # 3 * 8 = 24
        "BCS508": 81,   # 2 * 9 = 18
    }
    opt = match_optional_subject(5, "Yoga")
    res = calculate_sgpa(5, marks, selected_optional=opt)
    assert res["total_credits"] == 22
    assert res["total_weighted_points"] == 191
    assert res["sgpa"] == 8.68
    assert res["optional_subject"]["course_code"] == "BYOK559"
    assert res["optional_subject"]["credits"] == 0


def test_voice_sgpa_conversation_flow():
    client = TestClient(app)
    sid = "pytest_sgpa_flow_1"
    client.post(f"/api/sgpa/reset?session_id={sid}")

    # Non-SGPA question is not hijacked
    r0 = client.post("/api/sgpa/message", json={"message": "What is supervised learning?", "session_id": sid})
    assert r0.status_code == 200
    assert r0.json()["handled"] is False

    # Definition question explains without starting calculator
    r_def = client.post("/api/sgpa/message", json={"message": "What is SGPA?", "session_id": sid})
    assert r_def.status_code == 200
    assert r_def.json()["handled"] is True
    assert r_def.json()["active"] is False

    # Start flow
    r1 = client.post("/api/sgpa/message", json={"message": "Hey, calculate my SGPA.", "session_id": sid})
    assert r1.json()["active"] is True
    assert r1.json()["stage"] == "AWAITING_SEMESTER"

    r2 = client.post("/api/sgpa/message", json={"message": "Fifth semester.", "session_id": sid})
    assert r2.json()["stage"] == "AWAITING_OPTIONAL"

    r3 = client.post("/api/sgpa/message", json={"message": "Yoga", "session_id": sid})
    assert r3.json()["stage"] == "COLLECTING_MARKS"
    assert "BCS501" in r3.json()["answer"]

    # Invalid marks + repeat + correction
    r_bad = client.post("/api/sgpa/message", json={"message": "120", "session_id": sid})
    assert "between 0 and 100" in r_bad.json()["answer"]

    r_rep = client.post("/api/sgpa/message", json={"message": "Repeat the subject name.", "session_id": sid})
    assert "BCS501" in r_rep.json()["answer"]

    # Enter first subject (BCS501 = 80), then correct previous to 85
    client.post("/api/sgpa/message", json={"message": "I scored 80", "session_id": sid})
    r_fix = client.post("/api/sgpa/message", json={"message": "Change my previous marks to 85", "session_id": sid})
    assert "Updated" in r_fix.json()["answer"]
    assert "BCS502" in r_fix.json()["answer"]

    # Remaining 7 subjects
    for m in ["75", "ninety two", "88", "65", "90", "72", "81"]:
        r_next = client.post("/api/sgpa/message", json={"message": m, "session_id": sid})
    assert r_next.json()["stage"] == "CONFIRMING_MARKS"

    # Confirm calculation
    r_done = client.post("/api/sgpa/message", json={"message": "Confirm", "session_id": sid})
    data = r_done.json()
    assert data["active"] is False
    assert data["stage"] == "COMPLETED"
    assert data["result"]["total_credits"] == 22
    assert data["result"]["sgpa"] == 8.68
    assert data["result"]["optional_subject"]["course_code"] == "BYOK559"


def test_optional_subjects_and_cancel():
    client = TestClient(app)
    for opt_text, expected_code in [("NSS", "BNSK559"), ("Physical Education", "BPEK559")]:
        sid = f"pytest_opt_{expected_code}"
        client.post(f"/api/sgpa/reset?session_id={sid}")
        client.post("/api/sgpa/message", json={"message": "Calculate my fifth-semester SGPA", "session_id": sid})
        r = client.post("/api/sgpa/message", json={"message": opt_text, "session_id": sid})
        assert expected_code in r.json()["answer"]
        r_cancel = client.post("/api/sgpa/message", json={"message": "Cancel", "session_id": sid})
        assert r_cancel.json()["active"] is False

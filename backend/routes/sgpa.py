"""FastAPI routes for the VTU 2022 Voice-Based SGPA Calculator."""

from fastapi import APIRouter
from pydantic import BaseModel, Field

from backend.sgpa.sgpa_conversation import clear_session, handle_sgpa_turn
from backend.sgpa.subject_database import get_available_semesters, get_semester_catalog

router = APIRouter(prefix="/api/sgpa", tags=["sgpa"])


class SGPAMessageRequest(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    session_id: str = Field(default="default", max_length=120)


@router.post("/message")
def sgpa_message(payload: SGPAMessageRequest):
    """Handle one conversational turn of the voice SGPA calculator."""
    return handle_sgpa_turn(payload.message, payload.session_id)


@router.post("/reset")
def sgpa_reset(session_id: str = "default"):
    """Reset any active SGPA calculator session."""
    clear_session(session_id)
    return {"reset": True}


@router.get("/semesters")
def sgpa_semesters():
    """Return configured semesters and their VTU 2022 subject masters."""
    semesters = {}
    for sem in get_available_semesters():
        cat = get_semester_catalog(sem)
        if cat:
            semesters[sem] = {
                "scheme": cat.scheme,
                "compulsory_subjects": [
                    {"course_code": s.course_code, "subject_name": s.subject_name, "credits": s.credits}
                    for s in cat.compulsory_subjects
                ],
                "optional_subjects": [
                    {"course_code": s.course_code, "subject_name": s.subject_name, "credits": s.credits}
                    for s in cat.optional_subjects
                ],
            }
    return {"available_semesters": get_available_semesters(), "semesters": semesters}

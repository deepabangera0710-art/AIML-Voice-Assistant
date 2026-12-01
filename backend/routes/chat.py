import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from backend.services.rag_service import (
    answer_question,
    summarize_subject_notes,
    generate_quiz_from_notes,
)

router = APIRouter(prefix="/api", tags=["chat"])
logger = logging.getLogger(__name__)

class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    history: list[dict] = Field(default_factory=list, max_length=12)
    language: str = "auto"

class SummarizeRequest(BaseModel):
    subject_id: str | None = None
    subject_name: str | None = None

class QuizRequest(BaseModel):
    subject_id: str | None = None
    num_questions: int = Field(default=5, ge=3, le=10)

@router.post("/chat")
def chat(payload: ChatRequest):
    try:
        return answer_question(payload.question.strip(), payload.history)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except Exception:
        logger.exception("Unexpected error while processing chat request")
        raise HTTPException(status_code=500, detail="The assistant could not process this question. Check the server log.")

@router.post("/chat/summarize")
def summarize(payload: SummarizeRequest):
    try:
        return summarize_subject_notes(payload.subject_id, payload.subject_name)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except Exception:
        logger.exception("Unexpected error while summarizing notes")
        raise HTTPException(status_code=500, detail="Could not summarize the selected notes. Check the server log.")

@router.post("/chat/quiz")
def quiz(payload: QuizRequest):
    try:
        return generate_quiz_from_notes(payload.subject_id, payload.num_questions)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except Exception:
        logger.exception("Unexpected error while generating quiz")
        raise HTTPException(status_code=500, detail="Could not generate quiz from notes. Check the server log.")

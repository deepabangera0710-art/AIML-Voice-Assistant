import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from backend.services.rag_service import answer_question

router = APIRouter(prefix="/api", tags=["chat"])
logger = logging.getLogger(__name__)

class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    history: list[dict] = Field(default_factory=list, max_length=12)
    language: str = "auto"

@router.post("/chat")
def chat(payload: ChatRequest):
    try:
        return answer_question(payload.question.strip(), payload.history)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except Exception:
        logger.exception("Unexpected error while processing chat request")
        raise HTTPException(status_code=500, detail="The assistant could not process this question. Check the server log.")

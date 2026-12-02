"""FastAPI routes for AI Flashcard Generator and Saved Flashcard Decks."""

import json
import re
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.database import drive_db, productivity_db
from backend.database.vector_store import get_collection
from backend.routes.productivity import get_student_user_id
from backend.services.document_service import ensure_drive_documents_indexed
from backend.services.llm_service import generate_flashcards_json
from backend.services.rag_service import _get_subject_chunks, _sample_chunks_evenly

router = APIRouter(prefix="/api/flashcards", tags=["flashcards"])


class FlashcardGenerateRequest(BaseModel):
    subject_id: str = Field(min_length=1, max_length=120)
    document_id: str | None = Field(default=None, max_length=120)
    num_cards: int = Field(default=8, ge=3, le=20)
    difficulty: str = Field(default="Medium", pattern="^(Easy|Medium|Hard)$")


class FlashcardDeckSaveRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    subject_id: str = Field(default="", max_length=120)
    subject_name: str = Field(default="", max_length=200)
    document_id: str = Field(default="", max_length=120)
    document_name: str = Field(default="", max_length=200)
    difficulty: str = Field(default="Medium", pattern="^(Easy|Medium|Hard)$")
    cards: list[dict] = Field(min_length=1, max_length=30)


@router.post("/generate")
def generate_flashcards(payload: FlashcardGenerateRequest, _uid: str = Depends(get_student_user_id)):
    subj = drive_db.get_subject(payload.subject_id)
    if not subj:
        raise HTTPException(status_code=404, detail="Selected subject was not found.")

    doc_name = ""
    if payload.document_id:
        doc = drive_db.get_document(payload.document_id)
        if not doc or doc.get("subject_id") != payload.subject_id:
            raise HTTPException(status_code=404, detail="Selected document was not found in this subject.")
        doc_name = doc["document_name"]
        collection = get_collection()
        data = collection.get(where={"document_id": payload.document_id}, include=["documents"])
        chunks = data.get("documents") or []
        if not chunks:
            ensure_drive_documents_indexed()
            data = collection.get(where={"document_id": payload.document_id}, include=["documents"])
            chunks = data.get("documents") or []
    else:
        chunks, _sources = _get_subject_chunks(payload.subject_id)

    if not chunks:
        raise HTTPException(
            status_code=400,
            detail="Insufficient readable text in the selected study material to generate flashcards.",
        )

    context = _sample_chunks_evenly(chunks, max_chars=9500)
    if len(context.strip()) < 60:
        raise HTTPException(
            status_code=400,
            detail="The selected document does not contain enough readable text for flashcard generation.",
        )

    subject_label = f"{subj['subject_name']} ({subj['subject_code']})" if subj.get("subject_code") else subj["subject_name"]
    raw = generate_flashcards_json(subject_label, context, payload.num_cards, payload.difficulty)
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip(), flags=re.IGNORECASE)
    match = re.search(r"\{[\s\S]*\}", cleaned)
    if not match:
        raise HTTPException(status_code=502, detail="Could not parse generated flashcards. Please try again.")

    parsed = json.loads(match.group(0))
    cards = []
    seen = set()
    for item in parsed.get("cards") or []:
        q_text = str(item.get("question", "")).strip()
        a_text = str(item.get("answer", "")).strip()
        if not q_text or not a_text or q_text.lower() in seen:
            continue
        seen.add(q_text.lower())
        cards.append({"question": q_text, "answer": a_text})

    if not cards:
        raise HTTPException(status_code=502, detail="No valid flashcards were generated from the notes. Please retry.")

    default_title = f"{subject_label} · {doc_name}" if doc_name else f"{subject_label} Flashcards"
    return {
        "title": str(parsed.get("title") or default_title).strip(),
        "subject_id": subj["subject_id"],
        "subject_name": subject_label,
        "document_id": payload.document_id or "",
        "document_name": doc_name,
        "difficulty": payload.difficulty,
        "cards": cards,
    }


@router.get("/decks")
def list_decks(user_id: str = Depends(get_student_user_id)):
    return {"decks": productivity_db.list_flashcard_decks(user_id)}


@router.post("/decks")
def save_deck(payload: FlashcardDeckSaveRequest, user_id: str = Depends(get_student_user_id)):
    return productivity_db.save_flashcard_deck(user_id, payload.model_dump())


@router.delete("/decks/{deck_id}")
def delete_deck(deck_id: str, user_id: str = Depends(get_student_user_id)):
    if not productivity_db.delete_flashcard_deck(user_id, deck_id):
        raise HTTPException(status_code=404, detail="Flashcard deck not found.")
    return {"deleted": True}

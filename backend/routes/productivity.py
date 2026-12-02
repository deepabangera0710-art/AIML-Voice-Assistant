"""FastAPI routes for Preferences, Pomodoro, Tasks, Bookmarks, and Chat History."""

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from backend.database import productivity_db

router = APIRouter(prefix="/api", tags=["productivity"])


def get_student_user_id(x_user_id: str | None = Header(default=None)) -> str:
    uid = (x_user_id or "").strip()
    if not uid or len(uid) > 128:
        raise HTTPException(status_code=401, detail="Authenticated student user ID required.")
    return uid


class PreferencesUpdate(BaseModel):
    theme: str | None = None
    study_minutes: int | None = Field(default=None, ge=1, le=90)
    short_break_minutes: int | None = Field(default=None, ge=1, le=30)
    long_break_minutes: int | None = Field(default=None, ge=1, le=60)
    completed_sessions: int | None = Field(default=None, ge=0)


class StudySessionCreate(BaseModel):
    session_type: str = Field(pattern="^(study|short_break|long_break)$")
    duration_minutes: int = Field(ge=1, le=90)
    completed: bool = True


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1000)
    subject: str = Field(default="General", max_length=120)
    category: str = Field(default="General Study", max_length=60)
    priority: str = Field(default="Medium", pattern="^(High|Medium|Low)$")
    due_date: str = Field(default="", max_length=32)
    completed: bool = False


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    subject: str | None = Field(default=None, max_length=120)
    category: str | None = Field(default=None, max_length=60)
    priority: str | None = Field(default=None, pattern="^(High|Medium|Low)$")
    due_date: str | None = Field(default=None, max_length=32)
    completed: bool | None = None


class BookmarkCreate(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    answer: str = Field(min_length=1, max_length=15000)
    conversation_id: str = Field(default="", max_length=120)


class ConversationUpsert(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    messages: list[dict] = Field(default_factory=list)


# ── Preferences & Pomodoro ───────────────────────────────────────────

@router.get("/preferences")
def get_preferences(user_id: str = Depends(get_student_user_id)):
    return productivity_db.get_preferences(user_id)


@router.put("/preferences")
def update_preferences(payload: PreferencesUpdate, user_id: str = Depends(get_student_user_id)):
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    return productivity_db.update_preferences(user_id, **updates)


@router.get("/pomodoro/sessions")
def list_sessions(user_id: str = Depends(get_student_user_id)):
    return {"sessions": productivity_db.list_study_sessions(user_id)}


@router.post("/pomodoro/sessions")
def create_session(payload: StudySessionCreate, user_id: str = Depends(get_student_user_id)):
    session = productivity_db.add_study_session(
        user_id, payload.session_type, payload.duration_minutes, payload.completed
    )
    prefs = productivity_db.get_preferences(user_id)
    return {"session": session, "preferences": prefs}


# ── Student To-Do List ───────────────────────────────────────────────

@router.get("/tasks")
def list_tasks(user_id: str = Depends(get_student_user_id)):
    return {"tasks": productivity_db.list_tasks(user_id)}


@router.post("/tasks")
def create_task(payload: TaskCreate, user_id: str = Depends(get_student_user_id)):
    return productivity_db.create_task(user_id, payload.model_dump())


@router.put("/tasks/{task_id}")
def update_task(task_id: str, payload: TaskUpdate, user_id: str = Depends(get_student_user_id)):
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    updated = productivity_db.update_task(user_id, task_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail="Task not found.")
    return updated


@router.delete("/tasks/{task_id}")
def delete_task(task_id: str, user_id: str = Depends(get_student_user_id)):
    if not productivity_db.delete_task(user_id, task_id):
        raise HTTPException(status_code=404, detail="Task not found.")
    return {"deleted": True}


# ── Bookmarks ────────────────────────────────────────────────────────

@router.get("/bookmarks")
def list_bookmarks(user_id: str = Depends(get_student_user_id)):
    return {"bookmarks": productivity_db.list_bookmarks(user_id)}


@router.post("/bookmarks")
def create_bookmark(payload: BookmarkCreate, user_id: str = Depends(get_student_user_id)):
    bookmark, created = productivity_db.create_bookmark(
        user_id, payload.question, payload.answer, payload.conversation_id
    )
    return {"bookmark": bookmark, "created": created}


@router.delete("/bookmarks/{bookmark_id}")
def delete_bookmark(bookmark_id: str, user_id: str = Depends(get_student_user_id)):
    if not productivity_db.delete_bookmark(user_id, bookmark_id):
        raise HTTPException(status_code=404, detail="Bookmark not found.")
    return {"deleted": True}


# ── Chat History ─────────────────────────────────────────────────────

@router.get("/conversations")
def list_conversations(user_id: str = Depends(get_student_user_id)):
    return {"conversations": productivity_db.list_conversations(user_id)}


@router.put("/conversations/{conversation_id}")
def upsert_conversation(
    conversation_id: str, payload: ConversationUpsert, user_id: str = Depends(get_student_user_id)
):
    if not payload.messages:
        raise HTTPException(status_code=400, detail="Cannot save an empty conversation.")
    return productivity_db.upsert_conversation(user_id, conversation_id, payload.title, payload.messages)


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, user_id: str = Depends(get_student_user_id)):
    if not productivity_db.delete_conversation(user_id, conversation_id):
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return {"deleted": True}


@router.delete("/conversations")
def clear_conversations(user_id: str = Depends(get_student_user_id)):
    count = productivity_db.clear_conversations(user_id)
    return {"cleared": count}

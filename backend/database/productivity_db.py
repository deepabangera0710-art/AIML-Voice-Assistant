"""SQLite persistence for Student Productivity features (per-user isolated)."""

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

import backend.config as config

PRODUCTIVITY_DB_PATH = config.DATA_DIR / "productivity.db"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_db() -> None:
    """Create productivity tables if they do not exist."""
    db_path: Path = PRODUCTIVITY_DB_PATH
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    try:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_preferences (
                user_id TEXT PRIMARY KEY,
                theme TEXT NOT NULL DEFAULT 'light',
                study_minutes INTEGER NOT NULL DEFAULT 25,
                short_break_minutes INTEGER NOT NULL DEFAULT 5,
                long_break_minutes INTEGER NOT NULL DEFAULT 15,
                completed_sessions INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS study_sessions (
                session_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                session_type TEXT NOT NULL,
                duration_minutes INTEGER NOT NULL,
                completed INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS tasks (
                task_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                subject TEXT NOT NULL DEFAULT 'General',
                category TEXT NOT NULL DEFAULT 'General Study',
                priority TEXT NOT NULL DEFAULT 'Medium',
                due_date TEXT NOT NULL DEFAULT '',
                completed INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS bookmarks (
                bookmark_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                question TEXT NOT NULL,
                answer TEXT NOT NULL,
                conversation_id TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS conversations (
                conversation_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                title TEXT NOT NULL,
                messages_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS flashcard_decks (
                deck_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                title TEXT NOT NULL,
                subject_id TEXT NOT NULL DEFAULT '',
                subject_name TEXT NOT NULL DEFAULT '',
                document_id TEXT NOT NULL DEFAULT '',
                document_name TEXT NOT NULL DEFAULT '',
                difficulty TEXT NOT NULL DEFAULT 'Medium',
                cards_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );
            """
        )
        conn.commit()
    finally:
        conn.close()


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    init_db()
    conn = sqlite3.connect(str(PRODUCTIVITY_DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


# ── User Preferences & Pomodoro ──────────────────────────────────────

def get_preferences(user_id: str) -> dict:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM user_preferences WHERE user_id = ?", (user_id,)).fetchone()
        if not row:
            now = _utc_now()
            conn.execute(
                "INSERT INTO user_preferences (user_id, theme, study_minutes, short_break_minutes, long_break_minutes, completed_sessions, updated_at) VALUES (?, 'light', 25, 5, 15, 0, ?)",
                (user_id, now),
            )
            return {
                "user_id": user_id,
                "theme": "light",
                "study_minutes": 25,
                "short_break_minutes": 5,
                "long_break_minutes": 15,
                "completed_sessions": 0,
                "updated_at": now,
            }
        return dict(row)


def update_preferences(user_id: str, **fields) -> dict:
    current = get_preferences(user_id)
    now = _utc_now()
    theme = fields.get("theme", current["theme"])
    if theme not in {"light", "dark"}:
        theme = current["theme"]
    study_m = max(1, min(90, int(fields.get("study_minutes", current["study_minutes"]))))
    short_m = max(1, min(30, int(fields.get("short_break_minutes", current["short_break_minutes"]))))
    long_m = max(1, min(60, int(fields.get("long_break_minutes", current["long_break_minutes"]))))
    completed = max(0, int(fields.get("completed_sessions", current["completed_sessions"])))
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE user_preferences
            SET theme = ?, study_minutes = ?, short_break_minutes = ?, long_break_minutes = ?, completed_sessions = ?, updated_at = ?
            WHERE user_id = ?
            """,
            (theme, study_m, short_m, long_m, completed, now, user_id),
        )
    return get_preferences(user_id)


def add_study_session(user_id: str, session_type: str, duration_minutes: int, completed: bool = True) -> dict:
    sid = f"sess_{uuid.uuid4().hex[:12]}"
    now = _utc_now()
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO study_sessions (session_id, user_id, session_type, duration_minutes, completed, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (sid, user_id, session_type, duration_minutes, 1 if completed else 0, now),
        )
        if completed and session_type == "study":
            prefs = get_preferences(user_id)
            conn.execute(
                "UPDATE user_preferences SET completed_sessions = ?, updated_at = ? WHERE user_id = ?",
                (prefs["completed_sessions"] + 1, now, user_id),
            )
    return {"session_id": sid, "session_type": session_type, "duration_minutes": duration_minutes, "completed": completed, "created_at": now}


def list_study_sessions(user_id: str, limit: int = 20) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM study_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
            (user_id, limit),
        ).fetchall()
        return [dict(r) for r in rows]


# ── Student To-Do List ───────────────────────────────────────────────

def list_tasks(user_id: str) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM tasks WHERE user_id = ? ORDER BY completed ASC, created_at DESC",
            (user_id,),
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["completed"] = bool(d["completed"])
            out.append(d)
        return out


def create_task(user_id: str, data: dict) -> dict:
    tid = f"task_{uuid.uuid4().hex[:12]}"
    now = _utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO tasks (task_id, user_id, title, description, subject, category, priority, due_date, completed, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                tid,
                user_id,
                data["title"].strip(),
                data.get("description", "").strip(),
                data.get("subject", "General").strip() or "General",
                data.get("category", "General Study").strip() or "General Study",
                data.get("priority", "Medium"),
                data.get("due_date", "").strip(),
                1 if data.get("completed") else 0,
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM tasks WHERE task_id = ? AND user_id = ?", (tid, user_id)).fetchone()
        res = dict(row)
        res["completed"] = bool(res["completed"])
        return res


def update_task(user_id: str, task_id: str, data: dict) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE task_id = ? AND user_id = ?", (task_id, user_id)).fetchone()
        if not row:
            return None
        cur = dict(row)
        now = _utc_now()
        conn.execute(
            """
            UPDATE tasks
            SET title = ?, description = ?, subject = ?, category = ?, priority = ?, due_date = ?, completed = ?, updated_at = ?
            WHERE task_id = ? AND user_id = ?
            """,
            (
                data.get("title", cur["title"]).strip(),
                data.get("description", cur["description"]).strip(),
                data.get("subject", cur["subject"]).strip() or "General",
                data.get("category", cur["category"]).strip() or "General Study",
                data.get("priority", cur["priority"]),
                data.get("due_date", cur["due_date"]).strip(),
                1 if data.get("completed", bool(cur["completed"])) else 0,
                now,
                task_id,
                user_id,
            ),
        )
        updated = conn.execute("SELECT * FROM tasks WHERE task_id = ? AND user_id = ?", (task_id, user_id)).fetchone()
        res = dict(updated)
        res["completed"] = bool(res["completed"])
        return res


def delete_task(user_id: str, task_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM tasks WHERE task_id = ? AND user_id = ?", (task_id, user_id))
        return cur.rowcount > 0


# ── Bookmark AI Answers ──────────────────────────────────────────────

def list_bookmarks(user_id: str) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM bookmarks WHERE user_id = ? ORDER BY created_at DESC",
            (user_id,),
        ).fetchall()
        return [dict(r) for r in rows]


def create_bookmark(user_id: str, question: str, answer: str, conversation_id: str = "") -> tuple[dict, bool]:
    q_clean = question.strip()
    a_clean = answer.strip()
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT * FROM bookmarks WHERE user_id = ? AND question = ? AND answer = ?",
            (user_id, q_clean, a_clean),
        ).fetchone()
        if existing:
            return dict(existing), False
        bid = f"bmk_{uuid.uuid4().hex[:12]}"
        now = _utc_now()
        conn.execute(
            "INSERT INTO bookmarks (bookmark_id, user_id, question, answer, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (bid, user_id, q_clean, a_clean, conversation_id or "", now),
        )
        row = conn.execute("SELECT * FROM bookmarks WHERE bookmark_id = ?", (bid,)).fetchone()
        return dict(row), True


def delete_bookmark(user_id: str, bookmark_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM bookmarks WHERE bookmark_id = ? AND user_id = ?", (bookmark_id, user_id))
        return cur.rowcount > 0


# ── Chat History ─────────────────────────────────────────────────────

def list_conversations(user_id: str) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC",
            (user_id,),
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["messages"] = json.loads(d.pop("messages_json") or "[]")
            out.append(d)
        return out


def upsert_conversation(user_id: str, conversation_id: str, title: str, messages: list[dict]) -> dict:
    now = _utc_now()
    clean_title = (title or "New Conversation").strip()[:120]
    payload = json.dumps(messages, ensure_ascii=False)
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT * FROM conversations WHERE conversation_id = ? AND user_id = ?",
            (conversation_id, user_id),
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE conversations SET title = ?, messages_json = ?, updated_at = ? WHERE conversation_id = ? AND user_id = ?",
                (clean_title, payload, now, conversation_id, user_id),
            )
            created_at = existing["created_at"]
        else:
            conn.execute(
                "INSERT INTO conversations (conversation_id, user_id, title, messages_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (conversation_id, user_id, clean_title, payload, now, now),
            )
            created_at = now
    return {
        "conversation_id": conversation_id,
        "user_id": user_id,
        "title": clean_title,
        "messages": messages,
        "created_at": created_at,
        "updated_at": now,
    }


def delete_conversation(user_id: str, conversation_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM conversations WHERE conversation_id = ? AND user_id = ?",
            (conversation_id, user_id),
        )
        return cur.rowcount > 0


def clear_conversations(user_id: str) -> int:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM conversations WHERE user_id = ?", (user_id,))
        return cur.rowcount


# ── Flashcard Decks ──────────────────────────────────────────────────

def list_flashcard_decks(user_id: str) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM flashcard_decks WHERE user_id = ? ORDER BY created_at DESC",
            (user_id,),
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["cards"] = json.loads(d.pop("cards_json") or "[]")
            out.append(d)
        return out


def save_flashcard_deck(user_id: str, data: dict) -> dict:
    did = f"deck_{uuid.uuid4().hex[:12]}"
    now = _utc_now()
    cards_json = json.dumps(data.get("cards") or [], ensure_ascii=False)
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO flashcard_decks (deck_id, user_id, title, subject_id, subject_name, document_id, document_name, difficulty, cards_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                did,
                user_id,
                data.get("title", "Study Flashcards").strip(),
                data.get("subject_id", ""),
                data.get("subject_name", ""),
                data.get("document_id", ""),
                data.get("document_name", ""),
                data.get("difficulty", "Medium"),
                cards_json,
                now,
            ),
        )
    return {
        "deck_id": did,
        "user_id": user_id,
        "title": data.get("title", "Study Flashcards").strip(),
        "subject_id": data.get("subject_id", ""),
        "subject_name": data.get("subject_name", ""),
        "document_id": data.get("document_id", ""),
        "document_name": data.get("document_name", ""),
        "difficulty": data.get("difficulty", "Medium"),
        "cards": data.get("cards") or [],
        "created_at": now,
    }


def delete_flashcard_deck(user_id: str, deck_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM flashcard_decks WHERE deck_id = ? AND user_id = ?", (deck_id, user_id))
        return cur.rowcount > 0

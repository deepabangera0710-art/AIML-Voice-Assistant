import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

import backend.config as config


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_db() -> None:
    """Create Subject-Wise Drive tables if they do not exist."""
    db_path: Path = config.DRIVE_DB_PATH
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS subjects (
                subject_id TEXT PRIMARY KEY,
                subject_name TEXT NOT NULL,
                subject_name_lower TEXT NOT NULL UNIQUE,
                subject_code TEXT NOT NULL DEFAULT '',
                description TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS documents (
                document_id TEXT PRIMARY KEY,
                subject_id TEXT NOT NULL,
                document_name TEXT NOT NULL,
                document_name_lower TEXT NOT NULL,
                storage_filename TEXT NOT NULL,
                file_type TEXT NOT NULL,
                file_size INTEGER NOT NULL DEFAULT 0,
                chunks INTEGER NOT NULL DEFAULT 0,
                processing_status TEXT NOT NULL DEFAULT 'pending',
                processing_error TEXT NOT NULL DEFAULT '',
                uploaded_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (subject_id) REFERENCES subjects(subject_id) ON DELETE CASCADE,
                UNIQUE (subject_id, document_name_lower)
            );
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_documents_subject_id ON documents(subject_id);"
        )
        conn.commit()
    finally:
        conn.close()


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    init_db()
    conn = sqlite3.connect(str(config.DRIVE_DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _row_to_subject(row: sqlite3.Row) -> dict:
    return {
        "subject_id": row["subject_id"],
        "subject_name": row["subject_name"],
        "subject_code": row["subject_code"],
        "description": row["description"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _row_to_document(row: sqlite3.Row) -> dict:
    return {
        "document_id": row["document_id"],
        "subject_id": row["subject_id"],
        "document_name": row["document_name"],
        "storage_filename": row["storage_filename"],
        "file_type": row["file_type"],
        "file_size": row["file_size"],
        "chunks": row["chunks"],
        "processing_status": row["processing_status"],
        "processing_error": row["processing_error"],
        "uploaded_at": row["uploaded_at"],
        "updated_at": row["updated_at"],
    }


def create_subject(subject_name: str, subject_code: str = "", description: str = "") -> dict:
    now = _utc_now()
    subject_id = f"subj_{uuid.uuid4().hex[:16]}"
    name_clean = subject_name.strip()
    code_clean = (subject_code or "").strip()
    desc_clean = (description or "").strip()
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT subject_id FROM subjects WHERE subject_name_lower = ?",
            (name_clean.lower(),),
        ).fetchone()
        if existing:
            raise ValueError(f"A subject named '{name_clean}' already exists.")
        conn.execute(
            """
            INSERT INTO subjects (
                subject_id, subject_name, subject_name_lower,
                subject_code, description, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (subject_id, name_clean, name_clean.lower(), code_clean, desc_clean, now, now),
        )
        row = conn.execute(
            "SELECT * FROM subjects WHERE subject_id = ?", (subject_id,)
        ).fetchone()
    subject = _row_to_subject(row)
    subject["document_count"] = 0
    subject["total_size"] = 0
    return subject


def list_subjects() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT s.*,
                   COUNT(d.document_id) AS document_count,
                   COALESCE(SUM(d.file_size), 0) AS total_size
            FROM subjects s
            LEFT JOIN documents d ON d.subject_id = s.subject_id
            GROUP BY s.subject_id
            ORDER BY s.subject_name_lower ASC
            """
        ).fetchall()
    result = []
    for row in rows:
        item = _row_to_subject(row)
        item["document_count"] = int(row["document_count"] or 0)
        item["total_size"] = int(row["total_size"] or 0)
        result.append(item)
    return result


def get_subject(subject_id: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT s.*,
                   COUNT(d.document_id) AS document_count,
                   COALESCE(SUM(d.file_size), 0) AS total_size
            FROM subjects s
            LEFT JOIN documents d ON d.subject_id = s.subject_id
            WHERE s.subject_id = ?
            GROUP BY s.subject_id
            """,
            (subject_id,),
        ).fetchone()
    if not row:
        return None
    item = _row_to_subject(row)
    item["document_count"] = int(row["document_count"] or 0)
    item["total_size"] = int(row["total_size"] or 0)
    return item


def update_subject(
    subject_id: str,
    subject_name: str | None = None,
    subject_code: str | None = None,
    description: str | None = None,
) -> dict | None:
    with get_conn() as conn:
        current = conn.execute(
            "SELECT * FROM subjects WHERE subject_id = ?", (subject_id,)
        ).fetchone()
        if not current:
            return None
        new_name = current["subject_name"] if subject_name is None else subject_name.strip()
        if not new_name:
            raise ValueError("Subject name cannot be empty.")
        new_code = current["subject_code"] if subject_code is None else subject_code.strip()
        new_desc = current["description"] if description is None else description.strip()
        conflict = conn.execute(
            "SELECT subject_id FROM subjects WHERE subject_name_lower = ? AND subject_id != ?",
            (new_name.lower(), subject_id),
        ).fetchone()
        if conflict:
            raise ValueError(f"A subject named '{new_name}' already exists.")
        now = _utc_now()
        conn.execute(
            """
            UPDATE subjects
            SET subject_name = ?, subject_name_lower = ?, subject_code = ?,
                description = ?, updated_at = ?
            WHERE subject_id = ?
            """,
            (new_name, new_name.lower(), new_code, new_desc, now, subject_id),
        )
    return get_subject(subject_id)


def delete_subject(subject_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM subjects WHERE subject_id = ?", (subject_id,))
        return cur.rowcount > 0


def touch_subject(subject_id: str) -> None:
    with get_conn() as conn:
        conn.execute(
            "UPDATE subjects SET updated_at = ? WHERE subject_id = ?",
            (_utc_now(), subject_id),
        )


def create_document_record(
    document_id: str,
    subject_id: str,
    document_name: str,
    storage_filename: str,
    file_type: str,
    file_size: int,
    processing_status: str = "processing",
) -> dict:
    now = _utc_now()
    name_clean = document_name.strip()
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT document_id FROM documents WHERE subject_id = ? AND document_name_lower = ?",
            (subject_id, name_clean.lower()),
        ).fetchone()
        if existing:
            raise FileExistsError(
                f"A document named '{name_clean}' already exists in this subject."
            )
        conn.execute(
            """
            INSERT INTO documents (
                document_id, subject_id, document_name, document_name_lower,
                storage_filename, file_type, file_size, chunks,
                processing_status, processing_error, uploaded_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, '', ?, ?)
            """,
            (
                document_id,
                subject_id,
                name_clean,
                name_clean.lower(),
                storage_filename,
                file_type,
                file_size,
                processing_status,
                now,
                now,
            ),
        )
        conn.execute(
            "UPDATE subjects SET updated_at = ? WHERE subject_id = ?",
            (now, subject_id),
        )
        row = conn.execute(
            "SELECT * FROM documents WHERE document_id = ?", (document_id,)
        ).fetchone()
    return _row_to_document(row)


def update_document_indexing(
    document_id: str,
    processing_status: str,
    chunks: int = 0,
    processing_error: str = "",
) -> dict | None:
    now = _utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE documents
            SET processing_status = ?, chunks = ?, processing_error = ?, updated_at = ?
            WHERE document_id = ?
            """,
            (processing_status, chunks, processing_error, now, document_id),
        )
        row = conn.execute(
            "SELECT * FROM documents WHERE document_id = ?", (document_id,)
        ).fetchone()
    return _row_to_document(row) if row else None


def replace_document_metadata(
    document_id: str,
    document_name: str,
    storage_filename: str,
    file_type: str,
    file_size: int,
    processing_status: str = "processing",
) -> dict | None:
    now = _utc_now()
    name_clean = document_name.strip()
    with get_conn() as conn:
        current = conn.execute(
            "SELECT subject_id FROM documents WHERE document_id = ?", (document_id,)
        ).fetchone()
        if not current:
            return None
        conflict = conn.execute(
            """
            SELECT document_id FROM documents
            WHERE subject_id = ? AND document_name_lower = ? AND document_id != ?
            """,
            (current["subject_id"], name_clean.lower(), document_id),
        ).fetchone()
        if conflict:
            raise FileExistsError(
                f"A document named '{name_clean}' already exists in this subject."
            )
        conn.execute(
            """
            UPDATE documents
            SET document_name = ?, document_name_lower = ?, storage_filename = ?,
                file_type = ?, file_size = ?, chunks = 0, processing_status = ?,
                processing_error = '', uploaded_at = ?, updated_at = ?
            WHERE document_id = ?
            """,
            (
                name_clean,
                name_clean.lower(),
                storage_filename,
                file_type,
                file_size,
                processing_status,
                now,
                now,
                document_id,
            ),
        )
        conn.execute(
            "UPDATE subjects SET updated_at = ? WHERE subject_id = ?",
            (now, current["subject_id"]),
        )
        row = conn.execute(
            "SELECT * FROM documents WHERE document_id = ?", (document_id,)
        ).fetchone()
    return _row_to_document(row) if row else None


def move_document_subject(document_id: str, target_subject_id: str) -> dict | None:
    now = _utc_now()
    with get_conn() as conn:
        current = conn.execute(
            "SELECT * FROM documents WHERE document_id = ?", (document_id,)
        ).fetchone()
        if not current:
            return None
        conflict = conn.execute(
            """
            SELECT document_id FROM documents
            WHERE subject_id = ? AND document_name_lower = ? AND document_id != ?
            """,
            (target_subject_id, current["document_name_lower"], document_id),
        ).fetchone()
        if conflict:
            raise FileExistsError(
                f"A document named '{current['document_name']}' already exists in the destination subject."
            )
        old_subject_id = current["subject_id"]
        conn.execute(
            "UPDATE documents SET subject_id = ?, updated_at = ? WHERE document_id = ?",
            (target_subject_id, now, document_id),
        )
        conn.execute(
            "UPDATE subjects SET updated_at = ? WHERE subject_id IN (?, ?)",
            (now, old_subject_id, target_subject_id),
        )
        row = conn.execute(
            "SELECT * FROM documents WHERE document_id = ?", (document_id,)
        ).fetchone()
    return _row_to_document(row) if row else None


def get_document(document_id: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT d.*, s.subject_name, s.subject_code
            FROM documents d
            JOIN subjects s ON s.subject_id = d.subject_id
            WHERE d.document_id = ?
            """,
            (document_id,),
        ).fetchone()
    if not row:
        return None
    doc = _row_to_document(row)
    doc["subject_name"] = row["subject_name"]
    doc["subject_code"] = row["subject_code"]
    return doc


def list_documents_by_subject(subject_id: str) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT d.*, s.subject_name, s.subject_code
            FROM documents d
            JOIN subjects s ON s.subject_id = d.subject_id
            WHERE d.subject_id = ?
            ORDER BY d.uploaded_at DESC
            """,
            (subject_id,),
        ).fetchall()
    docs = []
    for row in rows:
        doc = _row_to_document(row)
        doc["subject_name"] = row["subject_name"]
        doc["subject_code"] = row["subject_code"]
        docs.append(doc)
    return docs


def list_all_drive_documents() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT d.*, s.subject_name, s.subject_code
            FROM documents d
            JOIN subjects s ON s.subject_id = d.subject_id
            ORDER BY d.uploaded_at DESC
            """
        ).fetchall()
    docs = []
    for row in rows:
        doc = _row_to_document(row)
        doc["subject_name"] = row["subject_name"]
        doc["subject_code"] = row["subject_code"]
        docs.append(doc)
    return docs


def delete_document_record(document_id: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM documents WHERE document_id = ?", (document_id,)
        ).fetchone()
        if not row:
            return None
        doc = _row_to_document(row)
        conn.execute("DELETE FROM documents WHERE document_id = ?", (document_id,))
        conn.execute(
            "UPDATE subjects SET updated_at = ? WHERE subject_id = ?",
            (_utc_now(), doc["subject_id"]),
        )
    return doc

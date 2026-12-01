import re
import shutil
import uuid
from pathlib import Path

import backend.config as config
from backend.database import drive_db
from backend.services.document_service import (
    ALLOWED_EXTENSIONS,
    extract_text,
    index_document_chunks,
    remove_document_vectors,
    update_document_vector_metadata,
)


def sanitize_filename(filename: str) -> str:
    """Strip directory traversal and unsafe control characters from an uploaded filename."""
    raw = (filename or "").replace("\\", "/").split("/")[-1]
    cleaned = re.sub(r"[\x00-\x1f\x7f<>:\"|?*]+", "_", raw).strip(" .")
    if not cleaned:
        raise ValueError("Invalid filename.")
    suffix = Path(cleaned).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise ValueError("Only PDF, DOCX, PPTX and TXT files are supported.")
    return cleaned[:200]


def _safe_subject_dir(subject_id: str) -> Path:
    if not re.fullmatch(r"subj_[a-f0-9]{16}", subject_id or ""):
        raise ValueError("Invalid subject ID.")
    root = config.DRIVE_STORAGE_DIR.resolve()
    target = (root / subject_id).resolve()
    if target.parent != root:
        raise ValueError("Invalid subject path.")
    return target


def _safe_document_path(subject_id: str, storage_filename: str) -> Path:
    subject_dir = _safe_subject_dir(subject_id)
    candidate = (subject_dir / storage_filename).resolve()
    if candidate.parent != subject_dir:
        raise ValueError("Invalid document path.")
    return candidate


def _validate_upload_size(content: bytes) -> None:
    max_bytes = config.settings.max_upload_mb * 1024 * 1024
    if len(content) == 0:
        raise ValueError("Uploaded file is empty.")
    if len(content) > max_bytes:
        raise ValueError(f"File exceeds {config.settings.max_upload_mb} MB limit.")


# ── Subject operations ───────────────────────────────────────────────

def list_subjects_summary() -> dict:
    subjects = drive_db.list_subjects()
    total_documents = sum(s["document_count"] for s in subjects)
    total_size = sum(s["total_size"] for s in subjects)
    return {
        "subjects": subjects,
        "total_subjects": len(subjects),
        "total_documents": total_documents,
        "total_size": total_size,
    }


def create_subject(subject_name: str, subject_code: str = "", description: str = "") -> dict:
    name = (subject_name or "").strip()
    if not name:
        raise ValueError("Subject name is required.")
    if len(name) > 120:
        raise ValueError("Subject name must be 120 characters or fewer.")
    subject = drive_db.create_subject(name, subject_code, description)
    subject_dir = _safe_subject_dir(subject["subject_id"])
    subject_dir.mkdir(parents=True, exist_ok=True)
    return subject


def get_subject_details(subject_id: str) -> dict | None:
    subject = drive_db.get_subject(subject_id)
    if not subject:
        return None
    docs = drive_db.list_documents_by_subject(subject_id)
    return {"subject": subject, "documents": docs}


def update_subject(
    subject_id: str,
    subject_name: str | None = None,
    subject_code: str | None = None,
    description: str | None = None,
) -> dict | None:
    if subject_name is not None and len(subject_name.strip()) > 120:
        raise ValueError("Subject name must be 120 characters or fewer.")
    updated = drive_db.update_subject(subject_id, subject_name, subject_code, description)
    if not updated:
        return None
    # Keep subject_name in ChromaDB metadata synced for all documents in this subject.
    docs = drive_db.list_documents_by_subject(subject_id)
    for doc in docs:
        update_document_vector_metadata(doc["document_id"], subject_id, updated["subject_name"])
    return updated


def delete_subject(subject_id: str, force: bool = False) -> dict:
    subject = drive_db.get_subject(subject_id)
    if not subject:
        raise LookupError("Subject not found.")
    docs = drive_db.list_documents_by_subject(subject_id)
    if docs and not force:
        raise FileExistsError(
            f"Subject '{subject['subject_name']}' contains {len(docs)} document(s). Confirm deletion to remove the folder and its documents."
        )
    for doc in docs:
        remove_document_vectors(doc["document_id"])
    subject_dir = _safe_subject_dir(subject_id)
    if subject_dir.exists():
        shutil.rmtree(subject_dir, ignore_errors=True)
    drive_db.delete_subject(subject_id)
    return {"message": f"Subject '{subject['subject_name']}' deleted.", "deleted_documents": len(docs)}


# ── Document operations ──────────────────────────────────────────────

def upload_document_to_subject(subject_id: str, filename: str, content: bytes) -> dict:
    subject = drive_db.get_subject(subject_id)
    if not subject:
        raise LookupError("Subject not found.")
    safe_name = sanitize_filename(filename)
    _validate_upload_size(content)
    suffix = Path(safe_name).suffix.lower()
    document_id = f"drv_{uuid.uuid4().hex[:20]}"
    storage_filename = f"{document_id}{suffix}"
    subject_dir = _safe_subject_dir(subject_id)
    subject_dir.mkdir(parents=True, exist_ok=True)
    target_path = _safe_document_path(subject_id, storage_filename)

    # Create DB record first (raises FileExistsError on duplicate filename in same subject).
    drive_db.create_document_record(
        document_id=document_id,
        subject_id=subject_id,
        document_name=safe_name,
        storage_filename=storage_filename,
        file_type=suffix.lstrip("."),
        file_size=len(content),
        processing_status="processing",
    )
    try:
        target_path.write_bytes(content)
    except Exception:
        drive_db.delete_document_record(document_id)
        raise

    try:
        res = index_document_chunks(
            document_id=document_id,
            filename=safe_name,
            content=content,
            extra_metadata={
                "subject_id": subject_id,
                "subject_name": subject["subject_name"],
                "source": "subject_drive",
            },
        )
        drive_db.update_document_indexing(
            document_id=document_id,
            processing_status="indexed",
            chunks=res["chunks"],
            processing_error="",
        )
    except Exception as exc:
        # Preserve original file & DB record even if text extraction or vector indexing fails.
        drive_db.update_document_indexing(
            document_id=document_id,
            processing_status="failed",
            chunks=0,
            processing_error=str(exc),
        )
    return drive_db.get_document(document_id)


def replace_drive_document(document_id: str, filename: str, content: bytes) -> dict:
    current = drive_db.get_document(document_id)
    if not current:
        raise LookupError("Document not found.")
    safe_name = sanitize_filename(filename)
    _validate_upload_size(content)
    suffix = Path(safe_name).suffix.lower()
    new_storage_filename = f"{document_id}{suffix}"
    old_path = _safe_document_path(current["subject_id"], current["storage_filename"])
    new_path = _safe_document_path(current["subject_id"], new_storage_filename)
    new_path.parent.mkdir(parents=True, exist_ok=True)

    drive_db.replace_document_metadata(
        document_id=document_id,
        document_name=safe_name,
        storage_filename=new_storage_filename,
        file_type=suffix.lstrip("."),
        file_size=len(content),
        processing_status="processing",
    )

    # Remove old vectors so replaced document never leaves stale chunks.
    remove_document_vectors(document_id)
    if old_path != new_path and old_path.exists():
        old_path.unlink(missing_ok=True)
    new_path.write_bytes(content)

    try:
        res = index_document_chunks(
            document_id=document_id,
            filename=safe_name,
            content=content,
            extra_metadata={
                "subject_id": current["subject_id"],
                "subject_name": current["subject_name"],
                "source": "subject_drive",
            },
        )
        drive_db.update_document_indexing(
            document_id=document_id,
            processing_status="indexed",
            chunks=res["chunks"],
            processing_error="",
        )
    except Exception as exc:
        drive_db.update_document_indexing(
            document_id=document_id,
            processing_status="failed",
            chunks=0,
            processing_error=str(exc),
        )
    return drive_db.get_document(document_id)


def move_drive_document(document_id: str, target_subject_id: str) -> dict:
    current = drive_db.get_document(document_id)
    if not current:
        raise LookupError("Document not found.")
    target_subject = drive_db.get_subject(target_subject_id)
    if not target_subject:
        raise LookupError("Target subject not found.")
    if current["subject_id"] == target_subject_id:
        return current

    old_path = _safe_document_path(current["subject_id"], current["storage_filename"])
    new_dir = _safe_subject_dir(target_subject_id)
    new_dir.mkdir(parents=True, exist_ok=True)
    new_path = _safe_document_path(target_subject_id, current["storage_filename"])

    # Validate collision & update DB record first.
    drive_db.move_document_subject(document_id, target_subject_id)

    if old_path.exists():
        shutil.move(str(old_path), str(new_path))

    update_document_vector_metadata(
        document_id=document_id,
        subject_id=target_subject_id,
        subject_name=target_subject["subject_name"],
    )
    return drive_db.get_document(document_id)


def delete_drive_document(document_id: str) -> dict:
    current = drive_db.get_document(document_id)
    if not current:
        raise LookupError("Document not found.")
    remove_document_vectors(document_id)
    file_path = _safe_document_path(current["subject_id"], current["storage_filename"])
    if file_path.exists():
        file_path.unlink(missing_ok=True)
    drive_db.delete_document_record(document_id)
    return {"message": f"Document '{current['document_name']}' deleted."}


def reindex_drive_document(document_id: str) -> dict:
    current = drive_db.get_document(document_id)
    if not current:
        raise LookupError("Document not found.")
    file_path = _safe_document_path(current["subject_id"], current["storage_filename"])
    if not file_path.is_file():
        raise LookupError("Stored document file is missing on disk.")
    try:
        res = index_document_chunks(
            document_id=document_id,
            filename=current["document_name"],
            content=file_path.read_bytes(),
            extra_metadata={
                "subject_id": current["subject_id"],
                "subject_name": current["subject_name"],
                "source": "subject_drive",
            },
        )
        drive_db.update_document_indexing(
            document_id=document_id,
            processing_status="indexed",
            chunks=res["chunks"],
            processing_error="",
        )
    except Exception as exc:
        drive_db.update_document_indexing(
            document_id=document_id,
            processing_status="failed",
            chunks=0,
            processing_error=str(exc),
        )
    return drive_db.get_document(document_id)


def get_drive_document_file(document_id: str) -> tuple[Path, dict]:
    doc = drive_db.get_document(document_id)
    if not doc:
        raise LookupError("Document not found.")
    file_path = _safe_document_path(doc["subject_id"], doc["storage_filename"])
    if not file_path.is_file():
        raise LookupError("Stored document file is missing on disk.")
    return file_path, doc


def get_drive_document_preview(document_id: str) -> dict:
    file_path, doc = get_drive_document_file(document_id)
    ext = doc["file_type"].lower()
    if ext == "pdf":
        return {
            "document_id": doc["document_id"],
            "document_name": doc["document_name"],
            "file_type": ext,
            "preview_type": "pdf",
            "content": "",
        }
    text = extract_text(doc["document_name"], file_path.read_bytes())
    return {
        "document_id": doc["document_id"],
        "document_name": doc["document_name"],
        "file_type": ext,
        "preview_type": "text",
        "content": text,
    }

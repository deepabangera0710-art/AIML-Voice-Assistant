from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

import backend.config as config
from backend.routes.auth import require_admin
from backend.services import drive_service

router = APIRouter(prefix="/api/drive", tags=["subject-drive"])

_MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain",
}


class SubjectCreateRequest(BaseModel):
    subject_name: str = Field(min_length=1, max_length=120)
    subject_code: str = Field(default="", max_length=30)
    description: str = Field(default="", max_length=500)


class SubjectUpdateRequest(BaseModel):
    subject_name: str | None = Field(default=None, max_length=120)
    subject_code: str | None = Field(default=None, max_length=30)
    description: str | None = Field(default=None, max_length=500)


class MoveDocumentRequest(BaseModel):
    target_subject_id: str = Field(min_length=1)


def _safe_header_filename(name: str) -> str:
    return name.replace('"', "'").replace("\r", "").replace("\n", "")


@router.get("/subjects")
def list_subjects(_: str = Depends(require_admin)):
    return drive_service.list_subjects_summary()


@router.post("/subjects")
def create_subject(payload: SubjectCreateRequest, _: str = Depends(require_admin)):
    try:
        return drive_service.create_subject(
            payload.subject_name, payload.subject_code, payload.description
        )
    except ValueError as exc:
        status = 409 if "already exists" in str(exc).lower() else 400
        raise HTTPException(status_code=status, detail=str(exc))


@router.get("/subjects/{subject_id}")
def get_subject(subject_id: str, _: str = Depends(require_admin)):
    details = drive_service.get_subject_details(subject_id)
    if not details:
        raise HTTPException(status_code=404, detail="Subject not found.")
    return details


@router.put("/subjects/{subject_id}")
def update_subject(
    subject_id: str, payload: SubjectUpdateRequest, _: str = Depends(require_admin)
):
    try:
        updated = drive_service.update_subject(
            subject_id,
            subject_name=payload.subject_name,
            subject_code=payload.subject_code,
            description=payload.description,
        )
    except ValueError as exc:
        status = 409 if "already exists" in str(exc).lower() else 400
        raise HTTPException(status_code=status, detail=str(exc))
    if not updated:
        raise HTTPException(status_code=404, detail="Subject not found.")
    return updated


@router.delete("/subjects/{subject_id}")
def delete_subject(
    subject_id: str,
    force: bool = Query(default=False),
    _: str = Depends(require_admin),
):
    try:
        return drive_service.delete_subject(subject_id, force=force)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.get("/subjects/{subject_id}/documents")
def list_subject_documents(subject_id: str, _: str = Depends(require_admin)):
    details = drive_service.get_subject_details(subject_id)
    if not details:
        raise HTTPException(status_code=404, detail="Subject not found.")
    return details


@router.post("/subjects/{subject_id}/upload")
async def upload_to_subject(
    subject_id: str,
    file: UploadFile = File(...),
    _: str = Depends(require_admin),
):
    content = await file.read()
    max_bytes = config.settings.max_upload_mb * 1024 * 1024
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds {config.settings.max_upload_mb} MB limit.",
        )
    try:
        return drive_service.upload_document_to_subject(
            subject_id, file.filename or "uploaded.txt", content
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/documents/{document_id}/download")
def download_drive_document(document_id: str, _: str = Depends(require_admin)):
    try:
        file_path, doc = drive_service.get_drive_document_file(document_id)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    media_type = _MEDIA_TYPES.get(file_path.suffix.lower(), "application/octet-stream")
    safe_name = _safe_header_filename(doc["document_name"])
    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        filename=safe_name,
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.get("/documents/{document_id}/preview")
def preview_drive_document(
    document_id: str,
    mode: str = Query(default="meta"),
    _: str = Depends(require_admin),
):
    try:
        if mode == "raw":
            file_path, doc = drive_service.get_drive_document_file(document_id)
            media_type = _MEDIA_TYPES.get(file_path.suffix.lower(), "application/octet-stream")
            safe_name = _safe_header_filename(doc["document_name"])
            return FileResponse(
                path=str(file_path),
                media_type=media_type,
                headers={"Content-Disposition": f'inline; filename="{safe_name}"'},
            )
        return drive_service.get_drive_document_preview(document_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/documents/{document_id}")
def delete_drive_document(document_id: str, _: str = Depends(require_admin)):
    try:
        return drive_service.delete_drive_document(document_id)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/documents/{document_id}/replace")
async def replace_drive_document(
    document_id: str,
    file: UploadFile = File(...),
    _: str = Depends(require_admin),
):
    content = await file.read()
    max_bytes = config.settings.max_upload_mb * 1024 * 1024
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds {config.settings.max_upload_mb} MB limit.",
        )
    try:
        return drive_service.replace_drive_document(
            document_id, file.filename or "uploaded.txt", content
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/documents/{document_id}/move")
def move_drive_document(
    document_id: str,
    payload: MoveDocumentRequest,
    _: str = Depends(require_admin),
):
    try:
        return drive_service.move_drive_document(document_id, payload.target_subject_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/documents/{document_id}/reindex")
def reindex_drive_document(document_id: str, _: str = Depends(require_admin)):
    try:
        return drive_service.reindex_drive_document(document_id)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc))


# ── Public Student Portal Read-Only Drive Endpoints ──────────────────

@router.get("/public/subjects")
def public_list_subjects():
    """List all subject folders and their document counts for students."""
    return drive_service.list_subjects_summary()


@router.get("/public/subjects/{subject_id}")
def public_get_subject(subject_id: str):
    """Get a single subject folder and all documents uploaded under it."""
    details = drive_service.get_subject_details(subject_id)
    if not details:
        raise HTTPException(status_code=404, detail="Subject not found.")
    return details


@router.get("/public/documents/{document_id}/download")
def public_download_drive_document(document_id: str):
    """Download an uploaded study material file for students."""
    try:
        file_path, doc = drive_service.get_drive_document_file(document_id)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    media_type = _MEDIA_TYPES.get(file_path.suffix.lower(), "application/octet-stream")
    safe_name = _safe_header_filename(doc["document_name"])
    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        filename=safe_name,
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.get("/public/documents/{document_id}/preview")
def public_preview_drive_document(
    document_id: str,
    mode: str = Query(default="meta"),
):
    """Preview an uploaded PDF (mode=raw) or extracted text (mode=meta) for students."""
    try:
        if mode == "raw":
            file_path, doc = drive_service.get_drive_document_file(document_id)
            media_type = _MEDIA_TYPES.get(file_path.suffix.lower(), "application/octet-stream")
            safe_name = _safe_header_filename(doc["document_name"])
            return FileResponse(
                path=str(file_path),
                media_type=media_type,
                headers={"Content-Disposition": f'inline; filename="{safe_name}"'},
            )
        return drive_service.get_drive_document_preview(document_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

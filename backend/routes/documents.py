import logging
from pathlib import Path
from fastapi import APIRouter, UploadFile, File, Depends, HTTPException
from fastapi.responses import FileResponse
from backend.config import settings
from backend.routes.auth import require_admin
from backend.services.document_service import (
    index_document, list_documents, delete_document, reindex_all,
    list_documents_public, get_document_path, search_documents,
)
from backend.database.vector_store import get_collection

router = APIRouter(prefix="/api/documents", tags=["documents"])
logger = logging.getLogger(__name__)


def _sanitize_upload_name(raw_name: str | None) -> str:
    cleaned = Path((raw_name or "uploaded.txt").replace("\\", "/")).name.strip()
    return cleaned or "uploaded.txt"


@router.post("/upload")
async def upload_document(
    file: UploadFile | None = File(default=None),
    files: list[UploadFile] | None = File(default=None),
    _: str = Depends(require_admin),
):
    max_bytes = settings.max_upload_mb * 1024 * 1024

    if file is not None and not files:
        content = await file.read()
        if len(content) == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if len(content) > max_bytes:
            raise HTTPException(status_code=413, detail=f"File exceeds {settings.max_upload_mb} MB limit.")
        safe_name = _sanitize_upload_name(file.filename)
        try:
            return index_document(safe_name, content)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    batch = [f for f in (files or []) if f is not None]
    if file is not None:
        batch.insert(0, file)
    if not batch:
        raise HTTPException(status_code=400, detail="No document file provided.")

    results = []
    for item in batch:
        safe_name = _sanitize_upload_name(item.filename)
        try:
            content = await item.read()
            if len(content) == 0:
                results.append({"filename": safe_name, "status": "failed", "error": "Uploaded file is empty."})
                continue
            if len(content) > max_bytes:
                results.append({
                    "filename": safe_name,
                    "status": "failed",
                    "error": f"File exceeds {settings.max_upload_mb} MB limit.",
                })
                continue
            indexed = index_document(safe_name, content)
            results.append({
                "filename": indexed["filename"],
                "status": "uploaded",
                "document_id": indexed["document_id"],
                "chunks": indexed["chunks"],
                "characters": indexed["characters"],
            })
        except ValueError as exc:
            results.append({"filename": safe_name, "status": "failed", "error": str(exc)})
        except Exception:
            logger.exception("Unexpected error indexing uploaded document %s", safe_name)
            results.append({"filename": safe_name, "status": "failed", "error": "Failed to process document."})

    uploaded_count = sum(1 for r in results if r["status"] == "uploaded")
    return {
        "results": results,
        "total": len(results),
        "uploaded_count": uploaded_count,
        "failed_count": len(results) - uploaded_count,
    }


@router.get("")
def documents(_: str = Depends(require_admin)):
    docs = list_documents()
    return {"documents": docs, "document_count": len(docs), "chunk_count": sum(x["chunks"] for x in docs)}


@router.delete("/{document_id}")
def remove_document(document_id: str, _: str = Depends(require_admin)):
    if not delete_document(document_id):
        raise HTTPException(status_code=404, detail="Document not found.")
    return {"message": "Document deleted."}


@router.post("/reindex")
def reindex(_: str = Depends(require_admin)):
    return reindex_all()


@router.get("/stats")
def stats(_: str = Depends(require_admin)):
    docs = list_documents()
    return {"document_count": len(docs), "chunk_count": sum(x["chunks"] for x in docs), "vector_count": get_collection().count()}


# ── Public endpoints (no admin token required) ────────────────────────

@router.get("/available")
def available_documents():
    """List documents available for students to browse and download."""
    return {"documents": list_documents_public()}


@router.get("/search")
def search_docs(q: str = ""):
    """Search documents by keyword in filename."""
    return {"documents": search_documents(q)}


@router.get("/{document_id}/download")
def download_document(document_id: str):
    """Download the original uploaded document file."""
    result = get_document_path(document_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Document not found.")
    path, original_name = result
    media_type = {
        ".pdf": "application/pdf",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".txt": "text/plain",
    }.get(path.suffix.lower(), "application/octet-stream")
    return FileResponse(
        path=str(path),
        media_type=media_type,
        filename=original_name,
        headers={"Content-Disposition": f'attachment; filename="{original_name}"'},
    )

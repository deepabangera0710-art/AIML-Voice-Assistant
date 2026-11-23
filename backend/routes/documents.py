from fastapi import APIRouter, UploadFile, File, Depends, HTTPException
from backend.config import settings
from backend.routes.auth import require_admin
from backend.services.document_service import index_document, list_documents, delete_document, reindex_all
from backend.database.vector_store import get_collection

router = APIRouter(prefix="/api/documents", tags=["documents"])

@router.post("/upload")
async def upload_document(file: UploadFile = File(...), _: str = Depends(require_admin)):
    content = await file.read()
    if len(content) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"File exceeds {settings.max_upload_mb} MB limit.")
    try:
        return index_document(file.filename or "uploaded.txt", content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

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

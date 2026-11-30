import hashlib
import io
import os
import re
from pathlib import Path
from pypdf import PdfReader
from docx import Document as DocxDocument
from backend.config import DOCUMENTS_DIR, settings
from backend.database.vector_store import get_collection
from backend.services.embedding_service import embed_texts

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt"}

def extract_text(filename: str, content: bytes) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix == ".pdf":
        reader = PdfReader(io.BytesIO(content))
        return "\n".join(page.extract_text() or "" for page in reader.pages)
    if suffix == ".docx":
        doc = DocxDocument(io.BytesIO(content))
        return "\n".join(p.text for p in doc.paragraphs)
    if suffix == ".txt":
        return content.decode("utf-8-sig", errors="replace")
    raise ValueError("Only PDF, DOCX and TXT files are supported.")

def split_text(text: str, chunk_size: int = 850, overlap: int = 120) -> list[str]:
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return []
    chunks, start = [], 0
    while start < len(text):
        end = min(start + chunk_size, len(text))
        if end < len(text):
            boundary = text.rfind(" ", start, end)
            if boundary > start + chunk_size // 2:
                end = boundary
        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)
    return chunks

def index_document(filename: str, content: bytes) -> dict:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise ValueError("Only PDF, DOCX and TXT files are supported.")
    text = extract_text(filename, content)
    chunks = split_text(text)
    if not chunks:
        raise ValueError("No readable text was found in this document.")
    digest = hashlib.sha256((filename + hashlib.sha256(content).hexdigest()).encode()).hexdigest()[:24]
    collection = get_collection()
    # Re-uploading the same file replaces its previous index.
    old = collection.get(where={"document_id": digest})
    if old and old.get("ids"):
        collection.delete(ids=old["ids"])
    vectors = embed_texts(chunks)
    ids = [f"{digest}-{i}" for i in range(len(chunks))]
    collection.add(
        ids=ids,
        documents=chunks,
        embeddings=vectors,
        metadatas=[{"document_id": digest, "filename": filename, "chunk": i} for i in range(len(chunks))]
    )
    DOCUMENTS_DIR.mkdir(parents=True, exist_ok=True)
    stored_path = DOCUMENTS_DIR / f"{digest}{suffix}"
    stored_path.write_bytes(content)
    return {"document_id": digest, "filename": filename, "chunks": len(chunks), "characters": len(text)}

def list_documents() -> list[dict]:
    collection = get_collection()
    data = collection.get(include=["metadatas"])
    docs = {}
    for meta in data.get("metadatas") or []:
        if meta:
            key = meta["document_id"]
            if key not in docs:
                docs[key] = {"document_id": key, "filename": meta["filename"], "chunks": 0}
            docs[key]["chunks"] += 1
    return sorted(docs.values(), key=lambda x: x["filename"].lower())

def list_documents_public() -> list[dict]:
    """Return document metadata accessible to students (no admin token needed).
    Includes document_id, original filename, file extension, and file size."""
    docs = list_documents()
    enriched = []
    for doc in docs:
        doc_id = doc["document_id"]
        # Find the stored file on disk to get extension and size
        file_ext = ""
        file_size = 0
        for ext in ALLOWED_EXTENSIONS:
            candidate = DOCUMENTS_DIR / f"{doc_id}{ext}"
            if candidate.exists():
                file_ext = ext.lstrip(".")
                file_size = candidate.stat().st_size
                break
        enriched.append({
            "document_id": doc_id,
            "filename": doc["filename"],
            "file_type": file_ext,
            "file_size": file_size,
        })
    return enriched

def get_document_path(document_id: str) -> tuple[Path, str] | None:
    """Return (path_on_disk, original_filename) for a document, or None if not found."""
    for ext in ALLOWED_EXTENSIONS:
        candidate = DOCUMENTS_DIR / f"{document_id}{ext}"
        if candidate.exists():
            # Look up original filename from the vector store metadata
            collection = get_collection()
            results = collection.get(where={"document_id": document_id}, include=["metadatas"])
            original_name = document_id + ext
            if results.get("metadatas"):
                original_name = results["metadatas"][0].get("filename", original_name)
            return candidate, original_name
    return None

def search_documents(query: str) -> list[dict]:
    """Search documents by filename keywords. Returns matching documents."""
    all_docs = list_documents_public()
    if not query or not query.strip():
        return all_docs
    terms = query.lower().split()
    scored = []
    for doc in all_docs:
        name_lower = doc["filename"].lower()
        score = sum(1 for term in terms if term in name_lower)
        if score > 0:
            scored.append((score, doc))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [doc for _, doc in scored]

def delete_document(document_id: str) -> bool:
    collection = get_collection()
    found = collection.get(where={"document_id": document_id})
    if not found.get("ids"):
        return False
    collection.delete(ids=found["ids"])
    for path in DOCUMENTS_DIR.glob(f"{document_id}.*"):
        path.unlink(missing_ok=True)
    return True

def reindex_all() -> dict:
    collection = get_collection()
    existing = collection.get()
    if existing.get("ids"):
        collection.delete(ids=existing["ids"])
    results = []
    for path in DOCUMENTS_DIR.glob("*"):
        if path.is_file() and path.suffix.lower() in ALLOWED_EXTENSIONS:
            results.append(index_document(path.name, path.read_bytes()))
    return {"documents": len(results), "chunks": sum(x["chunks"] for x in results)}

import hashlib
import io
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from pypdf import PdfReader
from docx import Document as DocxDocument
import backend.config as config
from backend.database import drive_db
from backend.database.vector_store import get_collection
from backend.services.embedding_service import embed_texts

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".pptx", ".txt"}


def _extract_pptx_text(content: bytes) -> str:
    """Extract readable text from PPTX slides using stdlib zipfile + ElementTree."""
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            slide_names = [
                name for name in zf.namelist()
                if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)
            ]
            slide_names.sort(key=lambda n: int(re.search(r"slide(\d+)\.xml", n).group(1)))
            slides_text: list[str] = []
            for name in slide_names:
                raw = zf.read(name)
                root = ET.fromstring(raw)
                texts = [elem.text.strip() for elem in root.iter() if elem.tag.endswith("}t") and elem.text and elem.text.strip()]
                if texts:
                    slides_text.append(" ".join(texts))
            return "\n".join(slides_text)
    except (zipfile.BadZipFile, ET.ParseError) as exc:
        raise ValueError("Could not read PPTX file. Please ensure it is a valid PowerPoint file.") from exc


def extract_text(filename: str, content: bytes) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix == ".pdf":
        reader = PdfReader(io.BytesIO(content))
        return "\n".join(page.extract_text() or "" for page in reader.pages)
    if suffix == ".docx":
        doc = DocxDocument(io.BytesIO(content))
        return "\n".join(p.text for p in doc.paragraphs)
    if suffix == ".pptx":
        return _extract_pptx_text(content)
    if suffix == ".txt":
        return content.decode("utf-8-sig", errors="replace")
    raise ValueError("Only PDF, DOCX, PPTX and TXT files are supported.")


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


def index_document_chunks(
    document_id: str,
    filename: str,
    content: bytes,
    extra_metadata: dict | None = None,
) -> dict:
    """Extract, chunk, embed, and store a document in ChromaDB under document_id."""
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise ValueError("Only PDF, DOCX, PPTX and TXT files are supported.")
    text = extract_text(filename, content)
    chunks = split_text(text)
    if not chunks:
        raise ValueError("No readable text was found in this document.")
    collection = get_collection()
    old = collection.get(where={"document_id": document_id})
    if old and old.get("ids"):
        collection.delete(ids=old["ids"])
    vectors = embed_texts(chunks)
    ids = [f"{document_id}-{i}" for i in range(len(chunks))]
    base_meta = {"document_id": document_id, "filename": filename}
    if extra_metadata:
        for k, v in extra_metadata.items():
            if v is not None:
                base_meta[k] = v
    metadatas = [{**base_meta, "chunk": i} for i in range(len(chunks))]
    collection.add(
        ids=ids,
        documents=chunks,
        embeddings=vectors,
        metadatas=metadatas,
    )
    return {
        "document_id": document_id,
        "filename": filename,
        "chunks": len(chunks),
        "characters": len(text),
    }


def remove_document_vectors(document_id: str) -> int:
    """Remove all indexed chunks for a document_id from ChromaDB."""
    collection = get_collection()
    found = collection.get(where={"document_id": document_id})
    ids = found.get("ids") or []
    if ids:
        collection.delete(ids=ids)
    return len(ids)


def update_document_vector_metadata(
    document_id: str,
    subject_id: str,
    subject_name: str,
) -> int:
    """Update subject metadata on all existing ChromaDB chunks for a document."""
    collection = get_collection()
    found = collection.get(where={"document_id": document_id}, include=["metadatas"])
    ids = found.get("ids") or []
    metadatas = found.get("metadatas") or []
    if not ids:
        return 0
    updated_metas = []
    for meta in metadatas:
        new_meta = dict(meta or {})
        new_meta["subject_id"] = subject_id
        new_meta["subject_name"] = subject_name
        updated_metas.append(new_meta)
    collection.update(ids=ids, metadatas=updated_metas)
    return len(ids)


def index_document(filename: str, content: bytes) -> dict:
    digest = hashlib.sha256((filename + hashlib.sha256(content).hexdigest()).encode()).hexdigest()[:24]
    result = index_document_chunks(digest, filename, content)
    suffix = Path(filename).suffix.lower()
    config.DOCUMENTS_DIR.mkdir(parents=True, exist_ok=True)
    stored_path = config.DOCUMENTS_DIR / f"{digest}{suffix}"
    stored_path.write_bytes(content)
    return result


def list_documents() -> list[dict]:
    collection = get_collection()
    data = collection.get(include=["metadatas"])
    docs = {}
    for meta in data.get("metadatas") or []:
        if meta:
            key = meta["document_id"]
            if key not in docs:
                entry = {"document_id": key, "filename": meta["filename"], "chunks": 0}
                if meta.get("subject_id"):
                    entry["subject_id"] = meta["subject_id"]
                if meta.get("subject_name"):
                    entry["subject_name"] = meta["subject_name"]
                docs[key] = entry
            docs[key]["chunks"] += 1
    return sorted(docs.values(), key=lambda x: x["filename"].lower())


def list_documents_public() -> list[dict]:
    """Return document metadata accessible to students (no admin token needed).
    Includes both legacy documents and indexed Subject-Wise Drive documents."""
    docs = list_documents()
    drive_docs_map = {d["document_id"]: d for d in drive_db.list_all_drive_documents()}
    enriched = []
    for doc in docs:
        doc_id = doc["document_id"]
        drive_doc = drive_docs_map.get(doc_id)
        if drive_doc:
            enriched.append({
                "document_id": doc_id,
                "filename": drive_doc["document_name"],
                "file_type": drive_doc["file_type"],
                "file_size": drive_doc["file_size"],
                "subject_id": drive_doc["subject_id"],
                "subject_name": drive_doc.get("subject_name", ""),
                "subject_code": drive_doc.get("subject_code", ""),
            })
            continue
        file_ext = ""
        file_size = 0
        for ext in ALLOWED_EXTENSIONS:
            candidate = config.DOCUMENTS_DIR / f"{doc_id}{ext}"
            if candidate.exists():
                file_ext = ext.lstrip(".")
                file_size = candidate.stat().st_size
                break
        enriched.append({
            "document_id": doc_id,
            "filename": doc["filename"],
            "file_type": file_ext,
            "file_size": file_size,
            "subject_id": doc.get("subject_id", ""),
            "subject_name": doc.get("subject_name", ""),
            "subject_code": "",
        })
    return enriched


def get_document_path(document_id: str) -> tuple[Path, str] | None:
    """Return (path_on_disk, original_filename) for a document, or None if not found."""
    for ext in ALLOWED_EXTENSIONS:
        candidate = config.DOCUMENTS_DIR / f"{document_id}{ext}"
        if candidate.exists():
            collection = get_collection()
            results = collection.get(where={"document_id": document_id}, include=["metadatas"])
            original_name = document_id + ext
            if results.get("metadatas"):
                original_name = results["metadatas"][0].get("filename", original_name)
            return candidate, original_name
    drive_doc = drive_db.get_document(document_id)
    if drive_doc:
        candidate = (config.DRIVE_STORAGE_DIR / drive_doc["subject_id"] / drive_doc["storage_filename"]).resolve()
        storage_root = config.DRIVE_STORAGE_DIR.resolve()
        if storage_root in candidate.parents and candidate.exists():
            return candidate, drive_doc["document_name"]
    return None


def search_documents(query: str, subject_id: str | None = None) -> list[dict]:
    """Search documents by filename/subject keywords. Optionally filter by subject_id."""
    all_docs = list_documents_public()
    if subject_id:
        all_docs = [d for d in all_docs if d.get("subject_id") == subject_id]
    if not query or not query.strip():
        return all_docs
    terms = query.lower().split()
    scored = []
    for doc in all_docs:
        searchable = " ".join(
            part for part in [
                doc.get("filename", ""),
                doc.get("subject_name", ""),
                doc.get("subject_code", ""),
            ] if part
        ).lower()
        score = sum(1 for term in terms if term in searchable)
        if score > 0:
            scored.append((score, doc))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [doc for _, doc in scored]


def delete_document(document_id: str) -> bool:
    removed_vectors = remove_document_vectors(document_id)
    removed_file = False
    for path in config.DOCUMENTS_DIR.glob(f"{document_id}.*"):
        path.unlink(missing_ok=True)
        removed_file = True
    drive_doc = drive_db.delete_document_record(document_id)
    if drive_doc:
        drive_path = config.DRIVE_STORAGE_DIR / drive_doc["subject_id"] / drive_doc["storage_filename"]
        if drive_path.exists():
            drive_path.unlink(missing_ok=True)
        removed_file = True
    return bool(removed_vectors or removed_file)


def reindex_all() -> dict:
    collection = get_collection()
    existing = collection.get()
    if existing.get("ids"):
        collection.delete(ids=existing["ids"])
    results = []
    for path in config.DOCUMENTS_DIR.glob("*"):
        if path.is_file() and path.suffix.lower() in ALLOWED_EXTENSIONS:
            results.append(index_document(path.name, path.read_bytes()))
    for drive_doc in drive_db.list_all_drive_documents():
        file_path = config.DRIVE_STORAGE_DIR / drive_doc["subject_id"] / drive_doc["storage_filename"]
        if not file_path.is_file():
            continue
        try:
            res = index_document_chunks(
                drive_doc["document_id"],
                drive_doc["document_name"],
                file_path.read_bytes(),
                extra_metadata={
                    "subject_id": drive_doc["subject_id"],
                    "subject_name": drive_doc.get("subject_name", ""),
                    "source": "subject_drive",
                },
            )
            drive_db.update_document_indexing(drive_doc["document_id"], "indexed", chunks=res["chunks"])
            results.append(res)
        except Exception as exc:
            drive_db.update_document_indexing(
                drive_doc["document_id"], "failed", chunks=0, processing_error=str(exc)
            )
    return {"documents": len(results), "chunks": sum(x["chunks"] for x in results)}


def ensure_drive_documents_indexed() -> int:
    """Index any Subject-Wise Drive documents that are missing from ChromaDB."""
    collection = get_collection()
    existing_metas = (collection.get(include=["metadatas"]).get("metadatas") or [])
    indexed_ids = {m.get("document_id") for m in existing_metas if m and m.get("document_id")}
    synced = 0
    for drive_doc in drive_db.list_all_drive_documents():
        doc_id = drive_doc["document_id"]
        if doc_id in indexed_ids:
            continue
        file_path = config.DRIVE_STORAGE_DIR / drive_doc["subject_id"] / drive_doc["storage_filename"]
        if not file_path.is_file():
            continue
        try:
            res = index_document_chunks(
                doc_id,
                drive_doc["document_name"],
                file_path.read_bytes(),
                extra_metadata={
                    "subject_id": drive_doc["subject_id"],
                    "subject_name": drive_doc.get("subject_name", ""),
                    "source": "subject_drive",
                },
            )
            drive_db.update_document_indexing(doc_id, "indexed", chunks=res["chunks"])
            synced += 1
        except Exception as exc:
            drive_db.update_document_indexing(
                doc_id, "failed", chunks=0, processing_error=str(exc)
            )
    return synced

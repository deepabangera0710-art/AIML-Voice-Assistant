import re
from backend.config import settings
from backend.database.vector_store import get_collection
from backend.services.embedding_service import embed_texts
from backend.services.llm_service import generate_answer
from backend.services.document_service import list_documents_public, search_documents

NOT_FOUND = "I don't have that information in the uploaded department documents right now. You might want to check with the department office."

# ── Intent detection ──────────────────────────────────────────────────

_DOC_REQUEST_PATTERNS = [
    r"\b(give|send|share|provide|show|get)\b.{0,30}\b(notes?|pdf|document|material|file)",
    r"\b(download|retrieve|fetch)\b.{0,20}\b(notes?|pdf|document|material|file)",
    r"\b(module\s*\d+)\b.{0,20}\b(notes?|pdf)",
    r"\b(notes?|pdf|document)\b.{0,20}\b(module\s*\d+)\b",
    r"\bi\s+(want|need)\b.{0,30}\b(notes?|pdf|document|material)",
    r"\b(all|complete|full)\b.{0,20}\b(notes?|pdf|document|material)",
    r"\bdo you have\b.{0,20}\b(notes?|pdf|document)",
    r"\bcan (you|i)\b.{0,20}\b(notes?|pdf|document|download)",
    r"\bupload(ed)?\b.{0,20}\b(notes?|pdf|document|material|file)",
]

def _is_document_request(question: str) -> bool:
    """Heuristic: does the student want to download/retrieve a whole document?"""
    q = question.lower().strip()
    for pattern in _DOC_REQUEST_PATTERNS:
        if re.search(pattern, q):
            return True
    return False

def _extract_search_terms(question: str) -> str:
    """Pull module numbers, subject names, and keywords from the question."""
    q = question.lower()
    # Extract "module N"
    modules = re.findall(r"module\s*(\d+)", q)
    # Remove stop-words and common verbs to keep meaningful terms
    stop = {"give", "send", "share", "provide", "show", "get", "download",
            "retrieve", "fetch", "me", "the", "a", "an", "i", "want", "need",
            "can", "you", "do", "have", "please", "all", "complete", "full",
            "notes", "pdf", "document", "material", "file", "uploaded", "admin",
            "my", "of", "for", "from", "to", "is", "are", "it"}
    words = re.findall(r"[a-z]+", q)
    keywords = [w for w in words if w not in stop and len(w) > 1]
    parts = [f"module {m}" for m in modules] + keywords
    return " ".join(parts)

# ── Main entry point ──────────────────────────────────────────────────

def answer_question(question: str, history: list[dict] | None = None) -> dict:
    # Check if this is a document/notes download request
    if _is_document_request(question):
        return _handle_document_request(question, history)
    # Otherwise, use the existing RAG pipeline for explanations
    return _handle_rag_question(question, history)

def _handle_document_request(question: str, history: list[dict] | None) -> dict:
    """Find matching documents and return them as attachments."""
    all_docs = list_documents_public()
    if not all_docs:
        return {
            "answer": "No documents have been uploaded to the system yet. Please ask your department administrator to upload the study material.",
            "sources": [],
            "found": False,
            "documents": [],
        }

    search_terms = _extract_search_terms(question)
    matched = search_documents(search_terms) if search_terms.strip() else all_docs

    # If no keyword match, fall back to returning all available docs
    if not matched:
        matched = all_docs

    # Build a natural context for the LLM describing what we found
    doc_names = [d["filename"] for d in matched]
    if len(matched) == 1:
        context = f"[DOCUMENT AVAILABLE FOR DOWNLOAD]\nThe following document is available and will be attached to this response: {matched[0]['filename']}"
    elif len(matched) <= 5:
        listing = "\n".join(f"  • {d['filename']}" for d in matched)
        context = f"[DOCUMENTS AVAILABLE FOR DOWNLOAD]\nThe following documents are available and will be attached:\n{listing}"
    else:
        listing = "\n".join(f"  • {d['filename']}" for d in matched[:8])
        context = f"[DOCUMENTS AVAILABLE FOR DOWNLOAD]\n{len(matched)} documents are available. Here are the first few:\n{listing}"

    answer = generate_answer(question, context, history or [])

    return {
        "answer": answer,
        "sources": doc_names[:5],
        "found": True,
        "documents": matched[:10],
    }

def _handle_rag_question(question: str, history: list[dict] | None) -> dict:
    """Standard RAG: retrieve chunks and generate a grounded answer."""
    collection = get_collection()
    if collection.count() == 0:
        return {"answer": NOT_FOUND, "sources": [], "found": False}
    query_vector = embed_texts([question])[0]
    result = collection.query(
        query_embeddings=[query_vector],
        n_results=min(settings.retrieval_k, collection.count()),
        include=["documents", "metadatas", "distances"]
    )
    docs = (result.get("documents") or [[]])[0]
    metas = (result.get("metadatas") or [[]])[0]
    distances = (result.get("distances") or [[]])[0]
    # Retain semantically close chunks while excluding only clearly unrelated matches.
    relevant = [(d, m, dist) for d, m, dist in zip(docs, metas, distances) if dist <= 0.95]
    if not relevant:
        return {"answer": NOT_FOUND, "sources": [], "found": False}
    context = "\n\n".join(f"[Source: {m['filename']}]\n{d}" for d, m, _ in relevant)
    sources = sorted({m["filename"] for _, m, _ in relevant})
    answer = generate_answer(question, context, history or [])
    return {"answer": answer, "sources": sources, "found": True}

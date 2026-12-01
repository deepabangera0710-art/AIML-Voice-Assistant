import re
from backend.config import settings
from backend.database import drive_db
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

_STOP_WORDS = {
    "give", "send", "share", "provide", "show", "get", "download",
    "retrieve", "fetch", "me", "the", "a", "an", "i", "want", "need",
    "can", "you", "do", "have", "please", "all", "complete", "full",
    "notes", "pdf", "document", "documents", "material", "materials",
    "file", "files", "uploaded", "admin", "my", "of", "for", "from",
    "to", "is", "are", "it", "module", "subject",
}


def _is_document_request(question: str) -> bool:
    """Heuristic: does the student want to download/retrieve a whole document?"""
    q = question.lower().strip()
    for pattern in _DOC_REQUEST_PATTERNS:
        if re.search(pattern, q):
            return True
    return False


def _extract_search_terms(question: str, exclude_words: set[str] | None = None) -> str:
    """Pull module numbers, unit numbers, and meaningful keywords from the question."""
    q = question.lower()
    modules = re.findall(r"module\s*(\d+)", q)
    units = re.findall(r"unit\s*(\d+)", q)
    words = re.findall(r"[a-z0-9]+", q)
    excluded = _STOP_WORDS | (exclude_words or set())
    keywords = [w for w in words if w not in excluded and len(w) > 1]
    parts = [f"module {m}" for m in modules] + [f"unit {u}" for u in units] + keywords
    return " ".join(parts)


def _match_subject_in_question(question: str) -> dict | None:
    """Dynamically identify a Subject-Wise Drive subject referenced in the question."""
    subjects = drive_db.list_subjects()
    if not subjects:
        return None
    q_norm = re.sub(r"\s+", " ", question.lower()).strip()
    q_words = set(re.findall(r"[a-z0-9]+", q_norm))
    generic = {"and", "for", "the", "of", "in", "to", "with", "systems", "system", "engineering", "introduction"}

    scored: list[tuple[int, dict]] = []
    for subj in subjects:
        name_lower = re.sub(r"\s+", " ", subj["subject_name"].lower()).strip()
        code_lower = (subj.get("subject_code") or "").lower().strip()
        score = 0
        if name_lower and re.search(rf"(?<!\w){re.escape(name_lower)}(?!\w)", q_norm):
            score += 100 + len(name_lower)
        if code_lower and len(code_lower) >= 2 and re.search(rf"(?<!\w){re.escape(code_lower)}(?!\w)", q_norm):
            score += 90 + len(code_lower)
        subj_words = [w for w in re.findall(r"[a-z0-9]+", name_lower) if len(w) >= 3 and w not in generic]
        if subj_words and all(w in q_words for w in subj_words):
            score += 50 + len(subj_words) * 10
        if score > 0:
            scored.append((score, subj))

    if not scored:
        return None
    scored.sort(key=lambda item: item[0], reverse=True)
    if len(scored) > 1 and scored[0][0] == scored[1][0]:
        return None
    return scored[0][1]


# ── Main entry point ──────────────────────────────────────────────────

def answer_question(question: str, history: list[dict] | None = None) -> dict:
    if _is_document_request(question):
        return _handle_document_request(question, history)
    return _handle_rag_question(question, history)


def _handle_document_request(question: str, history: list[dict] | None) -> dict:
    """Find matching documents (subject-scoped when a subject is identified) and attach them."""
    all_docs = list_documents_public()
    if not all_docs:
        return {
            "answer": "No documents have been uploaded to the system yet. Please ask your department administrator to upload the study material.",
            "sources": [],
            "found": False,
            "documents": [],
        }

    matched_subject = _match_subject_in_question(question)
    if matched_subject:
        subj_id = matched_subject["subject_id"]
        subj_name = matched_subject["subject_name"]
        subject_docs = [d for d in all_docs if d.get("subject_id") == subj_id]
        if not subject_docs:
            # Check if a legacy (unassigned) document explicitly matches the subject query
            legacy_docs = [d for d in all_docs if not d.get("subject_id")]
            search_terms = _extract_search_terms(question)
            legacy_matched = [
                d for d in search_documents(search_terms)
                if not d.get("subject_id")
            ] if legacy_docs and search_terms.strip() else []
            if not legacy_matched:
                return {
                    "answer": f"No study materials have been uploaded under {subj_name} yet. Please check back once your administrator uploads the documents.",
                    "sources": [],
                    "found": False,
                    "documents": [],
                }
            matched = legacy_matched
        else:
            subj_words = set(re.findall(r"[a-z0-9]+", subj_name.lower()))
            if matched_subject.get("subject_code"):
                subj_words.update(re.findall(r"[a-z0-9]+", matched_subject["subject_code"].lower()))
            doc_terms = _extract_search_terms(question, exclude_words=subj_words)
            if doc_terms.strip():
                narrowed = search_documents(doc_terms, subject_id=subj_id)
                matched = narrowed if narrowed else subject_docs
            else:
                matched = subject_docs
    else:
        search_terms = _extract_search_terms(question)
        matched = search_documents(search_terms) if search_terms.strip() else all_docs
        if not matched:
            matched = all_docs

    doc_names = [d["filename"] for d in matched]
    if len(matched) == 1:
        subj_info = f" (Subject: {matched[0]['subject_name']})" if matched[0].get("subject_name") else ""
        context = f"[DOCUMENT AVAILABLE FOR DOWNLOAD]\nThe following document is available and will be attached to this response: {matched[0]['filename']}{subj_info}"
    elif len(matched) <= 5:
        listing = "\n".join(
            f"  • {d['filename']}" + (f" ({d['subject_name']})" if d.get("subject_name") else "")
            for d in matched
        )
        context = f"[DOCUMENTS AVAILABLE FOR DOWNLOAD]\nThe following documents are available and will be attached:\n{listing}"
    else:
        listing = "\n".join(
            f"  • {d['filename']}" + (f" ({d['subject_name']})" if d.get("subject_name") else "")
            for d in matched[:8]
        )
        context = f"[DOCUMENTS AVAILABLE FOR DOWNLOAD]\n{len(matched)} documents are available. Here are the first few:\n{listing}"

    answer = generate_answer(question, context, history or [])

    return {
        "answer": answer,
        "sources": doc_names[:5],
        "found": True,
        "documents": matched[:10],
    }


def _handle_rag_question(question: str, history: list[dict] | None) -> dict:
    """Standard RAG: retrieve chunks (subject-filtered when applicable) and generate a grounded answer."""
    collection = get_collection()
    total_count = collection.count()
    if total_count == 0:
        return {"answer": NOT_FOUND, "sources": [], "found": False}

    query_vector = embed_texts([question])[0]
    matched_subject = _match_subject_in_question(question)

    result = None
    if matched_subject:
        subj_id = matched_subject["subject_id"]
        subj_chunks = collection.get(where={"subject_id": subj_id}, include=[])
        subj_count = len(subj_chunks.get("ids") or [])
        if subj_count > 0:
            result = collection.query(
                query_embeddings=[query_vector],
                n_results=min(settings.retrieval_k, subj_count),
                where={"subject_id": subj_id},
                include=["documents", "metadatas", "distances"],
            )

    if result is None:
        result = collection.query(
            query_embeddings=[query_vector],
            n_results=min(settings.retrieval_k, total_count),
            include=["documents", "metadatas", "distances"],
        )

    docs = (result.get("documents") or [[]])[0]
    metas = (result.get("metadatas") or [[]])[0]
    distances = (result.get("distances") or [[]])[0]
    # Retain semantically close chunks while excluding only clearly unrelated matches.
    relevant = [(d, m, dist) for d, m, dist in zip(docs, metas, distances) if dist <= 0.95]
    if not relevant:
        return {"answer": NOT_FOUND, "sources": [], "found": False}

    def _source_tag(m: dict) -> str:
        if m.get("subject_name"):
            return f"[Source: {m['filename']} | Subject: {m['subject_name']}]"
        return f"[Source: {m['filename']}]"

    context = "\n\n".join(f"{_source_tag(m)}\n{d}" for d, m, _ in relevant)
    sources = sorted({m["filename"] for _, m, _ in relevant})
    answer = generate_answer(question, context, history or [])
    return {"answer": answer, "sources": sources, "found": True}

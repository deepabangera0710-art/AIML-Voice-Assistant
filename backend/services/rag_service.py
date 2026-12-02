import json
import random
import re
from backend.config import settings
from backend.database import drive_db
from backend.database.vector_store import get_collection
from backend.services.embedding_service import embed_texts
from backend.services.llm_service import generate_answer, generate_summary, generate_quiz_json
from backend.services.document_service import (
    list_documents_public,
    search_documents,
    ensure_drive_documents_indexed,
)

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
    if total_count == 0 and drive_db.list_all_drive_documents():
        ensure_drive_documents_indexed()
        total_count = collection.count()
    if total_count == 0:
        return {"answer": "No department documents have been uploaded yet. Please ask your administrator to upload study materials.", "sources": [], "found": False}

    query_vector = embed_texts([question])[0]
    matched_subject = _match_subject_in_question(question)

    result = None
    if matched_subject:
        subj_id = matched_subject["subject_id"]
        subj_name = matched_subject["subject_name"]
        subj_docs = drive_db.list_documents_by_subject(subj_id)
        if not subj_docs:
            return {
                "answer": f"I couldn't find any uploaded department documents for {subj_name}.",
                "sources": [],
                "found": False,
            }
        k = min(max(settings.retrieval_k, 6), total_count)
        result = collection.query(
            query_embeddings=[query_vector],
            n_results=k,
            where={"subject_id": subj_id},
            include=["documents", "metadatas", "distances"],
        )
        if not (result.get("documents") or [[]])[0]:
            ensure_drive_documents_indexed()
            total_count = collection.count()
            result = collection.query(
                query_embeddings=[query_vector],
                n_results=min(max(settings.retrieval_k, 6), max(1, total_count)),
                where={"subject_id": subj_id},
                include=["documents", "metadatas", "distances"],
            )
            if not (result.get("documents") or [[]])[0]:
                result = None

    if result is None:
        result = collection.query(
            query_embeddings=[query_vector],
            n_results=min(max(settings.retrieval_k, 6), total_count),
            include=["documents", "metadatas", "distances"],
        )

    docs = (result.get("documents") or [[]])[0]
    metas = (result.get("metadatas") or [[]])[0]
    distances = (result.get("distances") or [[]])[0]

    # Primary semantic relevance threshold
    relevant = [(d, m, dist) for d, m, dist in zip(docs, metas, distances) if dist <= 0.95]
    # Sensible fallback when documents exist but phrasing is broad/conversational
    if not relevant and docs:
        relevant = [(d, m, dist) for d, m, dist in zip(docs, metas, distances) if dist <= 1.35][:4]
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


def _resolve_subject(subject_id: str | None, subject_name: str | None) -> dict | None:
    subjects = drive_db.list_subjects()
    if subject_id:
        for s in subjects:
            if s["subject_id"] == subject_id:
                return s
    if subject_name:
        q = subject_name.strip().lower()
        for s in subjects:
            if s["subject_name"].lower() == q or (s.get("subject_code") or "").lower() == q:
                return s
        for s in subjects:
            if q in s["subject_name"].lower() or (s.get("subject_code") and q in s["subject_code"].lower()):
                return s
    return None


def _sample_chunks_evenly(chunks: list[str], max_chars: int = 13500) -> str:
    """Sample chunks evenly from start to end so lengthy PDFs retain coverage across modules."""
    if not chunks:
        return ""
    total_len = sum(len(c) for c in chunks)
    if total_len <= max_chars:
        return "\n\n".join(chunks)
    step = max(1, len(chunks) // 16)
    selected = []
    acc = 0
    for i in range(0, len(chunks), step):
        c = chunks[i]
        if acc + len(c) > max_chars:
            break
        selected.append(c)
        acc += len(c) + 2
    return "\n\n".join(selected)


def _get_subject_chunks(subject_id: str) -> tuple[list[str], list[str]]:
    """Return (chunk_texts, source_filenames) for a Drive subject, syncing ChromaDB if needed."""
    collection = get_collection()
    data = collection.get(where={"subject_id": subject_id}, include=["documents", "metadatas"])
    docs = data.get("documents") or []
    metas = data.get("metadatas") or []
    if not docs and drive_db.list_documents_by_subject(subject_id):
        ensure_drive_documents_indexed()
        data = collection.get(where={"subject_id": subject_id}, include=["documents", "metadatas"])
        docs = data.get("documents") or []
        metas = data.get("metadatas") or []
    sources = sorted({m.get("filename", "") for m in metas if m and m.get("filename")})
    return docs, sources


def summarize_subject_notes(subject_id: str | None = None, subject_name: str | None = None) -> dict:
    """Summarize actual uploaded notes for a selected subject."""
    ensure_drive_documents_indexed()
    subj = _resolve_subject(subject_id, subject_name)

    if subject_id == "__all__" or (not subj and not subject_id and not subject_name):
        collection = get_collection()
        data = collection.get(include=["documents", "metadatas"])
        docs = data.get("documents") or []
        metas = data.get("metadatas") or []
        if not docs:
            return {
                "found": False,
                "answer": "I couldn't find any uploaded department documents to summarize.",
                "sources": [],
                "subject_name": "Department Notes",
            }
        sources = sorted({m.get("filename", "") for m in metas if m and m.get("filename")})
        context = _sample_chunks_evenly(docs)
        summary = generate_summary("Department Study Materials", context)
        return {"found": True, "answer": summary, "sources": sources[:6], "subject_name": "Department Study Materials"}

    if not subj:
        return {
            "found": False,
            "answer": "I couldn't find any uploaded department documents for this subject.",
            "sources": [],
            "subject_name": subject_name or "",
        }

    subj_docs = drive_db.list_documents_by_subject(subj["subject_id"])
    if not subj_docs:
        return {
            "found": False,
            "answer": "I couldn't find any uploaded department documents for this subject.",
            "sources": [],
            "subject_name": subj["subject_name"],
        }

    chunks, sources = _get_subject_chunks(subj["subject_id"])
    if not chunks:
        return {
            "found": False,
            "answer": f"Documents exist under {subj['subject_name']}, but readable text could not be extracted for summarization.",
            "sources": [d["document_name"] for d in subj_docs],
            "subject_name": subj["subject_name"],
        }

    context = _sample_chunks_evenly(chunks)
    label = f"{subj['subject_name']} ({subj['subject_code']})" if subj.get("subject_code") else subj["subject_name"]
    summary = generate_summary(label, context)
    return {"found": True, "answer": summary, "sources": sources, "subject_name": label}


def generate_quiz_from_notes(subject_id: str | None = None, num_questions: int = 5) -> dict:
    """Generate dynamic MCQ quiz questions from actual uploaded notes."""
    ensure_drive_documents_indexed()
    num_questions = max(3, min(10, int(num_questions or 5)))

    subjects_with_docs = [s for s in drive_db.list_subjects() if (s.get("document_count") or 0) > 0]
    chosen_subject = None
    if subject_id:
        chosen_subject = _resolve_subject(subject_id, None)
        if not chosen_subject or (chosen_subject.get("document_count") or 0) == 0:
            return {
                "found": False,
                "answer": "I couldn't find any uploaded department documents for this subject.",
                "questions": [],
                "sources": [],
            }
    elif subjects_with_docs:
        chosen_subject = random.choice(subjects_with_docs)

    if chosen_subject:
        chunks, sources = _get_subject_chunks(chosen_subject["subject_id"])
        subject_label = (
            f"{chosen_subject['subject_name']} ({chosen_subject['subject_code']})"
            if chosen_subject.get("subject_code")
            else chosen_subject["subject_name"]
        )
    else:
        collection = get_collection()
        data = collection.get(include=["documents", "metadatas"])
        chunks = data.get("documents") or []
        metas = data.get("metadatas") or []
        sources = sorted({m.get("filename", "") for m in metas if m and m.get("filename")})
        subject_label = "Department Study Materials"

    if not chunks:
        return {
            "found": False,
            "answer": "No uploaded study materials were found to generate a quiz from.",
            "questions": [],
            "sources": [],
        }

    # Randomize chunk selection window so repeated quiz generations produce varied questions
    if len(chunks) > 14:
        picked = random.sample(chunks, 14)
        context = "\n\n".join(picked)[:12000]
    else:
        context = "\n\n".join(chunks)[:12000]

    raw = generate_quiz_json(subject_label, context, num_questions)
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip(), flags=re.IGNORECASE)
    match = re.search(r"\{[\s\S]*\}", cleaned)
    if not match:
        raise ValueError("The assistant returned an invalid quiz format. Please try again.")

    parsed = json.loads(match.group(0))
    questions = []
    seen_q = set()
    for item in parsed.get("questions") or []:
        q_text = str(item.get("question", "")).strip()
        opts = [str(o).strip() for o in (item.get("options") or [])][:4]
        if not q_text or len(opts) < 2 or q_text.lower() in seen_q:
            continue
        seen_q.add(q_text.lower())
        raw_idx = item.get("correct_index", 0)
        idx = 0
        if isinstance(raw_idx, int):
            idx = raw_idx
        elif isinstance(raw_idx, str):
            s_idx = raw_idx.strip().upper()
            if s_idx in {"A", "B", "C", "D"}:
                idx = ord(s_idx) - ord("A")
            elif s_idx.isdigit():
                idx = int(s_idx)
        if idx < 0 or idx >= len(opts):
            idx = 0
        questions.append({
            "question": q_text,
            "options": opts,
            "correct_index": idx,
            "explanation": str(item.get("explanation", "")).strip(),
        })

    if not questions:
        raise ValueError("Could not generate valid quiz questions from the selected notes.")

    return {
        "found": True,
        "title": str(parsed.get("title") or f"{subject_label} Quiz").strip(),
        "subject_name": subject_label,
        "sources": sources[:6],
        "questions": questions,
    }

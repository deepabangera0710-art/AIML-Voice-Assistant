from backend.config import settings
from backend.database.vector_store import get_collection
from backend.services.embedding_service import embed_texts
from backend.services.llm_service import generate_answer

NOT_FOUND = "I couldn't find this information in the available AIML department documents. Please contact the department office for confirmation."

def answer_question(question: str, history: list[dict] | None = None) -> dict:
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

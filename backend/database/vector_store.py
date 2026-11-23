import chromadb
from backend.config import CHROMA_DIR

_client = None
_collection = None

def get_collection():
    global _client, _collection
    if _collection is None:
        CHROMA_DIR.mkdir(parents=True, exist_ok=True)
        _client = chromadb.PersistentClient(path=str(CHROMA_DIR))
        _collection = _client.get_or_create_collection(
            name="aiml_department_documents",
            metadata={"hnsw:space": "cosine"}
        )
    return _collection

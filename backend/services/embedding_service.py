from sentence_transformers import SentenceTransformer
from functools import lru_cache
from backend.config import settings

@lru_cache(maxsize=1)
def get_embedding_model():
    # The model is downloaded once on first run and cached by Hugging Face.
    return SentenceTransformer(settings.embedding_model)

def embed_texts(texts: list[str]) -> list[list[float]]:
    model = get_embedding_model()
    vectors = model.encode(texts, normalize_embeddings=True, show_progress_bar=False)
    return vectors.tolist()

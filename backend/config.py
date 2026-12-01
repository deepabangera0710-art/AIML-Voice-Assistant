from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parent.parent

class Settings(BaseSettings):
    app_name: str = "AIML Department Campus Assistant"
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"
    admin_username: str = "admin"
    admin_password: str = "change-this-password"
    session_secret: str = "change-this-secret-before-deployment"
    cors_origins: str = "http://127.0.0.1:5500,http://localhost:5500,http://127.0.0.1:8000,http://localhost:8000"
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    retrieval_k: int = 5
    max_upload_mb: int = 15
    model_config = SettingsConfigDict(env_file=ROOT_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

settings = Settings()
DATA_DIR = ROOT_DIR / "data"
DOCUMENTS_DIR = DATA_DIR / "documents"
CHROMA_DIR = DATA_DIR / "chroma_db"
DRIVE_DB_PATH = DATA_DIR / "drive.db"
DRIVE_STORAGE_DIR = DATA_DIR / "subject_drive"

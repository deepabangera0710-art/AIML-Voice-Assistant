import logging
import threading
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from backend.config import settings, DOCUMENTS_DIR, CHROMA_DIR, DRIVE_STORAGE_DIR
from backend.database import drive_db, productivity_db
from backend.services.document_service import ensure_drive_documents_indexed
from backend.routes.chat import router as chat_router
from backend.routes.auth import router as auth_router
from backend.routes.documents import router as documents_router
from backend.routes.drive import router as drive_router
from backend.routes.sgpa import router as sgpa_router
from backend.routes.productivity import router as productivity_router
from backend.routes.flashcards import router as flashcards_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("aiml-assistant")

app = FastAPI(
    title=settings.app_name,
    description="Voice-enabled department assistant with document-grounded RAG.",
    version="1.0.0"
)
origins = [x.strip() for x in settings.cors_origins.split(",") if x.strip()]
if "null" not in origins:
    origins.append("null")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["*"],
)
app.include_router(chat_router)
app.include_router(auth_router)
app.include_router(documents_router)
app.include_router(drive_router)
app.include_router(sgpa_router)
app.include_router(productivity_router)
app.include_router(flashcards_router)

@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    logger.exception("Unhandled server exception: %s", type(exc).__name__)
    return JSONResponse(status_code=500, content={"detail": "An internal server error occurred."})

@app.on_event("startup")
def prepare_directories():
    DOCUMENTS_DIR.mkdir(parents=True, exist_ok=True)
    CHROMA_DIR.mkdir(parents=True, exist_ok=True)
    DRIVE_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    drive_db.init_db()
    productivity_db.init_db()
    if not settings.groq_api_key:
        logger.warning("GROQ_API_KEY is not set; AI chat/summary/quiz/flashcard endpoints will return 503 until configured.")
    if settings.admin_password == "change-this-password":
        logger.warning("ADMIN_PASSWORD is using the default placeholder. Set a strong password in .env before deployment.")
    if settings.session_secret == "change-this-secret-before-deployment":
        logger.warning("SESSION_SECRET is using the default placeholder. Set a random secret in .env before deployment.")
    def _background_sync():
        try:
            synced = ensure_drive_documents_indexed()
            if synced:
                logger.info("Synced %d Subject-Wise Drive document(s) into ChromaDB", synced)
        except Exception as exc:
            logger.warning("Startup Drive sync skipped: %s", exc)

    threading.Thread(target=_background_sync, daemon=True).start()
    logger.info("AIML assistant started")

@app.get("/api/health", tags=["health"])
def health():
    return {"status": "ok", "app": settings.app_name}

@app.get("/", include_in_schema=False)
def root():
    return {"message": "AIML Campus Assistant API is running. Open /docs for API documentation."}

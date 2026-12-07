# AI-Powered Voice-Enabled AIML Information Assistant using Retrieval-Augmented Generation (RAG)

An academic voice-and-text AI companion for the Artificial Intelligence & Machine Learning (AIML) department. It indexes faculty-uploaded PDF, DOCX, and TXT study materials using Sentence-BERT embeddings and ChromaDB, generates grounded responses with Groq LLM, supports hands-free browser voice interaction, computes VTU 2022 Scheme SGPA by voice, and provides six integrated student productivity tools.

---

## 1. Project Overview

Students frequently struggle to search across scattered lecture PDFs, revise lengthy modules before exams, practice syllabus-aligned questions, and calculate VTU 2022 SGPA accurately. Generic AI chatbots can hallucinate answers outside the curriculum and lack direct access to department-approved notes.

### Objectives
- Provide natural **voice and text Q&A** grounded strictly in administrator-uploaded department documents.
- Support **Summarize Notes**, **Generate Quiz** (interactive MCQs), and **AI Flashcard Generator** directly from uploaded materials.
- Deliver a **Subject-Wise Study Materials** browser with in-app PDF preview and direct file downloads.
- Offer a **Voice-Based VTU 2022 Scheme SGPA Calculator** (Semester 5, 22 compulsory credits + 0-credit optional subjects).
- Include student productivity tools: **Pomodoro Study Timer**, **Student To-Do List**, **Bookmark AI Answers**, **Dark Mode**, **Chat History**, and **AI Flashcards**.

---

## 2. System Architecture

```mermaid
flowchart TD
    Student[Student Browser SPA] -->|Speech / Text| WebSpeech[Web Speech API STT & TTS]
    Student -->|Auth| Firebase[Firebase Authentication]
    Student -->|HTTP / JSON| FastAPI[FastAPI Backend]
    FastAPI --> RAG[rag_service.py]
    FastAPI --> SGPA[backend/sgpa/ VTU 2022 Engine]
    FastAPI --> ProdDB[(SQLite: data/productivity.db)]
    FastAPI --> DriveDB[(SQLite: data/drive.db)]
    RAG -->|Embeddings| SBERT[SentenceTransformers all-MiniLM-L6-v2]
    RAG -->|Vector Search| Chroma[(ChromaDB data/chroma_db)]
    RAG -->|Grounded Prompt / JSON| Groq[Groq LLM openai/gpt-oss-120b]
    Admin[Admin Portal] -->|Upload PDF/DOCX/TXT| FastAPI
```

---

## 3. Technologies Used & Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| **Frontend** | HTML5, CSS3, Vanilla JavaScript (ES6+) | Glassmorphism SPA, Dark/Light Mode, Canvas 2D voice orb |
| **Voice I/O** | Web Speech API (`SpeechRecognition`, `SpeechSynthesis`) | Browser speech-to-text with silence endpointing & chunked TTS |
| **Student Auth** | Firebase Authentication (JS SDK `10.14.1`) | Google Sign-In, Email/Password sign-up/login, password reset |
| **Backend** | Python `3.11+`, FastAPI `0.115.12`, Uvicorn `0.34.2` | Async-capable REST API, CORS middleware, Pydantic validation |
| **LLM** | Groq SDK `0.23.1` (`openai/gpt-oss-120b`) | Grounded Q&A, summaries, MCQ quizzes, and Q&A flashcards |
| **Embeddings** | `sentence-transformers` `3.4.1` (`all-MiniLM-L6-v2`) | 384-d normalized semantic vector embeddings |
| **Vector DB** | ChromaDB `0.6.3` | Persistent cosine HNSW vector storage (`data/chroma_db`) |
| **Relational DB** | SQLite (`sqlite3`, WAL mode) | `data/drive.db` (subjects/docs) & `data/productivity.db` (user data) |
| **Doc Parsing** | `pypdf` `5.4.0`, `python-docx` `1.1.2` | Text extraction from PDF and Word files |
| **Admin Auth** | `itsdangerous` `2.2.0`, `pydantic-settings` `2.8.1` | 8-hour signed admin bearer tokens & `.env` loading |
| **Testing** | `pytest` `8.3.5`, `httpx` `0.28.1` | Automated unit and FastAPI integration test suite |

---

## 4. Key Features

1. **Ask a Question (RAG)**: Answers student queries from uploaded department notes with Markdown formatting, source citations, and optional downloadable PDF cards.
2. **Voice Assistant**: Click the microphone or neon orb to speak; automatic silence endpointing submits the question and reads the response aloud when Auto-speak is enabled.
3. **Summarize Notes**: Interactive subject selection (or *All Uploaded Notes*) generating structured exam-ready summaries.
4. **Generate Quiz**: Subject-based or auto-selected interactive MCQ quiz with instant scoring and explanations.
5. **Subject-Wise Study Materials**: Google Drive-style folder browser with Grid/List views, search, Blob PDF preview modal, and download.
6. **Voice-Based VTU 2022 SGPA Calculator**: Conversational Semester 5 SGPA calculator supporting `8` compulsory subjects (`22` credits) and `1` zero-credit optional subject (`NSS`, `Physical Education`, or `Yoga`).
7. **Pomodoro Study Timer**: `25m` study / `5m` short break / `15m` long break (after 4 sessions) with elapsed-time accuracy across inactive tabs and audio chime.
8. **Student To-Do List**: Per-user tasks with subject, category, priority (`High`/`Medium`/`Low`), due date, overdue indicator, completion %, filter, and sort.
9. **Bookmark AI Answers**: Save/unsave AI responses with original question, timestamp, search, copy, and link back to conversation.
10. **Dark Mode / Light Mode**: Moon/Sun toggle with zero-flash initialization and CSS variable theming across all views.
11. **Chat History**: Auto-saved per-user conversations with search, reopen, delete, and clear-all confirmation.
12. **AI Flashcard Generator**: Generates `Easy`/`Medium`/`Hard` Q&A flashcards from uploaded subject/document notes with 3D flip, shuffle, and saved decks.

---

## 5. How RAG Works in This Application

1. **Ingestion (`backend/services/drive_service.py` & `document_service.py`)**: Uploaded PDF, DOCX, or TXT files are validated (`<= MAX_UPLOAD_MB`), saved to `data/subject_drive/`, extracted to plain text, split into chunks, embedded with `all-MiniLM-L6-v2`, and stored in ChromaDB with `subject_id` and `filename` metadata.
2. **Retrieval (`backend/services/rag_service.py`)**: Incoming queries are checked for document-download intent (`_is_document_request()`). Standard questions are embedded and matched against ChromaDB (scoped to the detected subject when mentioned) using cosine distance (`<= 0.95`, fallback `<= 1.35`).
3. **Generation (`backend/services/llm_service.py`)**: Retrieved passages are passed to Groq (`openai/gpt-oss-120b`) with `SYSTEM_PROMPT`, which restricts the model to the supplied context and avoids hallucinating outside facts.

---

## 6. Project Folder Structure

```text
AIML-Voice-Assistant/
├── backend/
│   ├── config.py                # Pydantic settings (.env loader)
│   ├── main.py                  # FastAPI app, CORS, global error handler, routers
│   ├── requirements.txt         # Pinned Python dependencies
│   ├── database/
│   │   ├── drive_db.py          # SQLite Subject-Wise Drive metadata
│   │   ├── productivity_db.py   # SQLite per-user Tasks, Bookmarks, History, Prefs, Decks
│   │   └── vector_store.py      # Persistent ChromaDB client & collection
│   ├── routes/                  # auth.py, chat.py, documents.py, drive.py, sgpa.py, productivity.py, flashcards.py
│   ├── services/                # document_service.py, drive_service.py, embedding_service.py, llm_service.py, rag_service.py
│   └── sgpa/                    # subject_database.py, grading_system.py, sgpa_calculator.py, sgpa_conversation.py
├── frontend/
│   ├── index.html               # Combined Login, Student Portal, Admin Portal
│   ├── css/                     # style.css, subject-drive.css, productivity.css
│   └── js/                      # app.js, chat.js, voice.js, orb.js, student-drive.js, subject-drive.js, sgpa.js, theme.js, pomodoro.js, todo.js, bookmarks.js, history.js, flashcards.js, firebase-config.js
├── tests/                       # Pytest suite (22 tests)
├── .env.example                 # Environment variable template
├── .gitignore
├── Dockerfile
├── Procfile
└── render.yaml
```

---

## 7. Installation & Local Setup

### Prerequisites
- Python **3.11**
- Google Chrome or Microsoft Edge (for Web Speech API voice input/output)
- A Groq API key from [console.groq.com](https://console.groq.com)

### Step-by-Step Installation
```powershell
# 1. Create and activate virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install pinned dependencies
pip install -r backend/requirements.txt

# 3. Configure environment variables
Copy-Item .env.example .env
# Edit .env and set GROQ_API_KEY, ADMIN_PASSWORD, and SESSION_SECRET
```

### Environment Variables (`.env`)
- `GROQ_API_KEY`: Your private Groq API key (never commit `.env`).
- `GROQ_MODEL`: Default `openai/gpt-oss-120b`.
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`: Admin Portal login credentials.
- `SESSION_SECRET`: Long random secret for signing admin tokens.
- `EMBEDDING_MODEL`: Default `sentence-transformers/all-MiniLM-L6-v2`.
- `RETRIEVAL_K`: Number of chunks retrieved (default `5`).
- `MAX_UPLOAD_MB`: Maximum upload size in MB (default `15`).
- `CORS_ORIGINS`: Comma-separated allowed frontend origins.

---

## 8. How to Run the Application

**Terminal 1 — Start FastAPI Backend:**
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```
- API Docs: `http://127.0.0.1:8000/docs`
- Health Check: `http://127.0.0.1:8000/api/health`

**Terminal 2 — Serve Frontend:**
```powershell
python -m http.server 5500 -d frontend
```
Open `http://127.0.0.1:5500` in Chrome or Edge.

### Running Tests
```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

---

## 9. Deployment Instructions (Render / Docker)

Because this application uses persistent SQLite databases (`data/drive.db`, `data/productivity.db`), ChromaDB (`data/chroma_db`), and uploaded files (`data/subject_drive`), deploy the backend on a container platform with **persistent disk storage** such as **Render** (via `render.yaml` + `Dockerfile`) or **Railway**.

1. Push the repository to GitHub (ensure `.env` is ignored and never committed).
2. In Render, create a **Blueprint** from `render.yaml` (which provisions the Docker web service with a persistent disk mounted at `/app/data` and health check `/api/health`).
3. Set secret environment variables in Render Dashboard: `GROQ_API_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`, and `CORS_ORIGINS` (set to your deployed frontend URL).
4. Deploy `frontend/` as a **Render Static Site** (or Netlify/Vercel static site) and add its domain to **Firebase Console → Authentication → Settings → Authorized domains**, and update `API_BASE` in `frontend/js/chat.js` to your deployed backend URL.

---

## 10. Security Practices
- Secrets (`GROQ_API_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`) are loaded strictly from `.env` via `pydantic-settings` and excluded by `.gitignore`.
- Admin endpoints require HMAC-signed bearer tokens (`itsdangerous`, 8-hour expiry).
- Student productivity endpoints scope and verify ownership by `X-User-Id`.
- Uploaded filenames are sanitized (`Path(...).name`) and size-capped (`MAX_UPLOAD_MB`), and unhandled exceptions return generic `500` JSON responses without leaking stack traces.

---

## 11. Troubleshooting, Limitations & Future Enhancements

- **Cannot reach backend at `http://127.0.0.1:8000`**: Confirm Uvicorn is running and wait ~10–30s on first startup while `all-MiniLM-L6-v2` warms up.
- **Voice recognition not working**: Use Chrome/Edge over `http://localhost:5500` or `http://127.0.0.1:5500` (not `file://`) and grant microphone permission.
- **Limitations**: Browser Web Speech API requires internet access; SGPA subject master currently includes Semester 5 only; `all-MiniLM-L6-v2` downloads on first run.
- **Future Enhancements**: Add Semesters 1–4 and 6–8 to `backend/sgpa/subject_database.py`, add offline Whisper STT fallback, and migrate SQLite to PostgreSQL for multi-instance scaling.

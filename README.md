# AI-Powered Voice-Enabled AIML Department Campus Assistant (RAG)

A beginner-friendly academic mini-project with a responsive HTML/CSS/JavaScript frontend and a FastAPI backend. It indexes PDF, DOCX and TXT department documents with Sentence-BERT embeddings, stores vectors in ChromaDB, and uses the Groq API to generate answers grounded in retrieved document passages.

> **Important:** The included AIML document is fictional demo content. Replace it with verified college/department documents. The app does not know your real college information until an administrator uploads it.

## 1. Architecture in simple words

1. A student types a question or speaks into the browser microphone.
2. Browser speech recognition (Web Speech API) converts speech into text.
3. FastAPI receives the question.
4. Sentence-BERT converts it into an embedding (a numerical representation of meaning).
5. ChromaDB finds similar passages from uploaded department files.
6. The retrieved passages are sent to Groq's LLM with strict instructions to answer only from those passages.
7. The answer and source filenames are shown in the chat.
8. Browser speech synthesis can read the answer aloud.

### Architecture diagram

```mermaid
flowchart TD
    A[Student] --> B{Input method}
    B -->|Text| D[Question text]
    B -->|Voice| C[Browser speech recognition]
    C --> D
    D --> E[FastAPI]
    E --> F[Sentence-BERT embedding]
    F --> G[ChromaDB semantic search]
    G --> H[Relevant document chunks]
    H --> I[Groq LLM]
    I --> J[Grounded answer + source filenames]
    J --> K[Chat interface]
    J --> L[Browser text-to-speech]
    M[Admin login] --> N[Document upload]
    N --> O[PDF/DOCX/TXT extraction]
    O --> P[Chunking + embeddings]
    P --> G
```

### Data flow

```mermaid
flowchart LR
    A[Upload file] --> B[Extract text]
    B --> C[Split into overlapping chunks]
    C --> D[Generate embeddings]
    D --> E[(ChromaDB)]
    F[Question] --> G[Question embedding]
    G --> H[Similarity search]
    E --> H
    H --> I[Context + question]
    I --> J[Groq]
    J --> K[Answer + sources]
```

## 2. Compatibility notes

- Target Python: **3.11** on Windows 11.
- Package versions are pinned in `backend/requirements.txt` to reduce dependency surprises.
- `sentence-transformers` downloads `all-MiniLM-L6-v2` the first time it is used. This needs internet and several hundred MB of disk space.
- ChromaDB stores its local vector database in `data/chroma_db`.
- Groq requires an API key. Without it, chat requests return a clear configuration error.
- Voice input uses browser Web Speech API; Chrome or Edge is recommended. Browser support and language availability vary. It may require internet and microphone permission.
- Voice output uses the browser's installed voices. Not every computer has a voice for every Indian language.
- Multilingual answering depends on the selected Groq model and quality of retrieved text. Speech recognition language options are not a guarantee of equal accuracy.
- For a college deployment, use HTTPS, a proper identity provider, rate limiting, backups, and a production secret manager.

## 3. Windows 11 setup

Open **PowerShell** in the extracted `aiml-campus-assistant` folder.

### Step A — Check Python

```powershell
py -3.11 --version
```

If Python 3.11 is not installed, install Python 3.11 and select **Add Python to PATH** during setup.

### Step B — Create and activate a virtual environment

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

If PowerShell blocks activation for this terminal, run:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

### Step C — Install packages

```powershell
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### Step D — Configure secrets

```powershell
Copy-Item .env.example .env
```

Open `.env` in VS Code or Notepad and set:
- `GROQ_API_KEY` to your own Groq API key.
- `ADMIN_PASSWORD` to a strong private password.
- `SESSION_SECRET` to a long random secret.

Never share `.env` or commit it to GitHub. The default admin username is `admin`; change it by setting `ADMIN_USERNAME`.

### Step E — Start backend

From the project root, with `.venv` activated:

```powershell
python -m uvicorn backend.main:app --reload
```

Expected: Uvicorn reports that it is running at `http://127.0.0.1:8000`.

Open API documentation: http://127.0.0.1:8000/docs  
Health check: http://127.0.0.1:8000/api/health

### Step F — Start frontend

Open a **second** PowerShell terminal in the project root:

```powershell
py -3.11 -m http.server 5500 --directory frontend
```

Open http://127.0.0.1:5500 in Chrome or Edge.

You can also open `frontend/index.html` directly for a quick look, but the local HTTP server is recommended for microphone permissions and predictable browser behavior.

## 4. First-run indexing

The administrator should:
1. Select **Admin dashboard** in the left sidebar.
2. Sign in using the credentials in `.env`.
3. Upload the official department PDF, DOCX, or TXT files.
4. Wait for indexing to finish.
5. Confirm the document and chunk counts are visible.
6. Ask questions whose answers are clearly present in those files.

The embedding model is downloaded the first time an upload is indexed. Keep the backend terminal open while this happens.

## 5. API endpoints

| Method | Endpoint | Purpose | Authentication |
|---|---|---|---|
| GET | `/api/health` | Health check | No |
| POST | `/api/chat` | Ask a RAG question | No |
| POST | `/api/admin/login` | Admin login | No |
| POST | `/api/documents/upload` | Upload and index file | Admin bearer token |
| GET | `/api/documents` | List indexed documents | Admin bearer token |
| DELETE | `/api/documents/{document_id}` | Delete a document | Admin bearer token |
| POST | `/api/documents/reindex` | Rebuild index from saved files | Admin bearer token |
| GET | `/api/documents/stats` | Knowledge-base statistics | Admin bearer token |

Interactive Swagger docs are available at `/docs`.

## 6. Sample test questions

The included `data/documents/sample_aiml_department.txt` is deliberately fictional. These questions are based only on that sample file. Expected answers are paraphrases, not fixed exact wording.

| # | Sample question | Expected answer |
|---:|---|---|
| 1 | What does AIML stand for? | Artificial Intelligence and Machine Learning. |
| 2 | What is the department's purpose? | It prepares students in AI, ML, data science and software development. |
| 3 | Which programming language is mentioned? | Python. |
| 4 | Is data structures included in learning areas? | Yes. |
| 5 | Is DBMS mentioned? | Yes, database management systems. |
| 6 | Which AI-related topics are listed? | AI, machine learning and deep learning. |
| 7 | How can students get academic guidance? | Contact their class teacher, faculty mentor or department office. |
| 8 | Where should official exam schedules be confirmed? | Through current college notices. |
| 9 | What should a project team do first? | Identify a real-world problem. |
| 10 | What should a project include after building a prototype? | Testing, documentation and presentation of results. |
| 11 | What types of events may the department conduct? | Technical talks, coding activities, project demonstrations, seminars and workshops. |
| 12 | Where can students find event dates? | Official department notices. |
| 13 | Does the sample document list real faculty phone numbers? | No. It intentionally does not provide real contact details. |
| 14 | Does the sample document provide a room number? | No. |
| 15 | Can the assistant confirm fee information from this sample? | No. It says fee information must be confirmed through current college notices. |

## 7. Testing

Run the included unit tests from the project root:

```powershell
pytest -q
```

Suggested manual acceptance test:
- `/api/health` returns status `ok`.
- Admin login accepts the configured credentials and rejects incorrect credentials.
- Upload a small TXT file and verify its chunk count.
- Upload a text-based PDF and a DOCX and verify indexing.
- Ask a question explicitly answered in a document; confirm source filename is shown.
- Ask an unrelated question; confirm the not-found response.
- Try microphone permission and recognition in Chrome/Edge.
- Use Read aloud and Stop via browser speech controls (the browser's system speech can be interrupted by starting another utterance).
- Delete a test document and verify it disappears from the list.

### Evaluation plan

Record at least 20 test questions with expected source passages and human-reviewed answers. Score:
- **Answer relevance:** human rating from 1–5 for correctness and usefulness.
- **Retrieval accuracy:** precision@k / recall@k using manually labelled relevant chunks.
- **Response time:** measure end-to-end latency and retrieval-only latency separately.
- **Speech recognition:** compare transcript with the spoken reference using word error rate (WER).
- **User experience:** ask 5–10 students to rate ease of use, clarity and trust on a 1–5 scale.

RAGAS can be added for context precision, context recall, faithfulness and answer relevancy. Create a labelled evaluation dataset (question, ground-truth answer, retrieved contexts) and follow the RAGAS version's current setup instructions before running it; do not interpret an automated score as proof of correctness.

## 8. Security notes and known limitations

- `.env` is ignored by Git. Never commit API keys or passwords.
- Admin endpoints require a signed bearer token that expires after 8 hours.
- This is an academic local-demo authentication mechanism, not a complete production identity system. Add HTTPS, login rate limiting, audit logging, secure password hashing and stronger deployment controls before public hosting.
- Uploads are limited by size and file extension. For a public deployment, also scan files for malware and enforce stricter content validation.
- The retrieval similarity threshold is a conservative starting point and should be calibrated against your own documents and test questions. A threshold that is too strict can reject valid answers; too loose can retrieve unrelated passages.
- Scanned PDFs may need OCR; this version extracts embedded PDF text and does not perform OCR.
- Chat history is held in browser memory for the current page session and is not persisted to a server database.
- The project uses browser STT/TTS instead of a server Whisper model to avoid a large additional installation. Browser support varies by OS/browser/language.
- The frontend API base URL is set to `http://127.0.0.1:8000` in `frontend/js/chat.js` and `app.js` admin requests. Change it for a different deployment.

## 9. Demonstration flow

1. Start backend and frontend in two terminals.
2. Open the web application.
3. Sign in to Admin dashboard and upload the demo text file or your verified department documents.
4. Return to Assistant and ask one of the sample questions.
5. Point out the source filename under the response.
6. Ask a question absent from the documents to demonstrate safe fallback behavior.
7. Demonstrate microphone input and Read aloud.
8. Show the admin document/chunk/vector counts and delete/reindex controls.

## 10. Future enhancements

- Add OCR for scanned PDFs.
- Add Whisper-based server transcription for more consistent browser-independent speech input.
- Add user roles and college single sign-on.
- Add persistent conversation history and feedback collection.
- Add per-document access permissions and document versioning.
- Add a multilingual embedding/reranking evaluation.
- Add RAGAS evaluation automation and a monitoring dashboard.

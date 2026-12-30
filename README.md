::: {align="center"}
# AI-Powered Voice-Enabled AIML Information Assistant

### A Voice- and Text-Based Academic Assistant Powered by Retrieval-Augmented Generation (RAG)

[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![JavaScript](https://img.shields.io/badge/Frontend-Vanilla%20JavaScript-F7DF1E?logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![Firebase](https://img.shields.io/badge/Auth-Firebase-FFCA28?logo=firebase&logoColor=black)](https://firebase.google.com/)
[![Groq](https://img.shields.io/badge/LLM-Groq-F55036)](https://groq.com/)
[![ChromaDB](https://img.shields.io/badge/Vector%20DB-ChromaDB-5B43D6)](https://www.trychroma.com/)
:::

------------------------------------------------------------------------

## Table of Contents

-   [Overview](#overview)
-   [Problem Statement](#problem-statement)
-   [Objectives](#objectives)
-   [Key Features](#key-features)
-   [System Architecture](#system-architecture)
-   [Application Workflow](#application-workflow)
-   [How RAG Works](#how-rag-works)
-   [Technology Stack](#technology-stack)
-   [Project Structure](#project-structure)
-   [Prerequisites](#prerequisites)
-   [Installation and Setup](#installation-and-setup)
-   [Environment Configuration](#environment-configuration)
-   [Running the Application](#running-the-application)
-   [Running Tests](#running-tests)
-   [Deployment](#deployment)
-   [Security Considerations](#security-considerations)
-   [Troubleshooting](#troubleshooting)
-   [Limitations](#limitations)
-   [Future Enhancements](#future-enhancements)
-   [Contributors](#contributors)

------------------------------------------------------------------------

## Overview

The **AI-Powered Voice-Enabled AIML Information Assistant** is an
academic assistant developed for the Artificial Intelligence and Machine
Learning (AIML) department. It enables students to interact with
department-approved learning materials through text and voice.

The application indexes faculty-uploaded PDF, DOCX, and TXT documents.
It uses Sentence-BERT embeddings and ChromaDB for semantic retrieval,
and the Groq language model to generate answers grounded in the
retrieved academic content.

In addition to question answering, the system provides study-support
features such as note summarization, interactive quizzes, AI-generated
flashcards, subject-wise study material access, and a voice-based VTU
2022 Scheme Semester 5 SGPA calculator.

## Problem Statement

Students often need to search through multiple lecture notes and
academic documents to find information, revise lengthy modules, and
prepare for examinations. Manually locating relevant content can be
time-consuming. General-purpose AI chatbots may also produce answers
that are not aligned with the department's prescribed learning
materials.

This project addresses these challenges by providing a centralized
academic assistant that retrieves information from administrator-managed
study resources and supports both voice-based and text-based
interaction.

## Objectives

-   Provide voice and text question answering grounded in uploaded
    department materials.
-   Generate structured summaries from selected subjects or all
    available study notes.
-   Create interactive, syllabus-oriented multiple-choice quizzes.
-   Generate question-and-answer flashcards from uploaded academic
    documents.
-   Organize study resources by subject and support document preview and
    download.
-   Provide a voice-based SGPA calculator for the VTU 2022 Scheme,
    currently covering Semester 5.
-   Support student productivity through task management, bookmarks,
    chat history, theme preferences, and a Pomodoro timer.

## Key Features

  -----------------------------------------------------------------------
  Feature                             Description
  ----------------------------------- -----------------------------------
  **RAG-based Question Answering**    Answers student questions using
                                      retrieved passages from uploaded
                                      department notes. Responses support
                                      Markdown formatting and source
                                      citations.

  **Voice Assistant**                 Supports browser-based speech
                                      recognition and speech synthesis.
                                      Silence endpointing can submit a
                                      spoken question automatically;
                                      response read-aloud is available
                                      with Auto-speak.

  **Note Summarization**              Generates structured, exam-oriented
                                      summaries for a selected subject or
                                      all uploaded notes.

  **Interactive Quiz**                Generates subject-based or
                                      automatically selected MCQs, with
                                      immediate scores and explanations.

  **Subject-Wise Study Materials**    Provides a folder-style resource
                                      browser with search, grid/list
                                      views, PDF preview, and downloads.

  **VTU 2022 SGPA Calculator**        Conversational voice-enabled
                                      calculator for Semester 5,
                                      including eight compulsory subjects
                                      (22 credits) and one zero-credit
                                      optional subject.

  **Pomodoro Study Timer**            Supports 25-minute study sessions,
                                      5-minute short breaks, and
                                      15-minute long breaks after four
                                      study sessions.

  **Student To-Do List**              Supports task subjects, categories,
                                      priorities, due dates, overdue
                                      status, completion percentage,
                                      filtering, and sorting.

  **Bookmark AI Answers**             Allows students to save answers
                                      with their questions and
                                      timestamps, search bookmarks, copy
                                      content, and return to
                                      conversations.

  **Chat History**                    Automatically saves user
                                      conversations and supports
                                      searching, reopening, deleting, and
                                      clearing history.

  **AI Flashcards**                   Generates Easy, Medium, and Hard
                                      question-and-answer cards from
                                      subject or document notes, with
                                      flip, shuffle, and saved-deck
                                      features.

  **Dark and Light Themes**           Provides theme switching with
                                      CSS-variable-based styling across
                                      the application.
  -----------------------------------------------------------------------

## System Architecture

The following diagram summarizes the major components described in the
project implementation.

``` mermaid
flowchart TB
    U[Student] --> FE[Frontend<br/>HTML, CSS and JavaScript]
    A[Administrator] --> FE

    FE --> AUTH[Firebase Authentication]
    FE --> API[FastAPI REST API]

    API --> ROUTES[API Routers]
    ROUTES --> DOC[Document and Drive Services]
    ROUTES --> RAG[RAG Service]
    ROUTES --> PROD[Productivity and Flashcard Services]
    ROUTES --> SGPA[SGPA Services]

    DOC --> PARSE[PDF / DOCX / TXT Extraction]
    PARSE --> EMB[Sentence-BERT Embeddings]
    EMB --> VDB[(ChromaDB)]

    RAG --> VDB
    RAG --> LLM[Groq LLM]
    LLM --> RAG

    DOC --> SQL[(SQLite Drive Database)]
    PROD --> PSQL[(SQLite Productivity Database)]

    RAG --> API
    PROD --> API
    SGPA --> API
    API --> FE
```

**Architecture notes:**

-   The frontend is a static HTML, CSS, and JavaScript application.
-   Firebase Authentication provides student authentication.
-   FastAPI exposes backend endpoints and coordinates application
    services.
-   ChromaDB stores document embeddings for semantic retrieval.
-   SQLite stores study-drive metadata and student productivity data.
-   Groq is used for language-model generation based on retrieved
    context.

## Application Workflow

### Document Ingestion and Knowledge-Base Creation

``` mermaid
flowchart TD
    A[Administrator uploads a document] --> B{Supported file type?}
    B -->|PDF, DOCX or TXT| C[Validate file and size]
    B -->|Unsupported| X[Reject upload]
    C --> D[Save document]
    D --> E[Extract text]
    E --> F[Split text into chunks]
    F --> G[Generate Sentence-BERT embeddings]
    G --> H[Store vectors and metadata in ChromaDB]
    H --> I[Update study-drive metadata in SQLite]
    I --> J[Document available for retrieval]
```

### Student Question-Answering Workflow

``` mermaid
flowchart TD
    A[Student enters or speaks a question] --> B[Frontend submits query]
    B --> C[FastAPI receives request]
    C --> D{Document download request?}
    D -->|Yes| E[Resolve requested study material]
    D -->|No| F[Generate query embedding]
    F --> G[Search ChromaDB]
    G --> H[Retrieve relevant passages]
    H --> I[Build context and prompt]
    I --> J[Send grounded request to Groq]
    J --> K[Generate answer]
    E --> L[Return file or download response]
    K --> M[Return answer and source information]
    L --> N[Display result in frontend]
    M --> N
    N --> O[Optional speech output]
```

## How RAG Works

The application uses a Retrieval-Augmented Generation pipeline to
provide answers based on uploaded academic resources.

### 1. Document Ingestion

Implemented in `backend/services/drive_service.py` and
`backend/services/document_service.py`.

1.  An administrator uploads a PDF, DOCX, or TXT file.
2.  The backend validates the file type and size against
    `MAX_UPLOAD_MB`.
3.  The file is stored under `data/subject_drive/`.
4.  Text is extracted from the document.
5.  Extracted text is divided into smaller chunks.
6.  The `all-MiniLM-L6-v2` Sentence-BERT model generates embeddings.
7.  The embeddings and metadata, including subject and filename
    information, are stored in ChromaDB.

### 2. Semantic Retrieval

Implemented in `backend/services/rag_service.py`.

1.  The incoming question is checked for document-download intent.
2.  For a normal question, the system generates a query embedding.
3.  ChromaDB searches for semantically similar document chunks.
4.  Retrieval can be scoped to a detected subject.
5.  The configured distance thresholds are used to select relevant
    passages.

### 3. Response Generation

Implemented in `backend/services/llm_service.py`.

1.  Retrieved passages are assembled into the prompt context.
2.  The request is sent to the configured Groq model.
3.  The system prompt instructs the model to answer using the supplied
    context.
4.  The generated answer is returned to the frontend.

``` mermaid
flowchart LR
    A[Uploaded academic documents] --> B[Text extraction]
    B --> C[Chunking]
    C --> D[Sentence-BERT embeddings]
    D --> E[(ChromaDB)]
    F[Student question] --> G[Query embedding]
    G --> H[Similarity search]
    E --> H
    H --> I[Retrieved context]
    I --> J[Groq language model]
    J --> K[Grounded response]
```

## Technology Stack

  -------------------------------------------------------------------------
  Layer                   Technology                Purpose
  ----------------------- ------------------------- -----------------------
  Frontend                HTML5, CSS3, Vanilla      Single-page interface,
                          JavaScript (ES6+)         responsive styling,
                                                    theme support, and
                                                    voice visualizer

  Voice Input/Output      Web Speech API            Browser speech-to-text
                          (`SpeechRecognition`,     and text-to-speech
                          `SpeechSynthesis`)        

  Student Authentication  Firebase Authentication,  Google sign-in,
                          JavaScript SDK 10.14.1    email/password
                                                    authentication, and
                                                    password reset

  Backend                 Python 3.11+, FastAPI     REST API, request
                          0.115.12, Uvicorn 0.34.2  validation, and CORS
                                                    middleware

  Language Model          Groq SDK 0.23.1,          Question answering,
                          `openai/gpt-oss-120b`     summaries, quizzes, and
                                                    flashcards

  Embeddings              `sentence-transformers`   384-dimensional
                          3.4.1, `all-MiniLM-L6-v2` normalized semantic
                                                    embeddings

  Vector Database         ChromaDB 0.6.3            Persistent vector
                                                    storage and similarity
                                                    search

  Relational Database     SQLite                    Study-drive metadata
                                                    and student
                                                    productivity records

  Document Parsing        `pypdf` 5.4.0,            PDF and Word document
                          `python-docx` 1.1.2       text extraction

  Admin Authentication    `itsdangerous`,           Signed admin bearer
                          `pydantic-settings`       tokens and
                                                    environment-based
                                                    configuration

  Testing                 `pytest`, `httpx`         Unit and API
                                                    integration testing
  -------------------------------------------------------------------------

## Project Structure

``` text
AIML-Voice-Assistant/
├── backend/
│   ├── config.py
│   ├── main.py
│   ├── requirements.txt
│   ├── database/
│   │   ├── drive_db.py
│   │   ├── productivity_db.py
│   │   └── vector_store.py
│   ├── routes/
│   │   ├── auth.py
│   │   ├── chat.py
│   │   ├── documents.py
│   │   ├── drive.py
│   │   ├── sgpa.py
│   │   ├── productivity.py
│   │   └── flashcards.py
│   ├── services/
│   │   ├── document_service.py
│   │   ├── drive_service.py
│   │   ├── embedding_service.py
│   │   ├── llm_service.py
│   │   └── rag_service.py
│   └── sgpa/
│       ├── subject_database.py
│       ├── grading_system.py
│       ├── sgpa_calculator.py
│       └── sgpa_conversation.py
├── frontend/
│   ├── index.html
│   ├── css/
│   │   ├── style.css
│   │   ├── subject-drive.css
│   │   └── productivity.css
│   └── js/
│       ├── app.js
│       ├── chat.js
│       ├── voice.js
│       ├── orb.js
│       ├── student-drive.js
│       ├── subject-drive.js
│       ├── sgpa.js
│       ├── theme.js
│       ├── pomodoro.js
│       ├── todo.js
│       ├── bookmarks.js
│       ├── history.js
│       ├── flashcards.js
│       └── firebase-config.js
├── tests/
├── .env.example
├── .gitignore
├── Dockerfile
├── Procfile
└── render.yaml
```

## Prerequisites

Before setting up the project, ensure that the following are installed:

-   Python 3.11 or later
-   `pip` and Python virtual-environment support
-   Google Chrome or Microsoft Edge for browser voice features
-   A Groq API key from [Groq Console](https://console.groq.com/)
-   Firebase project credentials and enabled authentication providers

## Installation and Setup

### 1. Clone the Repository

``` bash
git clone <YOUR_REPOSITORY_URL>
cd AIML-Voice-Assistant
```

Replace `<YOUR_REPOSITORY_URL>` with the actual Git repository URL.

### 2. Create a Virtual Environment

**Windows PowerShell:**

``` powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

**macOS / Linux:**

``` bash
python3 -m venv .venv
source .venv/bin/activate
```

### 3. Install Backend Dependencies

``` bash
pip install -r backend/requirements.txt
```

### 4. Configure Environment Variables

Copy the example environment file:

**Windows PowerShell:**

``` powershell
Copy-Item .env.example .env
```

**macOS / Linux:**

``` bash
cp .env.example .env
```

Edit `.env` and provide the required values. Refer to [Environment
Configuration](#environment-configuration).

### 5. Configure Firebase

1.  Open the Firebase Console and select your project.
2.  Enable the authentication providers used by the application.
3.  Configure the Firebase web-app settings in
    `frontend/js/firebase-config.js`.
4.  Add the local and deployed frontend domains to Firebase
    Authentication's authorized domains.

Do not place service-account private keys in frontend files.

## Environment Configuration

The backend reads configuration from `.env` using `pydantic-settings`.

  -------------------------------------------------------------------------------
  Variable                            Description
  ----------------------------------- -------------------------------------------
  `GROQ_API_KEY`                      Private API key used to access Groq. Keep
                                      it on the backend only.

  `GROQ_MODEL`                        Groq model identifier; the documented
                                      default is `openai/gpt-oss-120b`.

  `ADMIN_USERNAME`                    Administrator login username.

  `ADMIN_PASSWORD`                    Administrator login password.

  `SESSION_SECRET`                    Secret used to sign admin bearer tokens.
                                      Use a long, random value.

  `EMBEDDING_MODEL`                   Sentence-Transformers model; default is
                                      `sentence-transformers/all-MiniLM-L6-v2`.

  `RETRIEVAL_K`                       Number of document chunks retrieved;
                                      default is `5`.

  `MAX_UPLOAD_MB`                     Maximum permitted upload size in MB;
                                      default is `15`.

  `CORS_ORIGINS`                      Comma-separated list of permitted frontend
                                      origins.
  -------------------------------------------------------------------------------

**Important:** Never commit `.env` or expose `GROQ_API_KEY`,
`ADMIN_PASSWORD`, or `SESSION_SECRET` in client-side JavaScript or a
public repository.

## Running the Application

Start the backend and frontend in separate terminals.

### Terminal 1 --- Start the FastAPI Backend

``` bash
python -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```

Backend API documentation:

-   Swagger UI: `http://127.0.0.1:8000/docs`
-   Health check: `http://127.0.0.1:8000/api/health`

### Terminal 2 --- Serve the Frontend

From the project root:

``` bash
python -m http.server 5500 --directory frontend
```

Open the application in Chrome or Edge:

`http://127.0.0.1:5500`

Use the local HTTP server rather than opening `frontend/index.html`
directly with a `file://` URL. Browser voice features require microphone
permission and a supported browser.

## Running Tests

Run the test suite from the project root:

``` bash
python -m pytest -q
```

## Deployment

The backend uses persistent local data for SQLite databases, ChromaDB,
and uploaded study materials. Therefore, the deployment environment must
provide persistent storage mounted at the application's data directory.

The repository includes a `Dockerfile` and `render.yaml` intended to
support deployment on Render.

### Backend Deployment on Render

1.  Push the project repository to GitHub. Confirm that `.env` and other
    secrets are excluded.
2.  Create a new Blueprint in Render and connect the repository
    containing `render.yaml`.
3.  Review the service configuration and confirm that the persistent
    disk is mounted at `/app/data`.
4.  Add the required secret environment variables in the Render
    dashboard:
    -   `GROQ_API_KEY`
    -   `ADMIN_PASSWORD`
    -   `SESSION_SECRET`
    -   `CORS_ORIGINS`
5.  Set `CORS_ORIGINS` to the deployed frontend origin.
6.  Deploy the service and verify the `/api/health` endpoint.

### Frontend Deployment

The `frontend/` directory can be deployed as a static site using Render
Static Sites or another static hosting provider.

After deployment:

1.  Update the frontend API base URL (identified in the existing code,
    including `frontend/js/chat.js`) to the deployed backend URL.
2.  Add the deployed frontend domain to Firebase Authentication's
    authorized domains.
3.  Confirm that the backend CORS configuration permits the deployed
    frontend origin.
4.  Test login, document access, question answering, voice interaction,
    and productivity features.

### Persistent Storage Requirement

Ensure the following data locations are retained across backend restarts
and redeployments:

-   `data/drive.db`
-   `data/productivity.db`
-   `data/chroma_db/`
-   `data/subject_drive/`

A deployment without persistent storage may lose uploaded documents,
vector data, and locally stored application records.

## Security Considerations

The application includes the following safeguards, as described by its
implementation:

-   Sensitive backend configuration is loaded through environment
    settings.
-   Secret values should be excluded from version control through
    `.gitignore`.
-   Administrator endpoints use signed bearer tokens with an eight-hour
    expiry.
-   Student productivity endpoints scope records using the `X-User-Id`
    request header.
-   Uploaded filenames are sanitized using the file name component.
-   Upload size is limited through `MAX_UPLOAD_MB`.
-   Unhandled backend exceptions return generic error responses rather
    than exposing stack traces.

**Deployment checklist:**

-   Use strong, unique production values for `ADMIN_PASSWORD` and
    `SESSION_SECRET`.
-   Restrict `CORS_ORIGINS` to trusted frontend domains.
-   Review Firebase Authentication settings and database/security rules
    before public release.
-   Keep the Groq API key exclusively in backend environment variables.
-   Review how `X-User-Id` is established and validated in production; a
    client-supplied identifier must not be treated as proof of identity.

## Troubleshooting

  -----------------------------------------------------------------------
  Issue                   Possible Cause          Suggested Action
  ----------------------- ----------------------- -----------------------
  Backend is unreachable  Uvicorn is not running  Confirm the backend
  at `127.0.0.1:8000`     or startup is           terminal is active. On
                          incomplete              first startup, allow
                                                  time for the embedding
                                                  model to initialize.

  Voice recognition does  Unsupported browser,    Use Chrome or Edge
  not work                microphone permission   through the local HTTP
                          denied, or page opened  server and allow
                          using `file://`         microphone access.

  Groq requests fail      Missing or invalid API  Check `GROQ_API_KEY`
                          key, model              and `GROQ_MODEL` in the
                          configuration, or API   backend environment.
                          availability            

  Uploaded documents are  Application data is not Verify the persistent
  unavailable after       stored on persistent    disk mount and
  deployment              disk                    application data path.

  Frontend API requests   Incorrect API base URL  Check the deployed
  are blocked             or CORS origin          backend URL and
                                                  `CORS_ORIGINS`.
  -----------------------------------------------------------------------

## Limitations

-   Browser-based Web Speech API functionality depends on browser
    support and internet connectivity.
-   The SGPA subject database currently covers Semester 5 only.
-   The `all-MiniLM-L6-v2` embedding model may need to be downloaded
    during the first startup.
-   SQLite and local file storage require careful persistent-volume
    configuration and are not ideal for horizontally scaled
    multi-instance deployments.

## Future Enhancements

-   Extend the VTU SGPA subject database to Semesters 1--4 and 6--8.
-   Add an offline speech-to-text option using Whisper.
-   Migrate SQLite storage to PostgreSQL for improved multi-instance
    scalability.
-   Improve production identity verification and authorization across
    student-specific API endpoints.
-   Add further academic resources and subject coverage as department
    materials become available.

## Contributors

Add the project team members and their responsibilities below.

  Name                Role
  ------------------- -------------------------
  `<Team Member 1>`   `<Role / Contribution>`
  `<Team Member 2>`   `<Role / Contribution>`
  `<Team Member 3>`   `<Role / Contribution>`
  `<Team Member 4>`   `<Role / Contribution>`

------------------------------------------------------------------------

::: {align="center"}
**AI-Powered Voice-Enabled AIML Information Assistant**

*Making academic information more accessible through voice, semantic
search, and AI.*
:::

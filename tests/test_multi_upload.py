import io
import zipfile
from pathlib import Path

import pytest
from docx import Document as DocxDocument
from fastapi.testclient import TestClient

import backend.config as config
import backend.database.vector_store as vector_store
from backend.main import app
from backend.routes.auth import serializer
from backend.services import document_service, rag_service


def _make_pdf_bytes(text: str) -> bytes:
    """Build a minimal valid single-page PDF containing readable text."""
    escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode("latin-1")
    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
        f"4 0 obj << /Length {len(stream)} >> stream\n".encode("latin-1") + stream + b"\nendstream endobj\n",
        b"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    ]
    header = b"%PDF-1.4\n"
    offsets = []
    body = bytearray(header)
    for obj in objs:
        offsets.append(len(body))
        body.extend(obj)
    xref_pos = len(body)
    body.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("latin-1"))
    for off in offsets:
        body.extend(f"{off:010d} 00000 n \n".encode("latin-1"))
    body.extend(
        f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    )
    return bytes(body)


def _make_docx_bytes(text: str) -> bytes:
    buf = io.BytesIO()
    doc = DocxDocument()
    doc.add_paragraph(text)
    doc.save(buf)
    return buf.getvalue()


def _make_pptx_bytes(text: str) -> bytes:
    buf = io.BytesIO()
    slide_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        "<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r>"
        f"<a:t>{text}</a:t>"
        "</a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"
    )
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("ppt/slides/slide1.xml", slide_xml)
    return buf.getvalue()


def _fake_embed(texts: list[str]) -> list[list[float]]:
    vectors = []
    for t in texts:
        low = t.lower()
        v = [
            1.0 if "neural" in low or "pdf" in low else 0.1,
            1.0 if "compiler" in low or "docx" in low else 0.1,
            1.0 if "cloud" in low or "pptx" in low else 0.1,
            0.3,
        ]
        norm = sum(x * x for x in v) ** 0.5
        vectors.append([x / norm for x in v])
    return vectors


@pytest.fixture()
def isolated_kb(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "DOCUMENTS_DIR", tmp_path / "documents")
    monkeypatch.setattr(config, "CHROMA_DIR", tmp_path / "chroma_db")
    monkeypatch.setattr(config, "DRIVE_DB_PATH", tmp_path / "drive.db")
    monkeypatch.setattr(config, "DRIVE_STORAGE_DIR", tmp_path / "subject_drive")
    monkeypatch.setattr(vector_store, "CHROMA_DIR", tmp_path / "chroma_db")
    vector_store._client = None
    vector_store._collection = None

    monkeypatch.setattr(document_service, "embed_texts", _fake_embed)
    monkeypatch.setattr(rag_service, "embed_texts", _fake_embed)
    monkeypatch.setattr(
        rag_service,
        "generate_answer",
        lambda q, ctx, hist: f"Grounded reply: {ctx[:150]}",
    )

    with TestClient(app) as client:
        token = serializer.dumps({"username": config.settings.admin_username})
        headers = {"Authorization": f"Bearer {token}"}
        yield client, headers

    vector_store._client = None
    vector_store._collection = None


def test_single_pdf_upload_backward_compatible(isolated_kb):
    client, headers = isolated_kb
    res = client.post(
        "/api/documents/upload",
        files={"file": ("unit1.pdf", _make_pdf_bytes("Neural network backpropagation basics."), "application/pdf")},
        headers=headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["filename"] == "unit1.pdf"
    assert data["chunks"] == 1

    # Re-uploading exact same file does not create duplicate records
    dup = client.post(
        "/api/documents/upload",
        files={"file": ("unit1.pdf", _make_pdf_bytes("Neural network backpropagation basics."), "application/pdf")},
        headers=headers,
    )
    assert dup.status_code == 200
    docs = client.get("/api/documents", headers=headers).json()["documents"]
    assert len(docs) == 1


def test_five_pdfs_simultaneous_multi_upload(isolated_kb):
    client, headers = isolated_kb
    payload = [
        ("files", (f"lecture_{i}.pdf", _make_pdf_bytes(f"Lecture {i} neural models."), "application/pdf"))
        for i in range(1, 6)
    ]
    res = client.post("/api/documents/upload", files=payload, headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 5
    assert body["uploaded_count"] == 5
    assert body["failed_count"] == 0

    docs = client.get("/api/documents", headers=headers).json()["documents"]
    assert len(docs) == 5


def test_mixed_formats_partial_failure_and_rag_retrieval(isolated_kb):
    client, headers = isolated_kb
    payload = [
        ("files", ("notes.pdf", _make_pdf_bytes("Neural network architectures overview."), "application/pdf")),
        ("files", ("syllabus.docx", _make_docx_bytes("Compiler design lexical analysis."), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")),
        ("files", ("slides.pptx", _make_pptx_bytes("Cloud computing virtualization lecture."), "application/vnd.openxmlformats-officedocument.presentationml.presentation")),
        ("files", ("bad.exe", b"MZ-invalid", "application/octet-stream")),
        ("files", ("readme.txt", b"General department lab guidelines.", "text/plain")),
    ]
    res = client.post("/api/documents/upload", files=payload, headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 5
    assert body["uploaded_count"] == 4
    assert body["failed_count"] == 1

    failed = [r for r in body["results"] if r["status"] == "failed"]
    assert failed[0]["filename"] == "bad.exe"
    assert "Only PDF, DOCX, PPTX and TXT" in failed[0]["error"]

    # All 4 valid documents appear in Knowledge Base
    docs = client.get("/api/documents", headers=headers).json()["documents"]
    assert len(docs) == 4

    # Chatbot retrieves content from newly uploaded documents
    chat_res = client.post("/api/chat", json={"question": "What does the docx say about compiler lexical analysis?"})
    assert chat_res.status_code == 200
    assert chat_res.json()["found"] is True
    assert "syllabus.docx" in chat_res.json()["sources"]


def test_multi_upload_requires_admin_auth(isolated_kb):
    client, _ = isolated_kb
    res = client.post(
        "/api/documents/upload",
        files=[("files", ("a.txt", b"hello world", "text/plain"))],
    )
    assert res.status_code == 401

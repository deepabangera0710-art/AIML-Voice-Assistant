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
    """Deterministic unit-ish vectors for fast isolated ChromaDB tests."""
    vectors = []
    for t in texts:
        low = t.lower()
        v = [
            1.0 if ("machine" in low or "decision" in low or "supervised" in low) else 0.05,
            1.0 if ("network" in low or "tcp" in low or "osi" in low) else 0.05,
            1.0 if ("database" in low or "sql" in low or "normalization" in low) else 0.05,
            0.2,
        ]
        norm = sum(x * x for x in v) ** 0.5
        vectors.append([x / norm for x in v])
    return vectors


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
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
        lambda q, ctx, hist: f"Answer based on context: {ctx[:120]}",
    )

    with TestClient(app) as client:
        token = serializer.dumps({"username": config.settings.admin_username})
        headers = {"Authorization": f"Bearer {token}"}
        yield client, headers, tmp_path

    vector_store._client = None
    vector_store._collection = None


def test_drive_requires_admin_auth(isolated_env):
    client, _, _ = isolated_env
    res = client.get("/api/drive/subjects")
    assert res.status_code == 401
    res_bad = client.get("/api/drive/subjects", headers={"Authorization": "Bearer invalid"})
    assert res_bad.status_code == 401
    res_create = client.post("/api/drive/subjects", json={"subject_name": "AI"})
    assert res_create.status_code == 401


def test_subject_crud_and_case_insensitive_uniqueness(isolated_env):
    client, headers, _ = isolated_env

    r1 = client.post(
        "/api/drive/subjects",
        json={"subject_name": "Machine Learning", "subject_code": "BCS602", "description": "Core ML"},
        headers=headers,
    )
    assert r1.status_code == 200
    subj = r1.json()
    assert subj["subject_name"] == "Machine Learning"
    assert subj["subject_code"] == "BCS602"

    # Case-insensitive duplicate rejected
    dup = client.post(
        "/api/drive/subjects",
        json={"subject_name": "machine learning"},
        headers=headers,
    )
    assert dup.status_code == 409

    # Upload a doc so we can verify rename propagates to ChromaDB and non-empty delete requires force
    up = client.post(
        f"/api/drive/subjects/{subj['subject_id']}/upload",
        files={"file": ("Unit 1.txt", b"Supervised learning uses labeled datasets.", "text/plain")},
        headers=headers,
    )
    assert up.status_code == 200
    doc = up.json()
    assert doc["processing_status"] == "indexed"
    assert doc["chunks"] == 1

    # Rename subject
    ren = client.put(
        f"/api/drive/subjects/{subj['subject_id']}",
        json={"subject_name": "Applied Machine Learning"},
        headers=headers,
    )
    assert ren.status_code == 200
    assert ren.json()["subject_name"] == "Applied Machine Learning"

    # Verify ChromaDB metadata reflects renamed subject
    col = vector_store.get_collection()
    vec_meta = col.get(where={"document_id": doc["document_id"]}, include=["metadatas"])["metadatas"][0]
    assert vec_meta["subject_name"] == "Applied Machine Learning"

    # Non-empty delete without force returns 409
    del_no_force = client.delete(f"/api/drive/subjects/{subj['subject_id']}", headers=headers)
    assert del_no_force.status_code == 409

    # Delete with force=true removes subject, doc, and vectors
    del_force = client.delete(f"/api/drive/subjects/{subj['subject_id']}?force=true", headers=headers)
    assert del_force.status_code == 200
    assert del_force.json()["deleted_documents"] == 1
    assert col.count() == 0


def test_upload_formats_validation_and_failed_indexing_retention(isolated_env):
    client, headers, tmp_path = isolated_env
    subj = client.post(
        "/api/drive/subjects",
        json={"subject_name": "Operating Systems"},
        headers=headers,
    ).json()
    sid = subj["subject_id"]

    # Unsupported extension rejected
    bad_ext = client.post(
        f"/api/drive/subjects/{sid}/upload",
        files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
        headers=headers,
    )
    assert bad_ext.status_code == 400

    # Path traversal filename sanitized safely
    trav = client.post(
        f"/api/drive/subjects/{sid}/upload",
        files={"file": ("../../evil/Unit1.txt", b"Process scheduling and deadlocks.", "text/plain")},
        headers=headers,
    )
    assert trav.status_code == 200
    assert trav.json()["document_name"] == "Unit1.txt"

    # Duplicate filename in same subject rejected safely
    dup = client.post(
        f"/api/drive/subjects/{sid}/upload",
        files={"file": ("unit1.txt", b"Duplicate attempt.", "text/plain")},
        headers=headers,
    )
    assert dup.status_code == 409

    # DOCX & PPTX upload + preview
    docx_res = client.post(
        f"/api/drive/subjects/{sid}/upload",
        files={"file": ("Module2.docx", _make_docx_bytes("Virtual memory and paging."), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
        headers=headers,
    )
    assert docx_res.status_code == 200
    assert docx_res.json()["processing_status"] == "indexed"

    pptx_res = client.post(
        f"/api/drive/subjects/{sid}/upload",
        files={"file": ("Slides.pptx", _make_pptx_bytes("Semaphore synchronization overview."), "application/vnd.openxmlformats-officedocument.presentationml.presentation")},
        headers=headers,
    )
    assert pptx_res.status_code == 200
    assert pptx_res.json()["processing_status"] == "indexed"

    preview_pptx = client.get(
        f"/api/drive/documents/{pptx_res.json()['document_id']}/preview",
        headers=headers,
    )
    assert preview_pptx.status_code == 200
    assert "Semaphore synchronization" in preview_pptx.json()["content"]

    # Whitespace-only TXT fails indexing, but preserves original file & record
    failed_res = client.post(
        f"/api/drive/subjects/{sid}/upload",
        files={"file": ("blank.txt", b"     ", "text/plain")},
        headers=headers,
    )
    assert failed_res.status_code == 200
    failed_doc = failed_res.json()
    assert failed_doc["processing_status"] == "failed"
    assert "No readable text" in failed_doc["processing_error"]
    saved_file = tmp_path / "subject_drive" / sid / failed_doc["storage_filename"]
    assert saved_file.exists()


def test_replace_move_delete_and_subject_scoped_rag(isolated_env):
    client, headers, _ = isolated_env

    ml = client.post("/api/drive/subjects", json={"subject_name": "Machine Learning"}, headers=headers).json()
    cn = client.post("/api/drive/subjects", json={"subject_name": "Computer Networks"}, headers=headers).json()

    ml_doc = client.post(
        f"/api/drive/subjects/{ml['subject_id']}/upload",
        files={"file": ("Unit 1.txt", b"Decision trees and random forests for supervised classification.", "text/plain")},
        headers=headers,
    ).json()

    cn_doc = client.post(
        f"/api/drive/subjects/{cn['subject_id']}/upload",
        files={"file": ("Unit 1.txt", b"TCP congestion control and OSI seven layer networking model.", "text/plain")},
        headers=headers,
    ).json()

    # Student asks for Computer Networks notes -> must NOT return Machine Learning Unit 1
    chat_cn = client.post("/api/chat", json={"question": "Give me Computer Networks Unit 1 notes."})
    assert chat_cn.status_code == 200
    docs_cn = chat_cn.json()["documents"]
    assert len(docs_cn) == 1
    assert docs_cn[0]["document_id"] == cn_doc["document_id"]
    assert docs_cn[0]["subject_name"] == "Computer Networks"

    # Student asks a RAG question about Machine Learning -> scoped to Machine Learning
    rag_ml = client.post("/api/chat", json={"question": "Explain decision trees in Machine Learning"})
    assert rag_ml.status_code == 200
    assert rag_ml.json()["found"] is True
    assert "Unit 1.txt" in rag_ml.json()["sources"]

    # Student download endpoint works for Subject-Wise Drive document
    dl = client.get(f"/api/documents/{cn_doc['document_id']}/download")
    assert dl.status_code == 200
    assert b"TCP congestion control" in dl.content

    # Replace ML doc -> stale text must vanish
    rep = client.post(
        f"/api/drive/documents/{ml_doc['document_id']}/replace",
        files={"file": ("Unit 1 Updated.txt", b"Gradient boosting and neural networks.", "text/plain")},
        headers=headers,
    )
    assert rep.status_code == 200
    assert rep.json()["document_name"] == "Unit 1 Updated.txt"
    col = vector_store.get_collection()
    stored_texts = col.get(where={"document_id": ml_doc["document_id"]}, include=["documents"])["documents"]
    assert len(stored_texts) == 1
    assert "Gradient boosting" in stored_texts[0]
    assert "Decision trees" not in stored_texts[0]

    # Move replaced ML doc to Computer Networks
    moved = client.post(
        f"/api/drive/documents/{ml_doc['document_id']}/move",
        json={"target_subject_id": cn["subject_id"]},
        headers=headers,
    )
    assert moved.status_code == 200
    assert moved.json()["subject_id"] == cn["subject_id"]
    moved_meta = col.get(where={"document_id": ml_doc["document_id"]}, include=["metadatas"])["metadatas"][0]
    assert moved_meta["subject_id"] == cn["subject_id"]
    assert moved_meta["subject_name"] == "Computer Networks"

    # Delete moved doc -> removed from ChromaDB
    del_doc = client.delete(f"/api/drive/documents/{ml_doc['document_id']}", headers=headers)
    assert del_doc.status_code == 200
    assert len(col.get(where={"document_id": ml_doc["document_id"]})["ids"]) == 0


def test_legacy_upload_and_reindex_preserve_subject_drive(isolated_env):
    client, headers, _ = isolated_env

    # Legacy upload
    leg = client.post(
        "/api/documents/upload",
        files={"file": ("dept_info.txt", b"AIML department handbook and office hours.", "text/plain")},
        headers=headers,
    )
    assert leg.status_code == 200

    # Drive upload
    dbms = client.post(
        "/api/drive/subjects",
        json={"subject_name": "Database Management Systems"},
        headers=headers,
    ).json()
    drv = client.post(
        f"/api/drive/subjects/{dbms['subject_id']}/upload",
        files={"file": ("SQL_Notes.txt", b"SQL joins and BCNF normalization.", "text/plain")},
        headers=headers,
    ).json()

    # Reindex all preserves both legacy and Subject-Wise Drive documents with subject metadata
    reidx = client.post("/api/documents/reindex", headers=headers)
    assert reidx.status_code == 200
    assert reidx.json()["documents"] == 2

    col = vector_store.get_collection()
    drv_meta = col.get(where={"document_id": drv["document_id"]}, include=["metadatas"])["metadatas"][0]
    assert drv_meta["subject_id"] == dbms["subject_id"]
    assert drv_meta["subject_name"] == "Database Management Systems"

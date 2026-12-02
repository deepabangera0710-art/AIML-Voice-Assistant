"""Tests for the 6 Student Productivity Features & Per-User Isolation."""

from unittest.mock import patch
import uuid
from fastapi.testclient import TestClient

from backend.main import app


def test_preferences_and_pomodoro_sessions():
    client = TestClient(app)
    suffix = uuid.uuid4().hex[:8]
    u1 = {"X-User-Id": f"student_u1_{suffix}"}
    u2 = {"X-User-Id": f"student_u2_{suffix}"}

    # Missing user id rejected
    assert client.get("/api/preferences").status_code == 401

    p1 = client.get("/api/preferences", headers=u1)
    assert p1.status_code == 200
    assert p1.json()["theme"] == "light"

    upd = client.put("/api/preferences", headers=u1, json={"theme": "dark", "study_minutes": 30})
    assert upd.status_code == 200
    assert upd.json()["theme"] == "dark"
    assert upd.json()["study_minutes"] == 30

    # User 2 still has default light theme
    assert client.get("/api/preferences", headers=u2).json()["theme"] == "light"

    before = client.get("/api/preferences", headers=u1).json()["completed_sessions"]
    sess = client.post("/api/pomodoro/sessions", headers=u1, json={"session_type": "study", "duration_minutes": 30, "completed": True})
    assert sess.status_code == 200
    assert sess.json()["preferences"]["completed_sessions"] == before + 1


def test_todo_crud_and_user_isolation():
    client = TestClient(app)
    u1 = {"X-User-Id": "todo_u1"}
    u2 = {"X-User-Id": "todo_u2"}

    created = client.post(
        "/api/tasks",
        headers=u1,
        json={"title": "Revise SEPM", "subject": "SEPM", "category": "Revision", "priority": "High", "due_date": "2026-12-10"},
    )
    assert created.status_code == 200
    tid = created.json()["task_id"]

    assert any(t["task_id"] == tid for t in client.get("/api/tasks", headers=u1).json()["tasks"])
    assert not any(t["task_id"] == tid for t in client.get("/api/tasks", headers=u2).json()["tasks"])

    # Ownership enforcement
    assert client.put(f"/api/tasks/{tid}", headers=u2, json={"completed": True}).status_code == 404
    assert client.delete(f"/api/tasks/{tid}", headers=u2).status_code == 404

    upd = client.put(f"/api/tasks/{tid}", headers=u1, json={"completed": True, "priority": "Low"})
    assert upd.status_code == 200
    assert upd.json()["completed"] is True
    assert upd.json()["priority"] == "Low"

    assert client.delete(f"/api/tasks/{tid}", headers=u1).status_code == 200


def test_bookmarks_dedupe_and_isolation():
    client = TestClient(app)
    u1 = {"X-User-Id": "bmk_u1"}
    u2 = {"X-User-Id": "bmk_u2"}

    b1 = client.post("/api/bookmarks", headers=u1, json={"question": "What is Waterfall?", "answer": "A sequential SDLC model."})
    assert b1.status_code == 200 and b1.json()["created"] is True
    bid = b1.json()["bookmark"]["bookmark_id"]

    # Duplicate prevented
    b2 = client.post("/api/bookmarks", headers=u1, json={"question": "What is Waterfall?", "answer": "A sequential SDLC model."})
    assert b2.status_code == 200 and b2.json()["created"] is False

    assert client.delete(f"/api/bookmarks/{bid}", headers=u2).status_code == 404
    assert client.delete(f"/api/bookmarks/{bid}", headers=u1).status_code == 200


def test_chat_history_crud():
    client = TestClient(app)
    u1 = {"X-User-Id": "hist_u1"}
    u2 = {"X-User-Id": "hist_u2"}
    cid = "conv_test_123"

    # Empty messages rejected
    assert client.put(f"/api/conversations/{cid}", headers=u1, json={"title": "Empty", "messages": []}).status_code == 400

    saved = client.put(
        f"/api/conversations/{cid}",
        headers=u1,
        json={"title": "What is Agile?", "messages": [{"role": "user", "content": "What is Agile?"}, {"role": "assistant", "content": "Iterative SDLC."}]},
    )
    assert saved.status_code == 200
    assert any(c["conversation_id"] == cid for c in client.get("/api/conversations", headers=u1).json()["conversations"])
    assert client.delete(f"/api/conversations/{cid}", headers=u2).status_code == 404
    assert client.delete(f"/api/conversations/{cid}", headers=u1).status_code == 200


def test_flashcards_generate_and_decks():
    client = TestClient(app)
    u1 = {"X-User-Id": "fc_u1"}
    u2 = {"X-User-Id": "fc_u2"}

    subjects = client.get("/api/drive/public/subjects").json().get("subjects", [])
    with_docs = [s for s in subjects if (s.get("document_count") or 0) > 0]
    if with_docs:
        sid = with_docs[0]["subject_id"]
        mock_json = '{"title": "Test Deck", "cards": [{"question": "Q1?", "answer": "A1."}, {"question": "Q2?", "answer": "A2."}]}'
        with patch("backend.routes.flashcards.generate_flashcards_json", return_value=mock_json):
            gen = client.post("/api/flashcards/generate", headers=u1, json={"subject_id": sid, "num_cards": 4, "difficulty": "Easy"})
            assert gen.status_code == 200
            assert len(gen.json()["cards"]) == 2

    deck = client.post(
        "/api/flashcards/decks",
        headers=u1,
        json={"title": "SEPM Deck", "subject_name": "SEPM", "difficulty": "Medium", "cards": [{"question": "Q?", "answer": "A."}]},
    )
    assert deck.status_code == 200
    did = deck.json()["deck_id"]
    assert client.delete(f"/api/flashcards/decks/{did}", headers=u2).status_code == 404
    assert client.delete(f"/api/flashcards/decks/{did}", headers=u1).status_code == 200

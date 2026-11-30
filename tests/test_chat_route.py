import logging

import pytest
from fastapi import HTTPException

from backend.routes import chat as chat_route


def test_unexpected_chat_error_is_logged_without_exposing_details(caplog, monkeypatch):
    def fail_answer(*args):
        raise ValueError("internal failure")

    monkeypatch.setattr(chat_route, "answer_question", fail_answer)

    with caplog.at_level(logging.ERROR, logger=chat_route.__name__):
        with pytest.raises(HTTPException) as exc_info:
            chat_route.chat(chat_route.ChatRequest(question="What is AIML?"))

    assert exc_info.value.status_code == 500
    assert exc_info.value.detail == "The assistant could not process this question. Check the server log."
    assert "Unexpected error while processing chat request" in caplog.text
    assert "internal failure" in caplog.text

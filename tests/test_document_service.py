from backend.services.document_service import split_text, extract_text

def test_split_text_returns_content():
    text = "AIML department " * 200
    chunks = split_text(text, chunk_size=150, overlap=20)
    assert len(chunks) > 1
    assert all(chunks)

def test_extract_txt():
    result = extract_text("sample.txt", b"Hello AIML")
    assert result == "Hello AIML"

from fastapi import APIRouter, HTTPException, Header, Depends
from pydantic import BaseModel
from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired
from backend.config import settings

router = APIRouter(prefix="/api/admin", tags=["admin"])
serializer = URLSafeTimedSerializer(settings.session_secret, salt="aiml-admin-session")

class LoginRequest(BaseModel):
    username: str
    password: str

class LoginResponse(BaseModel):
    token: str
    message: str

@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest):
    if payload.username != settings.admin_username or payload.password != settings.admin_password:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    return {"token": serializer.dumps({"username": payload.username}), "message": "Login successful"}

def require_admin(authorization: str | None = Header(default=None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Admin login required")
    try:
        data = serializer.loads(authorization[7:], max_age=8 * 60 * 60)
        if data.get("username") != settings.admin_username:
            raise HTTPException(status_code=401, detail="Invalid admin session")
    except (BadSignature, SignatureExpired):
        raise HTTPException(status_code=401, detail="Admin session expired. Please log in again.")
    return data["username"]

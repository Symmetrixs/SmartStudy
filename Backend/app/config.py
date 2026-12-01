import os
from pathlib import Path
from dotenv import load_dotenv

# Look for .env in a few likely locations:
#   1. Backend/.env              (if you keep a local copy here)
#   2. ../Docker/.env             (your actual setup — one level up, inside Docker/)
# load_dotenv() does NOT override already-set OS env vars, so order is safe.
_BACKEND_DIR = Path(__file__).resolve().parent.parent      # .../Backend
_PROJECT_ROOT = _BACKEND_DIR.parent                         # .../smartstudy

_candidates = [
    _BACKEND_DIR / ".env",
    _PROJECT_ROOT / "Docker" / ".env",
]

for _env_path in _candidates:
    if _env_path.exists():
        load_dotenv(dotenv_path=_env_path)
        break
else:
    # Fall back to default behaviour (current working directory) just in case
    load_dotenv()

class Config:
    # Flask
    SECRET_KEY          = os.getenv("FLASK_SECRET_KEY", "dev-secret-change-me")
    DEBUG               = os.getenv("FLASK_ENV", "development") == "development"

    # Supabase
    SUPABASE_URL        = os.getenv("SUPABASE_URL")
    SUPABASE_ANON_KEY   = os.getenv("SUPABASE_ANON_KEY")
    SUPABASE_SERVICE_KEY= os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    # Ollama (local LLM)
    OLLAMA_URL          = os.getenv("OLLAMA_URL", "http://localhost:11434")
    OLLAMA_MODEL        = os.getenv("OLLAMA_MODEL", "llama3")
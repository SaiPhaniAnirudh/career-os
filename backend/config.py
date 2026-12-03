import os
from dotenv import load_dotenv

load_dotenv()


class Config:
    SUPABASE_URL = os.environ.get("SUPABASE_URL", "").strip()
    SUPABASE_KEY = os.environ.get("SUPABASE_KEY", "").strip()
    SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "").strip()
    GROQ_MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    FLASK_ENV = os.environ.get("FLASK_ENV", "development").strip()
    MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_BYTES", 5 * 1024 * 1024))

    @classmethod
    def validate(cls):
        """Checks only the vars every request needs (Supabase). GROQ_API_KEY
        is intentionally not required here — the applications tracker and
        matcher work with zero AI configured; only interview routes need it,
        and llm_client.generate() checks for it at call time instead, so a
        missing key degrades to a clean 503 on just those routes rather than
        blocking the whole app from starting.
        """
        missing = [
            name
            for name in ("SUPABASE_URL", "SUPABASE_KEY")
            if not getattr(cls, name)
        ]
        if missing:
            raise RuntimeError(
                f"Missing required environment variables: {', '.join(missing)}. "
                "Copy .env.example to .env and fill them in."
            )

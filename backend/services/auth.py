from functools import wraps

from flask import request, g

from services.supabase_client import get_supabase
from services.errors import ApiError


def require_auth(view_func):
    """Verifies the Supabase-issued JWT in the Authorization header and
    attaches the authenticated user's id/token/metadata to `g`. Every module
    route other than health checks should be wrapped with this.
    """

    @wraps(view_func)
    def wrapper(*args, **kwargs):
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            raise ApiError("Missing or malformed Authorization header.", status_code=401)

        token = auth_header.removeprefix("Bearer ").strip()
        if not token:
            raise ApiError("Missing or malformed Authorization header.", status_code=401)

        sb = get_supabase()
        try:
            user_res = sb.auth.get_user(token)
        except Exception as exc:
            raise ApiError(f"Session verification failed: {exc}", status_code=401) from exc

        if not user_res or not user_res.user:
            raise ApiError("No active user found for this session token.", status_code=401)

        g.user_id = user_res.user.id
        g.user_token = token
        g.user_email = getattr(user_res.user, "email", None)
        g.user_metadata = getattr(user_res.user, "user_metadata", None) or {}
        return view_func(*args, **kwargs)

    return wrapper

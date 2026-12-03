from functools import lru_cache
from flask import has_app_context, g
from supabase import create_client, Client

from config import Config


@lru_cache(maxsize=1)
def _get_base_client() -> Client:
    """Returns a cached base Supabase client. Uses service role key if provided, else anon key.
    Note: never call `.postgrest.auth(user_token)` on this shared client —
    authenticated requests receive a request-scoped client instead so
    concurrent users cannot overwrite each other's PostgREST Authorization header.
    """
    Config.validate()
    url = Config.SUPABASE_URL.strip()
    key = (Config.SUPABASE_SERVICE_ROLE_KEY or Config.SUPABASE_KEY).strip()
    return create_client(url, key)


def get_supabase() -> Client:
    """Returns a thread-safe Supabase client.
    If a request context has a verified user token and no service role key is
    configured, returns a request-scoped client cached on `g._supabase_client`
    authenticated with the user's JWT so Postgres RLS sees `auth.uid() == user_id`
    without cross-request header races.
    """
    if (
        not Config.SUPABASE_SERVICE_ROLE_KEY
        and has_app_context()
        and getattr(g, "user_token", None)
    ):
        cached = getattr(g, "_supabase_client", None)
        if cached is not None:
            return cached

        Config.validate()
        client = create_client(Config.SUPABASE_URL.strip(), Config.SUPABASE_KEY.strip())
        client.postgrest.auth(g.user_token)
        g._supabase_client = client
        return client

    return _get_base_client()


def close_request_supabase(_exception=None) -> None:
    """Teardown hook that closes any request-scoped PostgREST httpx session."""
    if not has_app_context():
        return
    client = getattr(g, "_supabase_client", None)
    if client is not None:
        try:
            postgrest = getattr(client, "_postgrest", None)
            if postgrest is not None and getattr(postgrest, "session", None):
                postgrest.session.close()
        except Exception:
            pass
        g._supabase_client = None

import time
from collections import defaultdict, deque
from functools import wraps
from threading import Lock

from flask import g, jsonify, request

_LOCK = Lock()
_BUCKETS = defaultdict(deque)


def reset_rate_limits():
    """Clears in-memory buckets (used in tests)."""
    with _LOCK:
        _BUCKETS.clear()


def rate_limit(max_requests=30, window_seconds=60, scope="default"):
    """Thread-safe sliding-window rate limiter keyed by authenticated user_id or IP."""

    def decorator(view_func):
        @wraps(view_func)
        def wrapper(*args, **kwargs):
            identity = getattr(g, "user_id", None) or request.remote_addr or "anon"
            key = f"{scope}:{identity}"
            now = time.monotonic()
            cutoff = now - window_seconds

            with _LOCK:
                q = _BUCKETS[key]
                while q and q[0] <= cutoff:
                    q.popleft()
                if len(q) >= max_requests:
                    retry_after = max(1, int(q[0] + window_seconds - now) + 1)
                    resp = jsonify({
                        "error": f"Rate limit exceeded ({max_requests} requests per {window_seconds}s). Please wait {retry_after}s and try again."
                    })
                    resp.status_code = 429
                    resp.headers["Retry-After"] = str(retry_after)
                    return resp
                q.append(now)

            return view_func(*args, **kwargs)

        return wrapper

    return decorator

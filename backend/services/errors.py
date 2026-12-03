import re
from flask import jsonify


class ApiError(Exception):
    """Raised for expected, user-facing errors (bad input, not found, etc.)."""

    def __init__(self, message, status_code=400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def extract_postgrest_error(err):
    """Extracts (code, message) from a PostgREST or generic exception."""
    code = str(getattr(err, "code", "") or "")
    msg = str(getattr(err, "message", "") or "")
    if not code and hasattr(err, "json"):
        try:
            payload = err.json()
            if isinstance(payload, dict):
                code = str(payload.get("code", "") or "")
                msg = str(payload.get("message", "") or "")
        except Exception:
            pass
    if not msg and getattr(err, "args", None):
        msg = str(err.args[0])
    if not msg:
        msg = str(err)
    return code, msg


def is_missing_column_error(err):
    """Returns True when an exception indicates an unknown DB/schema-cache column."""
    code, msg = extract_postgrest_error(err)
    lowered = msg.lower()
    return (
        code in {"42703", "PGRST204"}
        or "does not exist" in lowered
        or "could not find" in lowered
        or "schema cache" in lowered
    )


def extract_missing_column_name(err):
    """Best-effort extraction of the missing column name from Postgres/PostgREST errors."""
    _, msg = extract_postgrest_error(err)
    # PostgREST: "Could not find the 'follow_up_date' column of 'applications' in the schema cache"
    m = re.search(r"find the '([^']+)' column", msg)
    if m:
        return m.group(1)
    # Postgres: 'column "follow_up_date" of relation "applications" does not exist'
    m = re.search(r'column "([^"]+)"', msg)
    if m:
        return m.group(1)
    return None


def register_error_handlers(app):
    @app.errorhandler(ApiError)
    def handle_api_error(err):
        return jsonify({"error": err.message}), err.status_code

    @app.errorhandler(404)
    def handle_not_found(_err):
        return jsonify({"error": "Not found"}), 404

    @app.errorhandler(405)
    def handle_method_not_allowed(_err):
        return jsonify({"error": "Method not allowed"}), 405

    @app.errorhandler(413)
    def handle_payload_too_large(_err):
        return jsonify({"error": "Uploaded payload exceeds the 5 MB limit."}), 413

    try:
        from postgrest.exceptions import APIError as PostgrestError

        @app.errorhandler(PostgrestError)
        def handle_postgrest_error(err):
            app.logger.warning(f"PostgREST error: {err}")
            code, msg = extract_postgrest_error(err)
            if code == "42501":
                return jsonify({"error": "Database permission denied. Please log in again to refresh your credentials."}), 403
            if code == "22P02":
                return jsonify({"error": "Invalid identifier or value format."}), 400
            if code == "23505":
                return jsonify({"error": "A matching record already exists."}), 409
            if code in {"PGRST205", "PGRST204", "42703"} or "schema cache" in msg.lower():
                return jsonify({"error": f"Database schema mismatch: {msg}"}), 503
            return jsonify({"error": msg or "Database request failed."}), 500
    except ImportError:
        pass

    @app.errorhandler(Exception)
    def handle_unexpected_error(_err):
        # Never leak internals to the client; log server-side instead.
        app.logger.exception("Unhandled exception")
        return jsonify({"error": "Internal server error"}), 500

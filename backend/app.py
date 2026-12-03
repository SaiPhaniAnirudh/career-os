import os
from datetime import datetime, timezone

from flask import Flask, jsonify, request
from flask_cors import CORS

from config import Config
from services.errors import register_error_handlers
from services.supabase_client import get_supabase, close_request_supabase
from routes.applications import applications_bp
from routes.matching import matching_bp
from routes.interview import interview_bp
from routes.skill_gaps import skill_gaps_bp
from routes.peers import peers_bp
from routes.jobs import jobs_bp


def create_app():
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = Config.MAX_UPLOAD_BYTES

    default_origins = "http://localhost:5173,http://127.0.0.1:5173,https://career-os-two-woad.vercel.app"
    origins = [
        o.strip()
        for o in os.environ.get("ALLOWED_ORIGINS", default_origins).split(",")
        if o.strip()
    ]
    CORS(app, origins=origins, supports_credentials=True)

    register_error_handlers(app)
    app.teardown_appcontext(close_request_supabase)

    @app.after_request
    def apply_security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    app.register_blueprint(applications_bp)
    app.register_blueprint(matching_bp)
    app.register_blueprint(interview_bp)
    app.register_blueprint(skill_gaps_bp)
    app.register_blueprint(peers_bp)
    app.register_blueprint(jobs_bp)

    @app.get("/api/health")
    def health():
        ping_db = request.args.get("ping_db", "").lower() in ("true", "1", "yes")
        db_status = "skipped"
        if ping_db:
            try:
                sb = get_supabase()
                # Run lightweight query to touch Supabase and keep the project active
                sb.table("applications").select("id").limit(1).execute()
                db_status = "active"
            except Exception as exc:
                app.logger.warning("Health check DB ping failed: %s", exc)
                db_status = "error"

        return jsonify({
            "status": "ok",
            "version": "v2-deployed",
            "render": "awake",
            "supabase": db_status,
            "ai_configured": bool(Config.GROQ_API_KEY),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })

    return app


app = create_app()

if __name__ == "__main__":
    Config.validate()
    app.run(debug=Config.FLASK_ENV == "development", port=5000)

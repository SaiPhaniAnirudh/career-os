from flask import Blueprint, request, jsonify, g

from services.supabase_client import get_supabase
from services.errors import ApiError
from services.auth import require_auth
from services import llm_client

interview_bp = Blueprint("interview", __name__, url_prefix="/api/interview")

_INTERVIEWER_SYSTEM_PROMPT = (
    "You are a professional, encouraging technical interviewer. Ask one "
    "question at a time, tailored to the given job description or topic. Keep "
    "questions concise and focused. Do not answer your own questions."
)

_FEEDBACK_SYSTEM_PROMPT = (
    "You are an interview coach. Given a transcript, give structured, "
    "specific, constructive feedback: what was strong, what was missing "
    "(e.g. STAR structure, technical depth, edge cases), and one concrete tip. "
    "Keep it under 220 words."
)

_ALLOWED_DIFFICULTIES = {"junior", "mid", "senior", "staff"}
_ALLOWED_TYPES = {"mixed", "technical", "system_design", "behavioral"}


@interview_bp.get("/sessions")
@require_auth
def list_interview_sessions():
    """Returns the user's past interview sessions and feedback."""
    user_id = g.user_id
    sb = get_supabase()
    res = (
        sb.table("interview_sessions")
        .select("id, jd_id, transcript, feedback, created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(15)
        .execute()
    )
    return jsonify(res.data)


@interview_bp.delete("/sessions/<session_id>")
@require_auth
def delete_interview_session(session_id):
    user_id = g.user_id
    sb = get_supabase()
    res = (
        sb.table("interview_sessions")
        .delete()
        .eq("id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not res.data:
        raise ApiError("Interview session not found.", status_code=404)
    return jsonify({"deleted": True})


@interview_bp.post("/start")
@require_auth
def start_interview():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    jd_id = body.get("jd_id") or None
    custom_topic = (body.get("custom_topic") or "").strip()[:300]
    difficulty = (body.get("difficulty") or "mid").strip().lower()
    interview_type = (body.get("interview_type") or "mixed").strip().lower()

    if difficulty not in _ALLOWED_DIFFICULTIES:
        difficulty = "mid"
    if interview_type not in _ALLOWED_TYPES:
        interview_type = "mixed"

    jd_text = None
    if jd_id:
        sb = get_supabase()
        jd_res = (
            sb.table("job_descriptions")
            .select("raw_text")
            .eq("id", jd_id)
            .eq("user_id", user_id)
            .execute()
        )
        if not jd_res.data:
            raise ApiError("Job description not found.", status_code=404)
        jd_text = jd_res.data[0]["raw_text"]

    style_clause = f"Difficulty level: {difficulty}. Interview focus: {interview_type.replace('_', ' ')}."

    if jd_text:
        prompt = (
            f"Job description:\n{jd_text[:3000]}\n\n"
            f"{style_clause}\n"
            "Ask the first interview question tailored to this role."
        )
    elif custom_topic:
        prompt = (
            f"Target role / focus topic: {custom_topic}\n"
            f"{style_clause}\n"
            "Ask the first interview question tailored to this role and topic."
        )
    else:
        prompt = f"{style_clause}\nAsk the first general software-engineering interview question."

    first_question = llm_client.generate(prompt, system=_INTERVIEWER_SYSTEM_PROMPT)

    transcript = [{"role": "interviewer", "content": first_question}]

    sb = get_supabase()
    res = (
        sb.table("interview_sessions")
        .insert({"user_id": user_id, "jd_id": jd_id, "transcript": transcript})
        .execute()
    )
    return jsonify(res.data[0]), 201


@interview_bp.post("/respond")
@require_auth
def respond_interview():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    session_id = body.get("session_id")
    answer = (body.get("answer") or "").strip()
    if not session_id or not answer:
        raise ApiError("'session_id' and 'answer' are required.")
    if len(answer) > 10_000:
        raise ApiError("Answer exceeds the 10,000-character limit.")

    sb = get_supabase()
    session_res = (
        sb.table("interview_sessions")
        .select("*")
        .eq("id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not session_res.data:
        raise ApiError("Interview session not found.", status_code=404)

    session = session_res.data[0]
    transcript = list(session.get("transcript") or [])
    transcript.append({"role": "candidate", "content": answer})

    # Re-attach JD context when available so follow-up questions stay grounded in the role
    jd_context = ""
    if session.get("jd_id"):
        try:
            jd_res = (
                sb.table("job_descriptions")
                .select("raw_text")
                .eq("id", session["jd_id"])
                .eq("user_id", user_id)
                .execute()
            )
            if jd_res.data:
                jd_context = f"Job description context:\n{jd_res.data[0]['raw_text'][:1200]}\n\n"
        except Exception:
            jd_context = ""

    history_text = "\n".join(f"{t['role']}: {t['content']}" for t in transcript[-16:])
    next_question = llm_client.generate(
        f"{jd_context}{history_text}\n\nAsk the next concise follow-up or new interview question, building naturally on the candidate's answer.",
        system=_INTERVIEWER_SYSTEM_PROMPT,
    )
    transcript.append({"role": "interviewer", "content": next_question})

    update_res = (
        sb.table("interview_sessions")
        .update({"transcript": transcript})
        .eq("id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    return jsonify(update_res.data[0])


@interview_bp.post("/feedback")
@require_auth
def generate_feedback():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    session_id = body.get("session_id")
    if not session_id:
        raise ApiError("'session_id' is required.")

    sb = get_supabase()
    session_res = (
        sb.table("interview_sessions")
        .select("*")
        .eq("id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not session_res.data:
        raise ApiError("Interview session not found.", status_code=404)

    session = session_res.data[0]
    transcript = session.get("transcript") or []
    candidate_turns = [t for t in transcript if t.get("role") == "candidate" and (t.get("content") or "").strip()]
    if not candidate_turns:
        raise ApiError("Answer at least one question before requesting feedback.")

    transcript_text = "\n".join(
        f"{t['role']}: {t['content']}" for t in transcript
    )
    feedback_text = llm_client.generate(
        transcript_text, system=_FEEDBACK_SYSTEM_PROMPT
    )

    update_res = (
        sb.table("interview_sessions")
        .update({"feedback": {"summary": feedback_text}})
        .eq("id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    return jsonify(update_res.data[0])

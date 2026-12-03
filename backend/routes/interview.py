import json
import re
from flask import Blueprint, request, jsonify, g

from services.supabase_client import get_supabase
from services.errors import ApiError, is_missing_column_error, extract_missing_column_name
from services.auth import require_auth
from services import llm_client
from services.rate_limit import rate_limit

interview_bp = Blueprint("interview", __name__, url_prefix="/api/interview")

_INTERVIEWER_SYSTEM_PROMPT = (
    "You are a professional, encouraging technical interviewer. Ask one "
    "question at a time, tailored to the given job description or topic. Keep "
    "questions concise and focused. Do not answer your own questions."
)

_FEEDBACK_SYSTEM_PROMPT = (
    "You are a senior technical interview coach. Evaluate the interview transcript "
    "and return ONLY valid JSON with exact keys:\n"
    '{"overall_score": <integer 0-100>, '
    '"dimensions": {"technical_depth": <1-5>, "problem_solving": <1-5>, "communication": <1-5>, "star_structure": <1-5>}, '
    '"summary": "<concise 120-200 word coaching summary covering strengths, gaps, and one concrete next step>"}'
)

_ALLOWED_DIFFICULTIES = {"junior", "mid", "senior", "staff"}
_ALLOWED_TYPES = {"mixed", "technical", "system_design", "behavioral"}
_CORE_SESSION_FIELDS = {"user_id", "jd_id", "transcript"}


def _insert_session_with_fallback(sb, row):
    candidate = dict(row)
    for _ in range(4):
        try:
            return sb.table("interview_sessions").insert(candidate).execute()
        except Exception as exc:
            if not is_missing_column_error(exc):
                raise
            missing_col = extract_missing_column_name(exc)
            if missing_col and missing_col in candidate and missing_col not in _CORE_SESSION_FIELDS:
                candidate.pop(missing_col, None)
            else:
                return sb.table("interview_sessions").insert({k: v for k, v in candidate.items() if k in _CORE_SESSION_FIELDS}).execute()
    return sb.table("interview_sessions").insert({k: v for k, v in row.items() if k in _CORE_SESSION_FIELDS}).execute()


def _parse_feedback_payload(raw_text):
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            parsed = json.loads(cleaned[start : end + 1])
            if isinstance(parsed, dict) and parsed.get("summary"):
                dims = parsed.get("dimensions") or {}
                safe_dims = {}
                for k in ("technical_depth", "problem_solving", "communication", "star_structure"):
                    try:
                        val = int(dims.get(k, 3))
                        safe_dims[k] = max(1, min(5, val))
                    except (TypeError, ValueError):
                        safe_dims[k] = 3
                try:
                    overall = max(0, min(100, int(parsed.get("overall_score", 70))))
                except (TypeError, ValueError):
                    overall = round(sum(safe_dims.values()) / 20 * 100)
                return {
                    "summary": str(parsed["summary"]).strip(),
                    "overall_score": overall,
                    "dimensions": safe_dims,
                }
    except Exception:
        pass
    return {"summary": (raw_text or "").strip()}


@interview_bp.get("/sessions")
@require_auth
def list_interview_sessions():
    """Returns the user's past interview sessions and feedback."""
    user_id = g.user_id
    sb = get_supabase()
    try:
        res = (
            sb.table("interview_sessions")
            .select("id, jd_id, title, difficulty, interview_type, transcript, feedback, created_at")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .limit(15)
            .execute()
        )
    except Exception as exc:
        if not is_missing_column_error(exc):
            raise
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
@rate_limit(max_requests=25, window_seconds=60, scope="interview")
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
        session_title = custom_topic or f"JD Practice ({difficulty.capitalize()})"
    elif custom_topic:
        prompt = (
            f"Target role / focus topic: {custom_topic}\n"
            f"{style_clause}\n"
            "Ask the first interview question tailored to this role and topic."
        )
        session_title = custom_topic[:100]
    else:
        prompt = f"{style_clause}\nAsk the first general software-engineering interview question."
        session_title = f"{interview_type.replace('_', ' ').title()} ({difficulty.capitalize()})"

    first_question = llm_client.generate(prompt, system=_INTERVIEWER_SYSTEM_PROMPT)

    transcript = [{"role": "interviewer", "content": first_question}]

    sb = get_supabase()
    res = _insert_session_with_fallback(
        sb,
        {
            "user_id": user_id,
            "jd_id": jd_id,
            "title": session_title,
            "difficulty": difficulty,
            "interview_type": interview_type,
            "transcript": transcript,
        },
    )
    return jsonify(res.data[0]), 201


@interview_bp.post("/respond")
@require_auth
@rate_limit(max_requests=40, window_seconds=60, scope="interview")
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
@rate_limit(max_requests=25, window_seconds=60, scope="interview")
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
    feedback_raw = llm_client.generate(
        transcript_text,
        system=_FEEDBACK_SYSTEM_PROMPT,
        temperature=0.4,
        json_mode=True,
    )
    feedback_obj = _parse_feedback_payload(feedback_raw)

    update_res = (
        sb.table("interview_sessions")
        .update({"feedback": feedback_obj})
        .eq("id", session_id)
        .eq("user_id", user_id)
        .execute()
    )
    return jsonify(update_res.data[0])

from datetime import date, datetime, timezone

from flask import Blueprint, request, jsonify, g

from services.supabase_client import get_supabase
from services.errors import ApiError, is_missing_column_error, extract_missing_column_name
from services.auth import require_auth

applications_bp = Blueprint("applications", __name__, url_prefix="/api/applications")

ALLOWED_STAGES = {"applied", "screening", "interview", "offer", "rejected", "withdrawn"}
CORE_APPLICATION_FIELDS = {"user_id", "company", "role", "stage", "deadline", "notes"}


def _parse_iso(dt_str):
    if not dt_str:
        return None
    try:
        clean = str(dt_str).replace("Z", "+00:00")
        return datetime.fromisoformat(clean)
    except Exception:
        return None


def _clean_opt_str(value, max_len=2000):
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned:
        return None
    return cleaned[:max_len]


def _validate_iso_date(value, field_name):
    cleaned = _clean_opt_str(value, max_len=32)
    if cleaned is None:
        return None
    try:
        date.fromisoformat(cleaned[:10])
    except ValueError as exc:
        raise ApiError(f"'{field_name}' must be a valid YYYY-MM-DD date.") from exc
    return cleaned[:10]


def _validate_http_url(value):
    cleaned = _clean_opt_str(value, max_len=2048)
    if cleaned is None:
        return None
    if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
        raise ApiError("Job URL must begin with http:// or https://")
    return cleaned


def _sanitize_timeline(value):
    if value is None:
        return []
    if not isinstance(value, list):
        raise ApiError("'timeline' must be a list of activity entries.")
    cleaned = []
    for item in value[:100]:
        if isinstance(item, dict):
            cleaned.append({
                "type": str(item.get("type") or "Note").strip()[:60],
                "content": str(item.get("content") or "").strip()[:1000],
                "date": str(item.get("date") or "").strip()[:40],
            })
    return cleaned


def _insert_with_column_fallback(sb, row):
    """Inserts an application row, stripping only unknown columns on schema mismatch."""
    candidate = dict(row)
    for _ in range(6):
        try:
            return sb.table("applications").insert(candidate).execute()
        except Exception as exc:
            if not is_missing_column_error(exc):
                raise
            missing_col = extract_missing_column_name(exc)
            if missing_col and missing_col in candidate and missing_col not in CORE_APPLICATION_FIELDS:
                candidate.pop(missing_col, None)
            else:
                candidate = {k: v for k, v in candidate.items() if k in CORE_APPLICATION_FIELDS}
                return sb.table("applications").insert(candidate).execute()
    return sb.table("applications").insert({k: v for k, v in row.items() if k in CORE_APPLICATION_FIELDS}).execute()


def _update_with_column_fallback(sb, application_id, user_id, updates):
    """Updates an application row, stripping only unknown columns on schema mismatch."""
    candidate = dict(updates)
    for _ in range(6):
        if not candidate:
            return None
        try:
            return (
                sb.table("applications")
                .update(candidate)
                .eq("id", application_id)
                .eq("user_id", user_id)
                .execute()
            )
        except Exception as exc:
            if not is_missing_column_error(exc):
                raise
            missing_col = extract_missing_column_name(exc)
            if missing_col and missing_col in candidate and missing_col not in CORE_APPLICATION_FIELDS:
                candidate.pop(missing_col, None)
            else:
                core_updates = {k: v for k, v in candidate.items() if k in CORE_APPLICATION_FIELDS}
                if not core_updates:
                    return None
                return (
                    sb.table("applications")
                    .update(core_updates)
                    .eq("id", application_id)
                    .eq("user_id", user_id)
                    .execute()
                )
    return None


@applications_bp.get("")
@require_auth
def list_applications():
    user_id = g.user_id
    sb = get_supabase()
    res = sb.table("applications").select("*").eq("user_id", user_id).order(
        "created_at", desc=True
    ).execute()
    return jsonify(res.data)


@applications_bp.get("/analytics")
@require_auth
def get_analytics():
    user_id = g.user_id
    sb = get_supabase()
    res = sb.table("applications").select("*").eq("user_id", user_id).execute()
    apps = res.data or []

    total = len(apps)
    stage_counts = {s: 0 for s in ALLOWED_STAGES}
    for a in apps:
        stage = a.get("stage")
        if stage in stage_counts:
            stage_counts[stage] += 1
        else:
            stage_counts["applied"] += 1

    # Progressive funnel counts (cumulative progression through the pipeline)
    reached_applied = total
    reached_screening = stage_counts["screening"] + stage_counts["interview"] + stage_counts["offer"]
    reached_interview = stage_counts["interview"] + stage_counts["offer"]
    reached_offer = stage_counts["offer"]

    conv_screening = round(100.0 * reached_screening / total, 1) if total > 0 else 0.0
    conv_interview = round(100.0 * reached_interview / reached_screening, 1) if reached_screening > 0 else 0.0
    conv_offer = round(100.0 * reached_offer / reached_interview, 1) if reached_interview > 0 else 0.0

    funnel = [
        {
            "stage": "Applied",
            "count": reached_applied,
            "conversion_from_prev": 100.0 if total > 0 else 0.0,
            "drop_off_pct": 0.0,
        },
        {
            "stage": "Screening",
            "count": reached_screening,
            "conversion_from_prev": conv_screening,
            "drop_off_pct": round(100.0 - conv_screening, 1) if total > 0 else 0.0,
        },
        {
            "stage": "Interview",
            "count": reached_interview,
            "conversion_from_prev": conv_interview,
            "drop_off_pct": round(100.0 - conv_interview, 1) if reached_screening > 0 else 0.0,
        },
        {
            "stage": "Offer",
            "count": reached_offer,
            "conversion_from_prev": conv_offer,
            "drop_off_pct": round(100.0 - conv_offer, 1) if reached_interview > 0 else 0.0,
        },
    ]

    now = datetime.now(timezone.utc)
    today_str = now.date().isoformat()
    active_apps = [a for a in apps if a.get("stage") not in ["rejected", "withdrawn"]]
    active_days_list = []
    recent_7_count = 0
    recent_30_count = 0
    overdue_followups = 0
    due_today_followups = 0
    upcoming_deadlines = 0

    locations = {}
    salaries = []

    for a in apps:
        is_active = a.get("stage") not in ["rejected", "withdrawn"]
        dt = _parse_iso(a.get("created_at"))
        if dt:
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            age_days = max(0, (now - dt).total_seconds() / 86400.0)
            if is_active:
                active_days_list.append(age_days)
            if age_days <= 7.0:
                recent_7_count += 1
            if age_days <= 30.0:
                recent_30_count += 1

        if is_active:
            f_date = (a.get("follow_up_date") or "")[:10]
            if f_date:
                if f_date < today_str:
                    overdue_followups += 1
                elif f_date == today_str:
                    due_today_followups += 1
            d_date = (a.get("deadline") or "")[:10]
            if d_date and d_date >= today_str:
                upcoming_deadlines += 1

        loc = (a.get("location") or "").strip()
        if loc:
            locations[loc] = locations.get(loc, 0) + 1

        sal = (a.get("salary") or "").strip()
        if sal:
            salaries.append(sal)

    avg_active_days = round(sum(active_days_list) / len(active_days_list), 1) if active_days_list else 0.0

    top_locations = sorted(
        [{"location": k, "count": v} for k, v in locations.items()],
        key=lambda x: x["count"],
        reverse=True,
    )[:5]

    return jsonify({
        "total_applications": total,
        "active_applications": len(active_apps),
        "stage_counts": stage_counts,
        "funnel": funnel,
        "metrics": {
            "overall_offer_rate": round(100.0 * stage_counts["offer"] / total, 1) if total > 0 else 0.0,
            "interview_rate": round(100.0 * reached_interview / total, 1) if total > 0 else 0.0,
            "average_active_days": avg_active_days,
            "recent_7_days": recent_7_count,
            "recent_30_days": recent_30_count,
            "has_salary_count": len(salaries),
            "overdue_followups": overdue_followups,
            "due_today_followups": due_today_followups,
            "upcoming_deadlines": upcoming_deadlines,
            "top_locations": top_locations,
        },
    })


@applications_bp.post("")
@require_auth
def create_application():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}

    company = _clean_opt_str(body.get("company"), max_len=200)
    role = _clean_opt_str(body.get("role"), max_len=200)
    if not company or not role:
        raise ApiError("Both 'company' and 'role' are required.")

    stage = body.get("stage", "applied")
    if stage not in ALLOWED_STAGES:
        raise ApiError(f"'stage' must be one of {sorted(ALLOWED_STAGES)}.")

    deadline = _validate_iso_date(body.get("deadline"), "deadline")
    follow_up_date = _validate_iso_date(body.get("follow_up_date"), "follow_up_date")
    salary = _clean_opt_str(body.get("salary"), max_len=120)
    location = _clean_opt_str(body.get("location"), max_len=160)
    url = _validate_http_url(body.get("url"))
    notes = _clean_opt_str(body.get("notes"), max_len=5000)
    timeline = _sanitize_timeline(body.get("timeline"))
    jd_id = _clean_opt_str(body.get("jd_id"), max_len=64)
    match_score = body.get("match_score")

    row = {
        "user_id": user_id,
        "company": company,
        "role": role,
        "stage": stage,
        "deadline": deadline,
        "notes": notes,
    }
    if salary is not None:
        row["salary"] = salary
    if location is not None:
        row["location"] = location
    if url is not None:
        row["url"] = url
    if follow_up_date is not None:
        row["follow_up_date"] = follow_up_date
    if timeline:
        row["timeline"] = timeline
    if jd_id:
        row["jd_id"] = jd_id
    if match_score is not None:
        try:
            row["match_score"] = round(float(match_score), 2)
        except (TypeError, ValueError):
            pass

    sb = get_supabase()
    res = _insert_with_column_fallback(sb, row)
    return jsonify(res.data[0]), 201


@applications_bp.patch("/<application_id>")
@require_auth
def update_application(application_id):
    user_id = g.user_id
    body = request.get_json(silent=True) or {}

    if "stage" in body and body["stage"] not in ALLOWED_STAGES:
        raise ApiError(f"'stage' must be one of {sorted(ALLOWED_STAGES)}.")

    updatable_fields = {
        "company", "role", "stage", "deadline", "notes", "salary",
        "location", "url", "follow_up_date", "timeline", "jd_id", "match_score",
    }
    updates = {}
    for k in updatable_fields:
        if k not in body:
            continue
        val = body[k]
        if k in {"company", "role"}:
            cleaned = _clean_opt_str(val, max_len=200)
            if not cleaned:
                raise ApiError(f"'{k}' cannot be empty.")
            updates[k] = cleaned
        elif k == "deadline":
            updates[k] = _validate_iso_date(val, "deadline")
        elif k == "follow_up_date":
            updates[k] = _validate_iso_date(val, "follow_up_date")
        elif k == "url":
            updates[k] = _validate_http_url(val)
        elif k == "timeline":
            updates[k] = _sanitize_timeline(val)
        elif k == "notes":
            updates[k] = _clean_opt_str(val, max_len=5000)
        elif k in {"salary", "location"}:
            updates[k] = _clean_opt_str(val, max_len=160)
        else:
            updates[k] = val

    if not updates:
        raise ApiError("No valid fields to update.")

    sb = get_supabase()
    res = _update_with_column_fallback(sb, application_id, user_id, updates)
    if res is None:
        return jsonify({"id": application_id, **updates})
    if not res.data:
        raise ApiError("Application not found.", status_code=404)
    return jsonify(res.data[0])


@applications_bp.delete("/<application_id>")
@require_auth
def delete_application(application_id):
    user_id = g.user_id
    sb = get_supabase()
    res = (
        sb.table("applications")
        .delete()
        .eq("id", application_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not res.data:
        raise ApiError("Application not found.", status_code=404)
    return jsonify({"deleted": True})

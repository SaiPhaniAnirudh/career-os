from flask import Blueprint, request, jsonify, g

from services.supabase_client import get_supabase
from services.errors import ApiError, is_missing_column_error, extract_missing_column_name
from services.auth import require_auth

peers_bp = Blueprint("peers", __name__, url_prefix="/api/peers")

_CORE_PEER_FIELDS = {"user_id", "target_role", "skills", "bio"}


def _resolve_display_name(body, contact_email):
    display_name = (body.get("display_name") or "").strip()
    if display_name:
        return display_name[:80]
    if contact_email and "@" in contact_email:
        return contact_email.split("@")[0].capitalize()[:80]
    meta = getattr(g, "user_metadata", None) or {}
    user_email = getattr(g, "user_email", None)
    fallback = (
        meta.get("full_name")
        or meta.get("name")
        or (user_email.split("@")[0].capitalize() if user_email else "Candidate")
    )
    return str(fallback)[:80]


def _save_profile_with_fallback(sb, existing_data, full_profile):
    candidate = dict(full_profile)
    for _ in range(6):
        try:
            if existing_data:
                return (
                    sb.table("peer_profiles")
                    .update(candidate)
                    .eq("user_id", full_profile["user_id"])
                    .execute()
                )
            return sb.table("peer_profiles").insert(candidate).execute()
        except Exception as exc:
            if not is_missing_column_error(exc):
                raise
            missing_col = extract_missing_column_name(exc)
            if missing_col and missing_col in candidate and missing_col not in _CORE_PEER_FIELDS:
                candidate.pop(missing_col, None)
            else:
                core_only = {k: v for k, v in candidate.items() if k in _CORE_PEER_FIELDS}
                if existing_data:
                    return (
                        sb.table("peer_profiles")
                        .update(core_only)
                        .eq("user_id", full_profile["user_id"])
                        .execute()
                    )
                return sb.table("peer_profiles").insert(core_only).execute()
    raise ApiError("Could not save peer profile due to schema mismatch.", status_code=503)


@peers_bp.get("/me")
@require_auth
def get_my_profile():
    user_id = g.user_id
    sb = get_supabase()
    res = sb.table("peer_profiles").select("*").eq("user_id", user_id).execute()
    profile = res.data[0] if res.data else None
    return jsonify(profile)


@peers_bp.post("/profile")
@require_auth
def save_profile():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}

    target_role = (body.get("target_role") or "").strip()[:150]
    if not target_role:
        raise ApiError("'target_role' is required.")

    skills = body.get("skills") or []
    if isinstance(skills, str):
        skills = [s.strip().lower() for s in skills.split(",") if s.strip()]
    elif isinstance(skills, list):
        skills = [str(s).strip().lower() for s in skills if str(s).strip()]
    else:
        skills = []
    # Deduplicate while preserving order, cap at 30
    skills = list(dict.fromkeys(skills))[:30]

    contact_email = (body.get("contact_email") or "").strip()[:200] or None
    display_name = _resolve_display_name(body, contact_email)

    full_profile = {
        "user_id": user_id,
        "display_name": display_name,
        "target_role": target_role,
        "skills": skills,
        "bio": (body.get("bio") or "").strip()[:1000],
        "target_company": (body.get("target_company") or "").strip()[:150],
        "experience_level": (body.get("experience_level") or "Mid-Level").strip()[:60],
        "availability": (body.get("availability") or "Flexible").strip()[:60],
        "contact_email": contact_email,
    }

    sb = get_supabase()
    existing = sb.table("peer_profiles").select("user_id").eq("user_id", user_id).execute()
    res = _save_profile_with_fallback(sb, existing.data, full_profile)

    return jsonify(res.data[0] if res.data else full_profile), 200


@peers_bp.get("")
@require_auth
def list_peers():
    """Discovers peer profiles (excluding current user).
    Calculates peer compatibility based on shared target roles, companies, and skills.
    """
    user_id = g.user_id
    sb = get_supabase()

    # Get current user's profile for matching
    my_res = sb.table("peer_profiles").select("*").eq("user_id", user_id).execute()
    my_profile = my_res.data[0] if my_res.data else None

    my_skills = set(my_profile.get("skills") or []) if my_profile else set()
    my_role = (my_profile.get("target_role") or "").lower() if my_profile else ""
    my_company = (my_profile.get("target_company") or "").lower() if my_profile else ""

    peers_res = (
        sb.table("peer_profiles")
        .select("*")
        .neq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(50)
        .execute()
    )

    peers = []
    for peer in peers_res.data:
        peer_skills = set(peer.get("skills") or [])
        peer_role = (peer.get("target_role") or "").lower()
        peer_company = (peer.get("target_company") or "").lower()

        score = 40.0  # Base common ground

        if my_role and peer_role:
            if my_role in peer_role or peer_role in my_role:
                score += 25.0

        if my_company and peer_company and my_company == peer_company:
            score += 15.0

        overlap = my_skills & peer_skills
        if my_skills or peer_skills:
            union = my_skills | peer_skills
            if union:
                score += round(20.0 * (len(overlap) / len(union)), 1)

        peer_with_score = dict(peer)
        peer_with_score["match_score"] = min(round(score, 1), 100.0)
        peer_with_score["shared_skills"] = sorted(list(overlap))
        peers.append(peer_with_score)

    peers.sort(key=lambda x: x["match_score"], reverse=True)
    return jsonify(peers)


@peers_bp.post("/connect")
@require_auth
def send_request():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    receiver_id = (body.get("receiver_id") or "").strip()
    message = (body.get("message") or "").strip()[:500]

    if not receiver_id:
        raise ApiError("'receiver_id' is required.")
    if receiver_id == user_id:
        raise ApiError("You cannot send a connection request to yourself.")

    sb = get_supabase()
    try:
        existing = (
            sb.table("peer_requests")
            .select("id, status")
            .eq("sender_id", user_id)
            .eq("receiver_id", receiver_id)
            .execute()
        )
        for row in existing.data or []:
            if row.get("status") == "pending":
                raise ApiError("A pending connection request already exists.", status_code=409)
            if row.get("status") == "accepted":
                raise ApiError("You are already connected with this peer.", status_code=409)

        res = (
            sb.table("peer_requests")
            .insert(
                {
                    "sender_id": user_id,
                    "receiver_id": receiver_id,
                    "message": message,
                    "status": "pending",
                }
            )
            .execute()
        )
        return jsonify(res.data[0] if res.data else {"sender_id": user_id, "receiver_id": receiver_id, "status": "pending"}), 201
    except ApiError:
        raise
    except Exception as exc:
        if "peer_requests" in str(exc):
            raise ApiError("Connection requests feature requires database migration (peer_requests table). Please run schema migration in Supabase SQL editor.", status_code=503) from exc
        raise


@peers_bp.get("/requests")
@require_auth
def list_requests():
    user_id = g.user_id
    sb = get_supabase()

    try:
        incoming_res = (
            sb.table("peer_requests")
            .select("id, sender_id, status, message, created_at")
            .eq("receiver_id", user_id)
            .order("created_at", desc=True)
            .execute()
        )
        outgoing_res = (
            sb.table("peer_requests")
            .select("id, receiver_id, status, message, created_at")
            .eq("sender_id", user_id)
            .order("created_at", desc=True)
            .execute()
        )

        incoming = [dict(r) for r in (incoming_res.data or [])]
        outgoing = [dict(r) for r in (outgoing_res.data or [])]

        # Batch enrich peer names/roles where available
        peer_ids = list({
            *(r.get("sender_id") for r in incoming if r.get("sender_id")),
            *(r.get("receiver_id") for r in outgoing if r.get("receiver_id")),
        })
        profiles_by_id = {}
        if peer_ids:
            try:
                prof_res = (
                    sb.table("peer_profiles")
                    .select("user_id, display_name, target_role, target_company")
                    .in_("user_id", peer_ids)
                    .execute()
                )
                for p in prof_res.data or []:
                    profiles_by_id[p["user_id"]] = p
            except Exception:
                pass

        for r in incoming:
            prof = profiles_by_id.get(r.get("sender_id"), {})
            r["peer_name"] = prof.get("display_name") or prof.get("target_role") or "Peer"
            r["peer_role"] = prof.get("target_role") or ""
            r["peer_company"] = prof.get("target_company") or ""

        for r in outgoing:
            prof = profiles_by_id.get(r.get("receiver_id"), {})
            r["peer_name"] = prof.get("display_name") or prof.get("target_role") or "Peer"
            r["peer_role"] = prof.get("target_role") or ""
            r["peer_company"] = prof.get("target_company") or ""

        return jsonify({"incoming": incoming, "outgoing": outgoing})
    except Exception:
        # Return empty requests if table does not yet exist
        return jsonify({"incoming": [], "outgoing": []})


@peers_bp.patch("/requests/<request_id>")
@require_auth
def respond_request(request_id):
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    status = body.get("status")

    if status not in ("accepted", "declined"):
        raise ApiError("'status' must be either 'accepted' or 'declined'.")

    sb = get_supabase()
    try:
        res = (
            sb.table("peer_requests")
            .update({"status": status})
            .eq("id", request_id)
            .eq("receiver_id", user_id)
            .execute()
        )
        if not res.data:
            raise ApiError("Request not found or unauthorized.", status_code=404)
        return jsonify(res.data[0])
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(f"Could not update request: {exc}", status_code=500) from exc

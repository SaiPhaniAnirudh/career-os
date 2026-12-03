from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
import html
import re
import time
from threading import Lock

import requests
from flask import Blueprint, jsonify, request, g

from services.auth import require_auth
from services.errors import ApiError
from services.rate_limit import rate_limit
from services.skill_matcher import extract_skills, normalize_token, score_skill_overlap
from services.supabase_client import get_supabase

jobs_bp = Blueprint("jobs", __name__, url_prefix="/api/jobs")

_CACHE_TTL_SECONDS = 900  # 15 minutes
_CACHE_LOCK = Lock()
_COLLECT_LOCK = Lock()
_FEED_CACHE = {}

_TAG_BREAK_RE = re.compile(r"<(?:br|/p|/div|/li|/h[1-6]|tr)[^>]*>", re.IGNORECASE)
_TAG_STRIP_RE = re.compile(r"<[^>]+>")
_MULTI_NL_RE = re.compile(r"\n{3,}")
_MULTI_SPACE_RE = re.compile(r"[ \t]{2,}")

_GREENHOUSE_BOARDS = [
    ("Stripe", "stripe"),
    ("Databricks", "databricks"),
    ("Razorpay", "razorpaysoftwareprivatelimited"),
    ("Zscaler", "zscaler"),
    ("MongoDB", "mongodb"),
    ("Rubrik", "rubrik"),
    ("Fivetran", "fivetran"),
    ("Glean", "gleanwork"),
    ("GitLab", "gitlab"),
    ("Twilio", "twilio"),
    ("Coinbase", "coinbase"),
    ("Cloudflare", "cloudflare"),
    ("Vercel", "vercel"),
    ("Figma", "figma"),
]

_ASHBY_BOARDS = [
    ("Supabase", "supabase"),
    ("Notion", "notion"),
    ("Linear", "linear"),
]

_LEVER_BOARDS = [
    ("Meesho", "meesho"),
    ("CRED", "cred"),
]

_INDIA_TERMS = (
    "india", "hyderabad", "bengaluru", "bangalore", "mumbai", "pune",
    "delhi", "ncr", "gurgaon", "gurugram", "noida", "chennai", "kolkata",
)


def reset_jobs_cache():
    with _CACHE_LOCK:
        _FEED_CACHE.clear()


def _strip_html(raw_html, max_chars=2400):
    if not raw_html:
        return ""
    unescaped = html.unescape(str(raw_html))
    text = _TAG_BREAK_RE.sub("\n", unescaped)
    text = _TAG_STRIP_RE.sub(" ", text)
    text = _MULTI_SPACE_RE.sub(" ", text)
    text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    text = _MULTI_NL_RE.sub("\n\n", text)
    return text[:max_chars]


def _classify_job_type(title, commitment=""):
    combined = f"{title} {commitment}".lower()
    if any(w in combined for w in ("intern", "internship", "co-op", "apprentice", "trainee")):
        return "internship"
    if any(w in combined for w in ("new grad", "university grad", "early career", "fresher", "junior", "entry level", "associate software")):
        return "new_grad"
    return "full_time"


def _location_flags(location_str, is_remote_flag=False):
    loc_lower = (location_str or "").lower()
    is_india = any(term in loc_lower for term in _INDIA_TERMS)
    is_hyderabad = "hyderabad" in loc_lower
    is_remote = bool(is_remote_flag) or "remote" in loc_lower or "worldwide" in loc_lower or "anywhere" in loc_lower
    return is_india, is_hyderabad, is_remote


def _normalize_job(
    *,
    external_id,
    title,
    company,
    board_slug,
    source,
    location,
    apply_url,
    posted_at="",
    description_text="",
    department="",
    salary="",
    job_type="",
    is_remote_flag=False,
    extra_tags=None,
):
    if not title or not apply_url or not (str(apply_url).startswith("http://") or str(apply_url).startswith("https://")):
        return None

    loc = (location or "").strip() or ("Remote" if is_remote_flag else "Unspecified")
    is_india, is_hyderabad, is_remote = _location_flags(loc, is_remote_flag=is_remote_flag)
    resolved_type = job_type or _classify_job_type(title, department)

    combined_text = " ".join(
        p for p in [title, company, department, description_text, " ".join(extra_tags or [])] if p
    )
    extracted = sorted(extract_skills(combined_text))
    if extra_tags:
        for t in extra_tags:
            nt = normalize_token(t)
            if nt and len(nt) > 1 and nt not in extracted:
                extracted.append(nt)

    snippet = (description_text or "").strip().replace("\n", " ")[:240]

    return {
        "id": f"{source.lower()}:{board_slug}:{external_id}",
        "external_id": str(external_id),
        "board_slug": board_slug,
        "source": source,
        "company": company,
        "title": title.strip(),
        "department": (department or "").strip(),
        "location": loc,
        "is_india": is_india,
        "is_hyderabad": is_hyderabad,
        "is_remote": is_remote,
        "job_type": resolved_type,
        "salary": (salary or "").strip() or None,
        "posted_at": str(posted_at or ""),
        "apply_url": str(apply_url).strip(),
        "snippet": snippet,
        "description_text": (description_text or "")[:1800],
        "has_full_jd": len((description_text or "").strip()) >= 120,
        "skills": extracted[:35],
    }


def _fetch_greenhouse_board(company_name, slug, include_content=False):
    url = f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs"
    if include_content:
        url += "?content=true"
    resp = requests.get(url, timeout=6, headers={"User-Agent": "CareerOS/1.0"})
    resp.raise_for_status()
    data = resp.json()
    raw_items = data.get("jobs") or []
    # Prioritize India, Hyderabad, and internship/new-grad roles before capping at 80
    def _gh_priority(item):
        loc_l = ((item.get("location") or {}).get("name") or "").lower()
        title_l = (item.get("title") or "").lower()
        return (
            1 if "hyderabad" in loc_l else 0,
            1 if any(t in loc_l for t in _INDIA_TERMS) else 0,
            1 if ("intern" in title_l or "new grad" in title_l or "university" in title_l) else 0,
        )

    prioritized = sorted(raw_items, key=_gh_priority, reverse=True)[:80]
    jobs = []
    for item in prioritized:
        loc = (item.get("location") or {}).get("name") or ""
        depts = ", ".join(d.get("name", "") for d in (item.get("departments") or []) if d.get("name"))
        desc = _strip_html(item.get("content")) if include_content and item.get("content") else ""
        job = _normalize_job(
            external_id=item.get("id"),
            title=item.get("title"),
            company=item.get("company_name") or company_name,
            board_slug=slug,
            source="Greenhouse",
            location=loc,
            apply_url=item.get("absolute_url"),
            posted_at=item.get("updated_at") or item.get("first_published") or "",
            description_text=desc,
            department=depts,
        )
        if job:
            jobs.append(job)
    return jobs


def _fetch_ashby_board(company_name, slug):
    url = f"https://api.ashbyhq.com/posting-api/job-board/{slug}"
    resp = requests.get(url, timeout=6, headers={"User-Agent": "CareerOS/1.0"})
    resp.raise_for_status()
    data = resp.json()
    raw_items = data.get("jobs") or []
    # Prioritize India, Hyderabad, and internship/new-grad roles before capping at 80
    def _gh_priority(item):
        loc_l = ((item.get("location") or {}).get("name") or "").lower()
        title_l = (item.get("title") or "").lower()
        return (
            1 if "hyderabad" in loc_l else 0,
            1 if any(t in loc_l for t in _INDIA_TERMS) else 0,
            1 if ("intern" in title_l or "new grad" in title_l or "university" in title_l) else 0,
        )

    prioritized = sorted(raw_items, key=_gh_priority, reverse=True)[:80]
    jobs = []
    for item in prioritized:
        if item.get("isListed") is False:
            continue
        raw_desc = item.get("descriptionPlain") or ""
        desc = raw_desc[:2400] if raw_desc else _strip_html(item.get("descriptionHtml"), max_chars=2400)
        job = _normalize_job(
            external_id=item.get("id"),
            title=item.get("title"),
            company=company_name,
            board_slug=slug,
            source="Ashby",
            location=item.get("location") or "",
            apply_url=item.get("applyUrl") or item.get("jobUrl"),
            posted_at=item.get("publishedAt") or "",
            description_text=desc,
            department=item.get("department") or item.get("team") or "",
            is_remote_flag=bool(item.get("isRemote")),
        )
        if job:
            jobs.append(job)
    return jobs


def _fetch_lever_board(company_name, slug):
    url = f"https://api.lever.co/v0/postings/{slug}?mode=json"
    resp = requests.get(url, timeout=6, headers={"User-Agent": "CareerOS/1.0"})
    resp.raise_for_status()
    data = resp.json()
    jobs = []
    for item in (data if isinstance(data, list) else [])[:80]:
        cats = item.get("categories") or {}
        loc = cats.get("location") or ", ".join(cats.get("allLocations") or [])
        raw_desc = item.get("descriptionPlain") or ""
        desc = raw_desc[:2400] if raw_desc else _strip_html(item.get("description"), max_chars=2400)
        job = _normalize_job(
            external_id=item.get("id"),
            title=item.get("text"),
            company=company_name,
            board_slug=slug,
            source="Lever",
            location=loc,
            apply_url=item.get("applyUrl") or item.get("hostedUrl"),
            posted_at=item.get("createdAt") or "",
            description_text=desc,
            department=cats.get("department") or cats.get("team") or "",
            is_remote_flag=(item.get("workplaceType") or "").lower() == "remote",
        )
        if job:
            jobs.append(job)
    return jobs


def _fetch_remotive():
    url = "https://remotive.com/api/remote-jobs?category=software-dev&limit=40"
    resp = requests.get(url, timeout=8, headers={"User-Agent": "CareerOS/1.0"})
    resp.raise_for_status()
    data = resp.json()
    jobs = []
    for item in (data.get("jobs") or []):
        desc = _strip_html(item.get("description"))
        job = _normalize_job(
            external_id=item.get("id"),
            title=item.get("title"),
            company=item.get("company_name") or "Remote Company",
            board_slug="remotive",
            source="Remotive",
            location=item.get("candidate_required_location") or "Worldwide (Remote)",
            apply_url=item.get("url"),
            posted_at=item.get("publication_date") or "",
            description_text=desc,
            department=item.get("category") or "",
            salary=item.get("salary") or "",
            is_remote_flag=True,
            extra_tags=item.get("tags") or [],
        )
        if job:
            jobs.append(job)
    return jobs


def _fetch_himalayas():
    url = "https://himalayas.app/jobs/api?limit=40"
    resp = requests.get(url, timeout=8, headers={"User-Agent": "CareerOS/1.0"})
    resp.raise_for_status()
    data = resp.json()
    jobs = []
    for item in (data.get("jobs") or []):
        locs = item.get("locationRestrictions") or []
        loc_str = ", ".join(locs) if locs else "Worldwide (Remote)"
        min_sal = item.get("minSalary")
        max_sal = item.get("maxSalary")
        curr = item.get("currency") or "USD"
        sal = f"{curr} {min_sal:,} - {max_sal:,}" if min_sal and max_sal else ""
        desc = _strip_html(item.get("description") or item.get("excerpt"))
        sen = " ".join(item.get("seniority") or [])
        job = _normalize_job(
            external_id=item.get("guid") or item.get("title"),
            title=item.get("title"),
            company=item.get("companyName") or "Remote Company",
            board_slug="himalayas",
            source="Himalayas",
            location=loc_str,
            apply_url=item.get("applicationLink") or item.get("guid"),
            posted_at=item.get("pubDate") or "",
            description_text=desc,
            department=sen,
            salary=sal,
            is_remote_flag=not locs or "remote" in loc_str.lower(),
            extra_tags=item.get("categories") or [],
        )
        if job:
            jobs.append(job)
    return jobs


def _fetch_arbeitnow():
    url = "https://www.arbeitnow.com/api/job-board-api"
    resp = requests.get(url, timeout=8, headers={"User-Agent": "CareerOS/1.0"})
    resp.raise_for_status()
    data = resp.json()
    jobs = []
    for item in (data.get("data") or [])[:60]:
        desc = _strip_html(item.get("description"))
        job = _normalize_job(
            external_id=item.get("slug") or item.get("url"),
            title=item.get("title"),
            company=item.get("company_name") or "Company",
            board_slug="arbeitnow",
            source="Arbeitnow",
            location=item.get("location") or "Remote",
            apply_url=item.get("url"),
            posted_at=item.get("created_at") or "",
            description_text=desc,
            is_remote_flag=bool(item.get("remote")),
            extra_tags=item.get("tags") or [],
        )
        if job:
            jobs.append(job)
    return jobs


def _collect_all_jobs(force_refresh=False):
    cache_key = "all_jobs"
    now = time.monotonic()
    stale_fallback = None
    with _CACHE_LOCK:
        cached = _FEED_CACHE.get(cache_key)
        if cached:
            stale_fallback = cached
            if not force_refresh and (now - cached["ts"]) < _CACHE_TTL_SECONDS:
                return cached["jobs"], cached["sources"]

    # Single-flight lock prevents Dashboard + Jobs from triggering duplicate scrapes concurrently
    with _COLLECT_LOCK:
        now = time.monotonic()
        with _CACHE_LOCK:
            cached = _FEED_CACHE.get(cache_key)
            if cached and not force_refresh and (now - cached["ts"]) < _CACHE_TTL_SECONDS:
                return cached["jobs"], cached["sources"]

        tasks = []
        for name, slug in _GREENHOUSE_BOARDS:
            tasks.append((f"Greenhouse:{name}", lambda n=name, s=slug: _fetch_greenhouse_board(n, s, include_content=False)))
        for name, slug in _ASHBY_BOARDS:
            tasks.append((f"Ashby:{name}", lambda n=name, s=slug: _fetch_ashby_board(n, s)))
        for name, slug in _LEVER_BOARDS:
            tasks.append((f"Lever:{name}", lambda n=name, s=slug: _fetch_lever_board(n, s)))
        tasks.append(("Remotive", _fetch_remotive))
        tasks.append(("Himalayas", _fetch_himalayas))
        tasks.append(("Arbeitnow", _fetch_arbeitnow))

        all_jobs = []
        active_sources = []
        pool = ThreadPoolExecutor(max_workers=6)
        try:
            future_map = {pool.submit(fn): label for label, fn in tasks}
            try:
                for future in as_completed(future_map, timeout=11):
                    label = future_map[future]
                    try:
                        res = future.result()
                        if res:
                            all_jobs.extend(res)
                            active_sources.append(label)
                    except Exception:
                        continue
            except FuturesTimeoutError:
                # Harvest whatever feeds already finished within the budget
                for future, label in future_map.items():
                    if future.done() and not future.cancelled() and label not in active_sources:
                        try:
                            res = future.result()
                            if res:
                                all_jobs.extend(res)
                                active_sources.append(label)
                        except Exception:
                            pass
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

        # Deduplicate by apply_url
        seen = set()
        unique_jobs = []
        for j in all_jobs:
            if j["apply_url"] in seen:
                continue
            seen.add(j["apply_url"])
            unique_jobs.append(j)

        if not unique_jobs and stale_fallback:
            return stale_fallback["jobs"], stale_fallback["sources"]

        sorted_sources = sorted(active_sources)
        with _CACHE_LOCK:
            _FEED_CACHE[cache_key] = {"ts": time.monotonic(), "jobs": unique_jobs, "sources": sorted_sources}

        return unique_jobs, sorted_sources


def _get_user_skill_context(user_id, resume_id=None):
    sb = get_supabase()
    user_skills = set()
    resume_used = None
    target_role = ""

    try:
        q = sb.table("resumes").select("id, raw_text, parsed_skills, created_at").eq("user_id", user_id)
        if resume_id:
            q = q.eq("id", resume_id)
        else:
            q = q.order("created_at", desc=True).limit(1)
        r_res = q.execute()
        if r_res.data:
            row = r_res.data[0]
            resume_used = {"id": row.get("id"), "created_at": row.get("created_at")}
            user_skills |= {normalize_token(s) for s in (row.get("parsed_skills") or []) if normalize_token(s)}
            user_skills |= extract_skills(row.get("raw_text") or "")
    except Exception:
        pass

    try:
        p_res = sb.table("peer_profiles").select("target_role, skills").eq("user_id", user_id).execute()
        if p_res.data:
            prof = p_res.data[0]
            target_role = (prof.get("target_role") or "").strip()
            user_skills |= {normalize_token(s) for s in (prof.get("skills") or []) if normalize_token(s)}
            if target_role:
                user_skills |= extract_skills(target_role)
    except Exception:
        pass

    return user_skills, target_role, resume_used


def _score_job_for_user(job, user_skills, target_role):
    job_skills = job.get("skills") or []
    if not user_skills:
        return {
            **job,
            "match_score": 0.0,
            "matched_skills": [],
            "missing_skills": job_skills[:8],
        }

    score, matched, missing = score_skill_overlap(user_skills, job_skills)

    # Boost if user's target role keywords match job title
    if target_role:
        role_tokens = extract_skills(target_role)
        title_tokens = extract_skills(job.get("title") or "")
        if role_tokens and title_tokens and (role_tokens & title_tokens):
            score = min(100.0, round(score + 12.0, 1))

    return {
        **job,
        "match_score": score,
        "matched_skills": matched[:10],
        "missing_skills": missing[:8],
    }


@jobs_bp.get("")
@require_auth
@rate_limit(max_requests=40, window_seconds=60, scope="jobs_feed")
def list_live_jobs():
    """Fetches real, live company openings & internships scored against the user's resume."""
    user_id = g.user_id
    q = (request.args.get("q") or "").strip().lower()
    location_filter = (request.args.get("location") or "all").strip().lower()
    type_filter = (request.args.get("type") or "all").strip().lower()
    company_filter = (request.args.get("company") or "").strip().lower()
    sort_by = (request.args.get("sort") or "match").strip().lower()
    resume_id = (request.args.get("resume_id") or "").strip() or None
    force_refresh = request.args.get("refresh", "").lower() in ("1", "true", "yes")
    try:
        limit = max(1, min(150, int(request.args.get("limit", 60))))
    except ValueError:
        limit = 60

    user_skills, target_role, resume_used = _get_user_skill_context(user_id, resume_id=resume_id)
    raw_jobs, sources = _collect_all_jobs(force_refresh=force_refresh)

    filtered = []
    for job in raw_jobs:
        if location_filter == "india" and not job["is_india"]:
            continue
        if location_filter == "hyderabad" and not job["is_hyderabad"]:
            continue
        if location_filter == "remote" and not job["is_remote"]:
            continue
        if location_filter == "bengaluru" and "bengaluru" not in job["location"].lower() and "bangalore" not in job["location"].lower():
            continue

        if type_filter != "all" and job["job_type"] != type_filter:
            continue

        if company_filter and company_filter not in job["company"].lower():
            continue

        if q:
            haystack = " ".join([
                job["title"],
                job["company"],
                job["location"],
                job["department"],
                job["snippet"],
                " ".join(job["skills"]),
            ]).lower()
            if not all(term in haystack for term in q.split()):
                continue

        filtered.append(_score_job_for_user(job, user_skills, target_role))

    if sort_by == "recent":
        filtered.sort(key=lambda j: j.get("posted_at") or "", reverse=True)
    else:
        filtered.sort(
            key=lambda j: (
                j.get("match_score", 0.0),
                1 if j.get("is_hyderabad") else 0,
                1 if j.get("is_india") else 0,
                len(j.get("matched_skills") or []),
            ),
            reverse=True,
        )

    companies = sorted({j["company"] for j in raw_jobs})
    return jsonify({
        "jobs": filtered[:limit],
        "total_matched": len(filtered),
        "total_available": len(raw_jobs),
        "resume_used": resume_used,
        "user_skills_count": len(user_skills),
        "sources_count": len(sources),
        "companies": companies,
    })


def _extract_board_slug(raw_slug):
    """Allows either a plain board slug ('stripe') or a full ATS career URL."""
    val = (raw_slug or "").strip()
    if val.startswith("http://") or val.startswith("https://"):
        from urllib.parse import urlparse
        path_parts = [p for p in urlparse(val).path.split("/") if p]
        val = path_parts[0] if path_parts else ""
    return val.strip().lower()


@jobs_bp.get("/company")
@require_auth
@rate_limit(max_requests=30, window_seconds=60, scope="jobs_company")
def lookup_company_board():
    """Fetches real live openings directly from any company's Greenhouse, Lever, or Ashby board."""
    user_id = g.user_id
    provider = (request.args.get("provider") or "greenhouse").strip().lower()
    slug = _extract_board_slug(request.args.get("slug"))

    if provider not in {"greenhouse", "lever", "ashby"}:
        raise ApiError("'provider' must be 'greenhouse', 'lever', or 'ashby'.")
    if not slug or not re.match(r"^[a-z0-9._-]+$", slug):
        raise ApiError("Company board slug must contain only lowercase letters, numbers, hyphens, underscores, or dots (e.g. 'stripe', 'razorpaysoftwareprivatelimited', 'supabase').")

    cache_key = f"company:{provider}:{slug}"
    now = time.monotonic()
    jobs = None
    with _CACHE_LOCK:
        cached = _FEED_CACHE.get(cache_key)
        if cached and (now - cached["ts"]) < _CACHE_TTL_SECONDS:
            jobs = cached["jobs"]

    if jobs is None:
        company_label = slug.replace("-", " ").title()
        try:
            if provider == "greenhouse":
                jobs = _fetch_greenhouse_board(company_label, slug, include_content=False)
            elif provider == "lever":
                jobs = _fetch_lever_board(company_label, slug)
            else:
                jobs = _fetch_ashby_board(company_label, slug)
        except requests.HTTPError as exc:
            status = exc.response.status_code if exc.response is not None else 404
            if status == 404:
                raise ApiError(f"No public {provider.title()} job board found for '{slug}'.", status_code=404) from exc
            raise ApiError(f"Could not fetch company board ({status}).", status_code=502) from exc
        except requests.RequestException as exc:
            raise ApiError(f"Network error contacting {provider.title()} board: {exc}", status_code=502) from exc

        with _CACHE_LOCK:
            _FEED_CACHE[cache_key] = {"ts": time.monotonic(), "jobs": jobs}

    user_skills, target_role, resume_used = _get_user_skill_context(user_id)
    scored = [_score_job_for_user(j, user_skills, target_role) for j in jobs]
    scored.sort(key=lambda j: j["match_score"], reverse=True)

    return jsonify({
        "provider": provider,
        "slug": slug,
        "jobs": scored[:100],
        "total_available": len(scored),
        "resume_used": resume_used,
    })


@jobs_bp.post("/prepare-match")
@require_auth
@rate_limit(max_requests=30, window_seconds=60, scope="jobs_prepare")
def prepare_job_match():
    """Fetches full JD text for a selected live job, stores it in job_descriptions,
    and optionally runs a match against the user's latest (or specified) resume.
    """
    user_id = g.user_id
    body = request.get_json(silent=True) or {}

    title = (body.get("title") or "").strip()
    company = (body.get("company") or "").strip()
    source = (body.get("source") or "").strip().lower()
    board_slug = (body.get("board_slug") or "").strip().lower()
    external_id = (body.get("external_id") or "").strip()
    raw_text = (body.get("description_text") or "").strip()
    resume_id = (body.get("resume_id") or "").strip() or None

    # Fetch full Greenhouse job description on demand when list response lacked body
    if len(raw_text) < 120 and source == "greenhouse" and re.match(r"^[a-z0-9-]+$", board_slug) and re.match(r"^[a-zA-Z0-9_-]+$", external_id):
        try:
            detail_url = f"https://boards-api.greenhouse.io/v1/boards/{board_slug}/jobs/{external_id}"
            resp = requests.get(detail_url, timeout=8, headers={"User-Agent": "CareerOS/1.0"})
            if resp.status_code == 200:
                detail = resp.json()
                extracted_body = _strip_html(detail.get("content") or "", max_chars=20000)
                if extracted_body:
                    raw_text = f"{title} at {company}\nLocation: {(detail.get('location') or {}).get('name', '')}\n\n{extracted_body}"
        except Exception:
            pass

    if not raw_text:
        if not title:
            raise ApiError("Job details or 'title' are required.")
        raw_text = f"{title} at {company}".strip()

    parsed_requirements = sorted(extract_skills(raw_text))
    sb = get_supabase()
    jd_res = (
        sb.table("job_descriptions")
        .insert({
            "user_id": user_id,
            "raw_text": raw_text[:100_000],
            "parsed_requirements": parsed_requirements,
        })
        .execute()
    )
    jd_row = jd_res.data[0]

    # Run match if user has a resume
    match_row = None
    try:
        r_q = sb.table("resumes").select("id, raw_text, parsed_skills").eq("user_id", user_id)
        if resume_id:
            r_q = r_q.eq("id", resume_id)
        else:
            r_q = r_q.order("created_at", desc=True).limit(1)
        r_res = r_q.execute()
        if r_res.data:
            res_obj = r_res.data[0]
            r_skills = set(res_obj.get("parsed_skills") or []) | extract_skills(res_obj.get("raw_text") or "")
            m_score, matched, missing = score_skill_overlap(r_skills, parsed_requirements)
            suggestions = [f"Consider highlighting '{kw}' if it genuinely applies to your experience." for kw in missing[:10]]
            m_res = (
                sb.table("matches")
                .insert({
                    "user_id": user_id,
                    "resume_id": res_obj["id"],
                    "jd_id": jd_row["id"],
                    "match_score": m_score,
                    "missing_keywords": missing,
                    "suggestions": suggestions,
                })
                .execute()
            )
            match_row = dict(m_res.data[0])
            match_row["matched_keywords"] = matched
    except Exception:
        match_row = None

    return jsonify({
        "jd": jd_row,
        "match": match_row,
    }), 201

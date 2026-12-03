import ipaddress
import json
import re
import socket
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from flask import Blueprint, request, jsonify, g
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from config import Config
from services.supabase_client import get_supabase
from services.errors import ApiError
from services.auth import require_auth
from services.llm_client import generate
from services.rate_limit import rate_limit
from services.skill_matcher import extract_skills, normalize_token, score_skill_overlap

matching_bp = Blueprint("matching", __name__, url_prefix="/api")

_MAX_SCRAPE_BYTES = 2 * 1024 * 1024  # 2 MB cap prevents memory exhaustion
_MAX_SCRAPE_REDIRECTS = 3
_MAX_TEXT_CHARS = 100_000


def _tokenize(text):
    return extract_skills(text)


def _extract_text_from_pdf(file_storage):
    try:
        reader = PdfReader(file_storage)
        if getattr(reader, "is_encrypted", False):
            raise ApiError(
                "This PDF is password-protected. Please upload an unlocked PDF or paste your resume text.",
                status_code=400,
            )
        return "\n".join(page.extract_text() or "" for page in reader.pages).strip()
    except ApiError:
        raise
    except (PdfReadError, Exception) as exc:
        raise ApiError(
            "Could not parse this PDF file. Please verify it is a valid PDF or paste your resume text.",
            status_code=400,
        ) from exc


def _validate_public_url(raw_url):
    """Validates HTTP(S) URL and blocks SSRF targets (localhost, link-local, private IPs)."""
    parsed = urlparse(raw_url)
    if parsed.scheme not in ("http", "https"):
        raise ApiError("URL must begin with http:// or https://")
    hostname = (parsed.hostname or "").strip().lower()
    if not hostname or len(hostname) > 253:
        raise ApiError("Invalid job URL hostname.")
    if hostname in {"localhost", "0.0.0.0"} or hostname.endswith((".local", ".internal", ".localhost")):
        raise ApiError("Scraping internal or localhost URLs is not permitted.")

    try:
        ip_obj = ipaddress.ip_address(hostname)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ApiError("Scraping private or reserved IP addresses is not permitted.")
        return raw_url
    except ValueError:
        pass

    try:
        addr_info = socket.getaddrinfo(
            hostname,
            parsed.port or (443 if parsed.scheme == "https" else 80),
            type=socket.SOCK_STREAM,
        )
    except socket.gaierror as exc:
        raise ApiError(f"Could not resolve hostname '{hostname}'.") from exc

    for entry in addr_info:
        ip_str = entry[4][0].split("%")[0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ApiError("URL resolves to a restricted network address.")

    return raw_url


def _fetch_safe_html(url):
    """Fetches external HTML safely with SSRF redirect checks and size limits."""
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/120.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
    }

    current_url = _validate_public_url(url)
    for _ in range(_MAX_SCRAPE_REDIRECTS + 1):
        try:
            resp = requests.get(
                current_url,
                headers=headers,
                timeout=12,
                allow_redirects=False,
                stream=True,
            )
        except requests.RequestException as exc:
            raise ApiError(f"Could not load job URL: {exc}", status_code=400) from exc

        if resp.status_code in (301, 302, 303, 307, 308):
            location = resp.headers.get("Location")
            resp.close()
            if not location:
                raise ApiError("Job URL returned an invalid redirect.", status_code=400)
            current_url = _validate_public_url(urljoin(current_url, location))
            continue

        try:
            resp.raise_for_status()
        except requests.RequestException as exc:
            resp.close()
            raise ApiError(f"Could not load job URL: {exc}", status_code=400) from exc

        raw_ct = resp.headers.get("Content-Type")
        content_type = raw_ct.lower() if isinstance(raw_ct, str) else ""
        if content_type and not any(t in content_type for t in ("text/html", "text/plain", "application/xhtml+xml", "application/xml")):
            resp.close()
            raise ApiError("The provided URL did not return an HTML or text job page.", status_code=400)

        chunks = []
        total_bytes = 0
        for chunk in resp.iter_content(chunk_size=16384):
            if not isinstance(chunk, (bytes, bytearray)):
                continue
            total_bytes += len(chunk)
            if total_bytes > _MAX_SCRAPE_BYTES:
                resp.close()
                raise ApiError("Job page exceeds maximum supported size (2 MB).", status_code=400)
            chunks.append(bytes(chunk))
        resp.close()
        if chunks:
            encoding = resp.encoding if isinstance(getattr(resp, "encoding", None), str) else "utf-8"
            return b"".join(chunks).decode(encoding, errors="replace"), current_url

        if isinstance(getattr(resp, "text", None), str):
            if len(resp.text.encode("utf-8", errors="ignore")) > _MAX_SCRAPE_BYTES:
                raise ApiError("Job page exceeds maximum supported size (2 MB).", status_code=400)
            return resp.text, current_url
        return "", current_url

    raise ApiError("Too many redirects while loading the job URL.", status_code=400)


def _extract_json_payload(raw_text):
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        return json.loads(cleaned)
    except Exception:
        for open_ch, close_ch in (("[", "]"), ("{", "}")):
            start = cleaned.find(open_ch)
            end = cleaned.rfind(close_ch)
            if start != -1 and end > start:
                return json.loads(cleaned[start : end + 1])
        raise


@matching_bp.get("/resumes")
@require_auth
def list_resumes():
    user_id = g.user_id
    sb = get_supabase()
    res = (
        sb.table("resumes")
        .select("id, raw_text, parsed_skills, created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(15)
        .execute()
    )
    return jsonify(res.data)


@matching_bp.get("/jds")
@require_auth
def list_jds():
    user_id = g.user_id
    sb = get_supabase()
    res = (
        sb.table("job_descriptions")
        .select("id, raw_text, parsed_requirements, created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(15)
        .execute()
    )
    return jsonify(res.data)


@matching_bp.get("/matches")
@require_auth
def list_matches():
    user_id = g.user_id
    sb = get_supabase()
    res = (
        sb.table("matches")
        .select("id, resume_id, jd_id, match_score, missing_keywords, suggestions, created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(15)
        .execute()
    )
    return jsonify(res.data)


@matching_bp.post("/resume/upload")
@require_auth
def upload_resume():
    user_id = g.user_id

    if "file" in request.files:
        f = request.files["file"]
        filename = (f.filename or "").strip()
        if not filename or not filename.lower().endswith(".pdf"):
            raise ApiError("Only PDF uploads are supported right now.")
        raw_text = _extract_text_from_pdf(f.stream)
        if not raw_text:
            raise ApiError(
                "No selectable text found in this PDF — if it is a scanned image, please paste your resume text instead."
            )
    else:
        body = request.get_json(silent=True) or {}
        raw_text = (body.get("raw_text") or "").strip()

    if not raw_text:
        raise ApiError("No resume text found — upload a PDF or provide 'raw_text'.")

    raw_text = raw_text[:_MAX_TEXT_CHARS]
    parsed_skills = sorted(_tokenize(raw_text))

    sb = get_supabase()
    res = (
        sb.table("resumes")
        .insert(
            {
                "user_id": user_id,
                "raw_text": raw_text,
                "parsed_skills": parsed_skills,
            }
        )
        .execute()
    )
    return jsonify(res.data[0]), 201


@matching_bp.post("/jd/submit")
@require_auth
def submit_jd():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    raw_text = (body.get("raw_text") or "").strip()
    if not raw_text:
        raise ApiError("'raw_text' is required.")

    raw_text = raw_text[:_MAX_TEXT_CHARS]
    parsed_requirements = sorted(_tokenize(raw_text))

    sb = get_supabase()
    res = (
        sb.table("job_descriptions")
        .insert(
            {
                "user_id": user_id,
                "raw_text": raw_text,
                "parsed_requirements": parsed_requirements,
            }
        )
        .execute()
    )
    return jsonify(res.data[0]), 201


@matching_bp.post("/match")
@require_auth
def run_match():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    resume_id = body.get("resume_id")
    jd_id = body.get("jd_id")
    if not resume_id or not jd_id:
        raise ApiError("'resume_id' and 'jd_id' are required.")

    sb = get_supabase()
    resume_res = (
        sb.table("resumes").select("*").eq("id", resume_id).eq("user_id", user_id).execute()
    )
    jd_res = (
        sb.table("job_descriptions")
        .select("*")
        .eq("id", jd_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not resume_res.data:
        raise ApiError("Resume not found.", status_code=404)
    if not jd_res.data:
        raise ApiError("Job description not found.", status_code=404)

    resume_row = resume_res.data[0]
    jd_row = jd_res.data[0]
    resume_skills = set(resume_row.get("parsed_skills") or []) | extract_skills(resume_row.get("raw_text") or "")
    jd_skills = set(jd_row.get("parsed_requirements") or []) | extract_skills(jd_row.get("raw_text") or "")

    match_score, matched, missing = score_skill_overlap(resume_skills, jd_skills)

    suggestions = [
        f"Consider highlighting '{kw}' if it genuinely applies to your experience."
        for kw in missing[:10]
    ]

    match_res = (
        sb.table("matches")
        .insert(
            {
                "user_id": user_id,
                "resume_id": resume_id,
                "jd_id": jd_id,
                "match_score": match_score,
                "missing_keywords": missing,
                "suggestions": suggestions,
            }
        )
        .execute()
    )
    payload = dict(match_res.data[0])
    payload["matched_keywords"] = matched
    return jsonify(payload), 201


@matching_bp.post("/match/deep-critique")
@require_auth
@rate_limit(max_requests=20, window_seconds=60, scope="ai_critique")
def deep_fit_critique():
    """Runs an AI qualitative evaluation of resume fit against a target JD."""
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    resume_id = body.get("resume_id")
    jd_id = body.get("jd_id")
    if not resume_id or not jd_id:
        raise ApiError("'resume_id' and 'jd_id' are required.")

    sb = get_supabase()
    resume_res = sb.table("resumes").select("raw_text").eq("id", resume_id).eq("user_id", user_id).execute()
    jd_res = sb.table("job_descriptions").select("raw_text").eq("id", jd_id).eq("user_id", user_id).execute()
    if not resume_res.data:
        raise ApiError("Resume not found.", status_code=404)
    if not jd_res.data:
        raise ApiError("Job description not found.", status_code=404)

    prompt = f"""Compare this resume against the job description and give a sharp, realistic recruiter critique.

Job Description:
{(jd_res.data[0].get('raw_text') or '')[:3000]}

Candidate Resume:
{(resume_res.data[0].get('raw_text') or '')[:3000]}

Return ONLY valid JSON:
{{
  "fit_verdict": "Strong Fit | Moderate Fit | Stretch Role",
  "must_have_gaps": ["critical gap 1", "critical gap 2"],
  "nice_to_have_gaps": ["optional skill 1"],
  "top_strengths": ["specific strength grounded in resume"],
  "action_plan": ["concrete step 1", "concrete step 2"]
}}"""

    raw = generate(
        prompt,
        system="You are a senior technical recruiter. Be specific, honest, and concise.",
        temperature=0.4,
        max_tokens=900,
        json_mode=True,
    )
    try:
        parsed = _extract_json_payload(raw)
        if isinstance(parsed, dict):
            return jsonify(parsed), 200
    except Exception:
        pass
    return jsonify({
        "fit_verdict": "Critique Generated",
        "must_have_gaps": [],
        "nice_to_have_gaps": [],
        "top_strengths": [raw[:500]],
        "action_plan": [],
    }), 200


def _try_scrape_ats_api(url):
    """Extracts structured JD text cleanly from Greenhouse, Lever, or Ashby SPA URLs."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    parts = [p for p in parsed.path.split("/") if p]

    try:
        # Greenhouse: boards.greenhouse.io/{slug}/jobs/{id} or job-boards.greenhouse.io/{slug}/jobs/{id}
        if ("greenhouse.io" in host) and len(parts) >= 3 and parts[1] == "jobs":
            slug, job_id = parts[0], parts[2]
            if re.match(r"^[a-zA-Z0-9._-]+$", slug) and re.match(r"^[a-zA-Z0-9_-]+$", job_id):
                api_url = f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs/{job_id}"
                r = requests.get(api_url, timeout=8, headers={"User-Agent": "CareerOS/1.0"})
                if r.status_code == 200:
                    data = r.json()
                    title = (data.get("title") or "").strip()
                    loc = ((data.get("location") or {}).get("name") or "").strip()
                    soup = BeautifulSoup(data.get("content") or "", "html.parser")
                    body = re.sub(r"\n{3,}", "\n\n", soup.get_text(separator="\n", strip=True))
                    text = "\n\n".join(p for p in [f"{title} ({loc})".strip(" ()"), body] if p).strip()
                    if len(text) >= 40:
                        return text[:_MAX_TEXT_CHARS], title, url

        # Lever: jobs.lever.co/{slug}/{id}
        if host == "jobs.lever.co" and len(parts) >= 2:
            slug, job_id = parts[0], parts[1]
            if re.match(r"^[a-zA-Z0-9._-]+$", slug) and re.match(r"^[a-zA-Z0-9_-]+$", job_id):
                api_url = f"https://api.lever.co/v0/postings/{slug}/{job_id}"
                r = requests.get(api_url, timeout=8, headers={"User-Agent": "CareerOS/1.0"})
                if r.status_code == 200:
                    data = r.json()
                    title = (data.get("text") or "").strip()
                    desc = (data.get("descriptionPlain") or "").strip()
                    lists_text = "\n\n".join(
                        f"{l.get('text', '')}:\n" + re.sub(r"<[^>]+>", "\n", l.get("content") or "")
                        for l in (data.get("lists") or [])
                    ).strip()
                    text = "\n\n".join(p for p in [title, desc, lists_text] if p).strip()
                    if len(text) >= 40:
                        return text[:_MAX_TEXT_CHARS], title, url

        # Ashby: jobs.ashbyhq.com/{slug}/{id} (React SPA where HTML scraping yields 0 text)
        if host == "jobs.ashbyhq.com" and len(parts) >= 2:
            slug, job_id = parts[0], parts[1]
            if re.match(r"^[a-zA-Z0-9._-]+$", slug) and re.match(r"^[a-zA-Z0-9_-]+$", job_id):
                api_url = f"https://api.ashbyhq.com/posting-api/job-board/{slug}"
                r = requests.get(api_url, timeout=8, headers={"User-Agent": "CareerOS/1.0"})
                if r.status_code == 200:
                    for item in (r.json().get("jobs") or []):
                        if str(item.get("id")) == job_id:
                            title = (item.get("title") or "").strip()
                            desc = (item.get("descriptionPlain") or "").strip()
                            if not desc and item.get("descriptionHtml"):
                                desc = BeautifulSoup(item["descriptionHtml"], "html.parser").get_text(separator="\n", strip=True)
                            text = "\n\n".join(p for p in [title, desc] if p).strip()
                            if len(text) >= 40:
                                return text[:_MAX_TEXT_CHARS], title, url
    except Exception:
        pass
    return None


@matching_bp.post("/jd/scrape")
@require_auth
@rate_limit(max_requests=25, window_seconds=60, scope="jd_scrape")
def scrape_jd():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    url = (body.get("url") or "").strip()

    if not url:
        raise ApiError("'url' is required.")

    _validate_public_url(url)
    ats_res = _try_scrape_ats_api(url)
    if ats_res:
        raw_text, page_title, final_url = ats_res
    else:
        html_text, final_url = _fetch_safe_html(url)
        soup = BeautifulSoup(html_text, "html.parser")

        for el in soup(["script", "style", "noscript", "nav", "header", "footer", "svg"]):
            el.decompose()

        page_title = soup.title.string.strip() if soup.title and soup.title.string else ""

        candidates = soup.find_all(
            lambda tag: tag.name in ["article", "main", "div", "section"]
            and any(
                kw in " ".join(tag.get("class", [])).lower()
                or kw in (tag.get("id") or "").lower()
                for kw in ["job", "description", "posting", "details", "content", "role"]
            )
        )

        if candidates:
            best_candidate = max(candidates, key=lambda c: len(c.get_text()))
            raw_text = best_candidate.get_text(separator="\n", strip=True)
        else:
            body_el = soup.find("body") or soup
            raw_text = body_el.get_text(separator="\n", strip=True)

        raw_text = re.sub(r"\n{3,}", "\n\n", raw_text).strip()[:_MAX_TEXT_CHARS]

        if len(raw_text) < 40:
            raise ApiError("Unable to extract sufficient job description text from this URL. Please paste the job description directly.")

    parsed_requirements = sorted(_tokenize(raw_text))

    sb = get_supabase()
    res = (
        sb.table("job_descriptions")
        .insert(
            {
                "user_id": user_id,
                "raw_text": raw_text,
                "parsed_requirements": parsed_requirements,
            }
        )
        .execute()
    )
    result = dict(res.data[0])
    result["title"] = page_title
    result["source_url"] = final_url
    return jsonify(result), 201


def _extract_bullets_from_text(raw_resume_text, limit=6):
    candidates = []
    for line in (raw_resume_text or "").splitlines():
        clean_l = line.strip()
        if not clean_l:
            continue
        is_bullet = any(clean_l.startswith(prefix) for prefix in ("•", "-", "*", "–", "▪", "◦")) or bool(
            re.match(r"^\d+[.)]\s+", clean_l)
        )
        is_action_line = len(clean_l) > 30 and bool(re.match(r"^[A-Z][a-z]+(?:ed|ing)?\b", clean_l))
        if is_bullet or is_action_line:
            stripped = re.sub(r"^(?:[•\-*–▪◦]|\d+[.)])\s*", "", clean_l).strip()
            if len(stripped) > 20:
                candidates.append(stripped)
    if candidates:
        return candidates[:limit]
    chunks = [c.strip() for c in (raw_resume_text or "").split(".") if len(c.strip()) > 25]
    return chunks[:limit] if chunks else ([raw_resume_text[:300]] if raw_resume_text else [])


@matching_bp.post("/resume/optimize")
@require_auth
@rate_limit(max_requests=20, window_seconds=60, scope="ai_optimize")
def optimize_bullets():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}

    resume_id = body.get("resume_id")
    jd_id = body.get("jd_id")
    bullet_text = (body.get("bullet_text") or "").strip()
    missing_keywords = body.get("missing_keywords") or []

    sb = get_supabase()
    raw_resume_text = ""

    if resume_id:
        resume_res = (
            sb.table("resumes").select("*").eq("id", resume_id).eq("user_id", user_id).execute()
        )
        if resume_res.data:
            raw_resume_text = resume_res.data[0].get("raw_text") or ""

    if jd_id and not missing_keywords:
        jd_res = (
            sb.table("job_descriptions").select("*").eq("id", jd_id).eq("user_id", user_id).execute()
        )
        if jd_res.data:
            jd_skills = set(jd_res.data[0].get("parsed_requirements") or [])
            resume_skills = set(_tokenize(raw_resume_text)) if raw_resume_text else set()
            missing_keywords = sorted(jd_skills - resume_skills)[:10]

    bullets_to_optimize = []
    if bullet_text:
        lines = [
            re.sub(r"^(?:[•\-*–▪◦]|\d+[.)])\s*", "", line.strip()).strip()
            for line in bullet_text.splitlines()
            if len(line.strip()) > 10
        ]
        bullets_to_optimize = lines[:8] if lines else [bullet_text]
    elif raw_resume_text:
        bullets_to_optimize = _extract_bullets_from_text(raw_resume_text, limit=6)

    if not bullets_to_optimize:
        raise ApiError("No resume text or bullets found to optimize.")

    kw_clause = ", ".join(missing_keywords[:8]) if missing_keywords else "Modern industry best practices and technical rigor"

    system_prompt = (
        "You are an expert executive resume writer and career coach specializing in the Google XYZ "
        "formula ('Accomplished [X] as measured by [Y], by doing [Z]') and the STAR framework "
        "(Situation, Task, Action, Result). Your objective is to transform weak or passive resume "
        "bullets into high-impact, quantifiable, action-oriented accomplishments incorporating target keywords."
    )

    user_prompt = f"""Target Missing Keywords / Skills to naturally integrate where relevant:
{kw_clause}

Original Resume Bullet Points to optimize:
{chr(10).join(f"- {b}" for b in bullets_to_optimize)}

Instructions:
1. For each original bullet, rewrite it into an optimized bullet following Google XYZ ("Accomplished [X] as measured by [Y], by doing [Z]") or STAR framework.
2. Ensure each optimized bullet begins with a strong active verb and includes a realistic metric placeholder or estimate if missing.
3. Weave in target missing keywords only where contextually truthful.
4. Output ONLY a valid JSON array of objects with the exact schema:
[
  {{
    "original": "original bullet point",
    "optimized": "optimized bullet point",
    "framework": "Google XYZ",
    "metric_suggestion": "+35% performance improvement",
    "keywords_added": ["skill1", "skill2"],
    "explanation": "concise explanation of why this rewrite stands out"
  }}
]
Do not wrap in markdown or add conversational intro/outro text. Return only valid JSON."""

    response_text = generate(user_prompt, system=system_prompt)

    try:
        optimizations = _extract_json_payload(response_text)
        if isinstance(optimizations, dict) and "optimizations" in optimizations:
            optimizations = optimizations["optimizations"]
        if not isinstance(optimizations, list):
            optimizations = [optimizations]
    except Exception:
        optimizations = [
            {
                "original": bullet,
                "optimized": f"Spearheaded initiatives incorporating {missing_keywords[0] if missing_keywords else 'engineering best practices'} to improve delivery quality and reliability.",
                "framework": "Google XYZ",
                "metric_suggestion": "Quantify with % latency/throughput/cost impact",
                "keywords_added": missing_keywords[:2] if missing_keywords else [],
                "explanation": "Applied Google XYZ structure; add your exact verified impact metric.",
            }
            for bullet in bullets_to_optimize
        ]

    return jsonify({
        "optimizations": optimizations,
        "keywords_targeted": missing_keywords[:8],
    }), 200


@matching_bp.post("/resume/ats-export")
@require_auth
@rate_limit(max_requests=20, window_seconds=60, scope="ai_ats")
def build_ats_resume():
    """Builds a structured ATS-friendly resume JSON grounded in the user's real resume and target JD."""
    user_id = g.user_id
    body = request.get_json(silent=True) or {}
    resume_id = body.get("resume_id")
    jd_id = body.get("jd_id")

    sb = get_supabase()
    raw_resume_text = (body.get("resume_text") or "").strip()
    resume_skills = []
    if resume_id:
        res = sb.table("resumes").select("raw_text, parsed_skills").eq("id", resume_id).eq("user_id", user_id).execute()
        if not res.data:
            raise ApiError("Resume not found.", status_code=404)
        raw_resume_text = res.data[0].get("raw_text") or raw_resume_text
        resume_skills = res.data[0].get("parsed_skills") or []

    if not raw_resume_text:
        raise ApiError("A resume is required to build an ATS-ready export.")

    jd_reqs = []
    if jd_id:
        jd_res = sb.table("job_descriptions").select("raw_text, parsed_requirements").eq("id", jd_id).eq("user_id", user_id).execute()
        if jd_res.data:
            jd_reqs = jd_res.data[0].get("parsed_requirements") or []

    lines = [l.strip() for l in raw_resume_text.splitlines() if l.strip()]
    email_match = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", raw_resume_text)
    inferred_name = (
        (body.get("candidate_name") or "").strip()
        or (lines[0][:60] if lines and len(lines[0]) < 60 and "@" not in lines[0] else None)
        or (g.user_metadata.get("full_name") if getattr(g, "user_metadata", None) else None)
        or (g.user_email.split("@")[0].replace(".", " ").title() if getattr(g, "user_email", None) else "Candidate")
    )
    inferred_contact = (
        (body.get("contact_line") or "").strip()
        or (email_match.group(0) if email_match else getattr(g, "user_email", "") or "Add email • LinkedIn • GitHub")
    )

    norm_resume = {normalize_token(s) for s in (resume_skills or []) if normalize_token(s)} or _tokenize(raw_resume_text)
    norm_jd = {normalize_token(s) for s in (jd_reqs or []) if normalize_token(s)}
    matched_skills = sorted(norm_resume & norm_jd)
    core_skills = matched_skills[:10] + [s for s in sorted(norm_resume) if s not in matched_skills][:8]
    bullets = _extract_bullets_from_text(raw_resume_text, limit=8)

    fallback_doc = {
        "name": inferred_name,
        "contact": inferred_contact,
        "summary": f"Experienced professional skilled in {', '.join(core_skills[:6]) or 'software delivery'}, focused on measurable engineering outcomes.",
        "skills": core_skills[:16],
        "experience_bullets": bullets,
        "raw_excerpt": raw_resume_text[:1500],
        "ai_enhanced": False,
    }

    if not Config.GROQ_API_KEY:
        return jsonify(fallback_doc), 200

    prompt = f"""Extract and lightly polish the candidate's ACTUAL resume into a structured single-column ATS resume JSON.
Do NOT invent fake companies, degrees, or metrics that are not present in the source resume.

Candidate Resume:
{raw_resume_text[:4500]}

Target Job Keywords (prioritize matching skills truthfully):
{', '.join(jd_reqs[:20]) if jd_reqs else 'General alignment'}

Return ONLY valid JSON with keys:
{{
  "name": "Candidate full name from resume or '{inferred_name}'",
  "contact": "Email, location, links from resume or '{inferred_contact}'",
  "summary": "2-3 sentence tailored ATS professional summary grounded in the resume",
  "skills": ["skill1", "skill2"],
  "experience_bullets": ["polished bullet grounded in the resume"],
  "education": "Education line from resume or empty string"
}}"""

    try:
        ai_text = generate(
            prompt,
            system="You are an ATS resume parser and editor. Never fabricate experience; preserve truthfulness.",
            temperature=0.3,
            max_tokens=1200,
            json_mode=True,
        )
        parsed = _extract_json_payload(ai_text)
        if isinstance(parsed, dict):
            return jsonify({
                "name": (parsed.get("name") or fallback_doc["name"]).strip(),
                "contact": (parsed.get("contact") or fallback_doc["contact"]).strip(),
                "summary": (parsed.get("summary") or fallback_doc["summary"]).strip(),
                "skills": [str(s).strip() for s in (parsed.get("skills") or fallback_doc["skills"]) if str(s).strip()][:20],
                "experience_bullets": [str(b).strip() for b in (parsed.get("experience_bullets") or fallback_doc["experience_bullets"]) if str(b).strip()][:10],
                "education": str(parsed.get("education") or "").strip(),
                "ai_enhanced": True,
            }), 200
    except Exception:
        pass

    return jsonify(fallback_doc), 200


@matching_bp.post("/cover-letter")
@matching_bp.post("/matcher/cover-letter")
@require_auth
@rate_limit(max_requests=20, window_seconds=60, scope="ai_cover_letter")
def generate_cover_letter():
    user_id = g.user_id
    body = request.get_json(silent=True) or {}

    resume_id = body.get("resume_id")
    jd_id = body.get("jd_id")
    resume_text = (body.get("resume_text") or "").strip()
    jd_text = (body.get("jd_text") or "").strip()
    company = (body.get("company") or "").strip() or "Hiring Team"
    role = (body.get("role") or "").strip() or "Target Role"
    tone = (body.get("tone") or "confident").strip().lower()

    sb = get_supabase()
    if resume_id and not resume_text:
        res = sb.table("resumes").select("raw_text").eq("id", resume_id).eq("user_id", user_id).execute()
        if res.data:
            resume_text = res.data[0].get("raw_text", "")

    if jd_id and not jd_text:
        jd_res = sb.table("job_descriptions").select("raw_text").eq("id", jd_id).eq("user_id", user_id).execute()
        if jd_res.data:
            jd_text = jd_res.data[0].get("raw_text", "")

    if not resume_text and not jd_text:
        raise ApiError("At least resume text or job description text is required.")

    tone_descriptions = {
        "confident": "assertive, accomplished, and results-driven with an emphasis on leadership and measurable outcomes",
        "enthusiastic": "passionate, energetic, and culturally aligned with high excitement for company mission",
        "executive": "strategic, high-level, visionary, focusing on business impact, ROI, and organizational scaling",
        "technical": "deeply analytical, precise, highlighting technical architecture, stack mastery, and problem-solving",
        "concise": "direct, punchy, bullet-oriented, and strictly to the point without boilerplate fluff",
    }
    tone_instruction = tone_descriptions.get(tone, tone_descriptions["confident"])

    system_prompt = (
        "You are an elite career strategist and executive speechwriter. "
        "You craft highly targeted, authentic, and compelling cover letters that stand out "
        "to hiring managers and recruiters. Avoid generic clichés (e.g. 'I am writing to apply...'). "
        "Open with an attention-grabbing value statement, ground arguments in concrete accomplishments from "
        "the applicant's resume, and link them directly to the company's stated needs."
    )

    user_prompt = f"""Role: {role}
Company: {company}
Tone: {tone.capitalize()} ({tone_instruction})

Job Description Context:
{jd_text[:3000] if jd_text else 'Software Engineering & modern technical execution.'}

Applicant Resume Context:
{resume_text[:3000] if resume_text else 'Accomplished software engineer with full stack development experience.'}

Write a high-impact, modern 3 to 4 paragraph cover letter.
- Paragraph 1: An engaging, tailored opening stating why the candidate is exceptionally well-suited for {role} at {company}.
- Paragraph 2-3: Evidence-backed deep dive highlighting 2-3 specific accomplishments from the resume that directly solve challenges described in the JD.
- Paragraph 4: Confident, forward-looking call to action for a conversation.
- Include candidate sign-off placeholder: [Your Name] and [Contact Details].

Return the cover letter in clean markdown format."""

    cover_letter = generate(user_prompt, system=system_prompt)
    return jsonify({
        "cover_letter": cover_letter.strip(),
        "company": company,
        "role": role,
        "tone": tone,
    }), 200

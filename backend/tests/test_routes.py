"""Tests the Flask route logic in isolation: mocks the Supabase client and
auth so we can exercise every route's validation, security guards, status codes,
and request handling without a live network call or real session.
"""
import io
import sys
from unittest.mock import MagicMock, patch

sys.path.insert(0, ".")


def _fake_execute_result(data):
    result = MagicMock()
    result.data = data
    return result


def make_chainable_table(return_data):
    m = MagicMock()
    m.select.return_value = m
    m.insert.return_value = m
    m.update.return_value = m
    m.delete.return_value = m
    m.eq.return_value = m
    m.neq.return_value = m
    m.in_.return_value = m
    m.order.return_value = m
    m.limit.return_value = m
    m.execute.return_value = _fake_execute_result(return_data)
    return m


def _mock_auth_user(mock_auth_sb, user_id="u1", email="u1@test.com", metadata=None):
    fake_user = MagicMock()
    fake_user.user.id = user_id
    fake_user.user.email = email
    fake_user.user.user_metadata = metadata or {}
    mock_auth_sb.return_value.auth.get_user.return_value = fake_user


def test_applications_crud():
    import app as app_module

    with patch("routes.applications.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="11111111-1111-1111-1111-111111111111")

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        mock_sb.return_value.table.return_value = make_chainable_table([])
        r = client.get("/api/applications", headers=headers)
        assert r.status_code == 200, r.get_json()
        assert r.get_json() == []

        r = client.post("/api/applications", json={"company": "Acme"}, headers=headers)
        assert r.status_code == 400, r.get_json()

        r = client.post(
            "/api/applications",
            json={"company": "Acme", "role": "SWE", "stage": "not_a_real_stage"},
            headers=headers,
        )
        assert r.status_code == 400, r.get_json()

        created_row = {
            "id": "app-1",
            "user_id": "11111111-1111-1111-1111-111111111111",
            "company": "Acme",
            "role": "SWE",
            "stage": "applied",
        }
        mock_sb.return_value.table.return_value = make_chainable_table([created_row])
        r = client.post(
            "/api/applications", json={"company": "Acme", "role": "SWE"}, headers=headers
        )
        assert r.status_code == 201, r.get_json()

        r = client.patch("/api/applications/app-1", json={"bogus_field": 1}, headers=headers)
        assert r.status_code == 400, r.get_json()

        mock_sb.return_value.table.return_value = make_chainable_table([])
        r = client.patch("/api/applications/app-1", json={"stage": "offer"}, headers=headers)
        assert r.status_code == 404, r.get_json()

        mock_sb.return_value.table.return_value = make_chainable_table([created_row])
        r = client.delete("/api/applications/app-1", headers=headers)
        assert r.status_code == 200, r.get_json()

    print("test_applications_crud PASSED")


def test_missing_auth_header_rejected():
    import app as app_module

    client = app_module.app.test_client()
    for path, method in [
        ("/api/applications", "get"),
        ("/api/resume/upload", "post"),
        ("/api/interview/start", "post"),
        ("/api/skill-gaps", "get"),
    ]:
        r = getattr(client, method)(path)
        assert r.status_code == 401, f"{path} did not reject missing auth: {r.status_code}"

    # Empty Bearer token should also be rejected cleanly
    r = client.get("/api/applications", headers={"Authorization": "Bearer   "})
    assert r.status_code == 401
    print("test_missing_auth_header_rejected PASSED")


def test_applications_work_without_groq_key():
    """Regression test for the bug where get_supabase() -> Config.validate()
    used to also require GROQ_API_KEY, breaking non-AI routes when no Groq
    key was configured.
    """
    import app as app_module
    from config import Config

    with patch("routes.applications.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch.object(Config, "GROQ_API_KEY", ""):

        _mock_auth_user(mock_auth_sb, user_id="u1")
        mock_sb.return_value.table.return_value = make_chainable_table([])

        client = app_module.app.test_client()
        r = client.get("/api/applications", headers={"Authorization": "Bearer faketoken"})
        assert r.status_code == 200, r.get_json()

    print("test_applications_work_without_groq_key PASSED")


def test_skill_gaps_aggregates_and_ranks_missing_keywords():
    import app as app_module

    with patch("routes.skill_gaps.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="u1")

        rows = [
            {"missing_keywords": ["sql", "docker"], "created_at": "2026-01-01"},
            {"missing_keywords": ["sql", "kubernetes"], "created_at": "2026-01-02"},
            {"missing_keywords": [], "created_at": "2026-01-03"},
        ]
        mock_sb.return_value.table.return_value = make_chainable_table(rows)

        client = app_module.app.test_client()
        r = client.get("/api/skill-gaps", headers={"Authorization": "Bearer faketoken"})
        assert r.status_code == 200, r.get_json()
        body = r.get_json()
        assert body["matches_considered"] == 2, body
        assert body["gaps"][0]["skill"] == "sql" and body["gaps"][0]["times_missing"] == 2, body

    print("test_skill_gaps_aggregates_and_ranks_missing_keywords PASSED")


def test_interview_503_when_groq_key_missing():
    import app as app_module
    from config import Config

    with patch("routes.interview.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch.object(Config, "GROQ_API_KEY", ""):

        _mock_auth_user(mock_auth_sb, user_id="u1")

        client = app_module.app.test_client()
        r = client.post(
            "/api/interview/start", json={}, headers={"Authorization": "Bearer faketoken"}
        )
        assert r.status_code == 503, r.get_json()

    print("test_interview_503_when_groq_key_missing PASSED")


def test_application_extended_fields():
    import app as app_module

    with patch("routes.applications.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="u1")

        created_row = {
            "id": "app-2",
            "user_id": "u1",
            "company": "Stripe",
            "role": "Staff Engineer",
            "stage": "applied",
            "location": "Remote",
            "salary": "$250k",
            "url": "https://stripe.com/jobs/123",
        }
        mock_sb.return_value.table.return_value = make_chainable_table([created_row])

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}
        r = client.post(
            "/api/applications",
            json={
                "company": "Stripe",
                "role": "Staff Engineer",
                "location": "Remote",
                "salary": "$250k",
                "url": "https://stripe.com/jobs/123",
            },
            headers=headers,
        )
        assert r.status_code == 201, r.get_json()
        assert r.get_json()["location"] == "Remote"
        assert r.get_json()["salary"] == "$250k"

        r = client.patch(
            "/api/applications/app-2",
            json={"location": "San Francisco", "salary": "$260k"},
            headers=headers,
        )
        assert r.status_code == 200, r.get_json()

    print("test_application_extended_fields PASSED")


def test_application_validation_and_partial_column_fallback():
    import app as app_module

    with patch("routes.applications.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="u1")
        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        # Reject invalid URL scheme
        r = client.post(
            "/api/applications",
            json={"company": "Acme", "role": "SWE", "url": "javascript:alert(1)"},
            headers=headers,
        )
        assert r.status_code == 400, r.get_json()

        # Reject invalid date format
        r = client.post(
            "/api/applications",
            json={"company": "Acme", "role": "SWE", "deadline": "not-a-date"},
            headers=headers,
        )
        assert r.status_code == 400, r.get_json()

        # Reject empty company on PATCH
        r = client.patch(
            "/api/applications/app-1",
            json={"company": "   "},
            headers=headers,
        )
        assert r.status_code == 400, r.get_json()

        # Partial column fallback: only 'follow_up_date' fails schema cache,
        # while 'salary' and 'location' are preserved on retry
        captured_inserts = []

        class MissingColExc(Exception):
            code = "PGRST204"
            message = "Could not find the 'follow_up_date' column of 'applications' in the schema cache"

        def fake_insert(payload):
            captured_inserts.append(dict(payload))
            m = MagicMock()
            if "follow_up_date" in payload:
                m.execute.side_effect = MissingColExc()
            else:
                m.execute.return_value = _fake_execute_result([{"id": "app-fallback", **payload}])
            return m

        tbl = MagicMock()
        tbl.insert.side_effect = fake_insert
        mock_sb.return_value.table.return_value = tbl

        r = client.post(
            "/api/applications",
            json={
                "company": "Stripe",
                "role": "SWE",
                "salary": "$200k",
                "location": "Remote",
                "follow_up_date": "2026-12-10",
            },
            headers=headers,
        )
        assert r.status_code == 201, r.get_json()
        assert len(captured_inserts) == 2
        assert "follow_up_date" not in captured_inserts[1]
        assert captured_inserts[1]["salary"] == "$200k"
        assert captured_inserts[1]["location"] == "Remote"

    print("test_application_validation_and_partial_column_fallback PASSED")


def test_interview_sessions_list_and_guards():
    import app as app_module

    with patch("routes.interview.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="u1")

        sessions_data = [
            {
                "id": "sess-1",
                "transcript": [{"role": "interviewer", "content": "What is REST?"}],
                "feedback": {"summary": "Strong answers."},
                "created_at": "2026-08-01T00:00:00Z",
            }
        ]
        mock_sb.return_value.table.return_value = make_chainable_table(sessions_data)

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}
        r = client.get("/api/interview/sessions", headers=headers)
        assert r.status_code == 200, r.get_json()
        assert len(r.get_json()) == 1
        assert r.get_json()[0]["id"] == "sess-1"

        # Feedback requires at least one candidate answer
        r = client.post("/api/interview/feedback", json={"session_id": "sess-1"}, headers=headers)
        assert r.status_code == 400, r.get_json()

        # Delete session
        r = client.delete("/api/interview/sessions/sess-1", headers=headers)
        assert r.status_code == 200, r.get_json()
        assert r.get_json()["deleted"] is True

    print("test_interview_sessions_list_and_guards PASSED")


def test_matching_stopword_filtering_and_short_tech_tokens():
    import app as app_module

    with patch("routes.matching.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="u1")

        mock_sb.return_value.table.return_value = make_chainable_table([{"id": "jd-1"}])

        client = app_module.app.test_client()
        raw_jd = (
            "We are a fast-paced company looking for an experienced candidate with strong "
            "skills and responsibilities. Required: Python, Docker, Kubernetes, Go, C#, AI/ML, CI/CD, .NET."
        )
        r = client.post(
            "/api/jd/submit",
            json={"raw_text": raw_jd},
            headers={"Authorization": "Bearer faketoken"},
        )
        assert r.status_code == 201, r.get_json()

        insert_args = mock_sb.return_value.table.return_value.insert.call_args[0][0]
        parsed = insert_args["parsed_requirements"]
        for expected in ("python", "docker", "kubernetes", "go", "c#", "ci", "cd", ".net"):
            assert expected in parsed, f"Expected '{expected}' in {parsed}"
        for stripped in ("company", "candidate", "responsibilities", "skills", "fast", "paced"):
            assert stripped not in parsed, f"Expected '{stripped}' to be filtered out"

    print("test_matching_stopword_filtering_and_short_tech_tokens PASSED")


def test_match_returns_matched_keywords_and_ats_export():
    import app as app_module
    from config import Config

    with patch("routes.matching.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch.object(Config, "GROQ_API_KEY", ""):

        _mock_auth_user(mock_auth_sb, user_id="u1", email="alex.dev@example.com")

        resume_row = {
            "id": "res-1",
            "raw_text": "Alex Dev\nalex.dev@example.com\n- Built Python and Docker microservices improving throughput by 40%.",
            "parsed_skills": ["python", "docker", "microservices"],
        }
        jd_row = {
            "id": "jd-1",
            "raw_text": "Looking for Python, Docker, Kubernetes.",
            "parsed_requirements": ["python", "docker", "kubernetes"],
        }

        def table_side_effect(name):
            if name == "resumes":
                return make_chainable_table([resume_row])
            if name == "job_descriptions":
                return make_chainable_table([jd_row])
            return make_chainable_table([{
                "id": "match-1",
                "match_score": 66.7,
                "missing_keywords": ["kubernetes"],
                "suggestions": [],
            }])

        mock_sb.return_value.table.side_effect = table_side_effect

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        r = client.post("/api/match", json={"resume_id": "res-1", "jd_id": "jd-1"}, headers=headers)
        assert r.status_code == 201, r.get_json()
        body = r.get_json()
        assert body["matched_keywords"] == ["docker", "python"], body
        assert body["missing_keywords"] == ["kubernetes"], body

        # Deterministic ATS resume export without Groq key
        r_ats = client.post(
            "/api/resume/ats-export",
            json={"resume_id": "res-1", "jd_id": "jd-1"},
            headers=headers,
        )
        assert r_ats.status_code == 200, r_ats.get_json()
        ats = r_ats.get_json()
        assert ats["name"] == "Alex Dev"
        assert "python" in ats["skills"]
        assert ats["ai_enhanced"] is False

    print("test_match_returns_matched_keywords_and_ats_export PASSED")


def test_peer_profile_and_discovery():
    import app as app_module

    with patch("routes.peers.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="u1")

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        profile_row = {
            "user_id": "u1",
            "display_name": "Alex",
            "target_role": "Backend Engineer",
            "target_company": "Google",
            "skills": ["python", "docker"],
            "experience_level": "Mid-Level",
            "availability": "Weekends",
            "bio": "Prepping for system design",
            "contact_email": "u1@test.com",
        }
        mock_sb.return_value.table.return_value = make_chainable_table([])
        r = client.post("/api/peers/profile", json=profile_row, headers=headers)
        assert r.status_code == 200, r.get_json()

        peer_candidate = {
            "user_id": "u2",
            "display_name": "Sam",
            "target_role": "Backend Software Engineer",
            "target_company": "Google",
            "skills": ["python", "kubernetes"],
            "experience_level": "Senior",
            "availability": "Evenings",
            "bio": "Looking for mock interview buddy",
            "contact_email": "u2@test.com",
        }
        mock_sb.return_value.table.return_value = make_chainable_table([peer_candidate])
        r = client.get("/api/peers", headers=headers)
        assert r.status_code == 200, r.get_json()
        peers = r.get_json()
        assert len(peers) == 1
        assert peers[0]["match_score"] > 40.0

        mock_sb.return_value.table.return_value = make_chainable_table([])
        r = client.post(
            "/api/peers/connect",
            json={"receiver_id": "u2", "message": "Hey, want to practice mocks?"},
            headers=headers,
        )
        assert r.status_code == 201, r.get_json()

        # Duplicate pending request blocked with 409
        mock_sb.return_value.table.return_value = make_chainable_table([{"id": "req-1", "status": "pending"}])
        r = client.post(
            "/api/peers/connect",
            json={"receiver_id": "u2", "message": "Ping again"},
            headers=headers,
        )
        assert r.status_code == 409, r.get_json()

    print("test_peer_profile_and_discovery PASSED")


def test_jd_scrape():
    import app as app_module

    with patch("routes.matching.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch("routes.matching.socket.getaddrinfo") as mock_dns, \
         patch("routes.matching.requests.get") as mock_http_get:

        _mock_auth_user(mock_auth_sb, user_id="u1")
        mock_dns.return_value = [(2, 1, 6, "", ("93.184.216.34", 443))]

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}
        r = client.post("/api/jd/scrape", json={"url": "ftp://bad-url"}, headers=headers)
        assert r.status_code == 400, r.get_json()

        html_content = """
        <!DOCTYPE html>
        <html>
        <head><title>Staff Backend Engineer at Stripe</title></head>
        <body>
            <header><nav>Home Links</nav></header>
            <main class="job-description-container">
                <h1>Staff Backend Engineer</h1>
                <p>We are seeking an engineer skilled in Python, Kubernetes, Redis, and Distributed Systems.</p>
            </main>
            <footer>Footer boilerplate</footer>
        </body>
        </html>
        """
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.headers = {"Content-Type": "text/html; charset=utf-8"}
        mock_resp.text = html_content
        mock_http_get.return_value = mock_resp

        mock_sb.return_value.table.return_value = make_chainable_table([{"id": "jd-scraped-1"}])

        r = client.post(
            "/api/jd/scrape",
            json={"url": "https://stripe.com/jobs/staff-backend"},
            headers=headers,
        )
        assert r.status_code == 201, r.get_json()
        body = r.get_json()
        assert body["id"] == "jd-scraped-1"
        assert body["title"] == "Staff Backend Engineer at Stripe"
        assert body["source_url"] == "https://stripe.com/jobs/staff-backend"

        insert_args = mock_sb.return_value.table.return_value.insert.call_args[0][0]
        parsed = insert_args["parsed_requirements"]
        assert "python" in parsed
        assert "kubernetes" in parsed
        assert "redis" in parsed

    print("test_jd_scrape PASSED")


def test_jd_scrape_ssrf_blocked():
    import app as app_module

    with patch("services.auth.get_supabase") as mock_auth_sb, \
         patch("routes.matching.requests.get") as mock_http_get:

        _mock_auth_user(mock_auth_sb, user_id="u1")
        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        for unsafe_url in (
            "http://127.0.0.1:5000/api/health",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/internal",
            "http://localhost/admin",
            "http://metadata.internal/secret",
        ):
            r = client.post("/api/jd/scrape", json={"url": unsafe_url}, headers=headers)
            assert r.status_code == 400, f"SSRF not blocked for {unsafe_url}: {r.status_code}"
        assert not mock_http_get.called

        # DNS resolving to private IP must also be blocked
        with patch("routes.matching.socket.getaddrinfo") as mock_dns:
            mock_dns.return_value = [(2, 1, 6, "", ("192.168.1.50", 80))]
            r = client.post("/api/jd/scrape", json={"url": "https://rebind.example.com/job"}, headers=headers)
            assert r.status_code == 400
            assert not mock_http_get.called

    print("test_jd_scrape_ssrf_blocked PASSED")


def test_resume_upload_pdf_validation():
    import app as app_module

    with patch("services.auth.get_supabase") as mock_auth_sb:
        _mock_auth_user(mock_auth_sb, user_id="u1")
        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        # Corrupt PDF bytes -> clean 400 ApiError, never 500
        r = client.post(
            "/api/resume/upload",
            data={"file": (io.BytesIO(b"not a real pdf"), "resume.pdf")},
            content_type="multipart/form-data",
            headers=headers,
        )
        assert r.status_code == 400, r.get_json()

    print("test_resume_upload_pdf_validation PASSED")


def test_resume_optimize():
    import app as app_module
    from config import Config

    with patch("routes.matching.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch("routes.matching.generate") as mock_generate:
        from services.rate_limit import reset_rate_limits
        reset_rate_limits()

        _mock_auth_user(mock_auth_sb, user_id="u1")

        mock_generate.return_value = """[
            {
                "original": "Built backend API services for customers",
                "optimized": "Architected resilient Python/Go microservices utilizing Docker and Kubernetes, reducing p99 API latency by 42% across 2M daily active users.",
                "framework": "Google XYZ",
                "metric_suggestion": "42% latency reduction",
                "keywords_added": ["Docker", "Kubernetes"],
                "explanation": "Quantified scale and latency impact using Google XYZ format."
            }
        ]"""

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        r = client.post(
            "/api/resume/optimize",
            json={
                "bullet_text": "Built backend API services for customers",
                "missing_keywords": ["docker", "kubernetes"],
            },
            headers=headers,
        )
        assert r.status_code == 200, r.get_json()
        body = r.get_json()
        assert len(body["optimizations"]) == 1
        assert body["optimizations"][0]["framework"] == "Google XYZ"
        assert "42% latency reduction" in body["optimizations"][0]["metric_suggestion"]

    with patch("routes.matching.get_supabase"), \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch.object(Config, "GROQ_API_KEY", ""):

        _mock_auth_user(mock_auth_sb, user_id="u1")

        client = app_module.app.test_client()
        r = client.post(
            "/api/resume/optimize",
            json={"bullet_text": "Simple bullet"},
            headers={"Authorization": "Bearer faketoken"},
        )
        assert r.status_code == 503, r.get_json()

    print("test_resume_optimize PASSED")


def test_application_analytics():
    import app as app_module

    with patch("routes.applications.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb:

        _mock_auth_user(mock_auth_sb, user_id="u1")

        sample_apps = [
            {"id": "a1", "stage": "applied", "location": "Remote", "salary": "$150k", "created_at": "2026-08-01T00:00:00Z"},
            {"id": "a2", "stage": "screening", "location": "San Francisco", "salary": "$170k", "created_at": "2026-08-05T00:00:00Z"},
            {"id": "a3", "stage": "interview", "location": "Remote", "salary": "$190k", "created_at": "2026-08-10T00:00:00Z"},
            {"id": "a4", "stage": "offer", "location": "New York", "salary": "$210k", "created_at": "2026-08-12T00:00:00Z"},
            {"id": "a5", "stage": "rejected", "location": "Remote", "salary": "$160k", "created_at": "2026-08-02T00:00:00Z"},
        ]
        mock_sb.return_value.table.return_value = make_chainable_table(sample_apps)

        client = app_module.app.test_client()
        r = client.get("/api/applications/analytics", headers={"Authorization": "Bearer faketoken"})
        assert r.status_code == 200, r.get_json()
        body = r.get_json()

        assert body["total_applications"] == 5
        assert body["active_applications"] == 4
        assert body["stage_counts"]["offer"] == 1
        assert body["stage_counts"]["interview"] == 1
        assert body["stage_counts"]["screening"] == 1
        assert body["stage_counts"]["applied"] == 1
        assert body["stage_counts"]["rejected"] == 1

        funnel = body["funnel"]
        assert len(funnel) == 4
        assert funnel[0]["stage"] == "Applied" and funnel[0]["count"] == 5
        assert funnel[1]["stage"] == "Screening" and funnel[1]["count"] == 3
        assert funnel[2]["stage"] == "Interview" and funnel[2]["count"] == 2
        assert funnel[3]["stage"] == "Offer" and funnel[3]["count"] == 1

        metrics = body["metrics"]
        assert metrics["overall_offer_rate"] == 20.0
        assert metrics["interview_rate"] == 40.0
        assert len(metrics["top_locations"]) > 0
        assert metrics["top_locations"][0]["location"] == "Remote"

    print("test_application_analytics PASSED")


def test_supabase_client_thread_isolation():
    import app as app_module
    from flask import g
    from config import Config
    from services import supabase_client

    base_mock = MagicMock()
    req_client_a = MagicMock()
    req_client_b = MagicMock()

    with patch.object(Config, "SUPABASE_URL", "https://example.supabase.co"), \
         patch.object(Config, "SUPABASE_KEY", "eyJ.anon.key"), \
         patch.object(Config, "SUPABASE_SERVICE_ROLE_KEY", ""), \
         patch("services.supabase_client._get_base_client", return_value=base_mock), \
         patch("services.supabase_client.create_client", side_effect=[req_client_a, req_client_b]):

        with app_module.app.test_request_context("/api/applications"):
            g.user_token = "token-user-a"
            c1 = supabase_client.get_supabase()
            c1_again = supabase_client.get_supabase()
            assert c1 is req_client_a
            assert c1_again is req_client_a
            req_client_a.postgrest.auth.assert_called_once_with("token-user-a")

        with app_module.app.test_request_context("/api/applications"):
            g.user_token = "token-user-b"
            c2 = supabase_client.get_supabase()
            assert c2 is req_client_b
            req_client_b.postgrest.auth.assert_called_once_with("token-user-b")

        # Shared base client's postgrest auth was never mutated
        assert not base_mock.postgrest.auth.called

    print("test_supabase_client_thread_isolation PASSED")


def test_skill_aliases_and_phrases():
    from services.skill_matcher import extract_skills, score_skill_overlap

    resume = extract_skills("Built ReactJS and Node.js services with Postgres, K8s, and System Design.")
    jd = extract_skills("Seeking engineer with React, Node, PostgreSQL, Kubernetes, and system design.")
    assert "react" in resume and "react" in jd
    assert "postgresql" in resume and "postgresql" in jd
    assert "kubernetes" in resume and "kubernetes" in jd
    assert "system design" in resume and "system design" in jd

    score, matched, missing = score_skill_overlap(resume, jd)
    assert score >= 80.0, (score, matched, missing)
    assert "react" in matched and "postgresql" in matched and "system design" in matched
    print("test_skill_aliases_and_phrases PASSED")


def test_rate_limiter_enforced():
    from flask import Flask, g
    from services.rate_limit import rate_limit, reset_rate_limits

    reset_rate_limits()
    test_app = Flask(__name__)

    @test_app.get("/limited")
    @rate_limit(max_requests=2, window_seconds=60, scope="unit_test")
    def _limited():
        return {"ok": True}, 200

    client = test_app.test_client()
    with test_app.app_context():
        g.user_id = "user-rl-1"
    assert client.get("/limited").status_code == 200
    assert client.get("/limited").status_code == 200
    r3 = client.get("/limited")
    assert r3.status_code == 429
    assert "Retry-After" in r3.headers
    reset_rate_limits()
    print("test_rate_limiter_enforced PASSED")


def test_interview_structured_feedback_parsing():
    import app as app_module

    with patch("routes.interview.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch("routes.interview.llm_client.generate") as mock_gen:
        from services.rate_limit import reset_rate_limits
        reset_rate_limits()

        _mock_auth_user(mock_auth_sb, user_id="u1")
        session_row = {
            "id": "sess-fb",
            "user_id": "u1",
            "transcript": [
                {"role": "interviewer", "content": "Explain caching strategies."},
                {"role": "candidate", "content": "Write-through and cache-aside with Redis TTL."},
            ],
        }
        mock_gen.return_value = """```json
        {"overall_score": 86, "dimensions": {"technical_depth": 5, "problem_solving": 4, "communication": 4, "star_structure": 4}, "summary": "Strong technical clarity on Redis cache-aside."}
        ```"""
        tbl = make_chainable_table([session_row])
        mock_sb.return_value.table.return_value = tbl

        client = app_module.app.test_client()
        r = client.post(
            "/api/interview/feedback",
            json={"session_id": "sess-fb"},
            headers={"Authorization": "Bearer faketoken"},
        )
        assert r.status_code == 200, r.get_json()
        update_arg = tbl.update.call_args[0][0]
        assert update_arg["feedback"]["overall_score"] == 86
        assert update_arg["feedback"]["dimensions"]["technical_depth"] == 5
        assert "Redis" in update_arg["feedback"]["summary"]

    print("test_interview_structured_feedback_parsing PASSED")


def test_live_jobs_feed_filtering_and_company_lookup():
    import app as app_module
    from routes.jobs import reset_jobs_cache
    from services.rate_limit import reset_rate_limits

    reset_jobs_cache()
    reset_rate_limits()

    sample_jobs = [
        {
            "id": "greenhouse:stripe:1",
            "external_id": "1",
            "board_slug": "stripe",
            "source": "Greenhouse",
            "company": "Stripe",
            "title": "Software Engineer Intern (Hyderabad)",
            "department": "Engineering",
            "location": "Hyderabad, India",
            "is_india": True,
            "is_hyderabad": True,
            "is_remote": False,
            "job_type": "internship",
            "salary": None,
            "posted_at": "2026-12-01T00:00:00Z",
            "apply_url": "https://stripe.com/jobs/1",
            "snippet": "Python React PostgreSQL Docker",
            "description_text": "Python React PostgreSQL Docker distributed systems",
            "has_full_jd": False,
            "skills": ["python", "react", "postgresql", "docker"],
        },
        {
            "id": "remotive:remotive:2",
            "external_id": "2",
            "board_slug": "remotive",
            "source": "Remotive",
            "company": "RemoteCo",
            "title": "Senior Go Engineer",
            "department": "Backend",
            "location": "USA Only",
            "is_india": False,
            "is_hyderabad": False,
            "is_remote": True,
            "job_type": "full_time",
            "salary": "$180k",
            "posted_at": "2026-11-28T00:00:00Z",
            "apply_url": "https://remotive.com/jobs/2",
            "snippet": "Go Kubernetes",
            "description_text": "Go Kubernetes",
            "has_full_jd": False,
            "skills": ["go", "kubernetes"],
        },
    ]

    with patch("routes.jobs.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch("routes.jobs._collect_all_jobs", return_value=(sample_jobs, ["Greenhouse:Stripe", "Remotive"])), \
         patch("routes.jobs._fetch_greenhouse_board", return_value=[sample_jobs[0]]):

        _mock_auth_user(mock_auth_sb, user_id="u1")

        def table_side_effect(name):
            if name == "resumes":
                return make_chainable_table([{"id": "res-1", "raw_text": "Python React PostgreSQL", "parsed_skills": ["python", "react", "postgresql"]}])
            if name == "peer_profiles":
                return make_chainable_table([{"target_role": "Software Engineer", "skills": ["docker"]}])
            return make_chainable_table([{"id": "jd-new", "raw_text": "Python React", "parsed_requirements": ["python", "react"]}])

        mock_sb.return_value.table.side_effect = table_side_effect

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}

        r = client.get("/api/jobs?location=hyderabad&type=internship", headers=headers)
        assert r.status_code == 200, r.get_json()
        data = r.get_json()
        assert len(data["jobs"]) == 1
        assert data["jobs"][0]["company"] == "Stripe"
        assert data["jobs"][0]["match_score"] == 100.0

        r_bad = client.get("/api/jobs/company?provider=greenhouse&slug=bad/slug!", headers=headers)
        assert r_bad.status_code == 400

        r_co = client.get("/api/jobs/company?provider=greenhouse&slug=stripe", headers=headers)
        assert r_co.status_code == 200, r_co.get_json()
        assert len(r_co.get_json()["jobs"]) == 1

        r_prep = client.post(
            "/api/jobs/prepare-match",
            json={
                "title": "Software Engineer Intern",
                "company": "Stripe",
                "source": "Greenhouse",
                "board_slug": "stripe",
                "external_id": "1",
                "description_text": "Full stack role requiring Python, React, PostgreSQL, Docker, and Kubernetes in Hyderabad.",
            },
            headers=headers,
        )
        assert r_prep.status_code == 201, r_prep.get_json()
        assert r_prep.get_json()["jd"]["id"] == "jd-new"

        # Full career board URL passed in slug parameter should cleanly extract 'stripe'
        r_url_slug = client.get("/api/jobs/company?provider=greenhouse&slug=https://boards.greenhouse.io/stripe", headers=headers)
        assert r_url_slug.status_code == 200, r_url_slug.get_json()

    print("test_live_jobs_feed_filtering_and_company_lookup PASSED")


def test_ats_url_scrape_supports_react_spas():
    import app as app_module

    with patch("routes.matching.get_supabase") as mock_sb, \
         patch("services.auth.get_supabase") as mock_auth_sb, \
         patch("routes.matching.socket.getaddrinfo") as mock_dns, \
         patch("routes.matching.requests.get") as mock_http_get:

        _mock_auth_user(mock_auth_sb, user_id="u1")
        mock_dns.return_value = [(2, 1, 6, "", ("93.184.216.34", 443))]

        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "jobs": [
                {
                    "id": "job-abc-123",
                    "title": "Software Engineer - Distributed Systems",
                    "descriptionPlain": "We build distributed systems using Python, PostgreSQL, React, and Kubernetes across cloud regions.",
                }
            ]
        }
        mock_http_get.return_value = mock_resp
        mock_sb.return_value.table.return_value = make_chainable_table([{"id": "jd-ashby-1"}])

        client = app_module.app.test_client()
        headers = {"Authorization": "Bearer faketoken"}
        r = client.post(
            "/api/jd/scrape",
            json={"url": "https://jobs.ashbyhq.com/supabase/job-abc-123"},
            headers=headers,
        )
        assert r.status_code == 201, r.get_json()
        body = r.get_json()
        assert body["title"] == "Software Engineer - Distributed Systems"
        insert_args = mock_sb.return_value.table.return_value.insert.call_args[0][0]
        assert "postgresql" in insert_args["parsed_requirements"]
        assert "kubernetes" in insert_args["parsed_requirements"]

    print("test_ats_url_scrape_supports_react_spas PASSED")


if __name__ == "__main__":
    test_applications_crud()
    test_missing_auth_header_rejected()
    test_applications_work_without_groq_key()
    test_skill_gaps_aggregates_and_ranks_missing_keywords()
    test_interview_503_when_groq_key_missing()
    test_application_extended_fields()
    test_application_validation_and_partial_column_fallback()
    test_interview_sessions_list_and_guards()
    test_matching_stopword_filtering_and_short_tech_tokens()
    test_match_returns_matched_keywords_and_ats_export()
    test_peer_profile_and_discovery()
    test_jd_scrape()
    test_jd_scrape_ssrf_blocked()
    test_resume_upload_pdf_validation()
    test_resume_optimize()
    test_application_analytics()
    test_supabase_client_thread_isolation()
    test_skill_aliases_and_phrases()
    test_rate_limiter_enforced()
    test_interview_structured_feedback_parsing()
    test_live_jobs_feed_filtering_and_company_lookup()
    test_ats_url_scrape_supports_react_spas()
    print("ALL TESTS PASSED")

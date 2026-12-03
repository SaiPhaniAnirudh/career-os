import logging
from threading import local
import requests

from config import Config
from services.errors import ApiError

logger = logging.getLogger(__name__)

_TIMEOUT = (5, 18)  # 5s connect, 18s read so 2-model fallback stays within 45s client budget
_GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
_THREAD_LOCAL = local()


def _get_session():
    sess = getattr(_THREAD_LOCAL, "session", None)
    if sess is None:
        sess = requests.Session()
        _THREAD_LOCAL.session = sess
    return sess


def generate(prompt, system=None, *, temperature=0.7, max_tokens=1024, json_mode=False):
    """Calls the Groq-hosted LLM via its OpenAI-compatible endpoint.

    Raises ApiError(503) if unreachable or unconfigured so the frontend can show
    a clean 'AI service unavailable' message rather than a stack trace.
    """
    if not Config.GROQ_API_KEY:
        raise ApiError(
            "The AI service isn't configured yet (missing GROQ_API_KEY).",
            status_code=503,
        )

    messages = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})

    headers = {
        "Authorization": f"Bearer {Config.GROQ_API_KEY}",
        "Content-Type": "application/json",
    }

    preferred_model = Config.GROQ_MODEL or "openai/gpt-oss-120b"
    fallback_models = [
        "openai/gpt-oss-120b",
        "llama-3.3-70b-versatile",
        "openai/gpt-oss-20b",
    ]
    models_to_try = [preferred_model] + [m for m in fallback_models if m != preferred_model]

    last_reason = "all models failed"
    for model_name in models_to_try:
        payload = {
            "model": model_name,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        try:
            sess = _get_session()
            resp = sess.post(
                _GROQ_URL,
                json=payload,
                headers=headers,
                timeout=_TIMEOUT,
            )
            if resp.status_code == 200:
                data = resp.json()
                choices = data.get("choices") or []
                if choices and choices[0].get("message", {}).get("content"):
                    return choices[0]["message"]["content"].strip()
                last_reason = "empty completion"
                continue

            # Retry without json_mode if the model rejects response_format
            if json_mode and resp.status_code == 400 and "response_format" in resp.text.lower():
                payload.pop("response_format", None)
                retry_resp = sess.post(
                    _GROQ_URL,
                    json=payload,
                    headers=headers,
                    timeout=_TIMEOUT,
                )
                if retry_resp.status_code == 200:
                    data = retry_resp.json()
                    choices = data.get("choices") or []
                    if choices and choices[0].get("message", {}).get("content"):
                        return choices[0]["message"]["content"].strip()

            logger.warning("Groq model %s returned HTTP %s: %s", model_name, resp.status_code, resp.text[:300])
            if resp.status_code in (401, 403):
                raise ApiError(
                    "AI service authentication failed. Please check the configured GROQ_API_KEY.",
                    status_code=503,
                )
            last_reason = f"HTTP {resp.status_code}"
        except ApiError:
            raise
        except requests.RequestException as exc:
            logger.warning("Groq request failed for model %s: %s", model_name, exc)
            last_reason = "network timeout or connection error"

    raise ApiError(
        f"The AI service is temporarily unavailable ({last_reason}). Please try again shortly.",
        status_code=503,
    )

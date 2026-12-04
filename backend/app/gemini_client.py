
"""Calls Gemini with bounded retries, then OpenRouter when available."""

import json
import threading
from datetime import date

import httpx

from app import openrouter_client
from app.config import settings

API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


class GeminiError(Exception):
    """A message that is safe to show the user."""


_lock = threading.Lock()
_day = date.today()
_used = 0


def enabled() -> bool:
    return bool(settings.gemini_api_key)


def _models() -> list[str]:
    return [
        m.strip()
        for m in settings.gemini_models.split(",")
        if m.strip()
    ]


def _spend() -> bool:
    """Counts one request against today's app-wide limit."""
    global _day, _used

    with _lock:
        today = date.today()

        if today != _day:
            _day, _used = today, 0

        if _used >= settings.gemini_daily_limit:
            return False

        _used += 1
        return True


def _post(model: str, payload: dict) -> httpx.Response:
    """Make one bounded Gemini API call."""

    try:
        return httpx.post(
            API.format(model=model),
            params={"key": settings.gemini_api_key},
            json=payload,
            timeout=15,
        )

    except httpx.TimeoutException as exc:
        raise GeminiError(
            "Google's AI service did not respond within 15 seconds."
        ) from exc

    except httpx.HTTPError as exc:
        raise GeminiError(
            f"Could not reach Google's AI service ({type(exc).__name__})."
        ) from exc


def _problem_text(res: httpx.Response) -> str:
    try:
        return (
            res.json()
            .get("error", {})
            .get("message", "")
            or "no details"
        )

    except ValueError:
        return "no details"


def _call_openrouter(payload: dict, last_problem: str) -> str:
    """Fallback to OpenRouter when Gemini cannot complete the request."""

    if not openrouter_client.enabled():
        raise GeminiError(
            "Gemini could not complete the request, and OpenRouter fallback "
            "is not configured. Check IC_OPENROUTER_API_KEY. "
            "Last Gemini error: " + last_problem
        )

    messages, json_mode, max_tokens = _to_messages(payload)

    try:
        return openrouter_client.complete(
            messages,
            json_mode,
            max_tokens=max_tokens,
        )

    except openrouter_client.OpenRouterError as exc:
        raise GeminiError(
            f"Gemini failed and OpenRouter fallback also failed: {exc}"
        ) from exc


def _call(payload: dict) -> str:
    """Try Gemini models, then fall back to OpenRouter."""

    within_limit = _spend()

    models = _models() if within_limit else []

    last_problem = (
        "no Gemini models are configured"
        if within_limit and not models
        else "app daily limit reached"
        if not within_limit
        else ""
    )

    for model in models[:2]:

        try:
            res = _post(model, payload)

        except GeminiError as exc:
            last_problem = str(exc)
            break

        if res.status_code in (404, 408, 429, 500, 502, 503):
            last_problem = (
                f"{model}: {res.status_code} {_problem_text(res)}"
            )
            continue

        if res.status_code == 400:
            error_message = _problem_text(res)

            # Gemini regional restriction:
            # Stop trying Gemini models and use OpenRouter.
            if "location is not supported" in error_message.lower():
                last_problem = (
                    f"Gemini regional restriction: {error_message}"
                )
                break

            raise GeminiError(
                f"Google's AI service returned an error (400): "
                f"{error_message}"
            )

        if res.status_code >= 400:
            raise GeminiError(
                f"Google's AI service returned an error "
                f"({res.status_code}): {_problem_text(res)}"
            )

        try:
            parts = res.json()["candidates"][0]["content"]["parts"]

            return "".join(
                part.get("text", "")
                for part in parts
            )

        except (KeyError, IndexError, TypeError, ValueError):
            last_problem = (
                "The AI service returned an empty or blocked reply."
            )
            break

    # Gemini failed, so use OpenRouter.
    return _call_openrouter(payload, last_problem)


def _to_messages(payload: dict) -> tuple[list[dict], bool, int | None]:
    """Convert a Gemini request into OpenRouter chat messages."""

    def text_of(parts: list[dict]) -> str:
        return "".join(
            part.get("text", "")
            for part in parts
        )

    messages: list[dict] = []

    system = payload.get("systemInstruction")

    if system:
        messages.append({
            "role": "system",
            "content": text_of(system.get("parts", [])),
        })

    for item in payload.get("contents", []):

        role = (
            "assistant"
            if item.get("role") == "model"
            else "user"
        )

        messages.append({
            "role": role,
            "content": text_of(item.get("parts", [])),
        })

    generation_config = payload.get("generationConfig", {})

    json_mode = (
        "responseMimeType" in generation_config
    )

    max_tokens = generation_config.get("maxOutputTokens")

    return (
        messages,
        json_mode,
        max_tokens if isinstance(max_tokens, int) else None,
    )


def generate_json(prompt: str, schema: dict) -> dict:
    """Generate a JSON object using Gemini or OpenRouter."""

    text = _call({
        "contents": [
            {
                "role": "user",
                "parts": [{"text": prompt}],
            }
        ],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": schema,
        },
    })

    try:
        data = json.loads(text)

    except json.JSONDecodeError as exc:
        raise GeminiError(
            "The AI returned something that isn't valid JSON. Try again."
        ) from exc

    if not isinstance(data, dict):
        raise GeminiError(
            "The AI returned the wrong shape. Try again."
        )

    return data


def chat(
    messages: list[dict],
    json_mode: bool = False,
    max_output_tokens: int | None = None,
    response_schema: dict | None = None,
) -> str:
    """Accept shared chat messages with system, user and assistant roles."""

    system_text = [
        m["content"]
        for m in messages
        if m.get("role") == "system"
    ]

    contents = [
        {
            "role": (
                "model"
                if m["role"] == "assistant"
                else "user"
            ),
            "parts": [{"text": m["content"]}],
        }
        for m in messages
        if m.get("role") != "system"
    ]

    payload: dict = {
        "contents": contents
    }

    if system_text:
        payload["systemInstruction"] = {
            "parts": [
                {"text": "\n".join(system_text)}
            ]
        }

    generation_config: dict[str, object] = {}

    if json_mode:
        generation_config["responseMimeType"] = "application/json"

    if response_schema:
        generation_config["responseSchema"] = response_schema

    if max_output_tokens:
        generation_config["maxOutputTokens"] = max_output_tokens

    if generation_config:
        payload["generationConfig"] = generation_config

    return _call(payload)

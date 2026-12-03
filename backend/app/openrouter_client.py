"""Fallback AI provider: OpenRouter. Used only when every Gemini model is busy or out of quota.

OpenRouter's free-model router ("openrouter/free") picks a free model for each request.
Free models have their own limits: 50 requests a day with under $10 of credit bought,
and 1000 a day with $10 or more.
"""

import httpx

from app.config import settings

API = "https://openrouter.ai/api/v1/chat/completions"


class OpenRouterError(Exception):
    """A message that is safe to show the user."""


def enabled() -> bool:
    return bool(settings.openrouter_api_key)


def _models() -> list[str]:
    return [m.strip() for m in settings.openrouter_models.split(",") if m.strip()]


def complete(messages: list[dict], json_mode: bool = False, max_tokens: int | None = None) -> str:
    models = _models()
    if not models:
        raise OpenRouterError("No OpenRouter model is set. Add IC_OPENROUTER_MODELS in the .env file.")

    last_problem = ""
    for model in models:
        body: dict = {"model": model, "messages": messages}
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        if max_tokens:
            body["max_tokens"] = max_tokens
        try:
            res = httpx.post(
                API,
                headers={"Authorization": f"Bearer {settings.openrouter_api_key}"},
                json=body,
                timeout=25,
            )
        except httpx.HTTPError as exc:
            raise OpenRouterError("Could not reach OpenRouter. Check the internet connection and try again.") from exc

        if res.status_code in (404, 429, 502, 503):
            last_problem = f"{model}: {res.status_code}"
            continue
        if res.status_code >= 400:
            raise OpenRouterError(f"OpenRouter returned an error ({res.status_code}). Check the API key.")
        try:
            content = res.json()["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise OpenRouterError("OpenRouter returned an empty reply. Try again.") from exc
        if not content:
            raise OpenRouterError("OpenRouter returned an empty reply. Try again.")
        return content

    raise OpenRouterError("OpenRouter is also busy or out of free quota. Try again later. Last error: " + last_problem)
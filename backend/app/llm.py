import hashlib
import json
import math
import re
from dataclasses import dataclass

from app import gemini_client, openrouter_client

SCORE_PROMPT = (
    "You are a strict but fair technical interviewer. "
    "Score the candidate's answer from 0 to 10 for correctness, clarity and completeness. "
    "Reply ONLY with JSON in this shape: "
    '{"score": integer, "feedback": string, "follow_up": string}.'
)

CHAT_PROMPT = (
    "You are an interview coach for students and fresh graduates. "
    "Be direct and practical. Explain concepts simply, give short examples, "
    "and ask one follow-up question when it helps the user practise."
)

QUESTIONS_PROMPT = (
    "You are a technical interviewer. Reply ONLY with JSON in this shape: "
    '{"questions": [string, string, string]}.'
)

SUMMARY_PROMPT = (
    "Summarise this interview-coaching conversation in under 150 words. "
    "Keep the user's goals, weak topics, decisions and open questions. Plain text only."
)


@dataclass
class Scoring:
    score: int
    feedback: str
    follow_up: str


class LLMError(Exception):
    """Raised when the model is unreachable or returns something unusable."""


def _chat(
    messages: list[dict],
    json_mode: bool = False,
    options: dict | None = None,
    max_output_tokens: int | None = None,
    response_schema: dict | None = None,
) -> str:
    if gemini_client.enabled():
        try:
            return gemini_client.chat(messages, json_mode, max_output_tokens, response_schema)
        except gemini_client.GeminiError as exc:
            raise LLMError(str(exc)) from exc
    if openrouter_client.enabled():
        try:
            return openrouter_client.complete(messages, json_mode, max_tokens=max_output_tokens)
        except openrouter_client.OpenRouterError as exc:
            raise LLMError(str(exc)) from exc
    raise LLMError(
        "No AI provider is configured. Set IC_GEMINI_API_KEY or IC_OPENROUTER_API_KEY."
    )


def complete_chat(messages: list[dict], json_mode: bool = False) -> str:
    """Generate a reply through the configured Gemini/OpenRouter path."""
    return _chat(messages, json_mode)


def _parse_json(content: str) -> dict:
    try:
        data = json.loads(content)
    except ValueError as exc:
        raise LLMError(f"Model did not return JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise LLMError("Model JSON was not an object")
    return data


def score_answer(question: str, answer: str) -> Scoring:
    content = _chat(
        [
            {"role": "system", "content": SCORE_PROMPT},
            {"role": "user", "content": f"Question: {question}\n\nAnswer: {answer}"},
        ],
        json_mode=True,
    )
    data = _parse_json(content)
    try:
        return Scoring(
            score=max(0, min(10, int(data["score"]))),
            feedback=str(data["feedback"]),
            follow_up=str(data.get("follow_up", "")),
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise LLMError(f"Score JSON had the wrong shape: {exc}") from exc


def chat_reply(messages: list[dict], context: str = "") -> str:
    system = CHAT_PROMPT
    if context:
        system += f"\n\nWhat you know about this user: {context}"
    return _chat([{"role": "system", "content": system}, *messages])


def summarize_conversation(previous_summary: str, transcript: str) -> str:
    content = _chat(
        [
            {"role": "system", "content": SUMMARY_PROMPT},
            {
                "role": "user",
                "content": f"Previous summary:\n{previous_summary or 'none'}\n\nNew messages:\n{transcript}",
            },
        ]
    )
    return content.strip()


def embed(text: str) -> list[float]:
    """Create a deterministic local text vector for resume retrieval."""
    dimensions = 256
    vector = [0.0] * dimensions
    tokens = re.findall(r"[a-z0-9]+", text.casefold())
    features = tokens + [f"{left}_{right}" for left, right in zip(tokens, tokens[1:])]
    for feature in features:
        index = int.from_bytes(
            hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest(),
            "big",
        ) % dimensions
        vector[index] += 1.0
    magnitude = math.sqrt(sum(value * value for value in vector))
    return [value / magnitude for value in vector] if magnitude else vector


def generate_questions(context: str, topic: str) -> list[str]:
    user_message = (
        f"Topic: {topic}\n\nResume excerpts:\n{context}\n\n"
        "Write 3 interview questions that test whether the candidate can explain these "
        "claims with numbers and trade-offs."
    )
    content = _chat(
        [
            {"role": "system", "content": QUESTIONS_PROMPT},
            {"role": "user", "content": user_message},
        ],
        json_mode=True,
    )
    data = _parse_json(content)
    try:
        return [str(q) for q in data["questions"]][:3]
    except (KeyError, TypeError) as exc:
        raise LLMError(f"Questions JSON had the wrong shape: {exc}") from exc

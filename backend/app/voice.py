from functools import lru_cache

from app.config import settings


class VoiceError(Exception):
    """Raised when speech-to-text is not installed or fails."""


@lru_cache
def _model():
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise VoiceError("Voice needs faster-whisper. Run: uv sync --extra voice") from exc
    try:
        # The first call downloads the model once, then it is kept in memory.
        return WhisperModel(settings.whisper_model, device="auto", compute_type="int8")
    except Exception as exc:
        raise VoiceError(f"Could not load the speech model: {exc}") from exc


def transcribe(path: str) -> str:
    model = _model()
    try:
        segments, _info = model.transcribe(path)
        return " ".join(segment.text.strip() for segment in segments).strip()
    except Exception as exc:
        raise VoiceError(f"Could not transcribe the audio: {exc}") from exc

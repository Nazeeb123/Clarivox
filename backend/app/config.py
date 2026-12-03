from typing import Literal

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Settings come from environment variables prefixed with IC_ (or a .env file)."""

    # DATABASE_URL is deployment-friendly; IC_DATABASE_URL remains supported.
    database_url: str = Field(
        default="sqlite:///./interview.db",
        validation_alias=AliasChoices("DATABASE_URL", "IC_DATABASE_URL"),
    )
    database_pool_size: int = 3
    database_max_overflow: int = 2
    database_ssl_ca: str = Field(
        default="", validation_alias=AliasChoices("DATABASE_SSL_CA", "IC_DATABASE_SSL_CA")
    )
    # Kept to tolerate older .env files; AI requests no longer use Ollama.
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "qwen2.5:3b"
    embed_model: str = "nomic-embed-text"
    whisper_model: str = "small"
    # Google Gemini (free tier). When the key is set, chat and problem generation use Gemini.
    # Models are tried in this order, comma-separated. Each model has its own free daily quota.
    gemini_api_key: str = ""
    gemini_models: str = (
        "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite,"
        "gemini-3-flash-preview,gemini-2.5-flash,gemini-2.5-flash-lite,gemini-2.5-pro"
    )
    gemini_daily_limit: int = 200
    # Model for the live voice interview (free preview; check Google AI Studio for current limits).
    live_model: str = "gemini-3.1-flash-live-preview"
    # Google sign-in client ID (from your .env as IC_GOOGLE_CLIENT_ID).
    google_client_id: str = ""
    # OpenRouter (fallback when every Gemini model is busy or out of quota).
    openrouter_api_key: str = ""
    openrouter_models: str = "openrouter/free"
    # Change this before deploying. The default is only for local development.
    jwt_secret: str = "dev-only-change-me-to-a-much-longer-local-secret-key"
    token_minutes: int = 60 * 24 * 7
    app_environment: Literal["development", "production"] = "production"
    code_execution_enabled: bool = False

    model_config = SettingsConfigDict(env_prefix="IC_", env_file=".env", extra="ignore")


settings = Settings()

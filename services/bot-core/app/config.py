from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "development"
    internal_service_token: str = "change-me-strong-random-token-32chars"

    database_url: str = "postgresql+asyncpg://apa_bot:apa_dev_password@postgres:5432/apa_chatbot"
    redis_url: str = "redis://redis:6379/0"
    celery_broker_url: str = "redis://redis:6379/1"
    celery_result_backend: str = "redis://redis:6379/2"

    # Connectors (ARC-15)
    fb_connector_url: str = "http://fb-connector:8001"
    zalo_connector_url: str = "http://zalo-connector:8002"

    # LLM Gateway (NO secret fallback; empty key disables AI safely)
    llm_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai"
    llm_api_key: str = ""
    llm_chat_model: str = "gemini-2.5-flash"
    llm_vision_model: str = "gemini-2.5-pro"
    llm_timeout_seconds: float = 25.0

    # Embedding
    embedding_base_url: str = "https://api.openai.com/v1"
    embedding_api_key: str = ""
    embedding_model: str = "text-embedding-3-small"

    # Trigger & Debounce rules
    bot_trigger_mentions: str = "@APA.ai,@apa.ai,apa.ai"
    debounce_seconds: int = 15
    debounce_max_wait_seconds: int = 60
    idle_question_wait_seconds: int = 300
    auto_detect_unanswered_enabled: bool = False
    qa_match_threshold: int = 80
    allow_zalo_dm: bool = True
    allow_fb_dm: bool = True
    student_rate_limit_max: int = 5
    student_rate_limit_window_seconds: int = 300
    max_student_message_chars: int = 2000

    # Telegram alert
    telegram_bot_token: str = ""
    telegram_alert_chat_id: str = ""

    # Internal CTV/GV alert groups (bot pings here silently when it cannot answer)
    internal_alert_group_zalo: str = "zalo-group-internal-ctv"
    internal_alert_group_fb: str = "fb-group-internal-ctv"
    qa_media_dir: str = "/data/qa_media"

    @property
    def trigger_keywords(self) -> list[str]:
        return [k.strip().lower() for k in self.bot_trigger_mentions.split(",") if k.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Stock Analyzer Dashboard"
    secret_key: str = "change-me-in-production"
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 24
    database_url: str = "sqlite:///./stock_analyzer.db"
    frontend_origin: str = "http://localhost:8000"
    stock_cache_ttl_seconds: int = 300
    default_prediction_days: int = 14
    default_history_period: str = "6mo"
    default_virtual_cash_balance: float = 1_000_000

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")


@lru_cache
def get_settings() -> Settings:
    return Settings()

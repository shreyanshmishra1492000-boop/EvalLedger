from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    APP_NAME: str = "EvalLedger"
    DATABASE_URL: str = "sqlite:///./eval_ledger.db"
    ALLOWED_ORIGINS: str = "*"
    OPENAI_API_KEY: str | None = None
    GEMINI_API_KEY: str | None = None

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()

MODEL_PRICING_PER_1M: dict[str, dict[str, float]] = {
    "mock-fast": {"input": 0.15, "output": 0.60},
    "mock-expensive": {"input": 2.50, "output": 10.00},
    "gpt-4o-mini": {"input": 0.15, "output": 0.60},
    "gpt-4o": {"input": 2.50, "output": 10.00},
    "gemini-3.5-flash-lite": {"input": 0.10, "output": 0.40},
}

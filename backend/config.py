"""Central settings, loaded from environment / .env (see .env.example)."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    postgres_db: str = "agriproof"
    postgres_user: str = "agriproof"
    postgres_password: str = "agriproof_dev"
    postgres_host: str = "localhost"
    postgis_host_port: int = 5434

    redis_host: str = "localhost"
    redis_host_port: int = 6380

    minio_host: str = "localhost"
    minio_api_host_port: int = 9010
    minio_root_user: str = "agriproof"
    minio_root_password: str = "agriproof_dev_secret"
    minio_secure: bool = False
    minio_buckets: str = "agriproof-rasters,agriproof-evidence"

    @property
    def database_dsn(self) -> str:
        return (
            f"postgresql://{self.postgres_user}:{self.postgres_password}"
            f"@{self.postgres_host}:{self.postgis_host_port}/{self.postgres_db}"
        )

    @property
    def redis_url(self) -> str:
        return f"redis://{self.redis_host}:{self.redis_host_port}/0"

    @property
    def minio_endpoint(self) -> str:
        return f"{self.minio_host}:{self.minio_api_host_port}"

    @property
    def bucket_list(self) -> list[str]:
        return [b.strip() for b in self.minio_buckets.split(",") if b.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

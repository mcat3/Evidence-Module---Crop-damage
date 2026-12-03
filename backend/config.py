"""Central settings, loaded from environment / .env (see .env.example).

Host-side tools (venv) use the published host ports on localhost. Containers set the
explicit DATABASE_URL / REDIS_URL / MINIO_ENDPOINT overrides to reach services by name.
"""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    postgres_db: str = "agriproof"
    postgres_user: str = "agriproof"
    postgres_password: str = "agriproof_dev"
    postgres_host: str = "localhost"
    postgis_host_port: int = 5434
    database_url: str | None = None

    redis_host: str = "localhost"
    redis_host_port: int = 6380
    redis_url_override: str | None = None

    minio_host: str = "localhost"
    minio_api_host_port: int = 9010
    minio_endpoint_override: str | None = None
    minio_root_user: str = "agriproof"
    minio_root_password: str = "agriproof_dev_secret"
    minio_secure: bool = False
    minio_buckets: str = "agriproof-rasters,agriproof-evidence"
    evidence_bucket: str = "agriproof-evidence"
    # Explore's images cropped to parcels (backend/api/explore.py), under `explore/crops/`.
    explore_bucket: str = "agriproof-rasters"

    # HMAC key for evidence package signatures. The default is a published dev key: packages
    # signed with it are tamper-evident against accidental edits only, and say so (key_id).
    signing_key: str = "agriproof-local-dev-signing-key"
    signing_key_id: str = "local-dev"

    # Dedup policy (CLAUDE.md §4A)
    dedup_min_overlap_ratio: float = 0.85
    dedup_date_tolerance_days: int = 5

    seed_demo_on_startup: bool = True
    celery_always_eager: bool = False

    @property
    def database_dsn(self) -> str:
        if self.database_url:
            return self.database_url
        return (
            f"postgresql://{self.postgres_user}:{self.postgres_password}"
            f"@{self.postgres_host}:{self.postgis_host_port}/{self.postgres_db}"
        )

    @property
    def redis_url(self) -> str:
        return self.redis_url_override or f"redis://{self.redis_host}:{self.redis_host_port}/0"

    @property
    def minio_endpoint(self) -> str:
        return self.minio_endpoint_override or f"{self.minio_host}:{self.minio_api_host_port}"

    @property
    def bucket_list(self) -> list[str]:
        return [b.strip() for b in self.minio_buckets.split(",") if b.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

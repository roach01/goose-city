from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    app_url: str = "http://localhost:8920"
    app_secret: str
    admin_username: str = "admin"
    admin_password: str
    database_url: str
    s3_endpoint: str = "http://storage:3900"
    s3_region: str = "garage"
    s3_bucket: str = "datacenter"
    s3_access_key: str
    s3_secret_key: str
    max_asset_bytes: int = 20 * 1024**3
    part_bytes: int = 8 * 1024**2
    cookie_secure: bool = False


@lru_cache
def settings() -> Settings:
    return Settings()

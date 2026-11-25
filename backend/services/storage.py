"""MinIO (S3-compatible) object storage for evidence packages and rendered dossiers."""
from __future__ import annotations

import io
from functools import lru_cache

from minio import Minio

from backend.config import get_settings


@lru_cache
def client() -> Minio:
    s = get_settings()
    return Minio(s.minio_endpoint, access_key=s.minio_root_user, secret_key=s.minio_root_password,
                 secure=s.minio_secure)


def ensure_buckets() -> None:
    s = get_settings()
    for b in {*s.bucket_list, s.evidence_bucket}:
        if not client().bucket_exists(b):
            client().make_bucket(b)


def put_bytes(key: str, data: bytes, content_type: str) -> str:
    bucket = get_settings().evidence_bucket
    client().put_object(bucket, key, io.BytesIO(data), len(data), content_type=content_type)
    return f"s3://{bucket}/{key}"


def get_bytes(uri: str) -> bytes:
    bucket, key = uri.removeprefix("s3://").split("/", 1)
    resp = client().get_object(bucket, key)
    try:
        return resp.read()
    finally:
        resp.close()
        resp.release_conn()

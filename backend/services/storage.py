"""MinIO (S3-compatible) object storage for evidence packages, rendered dossiers and Explore's cropped images."""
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
    for b in {*s.bucket_list, s.evidence_bucket, s.explore_bucket}:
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


# ---------------------------------------------------------------- Explore's cropped images

CROPS_PREFIX = "explore/crops/"


def _crop_name(key: str) -> str:
    return f"{CROPS_PREFIX}{key}.png"


def has_crop(key: str) -> bool:
    from minio.error import S3Error

    try:
        client().stat_object(get_settings().explore_bucket, _crop_name(key))
    except S3Error as exc:
        if exc.code in ("NoSuchKey", "NoSuchObject"):
            return False
        raise
    return True


def save_crop(key: str, png: bytes) -> None:
    client().put_object(get_settings().explore_bucket, _crop_name(key), io.BytesIO(png), len(png),
                        content_type="image/png")


def read_crop(key: str) -> bytes:
    resp = client().get_object(get_settings().explore_bucket, _crop_name(key))
    try:
        return resp.read()
    finally:
        resp.close()
        resp.release_conn()


def crops_size() -> int:
    """Total size in bytes of every saved crop."""
    return sum(obj.size or 0 for obj in client().list_objects(get_settings().explore_bucket, prefix=CROPS_PREFIX,
                                                              recursive=True))

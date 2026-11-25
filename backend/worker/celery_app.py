"""Celery application (Redis broker). Job state lives in PostGIS, so no result backend is used.

Run: celery -A backend.worker.celery_app worker --loglevel=info --concurrency=2
"""
from celery import Celery

from backend.config import get_settings

_s = get_settings()
celery_app = Celery("agriproof", broker=_s.redis_url, include=["backend.worker.tasks"])
celery_app.conf.update(
    task_ignore_result=True,
    task_acks_late=True,                 # a crashed worker's job is redelivered
    worker_prefetch_multiplier=1,        # assessments are long; don't hoard them
    task_always_eager=_s.celery_always_eager,
    task_eager_propagates=False,
    broker_connection_retry_on_startup=True,
)

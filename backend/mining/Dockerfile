# Mining Reports API + worker. Build from the repo root:
#   docker compose --profile mining build mining-api
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MPLCONFIGDIR=/tmp/matplotlib

RUN apt-get update \
    && apt-get install -y --no-install-recommends libexpat1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY docs/mining/requirements-pipeline.txt docs/mining/requirements-backend.txt ./
RUN pip install -r requirements-pipeline.txt -r requirements-backend.txt

# Mining code only: the Agriculture Reports backend, model and demos are not needed here.
COPY core/__init__.py core/
COPY core/models/__init__.py core/models/
COPY core/models/mining core/models/mining
COPY core/plugins core/plugins
COPY core/telemetry.py core/
COPY backend/__init__.py backend/
COPY backend/mining backend/mining
COPY scripts/mining scripts/mining
COPY demo/mining demo/mining

RUN useradd --create-home --uid 10001 terraproof \
    && mkdir -p /app/outputs/jobs \
    && chown -R terraproof /app/outputs
USER terraproof

EXPOSE 8000
CMD ["uvicorn", "backend.mining.app.main:app", "--host", "0.0.0.0", "--port", "8000"]

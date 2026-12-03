# Agriculture Reports API + Celery worker image (Python 3.12; includes the ML/geospatial pipeline deps
# because the worker executes core.models.agri.pipelines.assessment.assess in-process).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR \
    GDAL_HTTP_MERGE_CONSECUTIVE_RANGES=YES \
    GDAL_HTTP_MULTIPLEX=YES \
    GDAL_HTTP_MAX_RETRY=4 \
    GDAL_HTTP_RETRY_DELAY=2 \
    CPL_VSIL_CURL_ALLOWED_EXTENSIONS=.tif,.tiff,.TIF \
    AWS_NO_SIGN_REQUEST=YES \
    VSI_CACHE=TRUE

RUN apt-get update \
    && apt-get install -y --no-install-recommends libexpat1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY docs/agri/requirements-pipeline.txt docs/agri/requirements-backend.txt ./
RUN pip install -r requirements-pipeline.txt -r requirements-backend.txt
COPY docs/agri/requirements-explore.txt ./
RUN pip install -r requirements-explore.txt

COPY backend ./backend
COPY core ./core
COPY demo ./demo
COPY infra ./infra

EXPOSE 8000
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]

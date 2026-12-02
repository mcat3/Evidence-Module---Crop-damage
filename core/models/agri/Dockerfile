# Agriculture Reports ML/geospatial pipeline image — Python 3.12 so rasterio/GDAL wheels install cleanly.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    # GDAL tuning for remote Cloud-Optimized GeoTIFF reads over HTTPS.
    GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR \
    GDAL_HTTP_MERGE_CONSECUTIVE_RANGES=YES \
    GDAL_HTTP_MULTIPLEX=YES \
    GDAL_HTTP_MAX_RETRY=4 \
    GDAL_HTTP_RETRY_DELAY=2 \
    CPL_VSIL_CURL_ALLOWED_EXTENSIONS=.tif,.tiff,.TIF \
    AWS_NO_SIGN_REQUEST=YES \
    VSI_CACHE=TRUE

# rasterio's bundled GDAL links against libexpat, which python:*-slim does not ship.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libexpat1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY docs/agri/requirements-pipeline.txt .
RUN pip install -r requirements-pipeline.txt

# Source is bind-mounted at /app by docker compose for development; copy for standalone use.
COPY core ./core
COPY demo ./demo

ENTRYPOINT ["python", "-m", "core.models.agri.cli"]
CMD ["--help"]

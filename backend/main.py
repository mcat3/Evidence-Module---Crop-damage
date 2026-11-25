"""AgriProof FastAPI application entrypoint.

Run:  uvicorn backend.main:app --reload --port 8001
"""
from fastapi import FastAPI
from fastapi.responses import JSONResponse

from backend.services.health import check_all

app = FastAPI(
    title="AgriProof — Satellite & Weather Crop-Loss Evidence Service",
    version="0.1.0",
)


@app.get("/health", tags=["ops"])
def health() -> JSONResponse:
    """Liveness + dependency readiness. Returns 503 if any dependency is DOWN."""
    report = check_all()
    return JSONResponse(report, status_code=200 if report["status"] == "UP" else 503)


# Milestone 3 wires in: POST /api/v1/assess, GET /api/v1/evidence/{job_id}/{json,html}

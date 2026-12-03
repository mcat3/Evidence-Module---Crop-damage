"""Agriculture Reports FastAPI application entrypoint.

Run (container): uvicorn backend.main:app --host 0.0.0.0 --port 8000   (published on host :8001)
"""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.api.explore import router as explore_router
from backend.api.routes import router
from backend.config import get_settings
from backend.services.health import check_all

log = logging.getLogger("agriproof")


@asynccontextmanager
async def lifespan(_: FastAPI):
    from backend.db.session import apply_migrations
    from backend.services.storage import ensure_buckets

    apply_migrations()
    ensure_buckets()
    if get_settings().seed_demo_on_startup:
        from backend.seed_demo import seed
        try:
            seed()
        except Exception:  # noqa: BLE001 - demo seeding must never block the API
            log.exception("demo seed failed")
    yield


app = FastAPI(
    title="Agriculture Reports — Satellite & Weather Crop-Loss Evidence Service",
    version="0.3.0",
    lifespan=lifespan,
)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:3001", "http://127.0.0.1:3001"],
                   allow_methods=["GET", "POST"], allow_headers=["*"],
                   expose_headers=["X-AgriProof-Package-SHA256"])
app.include_router(router)
app.include_router(explore_router)


@app.get("/health", tags=["ops"])
def health() -> JSONResponse:
    """Liveness + dependency readiness. Returns 503 if any dependency is DOWN."""
    report = check_all()
    return JSONResponse(report, status_code=200 if report["status"] == "UP" else 503)

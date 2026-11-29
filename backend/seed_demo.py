"""Load the pre-computed demo assessments (demo/agri/*/assessment.json) as COMPLETED jobs.

Idempotent: a case whose exact request fingerprint already has a COMPLETED job is skipped.
The demo payloads go through the same validation, signing and storage path as live jobs.

    python -m backend.seed_demo
"""
from __future__ import annotations

import json
import logging
from datetime import date
from pathlib import Path

from backend.db.session import connection
from backend.services import dedup

log = logging.getLogger(__name__)
DEMO_DIR = Path(__file__).resolve().parents[1] / "demo" / "agri"


def seed(demo_dir: Path = DEMO_DIR) -> list[dict[str, str]]:
    from backend.worker.tasks import finalize_job

    out = []
    for path in sorted(demo_dir.glob("*/assessment.json")):
        ev = json.loads(path.read_text(encoding="utf-8"))
        r = ev["request"]
        sub = dedup.Submission.build(r["aoi"], date.fromisoformat(r["baseline_date"]),
                                     date.fromisoformat(r["target_date"]), r["crop_type"], source="demo_seed")
        with connection() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(%s)", (dedup.DEDUP_LOCK_KEY,))
            existing = conn.execute(
                "SELECT job_id::text AS job_id FROM assessment_jobs WHERE request_fingerprint = %s "
                "AND status = 'COMPLETED' AND source = 'demo_seed' LIMIT 1", (sub.fingerprint,)).fetchone()
            if existing:
                out.append({"case": path.parent.name, "job_id": existing["job_id"], "action": "exists"})
                continue
            job = dedup.insert_job(conn, sub, status="RUNNING")
            finalize_job(conn, dedup.get_job(conn, job["job_id"]), ev)
            conn.commit()
            out.append({"case": path.parent.name, "job_id": job["job_id"], "action": "seeded"})
    log.info("demo seed: %s", out)
    return out


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    print(json.dumps(seed(), indent=2))

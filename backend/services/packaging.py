"""Tamper-evident evidence packages.

Envelope (stored verbatim in MinIO):
    {"package": {...job metadata, headline summary, full evidence payload...},
     "integrity": {"package_sha256": SHA256(canonical_json(package)),
                   "signature": {"algorithm": "HMAC-SHA256", "key_id": ..., "value": HMAC(key, sha)}}}

The package digest is also stored in PostGIS (`assessment_jobs.package_sha256`), so an object
edited in storage fails verification on read even if its embedded digest was recomputed.
"""
from __future__ import annotations

import hashlib
import hmac
import json
from datetime import date, datetime
from typing import Any

from backend.config import get_settings
from backend.services.fingerprint import canonical_json

# Was "agriproof.evidence_package.v1" before 2026-12-03. Older packages keep it; nothing checks this label.
PACKAGE_TYPE = "agriculture.evidence_package.v1"
CANONICALIZATION = "JSON with sorted keys, separators (',', ':'), UTF-8, no ASCII escaping"


def _clean(v: Any) -> Any:
    if isinstance(v, (date, datetime)):
        return v.isoformat()
    return v


def job_metadata(job: dict[str, Any]) -> dict[str, Any]:
    keys = ("job_id", "request_fingerprint", "crop_type", "baseline_date", "target_date", "aoi_area_ha",
            "source", "force_recompute", "supersedes_job_id", "ground_truth_loss_pct",
            "reference_yield_t_ha", "created_at")
    # Absent optional inputs are omitted rather than serialised as null.
    return {k: _clean(job[k]) for k in keys if job.get(k) is not None}


def headline(evidence: dict[str, Any]) -> dict[str, Any]:
    p = evidence["parcel_prediction"]
    m = evidence["missingness"]
    return {
        "damage_pct": p["damage_pct"],
        "estimated_yield_loss_t_ha": p["estimated_yield_loss_t_ha"],
        "meets_33pct_loss_threshold": p["meets_33pct_loss_threshold"],
        "features_measured": m["measured"],
        "features_not_measured": m["not_measured"],
        "missingness_rate": m["missingness_rate"],
        "parcel_ground_truth_status": evidence["parcel_ground_truth_metrics"]["status"],
        "label_provenance": evidence["calibration_holdout_metrics"].get("label_provenance", "UNKNOWN"),
    }


def build_envelope(job: dict[str, Any], evidence: dict[str, Any]) -> tuple[bytes, str]:
    s = get_settings()
    package = {
        "package_type": PACKAGE_TYPE,
        "job": job_metadata(job),
        "canonical_aoi": job["canonical_geojson"],
        "summary": headline(evidence),
        "evidence": evidence,
    }
    sha = hashlib.sha256(canonical_json(package).encode("utf-8")).hexdigest()
    sig = hmac.new(s.signing_key.encode(), sha.encode(), hashlib.sha256).hexdigest()
    envelope = {
        "package": package,
        "integrity": {
            "package_sha256": sha,
            "canonicalization": CANONICALIZATION,
            "signature": {"algorithm": "HMAC-SHA256", "key_id": s.signing_key_id, "value": sig},
        },
    }
    return canonical_json(envelope).encode("utf-8"), sha


def verify_envelope(raw: bytes, expected_sha: str | None) -> tuple[dict[str, Any], dict[str, Any]]:
    """Return (envelope, verification report). Never raises on a mismatch: reports it."""
    s = get_settings()
    env = json.loads(raw)
    sha = hashlib.sha256(canonical_json(env["package"]).encode("utf-8")).hexdigest()
    claimed = env["integrity"]["package_sha256"]
    sig = env["integrity"]["signature"]
    expected_sig = hmac.new(s.signing_key.encode(), sha.encode(), hashlib.sha256).hexdigest()
    checks = {
        "recomputed_sha256_matches_embedded": sha == claimed,
        "recomputed_sha256_matches_database": sha == expected_sha,
        "hmac_signature_valid": (sig["key_id"] == s.signing_key_id
                                 and hmac.compare_digest(sig["value"], expected_sig)),
    }
    report = {"verified": all(checks.values()), "checks": checks, "recomputed_sha256": sha,
              "database_sha256": expected_sha or "ABSENT"}
    return env, report

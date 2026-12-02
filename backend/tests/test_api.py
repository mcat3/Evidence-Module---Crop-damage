"""End-to-end API: assess -> eager worker -> signed package in MinIO -> JSON/HTML evidence."""
from __future__ import annotations

import hashlib
import pytest
import json
import re

from backend.tests.conftest import square

REQ = {"aoi": square(), "baseline_date": "2023-07-15", "target_date": "2023-09-15", "crop_type": "soybean"}


def post(client, **over):
    return client.post("/api/v1/assess", json={**REQ, **over})


def test_assess_miss_then_evidence_json_is_signed_and_verified(client, offline_pipeline):
    r = post(client)
    assert r.status_code == 202, r.text
    body = r.json()
    assert body["deduplication_status"] == "MISS" and len(body["request_fingerprint"]) == 64
    job_id = body["job_id"]

    status = client.get(f"/api/v1/jobs/{job_id}").json()
    assert status["status"] == "COMPLETED"           # eager Celery ran the worker task

    e = client.get(f"/api/v1/evidence/{job_id}/json")
    assert e.status_code == 200
    env = e.json()
    assert env["verification"]["verified"] is True
    assert e.headers["X-AgriProof-Package-SHA256"] == env["integrity"]["package_sha256"]
    canonical = json.dumps(env["package"], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    assert hashlib.sha256(canonical.encode()).hexdigest() == env["integrity"]["package_sha256"]
    assert env["integrity"]["signature"]["algorithm"] == "HMAC-SHA256"

    ev = env["package"]["evidence"]
    assert len(ev["features"]) == 17
    hm = ev["calibration_holdout_metrics"]["complete_feature_metrics"]
    assert {"mae_pct_points", "rmse_pct_points", "nrmse_pct", "r2", "mbe_pct_points"} <= hm.keys()
    assert ev["parcel_ground_truth_metrics"] == {
        "status": "NOT_MEASURED", "value": None, "reason": "NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED",
        "detail": ev["parcel_ground_truth_metrics"]["detail"]}
    assert env["package"]["job"]["request_fingerprint"] == body["request_fingerprint"]
    assert offline_pipeline["calls"] == 1


def test_duplicate_and_overlapping_requests_return_cached_evidence_without_compute(client, offline_pipeline):
    first = post(client).json()

    exact = post(client)
    assert exact.status_code == 200
    eb = exact.json()
    assert eb["deduplication_status"] == "OVERLAP_HIT"
    assert eb["match"]["match_type"] == "EXACT_FINGERPRINT"
    assert eb["overlapping_job_id"] == first["job_id"]
    assert eb["integrity"]["verified"] is True
    assert eb["evidence_package"]["package"]["job"]["job_id"] == first["job_id"]

    shifted = post(client, aoi=square(shift_east_m=10, shift_north_m=-10),
                   baseline_date="2023-07-18", target_date="2023-09-12")
    assert shifted.status_code == 200
    sb = shifted.json()
    assert sb["deduplication_status"] == "OVERLAP_HIT"
    assert sb["match"]["match_type"] == "SPATIOTEMPORAL_OVERLAP"
    assert 89.0 < sb["overlap_pct"] < 91.0                 # (190 x 190) / (200 x 200)
    assert sb["overlapping_job_id"] == first["job_id"]
    assert "evidence_package" in sb

    assert offline_pipeline["calls"] == 1                  # no duplicate compute

    forced = post(client, force_recompute=True)
    assert forced.status_code == 202 and forced.json()["deduplication_status"] == "FORCED_RECOMPUTE"
    assert forced.json()["superseded_match"]["job_id"] == first["job_id"]
    assert offline_pipeline["calls"] == 2


def test_html_dossier_renders_disclosures_badges_and_fingerprint(client):
    job_id = post(client).json()["job_id"]
    r = client.get(f"/api/v1/evidence/{job_id}/html")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    html = r.text
    env = client.get(f"/api/v1/evidence/{job_id}/json").json()
    for needle in ("NOT MEASURED", "BASELINE_NOT_MEASURED", "NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED",
                   "Calibration simulation notice", "calibration_holdout_metrics", "parcel_ground_truth_metrics",
                   "MAE (pp)", "RMSE (pp)", "NRMSE (%)", "R²", "MBE (pp)", "✓ VERIFIED",
                   env["integrity"]["package_sha256"], env["package"]["job"]["request_fingerprint"],
                   "Daily precipitation", "35 °C heat-stress threshold", "Pixel-level damage map"):
        assert needle in html, needle
    assert html.count('class="nm-row"') >= 2 + 1           # 2 feature rows + audit + GT block
    assert "<script" not in html.lower()                    # standalone, static, printable


def test_tampered_package_fails_integrity_in_json_and_html(client):
    from backend.db.session import connection
    from backend.services import dedup, storage
    from backend.services.fingerprint import canonical_json

    job_id = post(client).json()["job_id"]
    with connection() as conn:
        job = dedup.get_job(conn, job_id)
    env = json.loads(storage.get_bytes(job["evidence_json_uri"]))
    env["package"]["evidence"]["parcel_prediction"]["damage_pct"]["value"] = 45.0   # inflate a claim
    # A careful tamperer also recomputes the embedded digest - the DB copy and HMAC still catch it.
    env["integrity"]["package_sha256"] = hashlib.sha256(canonical_json(env["package"]).encode()).hexdigest()
    storage.put_bytes(job["evidence_json_uri"].split("/", 3)[3], canonical_json(env).encode(), "application/json")

    r = client.get(f"/api/v1/evidence/{job_id}/json")
    assert r.status_code == 409
    checks = r.json()["integrity"]["checks"]
    assert checks == {"recomputed_sha256_matches_embedded": True,
                      "recomputed_sha256_matches_database": False, "hmac_signature_valid": False}
    assert "✗ VERIFICATION FAILED" in client.get(f"/api/v1/evidence/{job_id}/html").text


def test_pipeline_failure_marks_job_failed(client, offline_pipeline):
    offline_pipeline["raise"] = RuntimeError("STAC outage")
    job_id = post(client).json()["job_id"]
    r = client.get(f"/api/v1/evidence/{job_id}/json")
    assert r.status_code == 409 and r.json()["error"] == "JOB_FAILED"
    assert "RuntimeError: STAC outage" in r.json()["job"]["error"]
    assert client.get(f"/api/v1/jobs/{job_id}").json()["status"] == "FAILED"
    assert client.get(f"/api/v1/evidence/{job_id}/html").status_code == 409
    # a FAILED job is not a dedup target: resubmitting computes again
    offline_pipeline["raise"] = None
    assert post(client).json()["deduplication_status"] == "MISS"


def test_validation_errors(client):
    assert post(client, target_date="2023-07-01").status_code == 422
    assert post(client, crop_type="rice").status_code == 422
    assert post(client, aoi={"type": "Point", "coordinates": [75.7, 18.9]}).status_code == 422
    assert post(client, aoi=square(side_m=5)).status_code == 422
    assert client.get("/api/v1/evidence/not-a-uuid/json").status_code == 404
    assert client.get("/api/v1/evidence/00000000-0000-0000-0000-000000000000/html").status_code == 404


def test_api_responses_contain_no_silent_nulls(client):
    from core.models.agri.common.missingness import assert_no_silent_nulls

    first = post(client).json()
    hit = post(client).json()
    env = client.get(f"/api/v1/evidence/{first['job_id']}/json").json()
    for doc in (first, hit, env):
        assert_no_silent_nulls(doc)


def test_demo_cases_endpoint_lists_both_cases(client):
    cases = {c["case_id"]: c for c in client.get("/api/v1/demo/cases").json()}
    assert {"beed_soybean_2023", "beed_town_negative_control"} <= cases.keys()
    assert re.match(r"\d{4}-\d{2}-\d{2}", cases["beed_soybean_2023"]["request"]["baseline_date"])


def test_job_history_and_verify_endpoint(client):
    from backend.db.session import connection
    from backend.services import dedup, storage

    a = post(client).json()["job_id"]
    b = post(client, aoi=square(shift_east_m=500)).json()["job_id"]
    jobs = client.get("/api/v1/jobs").json()
    assert [j["job_id"] for j in jobs[:2]] == [b, a]
    assert jobs[0]["lat"] == pytest.approx(18.96744, abs=1e-4)

    v = client.get(f"/api/v1/evidence/{a}/verify")
    assert v.status_code == 200 and v.json()["verified"] is True
    assert all(v.json()["checks"].values())

    with connection() as conn:
        job = dedup.get_job(conn, a)
    raw = storage.get_bytes(job["evidence_json_uri"]).replace(b'"crop_type":"soybean"', b'"crop_type":"cotton"', 1)
    storage.put_bytes(job["evidence_json_uri"].split("/", 3)[3], raw, "application/json")
    v = client.get(f"/api/v1/evidence/{a}/verify")
    assert v.status_code == 409 and v.json()["verified"] is False


def test_job_list_groups_jobs_by_exact_outline_and_names_demo_parcels(client):
    from backend.seed_demo import seed

    a = post(client).json()["job_id"]
    # Same outline, other dates (beyond the ±5-day window): a new job on the same parcel.
    b = post(client, baseline_date="2022-07-15", target_date="2022-09-15").json()["job_id"]
    # Overlaps by more than 85%, so it only runs when forced, and is still a different parcel.
    c = post(client, aoi=square(shift_east_m=15), force_recompute=True).json()["job_id"]
    assert len({a, b, c}) == 3
    seed()
    jobs = {j["job_id"]: j for j in client.get("/api/v1/jobs?limit=500").json()}
    assert jobs[a]["aoi_key"] == jobs[b]["aoi_key"] != jobs[c]["aoi_key"]
    assert jobs[a]["aoi"]["type"] == "MultiPolygon" and "case_title" not in jobs[a]
    demos = {j["case_id"]: j for j in jobs.values() if j["source"] == "demo_seed"}
    assert {"beed_soybean_2023", "beed_town_negative_control"} <= demos.keys()
    assert all(d["case_title"] for d in demos.values())
    assert "request_fingerprint" not in jobs[a]


def test_dossier_shows_how_the_sentinel2_offset_was_decided(client):
    from backend.services.render import render_dossier

    env = client.get(f"/api/v1/evidence/{post(client).json()['job_id']}/json").json()
    target = env["package"]["evidence"]["provenance"]["sentinel2"]["target"]
    assert target["status"] == "MEASURED"
    target["radiometry"] = {"scale": 0.0001, "offset": 0.0, "decided_by": "image file", "catalogue_label": False,
                            "darkest_blue_p1": 312.0, "impossible_reflectance_pct": 0.0,
                            "impossible_reflectance_limit_pct": 20.0}
    html = render_dossier(env, env["verification"])
    for needle in ("offset 0.0 (decided by image file; label False; darkest blue 312.0)",
                   "impossible reflectance 0.0 % (limit 20.0 %)"):
        assert needle in html, needle

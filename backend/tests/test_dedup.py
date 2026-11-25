"""PostGIS spatial/temporal deduplication (CLAUDE.md §4A) against a real PostGIS database."""
from __future__ import annotations

import threading
from datetime import date, timedelta

import pytest

from backend.services import dedup
from backend.tests.conftest import square

B, T = date(2023, 7, 15), date(2023, 9, 15)


def submit(conn, aoi=None, b=B, t=T, crop="soybean", **kw):
    sub = dedup.Submission.build(aoi or square(), b, t, crop, **kw)
    d = dedup.submit(conn, sub)
    conn.commit()
    return d


def test_first_request_is_a_miss_and_creates_pending_job(db):
    d = submit(db)
    assert d.status == "MISS" and d.match is None
    assert d.job["status"] == "PENDING"
    assert d.job["aoi_area_ha"] == pytest.approx(4.0, rel=0.01)


def test_identical_request_is_exact_fingerprint_hit(db):
    first = submit(db)
    d = submit(db)
    assert d.status == "OVERLAP_HIT"
    assert d.match["match_type"] == "EXACT_FINGERPRINT"
    assert d.match["job_id"] == first.job["job_id"]
    assert d.match["overlap_pct_of_request"] == pytest.approx(100.0, abs=0.01)


@pytest.mark.parametrize("shift_m, days, expected_pct", [(10, 3, 95.0), (20, -5, 90.0), (0, 5, 100.0)])
def test_overlapping_aoi_within_date_tolerance_is_overlap_hit(db, shift_m, days, expected_pct):
    first = submit(db)
    d = submit(db, square(shift_east_m=shift_m), B + timedelta(days=days), T + timedelta(days=days))
    assert d.status == "OVERLAP_HIT"
    assert d.match["match_type"] == "SPATIOTEMPORAL_OVERLAP"
    assert d.match["job_id"] == first.job["job_id"]
    assert d.match["overlap_pct_of_request"] == pytest.approx(expected_pct, abs=0.5)
    assert d.match["baseline_offset_days"] == -days


@pytest.mark.parametrize("label, kwargs", [
    ("overlap 80% < 85%", {"aoi": square(shift_east_m=40)}),
    ("disjoint parcel", {"aoi": square(shift_east_m=500)}),
    ("baseline +6 d", {"b": B + timedelta(days=6)}),
    ("target -6 d", {"t": T - timedelta(days=6)}),
    ("different crop", {"crop": "cotton"}),
    ("ground truth supplied", {"ground_truth_loss_pct": 40.0}),
])
def test_non_matching_requests_are_misses(db, label, kwargs):
    submit(db)
    d = submit(db, **kwargs)
    assert d.status == "MISS", label


def test_small_parcel_inside_large_job_hits_and_reports_both_ratios(db):
    big = submit(db, square(side_m=600))
    d = submit(db, square(side_m=200))
    assert d.status == "OVERLAP_HIT" and d.match["job_id"] == big.job["job_id"]
    assert d.match["overlap_pct_of_request"] == pytest.approx(100.0, abs=0.5)
    assert d.match["overlap_pct_of_existing"] == pytest.approx(100 / 9, abs=0.5)


def test_large_parcel_mostly_outside_small_job_is_miss(db):
    submit(db, square(side_m=200))
    assert submit(db, square(side_m=600)).status == "MISS"   # only 11% of the request is covered


def test_failed_jobs_are_never_dedup_targets(db):
    first = submit(db)
    dedup.set_status(db, first.job["job_id"], "FAILED", error_message="boom")
    db.commit()
    assert submit(db).status == "MISS"


def test_completed_job_preferred_over_in_flight_duplicate(db):
    a = submit(db)
    b = submit(db, force_recompute=True)
    dedup.set_status(db, b.job["job_id"], "COMPLETED")
    db.commit()
    d = submit(db)
    assert d.match["job_id"] == b.job["job_id"] and d.match["job_status"] == "COMPLETED"
    assert d.match["job_id"] != a.job["job_id"]


def test_force_recompute_creates_new_job_superseding_match(db):
    first = submit(db)
    d = submit(db, force_recompute=True)
    assert d.status == "FORCED_RECOMPUTE"
    assert d.job["job_id"] != first.job["job_id"]
    assert d.job["supersedes_job_id"] == first.job["job_id"]
    assert d.job["request_fingerprint"] == first.job["request_fingerprint"]


def test_every_decision_is_audited(db):
    submit(db)
    submit(db)
    submit(db, square(shift_east_m=10))
    submit(db, force_recompute=True)
    rows = db.execute("SELECT match_type, overlap_ratio FROM dedup_events ORDER BY event_id").fetchall()
    assert [r["match_type"] for r in rows] == ["MISS", "EXACT_FINGERPRINT", "SPATIOTEMPORAL_OVERLAP",
                                               "FORCED_RECOMPUTE"]
    assert rows[2]["overlap_ratio"] == pytest.approx(0.95, abs=0.005)


def test_concurrent_identical_requests_compute_once(db):
    from backend.db.session import connection

    results, barrier = [], threading.Barrier(4)

    def worker():
        barrier.wait()
        with connection() as conn:
            results.append(submit(conn).status)

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert sorted(results) == ["MISS", "OVERLAP_HIT", "OVERLAP_HIT", "OVERLAP_HIT"]
    assert db.execute("SELECT count(*) AS n FROM assessment_jobs").fetchone()["n"] == 1


def test_area_limits(db):
    with pytest.raises(dedup.AOIAreaOutOfRange):
        submit(db, square(side_m=10))       # 0.01 ha
    with pytest.raises(dedup.AOIAreaOutOfRange):
        submit(db, square(side_m=3000))     # 900 ha

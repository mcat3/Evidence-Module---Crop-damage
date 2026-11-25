"""Milestone 1 verification: confirm PostGIS, Redis and MinIO are healthy and initialised.

Usage:  python -m scripts.verify_stack
Exits non-zero if any dependency is DOWN. Creates the MinIO buckets if missing.
"""
import json
import sys

from backend.services.health import check_all


def main() -> int:
    report = check_all(ensure_buckets=True, include_model=False)
    print(json.dumps(report, indent=2))
    pg = report["dependencies"]["postgis"]
    ok = (
        report["status"] == "UP"
        and pg.get("schema_tables") == ["assessment_jobs", "dedup_events"]
        and pg.get("geometry_check") is True
        and all(report["dependencies"]["minio"].get("buckets", {}).values())
    )
    print("\nSTACK HEALTHY" if ok else "\nSTACK NOT HEALTHY", file=sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

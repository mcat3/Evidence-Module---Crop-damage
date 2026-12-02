"""Agriculture Reports pipeline CLI.

    python -m core.models.agri.cli features --demo beed
    python -m core.models.agri.cli build-calibration
    python -m core.models.agri.cli train
    python -m core.models.agri.cli assess --demo beed
    python -m core.models.agri.cli assess --demo beed_town      # negative control (built-up AOI)
    python -m core.models.agri.cli assess --geojson aoi.geojson --baseline 2023-07-15 --target 2023-09-15 --crop soybean
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import date
from pathlib import Path

from core.models.agri.common.aoi import AOI
from core.models.agri.common.demo import CASES, case_aoi
from core.models.agri.pipelines.feature_extraction.features import extract_features


def _case(args: argparse.Namespace) -> tuple[AOI, date, date, str, dict]:
    if args.demo:
        c = CASES[args.demo]
        return case_aoi(args.demo), c["baseline_date"], c["target_date"], c["crop_type"], c
    if not (args.geojson and args.baseline and args.target and args.crop):
        sys.exit("provide --demo beed, or --geojson/--baseline/--target/--crop")
    return (AOI.from_geojson(args.geojson), date.fromisoformat(args.baseline),
            date.fromisoformat(args.target), args.crop, {})


def cmd_features(args: argparse.Namespace) -> None:
    aoi, b, t, _, _ = _case(args)
    fv = extract_features(aoi, b, t)
    print(json.dumps({"features": fv.to_rows(), "missingness": fv.missingness(),
                      "not_measured_audit": fv.audit_table(),
                      "provenance": {k: v for k, v in fv.provenance.items() if k != "weather"}},
                     indent=2, default=str))


def cmd_build_calibration(args: argparse.Namespace) -> None:
    from core.models.agri.pipelines.training.calibration import build_calibration_dataset
    df = build_calibration_dataset(refresh_weather=args.refresh_weather)
    print(f"calibration dataset: {len(df)} rows -> {df.attrs['path']}")


def cmd_train(args: argparse.Namespace) -> None:
    from core.models.agri.pipelines.training.regressor import train
    report = train()
    print(json.dumps(report, indent=2))


def cmd_assess(args: argparse.Namespace) -> None:
    from core.models.agri.pipelines.assessment.assess import run_assessment
    aoi, b, t, crop, case = _case(args)
    gt = args.ground_truth_loss_pct
    result = run_assessment(aoi, b, t, crop, case_meta=case, ground_truth_loss_pct=gt)
    out = Path(args.out) if args.out else None
    if out is None and args.demo:
        out = Path("demo") / "agri" / CASES[args.demo]["case_id"] / "assessment.json"
    if out:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(result, indent=2, ensure_ascii=False))
        logging.getLogger(__name__).info("wrote %s", out)
    print(json.dumps(result if args.full else _summary(result), indent=2, ensure_ascii=False))


def _summary(r: dict) -> dict:
    drop = {"provenance", "pixel_level_damage"}
    s = {k: v for k, v in r.items() if k not in drop}
    s["provenance_scenes"] = {
        sensor: {when: {k: v for k, v in obs.items() if k != "candidates_evaluated"}
                 for when, obs in r["provenance"][sensor].items()}
        for sensor in ("sentinel2", "sentinel1")
    }
    s["pixel_level_damage"] = r["pixel_level_damage"]
    return s


def main() -> None:
    p = argparse.ArgumentParser(prog="agriproof-pipeline")
    p.add_argument("-v", "--verbose", action="store_true")
    sub = p.add_subparsers(dest="cmd", required=True)

    for name, fn in (("features", cmd_features), ("assess", cmd_assess)):
        sp = sub.add_parser(name)
        sp.add_argument("--demo", choices=sorted(CASES))
        sp.add_argument("--geojson")
        sp.add_argument("--baseline")
        sp.add_argument("--target")
        sp.add_argument("--crop", choices=["soybean", "cotton", "wheat", "sugarcane"])
        sp.set_defaults(fn=fn)
        if name == "assess":
            sp.add_argument("--ground-truth-loss-pct", type=float, default=None,
                            help="post-harvest measured yield loss %% for this parcel, if available")
            sp.add_argument("--out")
            sp.add_argument("--full", action="store_true", help="print the full payload")

    bc = sub.add_parser("build-calibration")
    bc.add_argument("--refresh-weather", action="store_true")
    bc.set_defaults(fn=cmd_build_calibration)
    sub.add_parser("train").set_defaults(fn=cmd_train)

    args = p.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s", stream=sys.stderr)
    for noisy in ("rasterio", "urllib3", "pystac_client"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    args.fn(args)


if __name__ == "__main__":
    main()

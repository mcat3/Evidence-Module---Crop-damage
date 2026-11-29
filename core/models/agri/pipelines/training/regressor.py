"""Random Forest crop-damage regressor with honest held-out evaluation (CLAUDE.md §4B).

* One `RandomForestRegressor(n_estimators=200, random_state=42)` per crop, on exactly the
  17-feature vector (crop type selects the model instead of entering the vector).
* Spatial hold-out: 20% of calibration LOCATIONS (3 of 15), each from a different agro-climatic
  region, are held out entirely — no season or field from a test district is seen in training.
* Fallback imputation for NOT_MEASURED features: per-crop training medians. The model is trained
  on the original rows plus a masked copy whose feature groups are replaced by those medians in
  realistic missingness patterns (cloudy baseline, no SAR overpass, ...), so it learns to lean
  on the remaining sensors instead of trusting an imputed value.
* Metrics: MAE, RMSE, NRMSE (RMSE / range of held-out labels, %), R², MBE (mean of
  prediction - truth; > 0 means systematic over-estimation of loss, i.e. over-payment).
  Reported for complete data AND for each missingness pattern; at inference the pattern that
  matches the request is re-evaluated on the held-out set and reported alongside the prediction.
"""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from core.models.agri.pipelines.training.calibration import CROPS, DATASET_PATH, LOCATIONS, load_calibration_dataset
from core.models.agri.pipelines.feature_extraction.features import FEATURE_NAMES, SAR_FEATURES, WEATHER_SOIL_FEATURES, OPTICAL_FEATURES
from core.models.agri.common.missingness import Measured, ReasonCode

log = logging.getLogger(__name__)

AGRI_ROOT = Path(__file__).resolve().parents[2]  # core/models/agri
ARTIFACT_DIR = AGRI_ROOT / "artifacts"
MODEL_PATH = ARTIFACT_DIR / "agriproof_rf.joblib"
MODEL_CARD_PATH = AGRI_ROOT / "data" / "model_card.json"
RF_PARAMS = {"n_estimators": 200, "random_state": 42, "min_samples_leaf": 2, "n_jobs": -1}
TEST_FRACTION = 0.20
MAX_MISSINGNESS_FOR_PREDICTION = 0.5

OPTICAL_DELTAS = ("ndvi_delta", "evi_delta")
# name -> features imputed. Probabilities used for the masked training copy.
MISSINGNESS_PATTERNS: dict[str, tuple[tuple[str, ...], float]] = {
    "complete": ((), 0.15),
    "optical_baseline_missing": (OPTICAL_DELTAS, 0.30),
    "sar_missing": (SAR_FEATURES, 0.20),
    "optical_baseline_and_sar_missing": (OPTICAL_DELTAS + SAR_FEATURES, 0.15),
    "optical_missing": (OPTICAL_FEATURES, 0.10),
    "weather_missing": (WEATHER_SOIL_FEATURES, 0.10),
}


# ------------------------------------------------------------------------------------ metrics
def regression_metrics(y: np.ndarray, p: np.ndarray) -> dict[str, float]:
    rmse = float(np.sqrt(mean_squared_error(y, p)))
    rng = float(np.max(y) - np.min(y))
    return {
        "n_samples": int(len(y)),
        "mae_pct_points": round(float(mean_absolute_error(y, p)), 3),
        "rmse_pct_points": round(rmse, 3),
        "nrmse_pct": round(100 * rmse / rng, 2) if rng > 0 else None,
        "r2": round(float(r2_score(y, p)), 4),
        "mbe_pct_points": round(float(np.mean(p - y)), 3),
    }


def spatial_split(df: pd.DataFrame) -> tuple[list[str], list[str]]:
    """Hold out round(20% of locations), each drawn from a distinct region (seeded)."""
    rng = np.random.default_rng(42)
    locs = pd.DataFrame(LOCATIONS, columns=["location", "lat", "lon", "region"])
    n_test = max(1, round(TEST_FRACTION * len(locs)))
    regions = list(locs.region.unique())
    rng.shuffle(regions)
    test = []
    for region in regions[:n_test]:
        cands = sorted(locs.loc[locs.region == region, "location"])
        test.append(cands[rng.integers(len(cands))])
    train = sorted(set(locs.location) - set(test))
    return train, sorted(test)


def _impute(X: np.ndarray, features: tuple[str, ...], medians: np.ndarray) -> np.ndarray:
    X = X.copy()
    for f in features:
        X[:, FEATURE_NAMES.index(f)] = medians[FEATURE_NAMES.index(f)]
    return X


def _masked_copy(X: np.ndarray, medians: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    names = list(MISSINGNESS_PATTERNS)
    probs = np.array([MISSINGNESS_PATTERNS[n][1] for n in names])
    choice = rng.choice(len(names), size=len(X), p=probs / probs.sum())
    Xm = X.copy()
    for i, name in enumerate(names):
        rows = choice == i
        for f in MISSINGNESS_PATTERNS[name][0]:
            Xm[rows, FEATURE_NAMES.index(f)] = medians[FEATURE_NAMES.index(f)]
    return Xm


# ------------------------------------------------------------------------------------ training
def train() -> dict[str, Any]:
    df = load_calibration_dataset()
    train_locs, test_locs = spatial_split(df)
    rng = np.random.default_rng(42)
    models, medians, ranges, holdout = {}, {}, {}, {}
    card_crops: dict[str, Any] = {}
    pooled_y, pooled_p = [], []

    for crop in CROPS:
        d = df[df.crop_type == crop]
        tr, te = d[d.location.isin(train_locs)], d[d.location.isin(test_locs)]
        Xtr, ytr = tr[list(FEATURE_NAMES)].to_numpy(float), tr.yield_loss_pct.to_numpy(float)
        Xte, yte = te[list(FEATURE_NAMES)].to_numpy(float), te.yield_loss_pct.to_numpy(float)
        med = np.median(Xtr, axis=0)
        X_aug = np.vstack([Xtr, _masked_copy(Xtr, med, rng)])
        y_aug = np.concatenate([ytr, ytr])

        model = RandomForestRegressor(**RF_PARAMS).fit(X_aug, y_aug)
        models[crop], medians[crop] = model, med
        ranges[crop] = {"p01": np.percentile(Xtr, 1, axis=0), "p99": np.percentile(Xtr, 99, axis=0)}
        holdout[crop] = {"X": Xte, "y": yte}

        pattern_metrics = {}
        for name, (feats, _) in MISSINGNESS_PATTERNS.items():
            pattern_metrics[name] = regression_metrics(yte, model.predict(_impute(Xte, feats, med)))
        p_clean = model.predict(Xte)
        pooled_y.append(yte), pooled_p.append(p_clean)
        imp = sorted(zip(FEATURE_NAMES, model.feature_importances_), key=lambda t: -t[1])
        card_crops[crop] = {
            "train_samples": int(len(Xtr)), "train_samples_with_masked_copy": int(len(X_aug)),
            "test_samples": int(len(Xte)),
            "label_mean_pct": round(float(d.yield_loss_pct.mean()), 2),
            "reference_yield_t_ha": CROPS[crop].reference_yield_t_ha,
            "holdout_metrics": pattern_metrics["complete"],
            "holdout_metrics_by_missingness_pattern": pattern_metrics,
            "top_feature_importances": [{"feature": f, "importance": round(float(v), 4)} for f, v in imp[:8]],
        }
        log.info("%s: holdout %s", crop, pattern_metrics["complete"])

    dataset_sha = hashlib.sha256(DATASET_PATH.read_bytes()).hexdigest()
    card = {
        "model": "RandomForestRegressor (one per crop)",
        "params": RF_PARAMS,
        "sklearn_version": sklearn.__version__,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "feature_order": list(FEATURE_NAMES),
        "target": "yield_loss_pct (0-95)",
        "calibration_dataset": {"path": "core/models/agri/data/calibration_dataset.csv", "sha256": dataset_sha,
                                "rows": int(len(df))},
        "split": {"method": "spatial hold-out by location; 1 location from each of 3 distinct "
                            "agro-climatic regions (seed 42)",
                  "test_fraction_of_locations": round(len(test_locs) / len(LOCATIONS), 3),
                  "train_locations": train_locs, "test_locations": test_locs},
        "nrmse_definition": "RMSE / (max - min) of held-out labels, in %",
        "mbe_definition": "mean(prediction - truth); positive = over-estimates loss (over-payment risk)",
        "pooled_holdout_metrics": regression_metrics(np.concatenate(pooled_y), np.concatenate(pooled_p)),
        "crops": card_crops,
        "label_provenance": "SIMULATED",
        "limitations": [
            "Yield-loss labels are simulated from agronomic response curves, not measured harvests.",
            "Optical/SAR calibration features are simulated (anchored to real Beed Sentinel-2/1 values); "
            "weather/soil features are real Open-Meteo ERA5 reanalysis.",
            "Held-out metrics quantify inversion of the agronomic prior across unseen districts, "
            "not real-world field accuracy.",
        ],
    }
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump({"models": models, "medians": medians, "ranges": ranges, "holdout": holdout,
                 "card": card}, MODEL_PATH, compress=3)
    MODEL_CARD_PATH.write_text(json.dumps(card, indent=2))
    log.info("saved %s and %s", MODEL_PATH, MODEL_CARD_PATH)
    return card


# ----------------------------------------------------------------------------------- inference
class DamageModel:
    def __init__(self, bundle: dict[str, Any]) -> None:
        self.models = bundle["models"]
        self.medians = bundle["medians"]
        self.ranges = bundle["ranges"]
        self.holdout = bundle["holdout"]
        self.card = bundle["card"]

    @classmethod
    def load(cls, path: Path = MODEL_PATH) -> "DamageModel":
        if not path.exists():
            raise FileNotFoundError(f"{path} missing — run `python -m core.models.agri.cli train`")
        return cls(joblib.load(path))

    def _vector(self, crop: str, values: dict[str, Measured]) -> tuple[np.ndarray, list[str]]:
        med = self.medians[crop]
        imputed = [n for n in FEATURE_NAMES if not values[n].is_measured]
        x = np.array([float(values[n].value) if values[n].is_measured else med[i]
                      for i, n in enumerate(FEATURE_NAMES)])
        return x, imputed

    def pattern_metrics(self, crop: str, imputed: list[str]) -> dict[str, Any]:
        """Held-out metrics re-evaluated with exactly this request's imputation pattern."""
        h = self.holdout[crop]
        Xte = _impute(h["X"], tuple(imputed), self.medians[crop])
        return regression_metrics(h["y"], self.models[crop].predict(Xte))

    def out_of_range(self, crop: str, values: dict[str, Measured]) -> list[dict[str, Any]]:
        r = self.ranges[crop]
        out = []
        for i, n in enumerate(FEATURE_NAMES):
            m = values[n]
            if m.is_measured and not (r["p01"][i] <= float(m.value) <= r["p99"][i]):
                out.append({"feature": n, "value": m.value,
                            "calibration_p01": round(float(r["p01"][i]), 4),
                            "calibration_p99": round(float(r["p99"][i]), 4)})
        return out

    def predict_parcel(self, crop: str, values: dict[str, Measured]) -> dict[str, Any]:
        x, imputed = self._vector(crop, values)
        missing_rate = len(imputed) / len(FEATURE_NAMES)
        base = {"imputed_features": imputed, "imputation_method": "per-crop calibration-training median",
                "feature_missingness_rate": round(missing_rate, 4)}
        if missing_rate > MAX_MISSINGNESS_FOR_PREDICTION:
            return {**base, "damage_pct": Measured.missing(
                ReasonCode.INSUFFICIENT_FEATURE_COVERAGE,
                f"{len(imputed)}/17 features NOT_MEASURED (> {MAX_MISSINGNESS_FOR_PREDICTION:.0%})").to_dict()}
        model = self.models[crop]
        pred = float(model.predict(x[None, :])[0])
        trees = np.array([t.predict(x[None, :])[0] for t in model.estimators_])
        return {
            **base,
            "damage_pct": Measured.ok(round(pred, 2), "%").to_dict(),
            "tree_ensemble_spread_pct": {"p10": round(float(np.percentile(trees, 10)), 2),
                                         "p90": round(float(np.percentile(trees, 90)), 2),
                                         "note": "spread of the 200 trees' predictions; not a calibrated CI"},
        }

    def predict_matrix(self, crop: str, X: np.ndarray) -> np.ndarray:
        return self.models[crop].predict(X)

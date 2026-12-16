"""
TREE-EVIDENCE scoring for the analysis service.

The canonical serving implementation lives in TypeScript (src/lib/tree-evidence.mjs) because the
web application must work without the Python service. This module reads the SAME versioned model
file and reproduces the additive evidence model for research use, so the two cannot drift in
weights or feature policy.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = ROOT / "models" / "tree-evidence.v0.1-experimental.json"


def load_model() -> dict:
    return json.loads(MODEL_PATH.read_text(encoding="utf-8"))


def _clamp01(v: float) -> float:
    return max(0.0, min(1.0, v))


def normalise_magnitude(delta_ndvi: Optional[float], model: dict) -> Optional[float]:
    if delta_ndvi is None or not math.isfinite(delta_ndvi):
        return None
    lo, hi = model["features"]["D"]["range"]
    if delta_ndvi >= 0:
        return 0.0
    return _clamp01((hi - delta_ndvi) / (hi - lo))


def score_case(
    delta_ndvi: Optional[float] = None,
    persistence: Optional[float] = None,
    corroboration: Optional[float] = None,
    context: Optional[float] = None,
    quality: Optional[float] = None,
    observation_count: int = 0,
    data_quality: str = "MODERATE",
    model: Optional[dict] = None,
) -> dict:
    model = model or load_model()
    weights = model["weights"]
    raw = {
        "D": normalise_magnitude(delta_ndvi, model),
        "P": None if persistence is None else _clamp01(persistence),
        "R": None if corroboration is None else _clamp01(corroboration),
        "S": None if context is None else _clamp01(context),
        "Q": None if quality is None else _clamp01(quality),
    }
    missing, normalised, contributions = [], {}, {}
    for key in ("D", "P", "R", "S", "Q"):
        meta = model["features"][key]
        value = raw[key]
        if value is None:
            missing.append(key)
            value = 0.0 if meta["missing_policy"] == "penalise_uncertainty" else float(meta["neutral"])
        normalised[key] = round(value, 4)
        contributions[key] = round(value * weights[key], 4)

    score = round(sum(contributions.values()), 4)
    u = model["uncertainty"]
    uncertainty = u["base"] + len(missing) * u["missing_feature_penalty"]
    if raw["Q"] is not None and raw["Q"] < 0.4:
        uncertainty += u["low_quality_penalty"]
    if observation_count < 3:
        uncertainty += u["single_observation_penalty"]
    if data_quality == "INSUFFICIENT":
        uncertainty += 0.15
    elif data_quality == "POOR":
        uncertainty += 0.08
    uncertainty = round(min(0.9, uncertainty), 3)

    band = next((b for b in model["bands"] if score >= b["min"]), model["bands"][-1])
    explanations = []
    if normalised["D"] >= 0.6:
        explanations.append("Large vegetation change relative to the seasonal baseline.")
    elif normalised["D"] >= 0.3:
        explanations.append("Moderate vegetation change detected against the baseline.")
    elif normalised["D"] > 0:
        explanations.append("Small change; the signal is close to baseline variability.")
    if normalised["P"] >= 0.66:
        explanations.append("Change persists across multiple clear observations.")
    elif normalised["P"] < 0.34:
        explanations.append("Change does not persist; seasonal or atmospheric variation remains likely.")
    if normalised["R"] >= 0.6:
        explanations.append("Independent evidence corroborates the change.")
    elif "R" in missing:
        explanations.append("No independent corroboration available.")
    if missing:
        explanations.append("Missing input features: " + ", ".join(missing) + ".")

    return {
        "model_version": model["version"],
        "calibration_status": model["calibration_status"],
        "score": score,
        "uncertainty": uncertainty,
        "band": {"code": band["code"], "label": band["label"]},
        "features": raw,
        "normalised": normalised,
        "contributions": contributions,
        "missing": missing,
        "explanations": explanations,
        "disclaimer": "Evidence indicator only. Not a probability of unlawful activity.",
    }


def evaluate_binary(samples: list[dict], threshold: float = 0.5) -> dict:
    tp = fp = tn = fn = excluded = 0
    for s in samples:
        predicted = s.get("predicted")
        actual = s.get("actual")
        if predicted is None or actual not in ("DISTURBANCE", "NO_DISTURBANCE"):
            excluded += 1
            continue
        positive_pred = predicted >= threshold
        positive_actual = actual == "DISTURBANCE"
        if positive_pred and positive_actual:
            tp += 1
        elif positive_pred and not positive_actual:
            fp += 1
        elif not positive_pred and not positive_actual:
            tn += 1
        else:
            fn += 1

    precision = tp / (tp + fp) if tp + fp else None
    recall = tp / (tp + fn) if tp + fn else None
    f1 = (
        2 * precision * recall / (precision + recall)
        if precision is not None and recall is not None and (precision + recall) > 0
        else None
    )
    fpr = fp / (tn + fp) if tn + fp else None
    specificity = tn / (tn + fp) if tn + fp else None
    accuracy = (tp + tn) / (tp + tn + fp + fn) if (tp + tn + fp + fn) else None
    return {
        "threshold": threshold,
        "sample_size": tp + fp + tn + fn,
        "excluded_uncertain": excluded,
        "confusion": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
        "metrics": {
            "precision": precision,
            "recall": recall,
            "f1": f1,
            "specificity": specificity,
            "false_positive_rate": fpr,
            "accuracy": accuracy,
        },
        "note": "Computed from the supplied labels. Demonstration labels must not be reported as scientific results.",
    }

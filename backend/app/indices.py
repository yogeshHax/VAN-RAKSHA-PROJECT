"""
Vegetation index computation from real raster data.

Every function here operates on numeric arrays that came from an actual raster window.
Nothing is synthesised: if the input has no valid pixels, the result says so instead of
returning a plausible-looking number.

Formulae
--------
NDVI = (NIR - RED) / (NIR + RED)          greenness / canopy presence
NDMI = (NIR - SWIR1) / (NIR + SWIR1)      vegetation moisture
NBR  = (NIR - SWIR2) / (NIR + SWIR2)      burn-related assessment

Interpretation limits (also stated in the interface):
  * NDVI decrease is not proof of tree removal — drought, season, fire, pruning and
    disease all lower it.
  * NDMI is a moisture indicator, not a species or health diagnosis.
  * NBR is one line of evidence for burning, not a determination of cause.
"""

from __future__ import annotations

import base64
import io
from dataclasses import dataclass, asdict
from typing import Optional

import numpy as np


SAFE_DIV = 1e-6


@dataclass
class IndexStats:
    index: str
    mean: Optional[float]
    median: Optional[float]
    p10: Optional[float]
    p90: Optional[float]
    std: Optional[float]
    valid_pixels: int
    total_pixels: int
    formula: str
    interpretation: str

    def to_dict(self) -> dict:
        return asdict(self)


def _normalized_difference(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Normalised difference with explicit invalid handling and physical clamping."""
    a = a.astype("float32")
    b = b.astype("float32")
    num = a - b
    den = a + b
    out = np.full(a.shape, np.nan, dtype="float32")
    valid = np.isfinite(a) & np.isfinite(b) & (den > SAFE_DIV) & (a > 0) & (b > 0)
    out[valid] = num[valid] / den[valid]
    return np.clip(out, -1.0, 1.0)


def ndvi(red: np.ndarray, nir: np.ndarray) -> np.ndarray:
    return _normalized_difference(nir, red)


def ndmi(nir: np.ndarray, swir1: np.ndarray) -> np.ndarray:
    return _normalized_difference(nir, swir1)


def nbr(nir: np.ndarray, swir2: np.ndarray) -> np.ndarray:
    return _normalized_difference(nir, swir2)


INTERPRETATION = {
    "NDVI": "Greenness indicator. A decline can reflect season, drought, stress, pruning, fire or removal; it does not identify the cause.",
    "NDMI": "Canopy moisture indicator. Useful to separate moisture-driven decline from structural canopy loss.",
    "NBR": "Burn-related indicator. A larger NBR decline than NDVI decline is consistent with fire, but never establishes it.",
}

FORMULA = {
    "NDVI": "(NIR - RED) / (NIR + RED)",
    "NDMI": "(NIR - SWIR1) / (NIR + SWIR1)",
    "NBR": "(NIR - SWIR2) / (NIR + SWIR2)",
}


def summarise(arr: np.ndarray, name: str, valid_mask: Optional[np.ndarray] = None) -> IndexStats:
    data = arr[np.isfinite(arr)]
    if valid_mask is not None:
        total = int(valid_mask.size)
    else:
        total = int(arr.size)
    if data.size == 0:
        return IndexStats(name, None, None, None, None, None, 0, total, FORMULA[name], INTERPRETATION[name])
    return IndexStats(
        index=name,
        mean=float(np.mean(data)),
        median=float(np.median(data)),
        p10=float(np.percentile(data, 10)),
        p90=float(np.percentile(data, 90)),
        std=float(np.std(data)),
        valid_pixels=int(data.size),
        total_pixels=total,
        formula=FORMULA[name],
        interpretation=INTERPRETATION[name],
    )


def compute_all(red: np.ndarray, nir: np.ndarray, swir1: np.ndarray, swir2: np.ndarray) -> dict:
    """Compute all three indices and their statistics for the same pixel window."""
    out = {
        "NDVI": ndvi(red, nir),
        "NDMI": ndmi(nir, swir1),
        "NBR": nbr(nir, swir2),
    }
    valid = np.isfinite(out["NDVI"])
    return {
        "arrays": out,
        "stats": {k: summarise(v, k, valid_mask=valid).to_dict() for k, v in out.items()},
        "valid_fraction": float(valid.sum() / valid.size) if valid.size else 0.0,
    }


def ndvi_png_base64(arr: np.ndarray, vmin: float = -0.2, vmax: float = 0.9) -> str:
    """Render an NDVI array as a PNG data URI using a restrained green/brown ramp."""
    from PIL import Image

    a = np.asarray(arr, dtype="float32")
    mask = np.isfinite(a)
    norm = np.zeros_like(a)
    norm[mask] = np.clip((a[mask] - vmin) / (vmax - vmin), 0, 1)

    # brown -> sand -> pale green -> dark green
    stops = np.array(
        [
            [92, 74, 52],
            [150, 128, 86],
            [176, 190, 132],
            [110, 168, 112],
            [38, 96, 58],
        ],
        dtype="float32",
    )
    idx = norm * (len(stops) - 1)
    lo = np.floor(idx).astype(int)
    hi = np.clip(lo + 1, 0, len(stops) - 1)
    frac = (idx - lo)[..., None]
    rgb = stops[lo] * (1 - frac) + stops[hi] * frac
    rgb[~mask] = [26, 30, 28]
    img = Image.fromarray(rgb.astype("uint8"), mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

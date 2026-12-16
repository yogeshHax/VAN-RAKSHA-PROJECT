"""
Sentinel-2 access through public STAC catalogues.

Default catalogue: Microsoft Planetary Computer (anonymous STAC search + SAS-signed COG reads).
No API key is required for this path, but the client must sign asset URLs before reading them.

Alternative: Copernicus Data Space (dataspace.copernicus.eu) requires a free OAuth client; the
machinery for that is intentionally not wired in here because no credential is configured.
"""

from __future__ import annotations

import threading
import time
from typing import Iterable, Optional

import numpy as np
import requests

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1"
SIGN_URL = "https://planetarycomputer.microsoft.com/api/sas/v1/sign"

# Sentinel-2 L2A band assets used by the index engine.
BANDS = {"red": "B04", "nir": "B08", "swir1": "B11", "swir2": "B12"}
REFLECTANCE_SCALE = 10000.0
# Since processing baseline 04.00 the L2A product carries a -1000 reflectance offset.
REFLECTANCE_OFFSET = 1000.0

_sign_cache: dict[str, str] = {}

# The signing endpoint is rate limited per client. Bursts of concurrent reads (e.g. a multi-zone
# baseline ingestion) get HTTP 429, which would otherwise be recorded as a missing month. Signing
# requests are therefore serialised with a minimum spacing and retried with backoff.
_sign_lock = threading.Lock()
_last_sign_at = 0.0
SIGN_MIN_INTERVAL_S = 0.4
SIGN_MAX_ATTEMPTS = 8


def search_scenes(
    bbox: Iterable[float],
    date_from: str,
    date_to: str,
    max_cloud: float = 20.0,
    limit: int = 5,
    newest_first: bool = True,
) -> list[dict]:
    """Search Sentinel-2 L2A items intersecting the bounding box."""
    payload = {
        "collections": ["sentinel-2-l2a"],
        "bbox": list(bbox),
        "datetime": f"{date_from}T00:00:00Z/{date_to}T23:59:59Z",
        "query": {"eo:cloud_cover": {"lt": max_cloud}},
        "limit": limit,
        "sortby": [{"field": "properties.datetime", "direction": "desc" if newest_first else "asc"}],
    }
    res = requests.post(f"{STAC_URL}/search", json=payload, timeout=60)
    res.raise_for_status()
    return res.json().get("features", [])


def sign_href(href: str) -> str:
    """Sign a Planetary Computer asset URL.

    Cached per href for the process lifetime. Signing requests are spaced so a parallel ingestion
    does not trip the endpoint's rate limit, and 429/5xx responses are retried with backoff rather
    than being treated as an unavailable scene.
    """
    global _last_sign_at
    if href in _sign_cache:
        return _sign_cache[href]
    last_error: Optional[Exception] = None
    for attempt in range(SIGN_MAX_ATTEMPTS):
        with _sign_lock:
            wait = SIGN_MIN_INTERVAL_S - (time.monotonic() - _last_sign_at)
            if wait > 0:
                time.sleep(wait)
            try:
                res = requests.get(SIGN_URL, params={"href": href}, timeout=60)
                if res.status_code == 429 or res.status_code >= 500:
                    raise requests.HTTPError(
                        f"HTTP {res.status_code} from sign endpoint (attempt {attempt + 1}/{SIGN_MAX_ATTEMPTS})",
                        response=res,
                    )
                res.raise_for_status()
                signed = res.json()["href"]
            except Exception as exc:  # noqa: BLE001 - retried below, re-raised when exhausted
                last_error = exc
                signed = None
            finally:
                _last_sign_at = time.monotonic()
        if signed:
            _sign_cache[href] = signed
            return signed
        status = getattr(getattr(last_error, "response", None), "status_code", None)
        if status is not None and status != 429 and status < 500:
            break
        time.sleep(min(30.0, 2.0 ** attempt + 1.0))
    raise last_error if last_error else RuntimeError(f"could not sign {href}")


def scene_metadata(item: dict) -> dict:
    props = item.get("properties", {})
    return {
        "scene_id": item.get("id"),
        "acquired_at": props.get("datetime"),
        "cloud_pct": props.get("eo:cloud_cover"),
        "platform": props.get("platform"),
        "tile_id": props.get("s2:mgrs_tile") or props.get("grid:code"),
        "collection": item.get("collection", "sentinel-2-l2a"),
        "licence": "Copernicus Sentinel data (free, open, attribution required)",
    }


def read_window(item: dict, bbox: list[float], size: int = 320) -> dict[str, np.ndarray]:
    """
    Read a fixed-size pixel window over bbox for each index band.

    All bands are sampled onto the same target grid derived from the requested bounding box, so
    the indices are computed on aligned arrays. Bilinear resampling matches Sentinel-2's native
    resolution differences (10 m vs 20 m) but this is a screening product, not a radiometric
    processing chain.
    """
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds

    assets = item.get("assets", {})
    arrays: dict[str, np.ndarray] = {}
    for key, band in BANDS.items():
        asset = assets.get(band)
        if not asset:
            raise ValueError(f"asset {band} missing from scene {item.get('id')}")
        href = sign_href(asset["href"])
        with rasterio.open("/vsicurl/" + href) as ds:
            # bbox is WGS84; the COG is in the scene's UTM CRS. Transforming the bounds is required
            # before building a pixel window, otherwise the window lands in the wrong place.
            left, bottom, right, top = transform_bounds("EPSG:4326", ds.crs, bbox[0], bbox[1], bbox[2], bbox[3])
            b = ds.bounds
            if right < b.left or left > b.right or top < b.bottom or bottom > b.top:
                raise ValueError(
                    f"requested window does not intersect the {band} asset footprint; "
                    "this scene does not cover the zone"
                )
            window = from_bounds(left, bottom, right, top, transform=ds.transform)
            data = ds.read(
                1,
                window=window,
                out_shape=(size, size),
                boundless=True,
                fill_value=0,
                resampling=Resampling.bilinear,
            ).astype("float32")
        masked = data <= 0
        data = (data - REFLECTANCE_OFFSET) / REFLECTANCE_SCALE
        data[masked] = np.nan
        arrays[key] = data
    return arrays


def bbox_for(lon: float, lat: float, radius_m: float) -> list[float]:
    """Small square bounding box around a point, used to read a zone window."""
    dlat = radius_m / 111_320.0
    dlon = radius_m / (111_320.0 * np.cos(np.radians(lat)))
    return [lon - dlon, lat - dlat, lon + dlon, lat + dlat]


def catalogue_available(timeout: float = 20.0) -> tuple[bool, str]:
    try:
        res = requests.get(f"{STAC_URL}/collections/sentinel-2-l2a", timeout=timeout)
        if res.status_code == 200:
            return True, "Planetary Computer STAC reachable (sentinel-2-l2a collection present)"
        return False, f"STAC responded HTTP {res.status_code}"
    except Exception as exc:  # network failure is a normal operating condition
        return False, f"STAC unreachable: {exc.__class__.__name__}: {exc}"

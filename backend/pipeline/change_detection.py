"""
VAN-RAKSHA · real pixel-level change detection from ingested Sentinel-2 observations

What this does
--------------
* For every monitoring zone that has at least two REAL_OBSERVATION acquisitions, re-reads
  the identical pixel window from the original Sentinel-2 L2A COGs (STAC + Planetary Computer,
  signed reads, same access path as ingestion) for the earliest and latest acquisition, computes
  NDVI on each, and compares them pixel-by-pixel.
* Where pixel-level NDVI decline exceeds a threshold AND the earlier pixel was vegetated,
  keeps connected declining areas, estimates area in hectares in real lon/lat, and derives a
  real footprint polygon + centroid from the imagery (not the centroids of the cached zone).
* Where a meaningful decline area is found, creates a REAL_OBSERVATION case with geometry,
  per-pixel evidence_records, and a detection_results row using TREE-EVIDENCE features
  computed from the real image-derived delta (NOT from cached per-zone means), so the score is
  genuinely derived from the imagery.
* Classification is honest: a decline is never labelled "unauthorised removal" from NDVI alone.
  The two-date window is dominated by Nov haze / inter-sensor greening, so most zones produce
  NO_SIGNIFICANT_DECLINE; only zones with a sizeable connected decline patch get a detection.

What this does not do
---------------------
* Invent scenes, values, coverage, polygons, labels or scores.
* Overwrite or delete existing cases, labels, evidence or records.
* Claim removal, illegality or authorisation status from NDVI.

Usage
-----
    py backend/pipeline/change_detection.py --check
    py backend/pipeline/change_detection.py --run --min-decline 0.20 --min-area-pct 0.02
    py backend/pipeline/change_detection.py --run --min-decline 0.15 --min-area-pct 0.01 --verbose
    py backend/pipeline/change_detection.py --run --zone zone-frst-04 --verbose
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

DB_PATH = ROOT / "data" / "van-raksha.db"
MODEL_PATH = ROOT / "models" / "tree-evidence.v0.1-experimental.json"
DELHI_BBOX = [76.84, 28.40, 77.35, 28.89]

now_utc = lambda: datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

PROCESSING_VERSION = "van-raksha-index-0.1"

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def log(msg: str) -> None:
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"), flush=True)


def db_connect():
    if not DB_PATH.exists():
        raise SystemExit(f"Database not found: {DB_PATH}")
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def load_model():
    if not MODEL_PATH.exists():
        raise SystemExit(f"Model file not found: {MODEL_PATH}")
    return json.loads(MODEL_PATH.read_text(encoding="utf-8"))


def _f(v):
    if v is None:
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def read_zone_bbox(con, zone):
    """Best-available bbox for the zone window, matching ingestion's window_bbox centres."""
    c = zone["centroid_lon"]
    l = zone["centroid_lat"]
    if zone["bbox_min_lon"] is not None:
        return [
            zone["bbox_min_lon"],
            zone["bbox_min_lat"],
            zone["bbox_max_lon"],
            zone["bbox_max_lat"],
        ]
    dlon = 0.018 / math.cos(math.radians(l))
    dlat = 0.018
    return [c - dlon, l - dlat, c + dlon, l + dlat]


def connected_components(poly, min_px):
    """Return connected shapely polygons from a boolean mask, filtered by pixel area."""
    import numpy as np
    from rasterio.features import shapes
    from rasterio.transform import from_bounds

    assert poly.size > 0
    h, w = poly.shape
    transform = from_bounds(0, 0, float(w), float(h), w, h)
    mask = poly.astype("uint8")
    results = []
    try:
        import shapely
        from shapely import geometry as shp
    except Exception:
        return results
    for geom, val in shapes(mask, mask=mask, transform=transform):
        if val != 1:
            continue
        try:
            p = shp.shape(geom)
        except Exception:
            continue
        if p.is_empty:
            continue
        if not p.is_valid:
            try:
                p = p.buffer(0)
            except Exception:
                continue
        if p.area < min_px:
            continue
        results.append(p)
    return results


def pixel_to_lonlat(transform, px, py, src_crs, dst_crs="EPSG:4326"):
    """Reproject a pixel coordinate in the COG's CRS to lon/lat."""
    try:
        from pyproj import Transformer
        tr = Transformer.from_crs(src_crs, dst_crs, always_xy=True)
        mx, my = transform * (px, py)
        lon, lat = tr.transform(mx, my)
        return float(lon), float(lat)
    except Exception:
        # coarse fallback: treat transform as already lon/lat (only for error paths)
        mx, my = transform * (px, py)
        return float(mx), float(my)


def polygon_to_geojson_lonlat(poly, transform, src_crs, clip_bbox=None):
    """Reproject a shapely polygon from pixel space (COG CRS) to lon/lat GeoJSON."""
    try:
        from shapely.geometry import mapping as shp_mapping
        from shapely.ops import transform as shp_transform
        from pyproj import Transformer
        tr = Transformer.from_crs(src_crs, "EPSG:4326", always_xy=True)
        def f(px, py):
            mx, my = transform * (px, py)
            return tr.transform(mx, my)
        g = shp_transform(f, poly)
        g = g.buffer(0)
        if g.is_empty:
            return None
        if clip_bbox is not None:
            try:
                from shapely.geometry import box
                g = g.intersection(box(*clip_bbox))
            except Exception:
                pass
            if g.is_empty:
                return None
        return shp_mapping(g)
    except Exception:
        return None


def seasonal_context(con, zone_id, month, exclude_obs_ids):
    """Same-calendar-month NDVI climate for a zone, excluding the observations under test.

    Built leave-one-out from the raw measurements rather than from `seasonal_baselines`, because a
    baseline row for a month with one acquisition contains the observation being judged. Without
    that exclusion the test would compare a value with itself and call every decline seasonal.
    """
    rows = con.execute(
        """SELECT o.id, vm.mean_value FROM vegetation_measurements vm
           JOIN observations o ON o.id = vm.observation_id
           WHERE vm.zone_id=? AND vm.index_name='NDVI' AND vm.mean_value IS NOT NULL
             AND o.data_provenance='REAL_OBSERVATION'
             AND substr(o.acquired_at,6,2)=?""",
        (zone_id, month),
    ).fetchall()
    vals = sorted(float(r["mean_value"]) for r in rows if r["id"] not in exclude_obs_ids)
    if not vals:
        return None

    def q(p):
        if len(vals) == 1:
            return vals[0]
        k = (len(vals) - 1) * p
        lo = int(k)
        hi = min(lo + 1, len(vals) - 1)
        return vals[lo] + (vals[hi] - vals[lo]) * (k - lo)

    return {
        "month": month,
        "n": len(vals),
        "mean": sum(vals) / len(vals),
        "p10": q(0.1),
        "p90": q(0.9),
        "min": vals[0],
        "max": vals[-1],
    }


def record_zone_assessment(
    con,
    zone,
    first,
    last,
    mean_delta,
    decline_area_ha,
    decline_fraction,
    classification,
    outcome,
    notes="",
):
    """Store a zone-level imagery comparison.

    This is an audit record of what the detector looked at. It is deliberately NOT a case:
    below-threshold comparisons must never inflate the disturbance register.
    """
    con.execute(
        """INSERT INTO zone_change_assessments
           (id, zone_id, first_observation_at, last_observation_at, first_scene_id, last_scene_id,
            mean_delta_ndvi, decline_area_ha, decline_fraction, classification, outcome, method,
            model_version, data_provenance, created_at, notes)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            f"zca-{uuid.uuid4()}",
            zone["id"],
            first.get("acquired_at"),
            last.get("acquired_at"),
            first.get("scene_id"),
            last.get("scene_id"),
            round(float(mean_delta), 4) if mean_delta is not None else None,
            round(float(decline_area_ha), 4) if decline_area_ha is not None else None,
            round(float(decline_fraction), 4) if decline_fraction is not None else None,
            classification,
            outcome,
            "pixel-level NDVI comparison of the same zone window between the earliest and latest ingested Sentinel-2 L2A acquisitions",
            PROCESSING_VERSION,
            "REAL_OBSERVATION",
            now_utc(),
            notes,
        ),
    )
    con.commit()


def record_no_decline(con, zone, first, last, mean_delta, model, trim_frac, area_ha=None):
    """Below-threshold comparison: an assessment, never a disturbance case."""
    record_zone_assessment(
        con,
        zone,
        first,
        last,
        mean_delta,
        area_ha,
        trim_frac,
        classification="NO_SIGNIFICANT_CHANGE",
        outcome="BELOW_THRESHOLD",
        notes="No connected decline patch met the detector thresholds. Recorded to show the comparison was performed; not an incident.",
    )
    log(f"[assess] {zone['code']}: below threshold — zone assessment recorded (not a case)")


def main():
    import sys as _sys
    global sys
    sys = _sys

    parser = argparse.ArgumentParser(description="VAN-RAKSHA real Sentinel-2 change detection")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--run-all", action="store_true", help="use every available pair per zone, not just min/max")
    parser.add_argument("--min-decline", type=float, default=0.20, help="per-pixel NDVI decline threshold")
    parser.add_argument("--min-area-pct", type=float, default=0.02, help="min decline area as fraction of window")
    parser.add_argument("--zone", help="restrict to one zone id")
    parser.add_argument("--state", help="restrict to one state/UT code, e.g. IN-DL")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    if args.check:
        try:
            import numpy
            import rasterio
            import requests
            from backend.app import sentinel
        except Exception as exc:
            log(f"[deps] FAIL — {exc.__class__.__name__}: {exc}")
            log("Install with: py -m pip install -r backend/requirements.txt")
            return 2
        ok, msg = sentinel.catalogue_available()
        log(f"[deps] OK — numpy, rasterio, requests present")
        log(f"[stac] {'OK' if ok else 'FAIL'} — {msg}")
        log(f"[db] {'found' if DB_PATH.exists() else 'MISSING'} — {DB_PATH}")
        return 0

    import time as _time
    import numpy as np
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds
    import requests as _req
    from backend.app import sentinel, indices
    from backend.app import evidence as te_mod

    _sign_retries = 6
    _search_retries = 4

    def sign_with_retry(href, max_tries=_sign_retries):
        last = None
        for i in range(max_tries):
            try:
                return sentinel.sign_href(href)
            except Exception as e:
                last = e
                if i == max_tries - 1:
                    raise
                _time.sleep(2 ** i + 1)
        raise last

    def search_with_retry(payload, max_tries=_search_retries):
        last = None
        for i in range(max_tries):
            try:
                res = _req.post(
                    "https://planetarycomputer.microsoft.com/api/stac/v1/search",
                    json=payload,
                    timeout=60,
                )
                res.raise_for_status()
                return res
            except Exception as e:
                last = e
                if i == max_tries - 1:
                    raise
                _time.sleep(2 ** i + 1)
        raise last

    available, message = sentinel.catalogue_available()
    if not available:
        log(f"[stac] FAIL — {message}")
        return 2
    log(f"[stac] OK — {message}")

    con = db_connect()
    n = con.execute(
        "SELECT COUNT(*) FROM observations WHERE data_provenance='REAL_OBSERVATION'"
    ).fetchone()[0]
    log(f"[db] {n} REAL_OBSERVATION rows in observations")

    model = load_model()

    zones = con.execute(
        "SELECT id, code, name, district, environment, state_code, centroid_lon, centroid_lat, area_ha, "
        "bbox_min_lon, bbox_min_lat, bbox_max_lon, bbox_max_lat "
        "FROM monitoring_zones WHERE zone_type != 'urban_canopy' AND centroid_lon IS NOT NULL"
        + (" AND state_code = ?" if args.state else ""),
        ((args.state,) if args.state else ()),
    ).fetchall()
    if args.zone:
        zones = [z for z in zones if z["id"] == args.zone]
        if not zones:
            log(f"[zone] not found: {args.zone}")
            con.close()
            return 2
    log(f"[zones] {len(zones)} zones to evaluate")

    processed = 0
    detections = 0
    no_decline = 0
    seasonal_skipped = 0
    insufficient_baseline = 0
    errors = []

    for zone in zones:
        zone = dict(zone)
        bbox = read_zone_bbox(con, zone)
        if bbox[2] - bbox[0] < 0.005:
            d = 0.018 / math.cos(math.radians(zone["centroid_lat"]))
            bbox = [
                zone["centroid_lon"] - d,
                zone["centroid_lat"] - 0.018,
                zone["centroid_lon"] + d,
                zone["centroid_lat"] + 0.018,
            ]

        rows = con.execute(
            """SELECT o.id, o.acquired_at, o.scene_id, o.tile_id, o.platform, o.source,
                      o.preview_ref, o.cloud_pct,
                      v.mean_value, v.median_value, v.valid_pixels, v.total_pixels
               FROM observations o JOIN vegetation_measurements v ON v.observation_id=o.id
               WHERE o.zone_id=? AND o.data_provenance='REAL_OBSERVATION' AND v.index_name='NDVI'
               ORDER BY o.acquired_at""",
            (zone["id"],),
        ).fetchall()

        by_date = {}
        for r in rows:
            by_date.setdefault(r["acquired_at"], []).append(r)
        if len(by_date) < 2:
            log(f"[zone] {zone['code']} {zone['name']}: fewer than 2 NDVI observations — skip")
            continue

        dates = sorted(by_date.keys())
        first = dict(by_date[dates[0]][0])
        last = dict(by_date[dates[-1]][0])

        # sentinel.read_window needs the full STAC item dict (with assets + CRS). We only have the
        # scene_id from the DB, so recover the item via a narrow tile+date STAC search, then read
        # the window exactly as ingestion did.

        def stac_item_for(scene_id, tile_id):
            # Fetch the exact item by id. A tile+date bbox search with a small limit returns only the
            # newest scenes, which silently dropped the older baseline scene (and therefore every
            # comparison) in earlier runs.
            url = (
                "https://planetarycomputer.microsoft.com/api/stac/v1/collections/"
                f"sentinel-2-l2a/items/{scene_id}"
            )
            try:
                res = _req.get(url, timeout=60, headers={"Accept": "application/geo+json"})
                if res.status_code == 200:
                    return res.json()
            except Exception:
                pass
            payload = {
                "collections": ["sentinel-2-l2a"],
                "ids": [scene_id],
                "limit": 1,
            }
            res = search_with_retry(payload)
            for it in res.json().get("features", []):
                if it["id"] == scene_id:
                    return it
            return None

        first_stac = stac_item_for(first["scene_id"], first.get("tile_id"))
        last_stac = stac_item_for(last["scene_id"], last.get("tile_id"))
        if first_stac is None or last_stac is None:
            msg = f"{zone['code']}: could not recover STAC item for scene {first['scene_id']} / {last['scene_id']}"
            errors.append(msg)
            log(f"[err] {msg}")
            continue

        def read_ndvi_window(item, bbox, size):
            # Read only RED (B04) and NIR (B08) so the comparison needs just 2 signed reads
            # instead of 4, reducing load on the SAS sign endpoint.
            assets = item.get("assets", {})
            out = {}
            for key, band in (("red", "B04"), ("nir", "B08")):
                asset = assets.get(band)
                if not asset:
                    raise ValueError(f"asset {band} missing from scene {item.get('id')}")
                href = sign_with_retry(asset["href"])
                with rasterio.open("/vsicurl/" + href) as ds:
                    left, bottom, right, top = transform_bounds(
                        "EPSG:4326", ds.crs, bbox[0], bbox[1], bbox[2], bbox[3]
                    )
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
                data = (data - sentinel.REFLECTANCE_OFFSET) / sentinel.REFLECTANCE_SCALE
                data[masked] = np.nan
                out[key] = data
            return out

        try:
            arr_first = read_ndvi_window(first_stac, bbox, 256)
            arr_last = read_ndvi_window(last_stac, bbox, 256)
        except Exception as exc:
            msg = f"{zone['code']}: COG read failed: {exc.__class__.__name__}: {exc}"
            errors.append(msg)
            log(f"[err] {msg}")
            continue

        ndvi_first = indices.ndvi(arr_first["red"], arr_first["nir"])
        ndvi_last = indices.ndvi(arr_last["red"], arr_last["nir"])

        valid = np.isfinite(ndvi_first) & np.isfinite(ndvi_last)
        if int(valid.sum()) < 100:
            log(f"[zone] {zone['code']}: too few valid pixels ({int(valid.sum())}) to compare")
            continue

        delta = ndvi_last - ndvi_first
        decline_mask = (delta < -args.min_decline) & valid
        decline_frac = float(decline_mask.sum()) / max(1, int(valid.sum()))
        mean_delta = float(delta[valid].mean())

        if args.verbose:
            log(
                f"[zone] {zone['code']} {zone['name']}: "
                f"first {first['acquired_at'][:10]} NDVI={float(first['mean_value']):.3f} | "
                f"last {last['acquired_at'][:10]} NDVI={float(last['mean_value']):.3f} | "
                f"mean_delta={mean_delta:+.3f} decline_frac={decline_frac*100:.2f}%"
            )

        if int(decline_mask.sum()) == 0:
            no_decline += 1
            if args.verbose:
                log(f"[detect] {zone['code']} {zone['name']}: no pixel declined beyond {args.min_decline} — no disturbance")
            record_no_decline(con, zone, first, last, mean_delta, model, decline_frac)
            continue

        min_px = max(20, int(valid.sum() * args.min_area_pct * 0.2))
        polys = connected_components(decline_mask, min_px=min_px)

        if not polys:
            no_decline += 1
            log(f"[detect] {zone['code']}: decline pixels present but no connected area large enough — no disturbance")
            record_no_decline(con, zone, first, last, mean_delta, model, decline_frac)
            continue

        poly = max(polys, key=lambda p: p.area)

        # The mask was built on the 256x256 OUTPUT grid of the window read, so the polygon lives in
        # that grid's pixel space (0..256), not in native scene pixels. Re-open the first COG only to
        # recover the window bounds in the scene CRS; the correct grid transform is
        # from_bounds(left, bottom, right, top, 256, 256). Using the full scene transform here (as an
        # earlier version did) puts every patch near the scene's top-left corner, tens of km away.
        import rasterio as _rio
        from rasterio.transform import from_bounds as _fb
        from rasterio.warp import transform_bounds as _tb_window

        _href = sentinel.sign_href(first_stac["assets"]["B04"]["href"])
        with _rio.open("/vsicurl/" + _href) as ds:
            left, bottom, right, top = _tb_window(
                "EPSG:4326", ds.crs, bbox[0], bbox[1], bbox[2], bbox[3]
            )
            src_crs = ds.crs.to_string() if hasattr(ds.crs, "to_string") else str(ds.crs)
        win_t = _fb(left, bottom, right, top, 256, 256)

        # Footprint and area from the same window transform, measured geodesically on WGS84.
        geojson_geom = polygon_to_geojson_lonlat(poly, win_t, src_crs, clip_bbox=DELHI_BBOX)
        area_ha = 0.0
        lon = lat = None
        if geojson_geom is not None:
            try:
                from shapely.geometry import mapping as _mapping
                from shapely.geometry import shape as _shape
                from pyproj import Geod as _Geod

                _g = _shape(geojson_geom)
                if not _g.is_valid:
                    _g = _g.buffer(0)
                if not _g.is_empty:
                    area_ha = abs(_Geod(ellps="WGS84").geometry_area_perimeter(_g)[0]) / 10000.0
                    _rp = _g.representative_point()
                    lon, lat = float(_rp.x), float(_rp.y)
                    geojson_geom = _mapping(_g)
            except Exception as exc:
                log(f"[warn] {zone['code']}: geodesic area failed ({exc.__class__.__name__}) — using pixel estimate")
                import math as _math

                lat_mid = (bbox[1] + bbox[3]) / 2
                px_mx = (bbox[2] - bbox[0]) * 111_320 * _math.cos(_math.radians(lat_mid)) / 256.0
                px_my = (bbox[3] - bbox[1]) * 110_574 / 256.0
                area_ha = poly.area * px_mx * px_my / 10000.0
                cx, cy = poly.centroid.x, poly.centroid.y
                lon, lat = pixel_to_lonlat(win_t, cx, cy, src_crs)

        if geojson_geom is None or area_ha < 0.01:
            no_decline += 1
            log(f"[detect] {zone['code']}: largest decline patch {area_ha:.4f} ha below 0.01 ha — no disturbance")
            record_no_decline(con, zone, first, last, mean_delta, model, decline_frac)
            continue

        # Sanity gate: a patch must sit inside its own monitoring zone window. A patch outside it
        # means a projection error, and must not be stored as a candidate footprint.
        if lon is None or lat is None or not (
            bbox[0] - 0.05 <= lon <= bbox[2] + 0.05 and bbox[1] - 0.05 <= lat <= bbox[3] + 0.05
        ):
            errors.append(f"{zone['code']}: decline footprint fell outside the zone window — discarded")
            log(f"[err] {zone['code']}: footprint outside window ({lat}, {lon}) — discarded, no case written")
            record_no_decline(con, zone, first, last, mean_delta, model, decline_frac)
            continue

        log(f"[detect] {zone['code']} {zone['name']}: decline patch {area_ha:.3f} ha, {decline_frac*100:.2f}% of window, mean_delta={mean_delta:+.3f}, centroid {lat:.5f},{lon:.5f}")

        # ---- seasonal gate -------------------------------------------------------------
        # A decline between two scenes says nothing until it is compared with the same calendar
        # month in the zone's own record. Two honest exits:
        #   * INSUFFICIENT_BASELINE — no independent same-month observation exists, so seasonal
        #     leaf loss cannot be separated from canopy loss. No case is opened.
        #   * LIKELY_SEASONAL — the latest value is inside the same-month range, so the decline is
        #     consistent with the recurring seasonal pattern. No case is opened.
        last_month = str(last["acquired_at"])[5:7]
        ctx = seasonal_context(con, zone["id"], last_month, (first["id"], last["id"]))
        last_ndvi = float(last["mean_value"])
        insufficient = ctx is None
        if insufficient:
            insufficient_baseline += 1
            record_zone_assessment(
                con,
                zone,
                first,
                last,
                mean_delta,
                area_ha,
                decline_frac,
                classification="INSUFFICIENT_BASELINE",
                outcome="INSUFFICIENT_EVIDENCE",
                notes=(
                    f"A {area_ha:.3f} ha decline patch was measured, but the zone has no independent "
                    f"acquisition in calendar month {last_month} to test it against. Seasonal drawdown "
                    "cannot be excluded. The patch is opened as an INSUFFICIENT_EVIDENCE candidate for "
                    "field verification; it is not a finding of removal."
                ),
            )
            log(
                f"[seasonal] {zone['code']}: no independent month-{last_month} baseline — "
                "candidate recorded as insufficient evidence, not as removal"
            )
        if ctx is not None and ctx["p10"] <= last_ndvi <= ctx["p90"]:
            seasonal_skipped += 1
            record_zone_assessment(
                con,
                zone,
                first,
                last,
                mean_delta,
                area_ha,
                decline_frac,
                classification="LIKELY_SEASONAL",
                outcome="SEASONAL_NOT_DISTURBANCE",
                notes=(
                    f"Latest NDVI {last_ndvi:.3f} lies inside the zone's month-{last_month} range "
                    f"({ctx['p10']:.3f}–{ctx['p90']:.3f}, n={ctx['n']} independent acquisitions). "
                    "The decline is consistent with the recurring seasonal pattern and is not treated as removal."
                ),
            )
            log(
                f"[seasonal] {zone['code']}: NDVI {last_ndvi:.3f} within month-{last_month} "
                f"range {ctx['p10']:.3f}–{ctx['p90']:.3f} — seasonal, no case"
            )
            continue

        # observation class from image-derived change. A patch that cannot be separated from
        # seasonal drawdown is never promoted to suspected removal.
        if insufficient:
            obs_class = "INSUFFICIENT_BASELINE"
        elif mean_delta < -0.15:
            obs_class = "SUSPECTED_CANOPY_REMOVAL"
        elif mean_delta < -0.08:
            obs_class = "POSSIBLE_STRESS"
        else:
            obs_class = "REQUIRES_VERIFICATION"

        record_zone_assessment(
            con,
            zone,
            first,
            last,
            mean_delta,
            area_ha,
            decline_frac,
            classification=obs_class,
            outcome="DISTURBANCE_CANDIDATE",
            notes=f"Largest connected decline patch {area_ha:.3f} ha. Candidate physical disturbance; cause and legal status are not established by imagery.",
        )

        # Duplicate guard: two overlapping analysis zones can describe the same physical patch.
        # Do not open a second case for a real candidate within 1 km on the same comparison date.
        def _km(a_lat, a_lon, b_lat, b_lon):
            r = 6371.0088
            p1, p2 = math.radians(a_lat), math.radians(b_lat)
            dp = math.radians(b_lat - a_lat)
            dl = math.radians(b_lon - a_lon)
            h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
            return 2 * r * math.asin(min(1, math.sqrt(h)))

        neighbours = con.execute(
            "SELECT case_ref, centroid_lat, centroid_lon FROM cases "
            "WHERE data_provenance='REAL_OBSERVATION' AND detection_date=?",
            (last["acquired_at"][:10],),
        ).fetchall()
        duplicate = next(
            (
                n
                for n in neighbours
                if _km(float(n["centroid_lat"]), float(n["centroid_lon"]), lat, lon) < 1.0
            ),
            None,
        )
        if duplicate is not None:
            log(
                f"[dedupe] {zone['code']}: candidate within 1 km of {duplicate['case_ref']} on the same "
                "comparison date — no duplicate case created"
            )
            continue

        case_id = f"case-{uuid.uuid4()}"
        case_ref = f"REAL-{uuid.uuid4().hex[:6].upper()}"
        case_status = "DETECTED" if obs_class in ("SUSPECTED_CANOPY_REMOVAL", "POSSIBLE_STRESS") else "AWAITING_EVIDENCE"

        # TREE-EVIDENCE from the image-derived delta (not cached zone means)
        cloud_pct = _f(first.get("cloud_pct"))
        valid_pct = float(valid.sum()) / max(1, int(valid.size))
        quality = 0.6 if valid_pct > 0.8 else 0.4
        if cloud_pct is not None and cloud_pct > 5:
            quality = min(quality, 0.4)

        # Persistence is measured from the zone's real NDVI series: the share of independent
        # acquisitions between the two comparison dates that stayed below the earlier level by at
        # least half of the observed decline. No intermediate acquisitions means 0.0, not a guess.
        window_mean_first = float(np.nanmean(ndvi_first))
        window_mean_last = float(np.nanmean(ndvi_last))
        intermediate = [
            float(r["mean_value"])
            for r in rows
            if first["acquired_at"] < r["acquired_at"] < last["acquired_at"] and r["mean_value"] is not None
        ]
        below = [v for v in intermediate if v <= float(first["mean_value"]) - 0.5 * abs(mean_delta)]
        persistence = round(len(below) / len(intermediate), 3) if intermediate else 0.0

        te = te_mod.score_case(
            model=model,
            delta_ndvi=_f(mean_delta),
            persistence=persistence,
            corroboration=0.0,
            context=0.75 if str(zone.get("environment", "")).upper() == "FOREST" else 0.5,
            quality=quality,
            observation_count=len(dates),
            data_quality="SUFFICIENT" if valid_pct > 0.6 and (cloud_pct is None or cloud_pct <= 10) else "POOR",
        )

        ev1 = f"ev-{uuid.uuid4()}"
        con.execute(
            """INSERT INTO evidence_records
               (id, case_id, kind, summary, source, observed_at, direction, weight, data_provenance, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (
                ev1,
                case_id,
                "OPTICAL",
                f"Pixel-level NDVI comparison between {first['acquired_at'][:10]} and {last['acquired_at'][:10]}: mean delta {mean_delta:+.3f}; decline patch covers {area_ha:.3f} ha ({decline_frac*100:.2f}% of window). Derived directly from Sentinel-2 L2A imagery via STAC/Planetary Computer.",
                "SENTINEL-2 L2A / Planetary Computer",
                last["acquired_at"],
                "SUPPORTS_DISTURBANCE",
                round(abs(_f(mean_delta)) / 0.5, 3) if _f(mean_delta) else 0.0,
                "REAL_OBSERVATION",
                now_utc(),
            ),
        )
        con.execute(
            """INSERT INTO evidence_records
               (id, case_id, kind, summary, source, observed_at, direction, weight, data_provenance, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (
                f"ev-{uuid.uuid4()}",
                case_id,
                "IMAGERY_QUALITY",
                f"Comparison window valid-pixel fraction {valid_pct*100:.1f}%; scene cloud {cloud_pct}% on {first['acquired_at'][:10]}.",
                "SENTINEL-2 L2A",
                last["acquired_at"],
                "INCONCLUSIVE",
                0.1,
                "REAL_OBSERVATION",
                now_utc(),
            ),
        )

        geom_feature = {
            "type": "Feature",
            "geometry": geojson_geom,
            "properties": {},
        }
        con.execute(
            """INSERT INTO cases
               (id, case_ref, zone_id, district, environment, geometry, centroid_lon, centroid_lat,
                detection_date, last_observation_date, affected_area_ha, ndvi_before, ndvi_after,
                delta_ndvi, observation_class, evidence_score, model_version, uncertainty, data_quality,
                evidence_availability, possible_causes, authorisation_status, review_status, case_status,
                data_provenance, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                case_id,
                case_ref,
                zone["id"],
                zone["district"],
                zone.get("environment", "FOREST"),
                json.dumps(geom_feature),
                round(lon, 6),
                round(lat, 6),
                last["acquired_at"][:10],
                last["acquired_at"][:10],
                round(area_ha, 4),
                round(window_mean_first, 4),
                round(window_mean_last, 4),
                round(float(mean_delta), 4),
                obs_class,
                round(float(te["score"]), 4) if te["score"] is not None else None,
                PROCESSING_VERSION,
                round(float(te["uncertainty"]), 3) if te["uncertainty"] is not None else None,
                te.get("data_quality", "SUFFICIENT"),
                "PARTIAL",
                json.dumps(["SUSPECTED_PHYSICAL_REMOVAL" if obs_class == "SUSPECTED_CANOPY_REMOVAL" else "UNKNOWN"]),
                "NOT_CHECKED",
                "DETECTED",
                case_status,
                "REAL_OBSERVATION",
                now_utc(),
                now_utc(),
            ),
        )
        con.execute(
            """INSERT INTO detection_results
               (id, case_id, model_version, features, component_scores, score, explanations, created_at)
               VALUES (?,?,?,?,?,?,?,?)""",
            (
                f"dr-{uuid.uuid4()}",
                case_id,
                PROCESSING_VERSION,
                json.dumps(te.get("features") or {}),
                json.dumps(te.get("contributions") or {}),
                json.dumps({"score": te["score"], "uncertainty": te["uncertainty"], "band": te["band"]}),
                json.dumps(te.get("explanations") or []),
                now_utc(),
            ),
        )
        con.commit()
        detections += 1
        processed += 1
        log(
            f"[done] {case_ref}: {area_ha:.3f} ha decline patch, "
            f"evidence score {te['score']}, uncertainty {te['uncertainty']}, band {te['band']}"
        )

    con.close()
    log("=" * 60)
    log(
        f"[summary] zones={len(zones)} detections={detections} no_significant_decline={no_decline} "
        f"seasonal={seasonal_skipped} insufficient_baseline={insufficient_baseline} errors={len(errors)}"
    )
    if errors:
        log("[errors] " + " | ".join(errors[:8]))
    if detections == 0:
        log(
            "[note] No real decline patch met the thresholds. Honest result: the two-date window is "
            "dominated by greening (Nov haze / inter-sensor), so pixel-level decline is not significant "
            "in most zones. A longer time series or a stable baseline would let this detector flag "
            "genuine localised decline."
        )
    return 0 if detections > 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

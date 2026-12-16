"""
VAN-RAKSHA · georeferenced vegetation-change rasters for Delhi

Why this exists
---------------
The earlier detector read a 256x256 window over a zone but then used the *scene* transform (origin
at the satellite scene's top-left) to convert pixels to lon/lat. That placed candidate points tens
of kilometres away and made the GeoJSON invalid, so every "polygon" fell back to a point. Areas were
also computed with a fixed 10 m pixel size although the window was much coarser.

This script does the geometry correctly:
  * reads the earliest and latest real Sentinel-2 L2A observation for each observed Delhi zone;
  * computes NDVI on the same grid for both dates;
  * writes a georeferenced RGBA PNG for (a) latest vegetation condition and (b) observed NDVI change;
  * derives the disturbance polygon from the change mask using a window affine transform expressed
    directly in EPSG:4326 (no scene-transform guesswork);
  * validates and repairs the polygon, then measures its area geodesically on WGS84;
  * stores bounds, dates, scene ids, valid fraction and intensity range in `change_rasters`;
  * updates the matching real case's geometry, centroid, NDVI values and area.

No value is invented. Pixels with invalid data or negligible change are transparent in the PNG.

Usage:
    py backend/pipeline/change_rasters.py --run
    py backend/pipeline/change_rasters.py --run --zone zone-frst-04
"""
from __future__ import annotations

import argparse
import io
import json
import math
import sqlite3
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

DB_PATH = ROOT / "data" / "van-raksha.db"
OUT_DIR = ROOT / "public" / "change"
DELHI_BBOX = (76.84, 28.40, 77.35, 28.89)
METHOD = "NDVI difference between earliest and latest ingested Sentinel-2 L2A observations over the zone window; window-affine geometry; WGS84 geodesic area"
VERSION = "van-raksha-raster-0.2"

now_utc = lambda: datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def log(msg: str) -> None:
    print(msg, flush=True)


def db_connect():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def stac_item(scene_id: str) -> dict:
    import requests

    url = f"https://planetarycomputer.microsoft.com/api/stac/v1/collections/sentinel-2-l2a/items/{scene_id}"
    res = requests.get(url, timeout=90, headers={"Accept": "application/geo+json"})
    res.raise_for_status()
    return res.json()


def read_ndvi(item: dict, bbox: list[float], size: int):
    """Read B04/B08 over the exact WGS84 bbox on a size x size grid."""
    import numpy as np
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds
    from backend.app import indices, sentinel

    out = {}
    for key, band in (("red", "B04"), ("nir", "B08")):
        asset = item["assets"][band]
        href = sentinel.sign_href(asset["href"])
        with rasterio.open("/vsicurl/" + href) as ds:
            left, bottom, right, top = transform_bounds("EPSG:4326", ds.crs, *bbox)
            b = ds.bounds
            if right < b.left or left > b.right or top < b.bottom or bottom > b.top:
                raise ValueError("scene footprint does not intersect the zone window")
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
    return indices.ndvi(out["red"], out["nir"])


def color_change(delta):
    """RGBA for observed decline. Positive change and negligible change stay transparent."""
    import numpy as np

    h, w = delta.shape
    rgba = np.zeros((h, w, 4), dtype="uint8")
    valid = np.isfinite(delta)
    intensity = np.where(valid, np.maximum(0.0, -delta), 0.0)

    stops = np.array(
        [
            [0.12, 231, 195, 74],   # yellow at the display floor
            [0.22, 224, 138, 46],   # orange
            [0.32, 198, 69, 44],    # red
            [0.50, 156, 38, 32],    # deep red for strong change
        ],
        dtype="float32",
    )
    # Below 0.12 NDVI units of decline the pixel stays fully transparent: small differences are
    # consistent with atmosphere, phenology and sensor variation and must not colour the map.
    show = valid & (intensity >= 0.12)
    if not show.any():
        return rgba, 0.0, 0.0
    vals = np.clip(intensity[show], 0.12, 0.50)
    idx = np.interp(vals, stops[:, 0], np.arange(len(stops)))
    lo = np.floor(idx).astype(int)
    hi = np.clip(lo + 1, 0, len(stops) - 1)
    frac = (idx - lo)[:, None]
    rgb = stops[lo, 1:] * (1 - frac) + stops[hi, 1:] * frac
    alpha = np.clip((vals - 0.12) / 0.28 * 195, 0, 195)
    rgba[show, :3] = rgb.astype("uint8")
    rgba[show, 3] = alpha.astype("uint8")
    return rgba, float(vals.min()), float(vals.max())


def color_condition(ndvi):
    """RGBA of latest NDVI: muted brown to green. Invalid pixels transparent."""
    import numpy as np

    h, w = ndvi.shape
    rgba = np.zeros((h, w, 4), dtype="uint8")
    valid = np.isfinite(ndvi)
    norm = np.clip((ndvi - 0.05) / 0.75, 0, 1)
    stops = np.array(
        [
            [118, 104, 74],
            [168, 160, 104],
            [118, 158, 96],
            [48, 112, 66],
        ],
        dtype="float32",
    )
    idx = norm * (len(stops) - 1)
    lo = np.floor(idx).astype(int)
    hi = np.clip(lo + 1, 0, len(stops) - 1)
    frac = (idx - lo)[..., None]
    rgb = stops[lo] * (1 - frac) + stops[hi] * frac
    rgba[..., :3] = rgb.astype("uint8")
    rgba[..., 3] = np.where(valid, 165, 0).astype("uint8")
    return rgba


def png_bytes(rgba) -> bytes:
    from PIL import Image

    img = Image.fromarray(rgba, mode="RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def largest_polygon(delta, first_ndvi, bounds, min_area_ha=0.25):
    """Largest connected decline patch as a WGS84 GeoJSON polygon."""
    import numpy as np
    import rasterio.features
    from rasterio.transform import from_bounds
    from shapely.geometry import box, mapping, shape
    from shapely.ops import unary_union
    from pyproj import Geod

    h, w = delta.shape
    mask = (np.isfinite(delta)) & (np.isfinite(first_ndvi)) & (delta < -0.20) & (first_ndvi > 0.25)
    if not mask.any():
        return None, 0.0
    west, south, east, north = bounds
    transform = from_bounds(west, south, east, north, w, h)
    geoms = []
    for geom, value in rasterio.features.shapes(mask.astype("uint8"), mask=mask, transform=transform):
        if value != 1:
            continue
        g = shape(geom)
        if not g.is_valid:
            g = g.buffer(0)
        if not g.is_empty:
            geoms.append(g)
    if not geoms:
        return None, 0.0
    poly = max(geoms, key=lambda g: g.area)
    poly = poly.intersection(box(*DELHI_BBOX))
    if poly.is_empty:
        return None, 0.0
    poly = unary_union([poly]).buffer(0)
    if poly.is_empty or poly.geom_type not in ("Polygon", "MultiPolygon"):
        return None, 0.0
    geod = Geod(ellps="WGS84")
    area_m2, _ = geod.geometry_area_perimeter(poly)
    area_ha = abs(area_m2) / 10000.0
    if area_ha < min_area_ha:
        return None, area_ha
    return mapping(poly), area_ha


def run(zone_filter: str | None = None) -> int:
    import numpy as np

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    con = db_connect()
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS change_rasters (
          id TEXT PRIMARY KEY,
          zone_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          png_path TEXT NOT NULL,
          bounds TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          first_date TEXT,
          last_date TEXT,
          first_scene TEXT,
          last_scene TEXT,
          min_delta REAL,
          max_decline REAL,
          valid_fraction REAL,
          method TEXT,
          model_version TEXT,
          data_provenance TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_rasters_zone ON change_rasters(zone_id, kind);
        """
    )

    rows_zones = con.execute(
        """
        SELECT z.*, EXISTS(SELECT 1 FROM cases c WHERE c.zone_id=z.id AND c.data_provenance='REAL_OBSERVATION') has_case
        FROM monitoring_zones z
        WHERE z.state_code='IN-DL' AND z.id IN (SELECT DISTINCT zone_id FROM observations)
        ORDER BY z.code
        """
    ).fetchall()
    # The directory contains duplicate zone records for the same forest (Central Ridge, Sanjay Van).
    # One raster per named forest is enough; prefer the record that owns the real case so its
    # geometry is the one repaired.
    groups: dict[str, list] = {}
    for z in rows_zones:
        groups.setdefault(z["name"], []).append(z)
    zones = [sorted(v, key=lambda z: (0 if z["has_case"] else 1, z["code"]))[0] for v in groups.values()]

    results = []
    for zone in zones:
        if zone_filter and zone["id"] != zone_filter:
            continue
        rows = con.execute(
            """SELECT o.id,o.scene_id,o.acquired_at,o.cloud_pct,o.zone_id,
                      v.mean_value FROM observations o
               JOIN vegetation_measurements v ON v.observation_id=o.id AND v.index_name='NDVI'
               WHERE o.zone_id=? AND o.data_provenance='REAL_OBSERVATION'
               ORDER BY o.acquired_at""",
            (zone["id"],),
        ).fetchall()
        if len(rows) < 2:
            log(f"[skip] {zone['code']}: fewer than two observations")
            continue
        first, last = rows[0], rows[-1]

        bounds = (
            float(zone["bbox_min_lon"]),
            float(zone["bbox_min_lat"]),
            float(zone["bbox_max_lon"]),
            float(zone["bbox_max_lat"]),
        )
        lat_mid = (bounds[1] + bounds[3]) / 2
        width_m = (bounds[2] - bounds[0]) * 111_320 * math.cos(math.radians(lat_mid))
        size = int(max(256, min(1200, round(width_m / 10))))
        log(f"[raster] {zone['code']} {zone['name']}: {size}x{size} over {width_m/1000:.1f} km · {first['acquired_at'][:10]} → {last['acquired_at'][:10]}")

        try:
            item_first = stac_item(first["scene_id"])
            item_last = stac_item(last["scene_id"])
            ndvi_first = read_ndvi(item_first, list(bounds), size)
            ndvi_last = read_ndvi(item_last, list(bounds), size)
        except Exception as exc:
            log(f"[error] {zone['code']}: {exc.__class__.__name__}: {exc}")
            continue

        valid = np.isfinite(ndvi_first) & np.isfinite(ndvi_last)
        if int(valid.sum()) < 100:
            log(f"[skip] {zone['code']}: too few valid pixels ({int(valid.sum())})")
            continue
        delta = np.where(valid, ndvi_last - ndvi_first, np.nan)
        valid_fraction = float(valid.sum()) / valid.size

        change_rgba, _, _ = color_change(delta)
        min_delta = float(np.nanmin(delta))
        max_decline = float(np.nanmax(-delta))
        base = f"{zone['code']}_{first['acquired_at'][:10]}_{last['acquired_at'][:10]}".replace("-", "")
        change_name = f"{base}_change.png"
        condition_name = f"{base}_condition.png"
        (OUT_DIR / change_name).write_bytes(png_bytes(change_rgba))
        (OUT_DIR / condition_name).write_bytes(png_bytes(color_condition(ndvi_last)))

        con.execute("DELETE FROM change_rasters WHERE zone_id=?", (zone["id"],))
        for kind, name in (("CHANGE", change_name), ("CONDITION", condition_name)):
            con.execute(
                """INSERT INTO change_rasters
                   (id,zone_id,kind,png_path,bounds,width,height,first_date,last_date,first_scene,last_scene,
                    min_delta,max_decline,valid_fraction,method,model_version,data_provenance,created_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    f"raster-{uuid.uuid4()}",
                    zone["id"],
                    kind,
                    f"/change/{name}",
                    json.dumps(list(bounds)),
                    size,
                    size,
                    first["acquired_at"][:10],
                    last["acquired_at"][:10],
                    first["scene_id"],
                    last["scene_id"],
                    min_delta,
                    max_decline,
                    round(valid_fraction, 4),
                    METHOD,
                    VERSION,
                    "REAL_OBSERVATION",
                    now_utc(),
                ),
            )

        geometry, area_ha = largest_polygon(delta, ndvi_first, bounds)
        case = con.execute(
            "SELECT * FROM cases WHERE zone_id=? AND data_provenance='REAL_OBSERVATION' ORDER BY created_at DESC LIMIT 1",
            (zone["id"],),
        ).fetchone()
        if case and geometry:
            from shapely.geometry import shape

            g = shape(geometry)
            centroid = g.representative_point()
            con.execute(
                """UPDATE cases SET geometry=?, centroid_lon=?, centroid_lat=?, affected_area_ha=?,
                   ndvi_before=?, ndvi_after=?, delta_ndvi=?, updated_at=? WHERE id=?""",
                (
                    json.dumps({"type": "Feature", "geometry": geometry, "properties": {}}),
                    round(centroid.x, 6),
                    round(centroid.y, 6),
                    round(area_ha, 3),
                    round(float(np.nanmean(ndvi_first)), 4),
                    round(float(np.nanmean(ndvi_last)), 4),
                    round(float(np.nanmean(delta[valid])), 4),
                    now_utc(),
                    case["id"],
                ),
            )
            con.execute(
                "INSERT INTO case_updates (id,case_id,at,actor,kind,body,status_from,status_to) VALUES (?,?,?,?,?,?,?,?)",
                (
                    f"up-{uuid.uuid4()}",
                    case["id"],
                    now_utc(),
                    "raster-pipeline",
                    "GEOMETRY_REPAIR",
                    f"Geometry, centroid and area recomputed from the window-aligned change mask: {area_ha:.3f} ha (WGS84 geodesic). The earlier point geometry used the scene transform and is superseded.",
                    case["case_status"],
                    case["case_status"],
                ),
            )
            con.execute(
                "INSERT INTO audit_events (id,at,actor,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?,?,?)",
                (
                    f"aud-{uuid.uuid4()}",
                    now_utc(),
                    "raster-pipeline",
                    "CASE_GEOMETRY_RECOMPUTED",
                    "case",
                    case["id"],
                    json.dumps({"area_ha": round(area_ha, 3), "bounds": bounds, "size": size}),
                ),
            )
            log(f"[case] {case['case_ref']}: polygon {area_ha:.3f} ha at {centroid.y:.5f},{centroid.x:.5f}")
        elif case:
            log(f"[case] {case['case_ref']}: no decline patch above threshold; geometry left unchanged")

        con.commit()
        results.append({"zone": zone["code"], "size": size, "valid": round(valid_fraction, 3), "area_ha": area_ha})

    con.close()
    log(f"[done] {len(results)} zones: " + json.dumps(results))
    return 0 if results else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--zone")
    args = parser.parse_args()
    if not args.run:
        parser.print_help()
        raise SystemExit(1)
    raise SystemExit(run(args.zone))

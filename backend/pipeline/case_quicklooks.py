"""
True-colour before/after quicklooks for real candidate cases.

Reads B02/B03/B04 from the same Sentinel-2 L2A scenes used by the change raster, over the same
window and grid, so the two images are geographically aligned. Writes PNGs plus acquisition
metadata (scene id, date, cloud cover, resolution) to `case_quicklooks`.

The stretch is a per-image 2nd-98th percentile display stretch. It changes brightness only, not
geometry or values used in analysis. Each PNG is labelled with its date in the interface.

Usage:
    backend/.venv/Scripts/python.exe backend/pipeline/case_quicklooks.py --run
"""
from __future__ import annotations

import argparse
import io
import json
import sqlite3
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

DB_PATH = ROOT / "data" / "van-raksha.db"
OUT_DIR = ROOT / "public" / "quicklooks"
SIZE = 768

now_utc = lambda: datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def log(msg: str) -> None:
    print(msg, flush=True)


def stac_item(scene_id: str) -> dict:
    import requests

    url = f"https://planetarycomputer.microsoft.com/api/stac/v1/collections/sentinel-2-l2a/items/{scene_id}"
    res = requests.get(url, timeout=90, headers={"Accept": "application/geo+json"})
    res.raise_for_status()
    return res.json()


def read_rgb(item: dict, bounds: list[float], size: int):
    import numpy as np
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds
    from backend.app import sentinel

    layers = []
    for band in ("B04", "B03", "B02"):
        asset = item["assets"][band]
        href = sentinel.sign_href(asset["href"])
        with rasterio.open("/vsicurl/" + href) as ds:
            left, bottom, right, top = transform_bounds("EPSG:4326", ds.crs, *bounds)
            window = from_bounds(left, bottom, right, top, transform=ds.transform)
            data = ds.read(
                1, window=window, out_shape=(size, size), boundless=True, fill_value=0, resampling=Resampling.bilinear
            ).astype("float32")
        data = (data - sentinel.REFLECTANCE_OFFSET) / sentinel.REFLECTANCE_SCALE
        data[data <= 0] = np.nan
        layers.append(data)
    return np.dstack(layers)


def stretch(rgb):
    import numpy as np

    out = np.zeros(rgb.shape, dtype="uint8")
    valid = np.all(np.isfinite(rgb), axis=2)
    if not valid.any():
        return out, 0.0
    for i in range(3):
        band = rgb[..., i][valid]
        lo, hi = np.percentile(band, [2, 98])
        if hi <= lo:
            hi = lo + 0.01
        scaled = np.clip((rgb[..., i] - lo) / (hi - lo), 0, 1)
        out[..., i] = np.where(valid, scaled * 255, 0).astype("uint8")
    return out, float(valid.sum()) / valid.size


def png_bytes(rgb) -> bytes:
    from PIL import Image

    img = Image.fromarray(rgb, mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def run() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS case_quicklooks (
          id TEXT PRIMARY KEY,
          case_id TEXT NOT NULL,
          role TEXT NOT NULL,
          scene_id TEXT NOT NULL,
          acquired_at TEXT NOT NULL,
          png_path TEXT NOT NULL,
          bounds TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          cloud_pct REAL,
          resolution_m REAL,
          licence TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_quicklooks_case ON case_quicklooks(case_id, role);
        """
    )
    cases = con.execute(
        """
        SELECT c.id, c.case_ref, c.zone_id, z.name AS zone_name, z.bbox_min_lon, z.bbox_min_lat, z.bbox_max_lon, z.bbox_max_lat
          FROM cases c JOIN monitoring_zones z ON z.id = c.zone_id
         WHERE c.data_provenance='REAL_OBSERVATION' AND z.bbox_min_lon IS NOT NULL
        """
    ).fetchall()
    done = 0
    for case in cases:
        bounds = [case["bbox_min_lon"], case["bbox_min_lat"], case["bbox_max_lon"], case["bbox_max_lat"]]
        obs = con.execute(
            """SELECT * FROM observations WHERE zone_id=? AND data_provenance='REAL_OBSERVATION'
               ORDER BY acquired_at""",
            (case["zone_id"],),
        ).fetchall()
        if len(obs) < 2:
            continue
        pair = {"BASELINE": obs[0], "CURRENT": obs[-1]}
        con.execute("DELETE FROM case_quicklooks WHERE case_id=?", (case["id"],))
        for role, o in pair.items():
            log(f"[quicklook] {case['case_ref']} {role} {o['scene_id']} {o['acquired_at'][:10]}")
            try:
                rgb, valid = stretch(read_rgb(stac_item(o["scene_id"]), bounds, SIZE))
            except Exception as exc:
                log(f"[error] {case['case_ref']} {role}: {exc.__class__.__name__}: {exc}")
                continue
            if valid <= 0:
                log(f"[skip] {case['case_ref']} {role}: no valid pixels")
                continue
            name = f"{case['case_ref']}_{role}_{o['acquired_at'][:10]}.png"
            (OUT_DIR / name).write_bytes(png_bytes(rgb))
            con.execute(
                """INSERT INTO case_quicklooks
                   (id,case_id,role,scene_id,acquired_at,png_path,bounds,width,height,cloud_pct,resolution_m,licence,created_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    f"ql-{uuid.uuid4()}",
                    case["id"],
                    role,
                    o["scene_id"],
                    o["acquired_at"],
                    f"/quicklooks/{name}",
                    json.dumps(bounds),
                    SIZE,
                    SIZE,
                    o["cloud_pct"],
                    10.0,
                    "Copernicus Sentinel data (free, open, attribution required)",
                    now_utc(),
                ),
            )
            done += 1
        con.commit()
    con.close()
    log(f"[done] {done} quicklook images")
    return 0 if done else 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    args = ap.parse_args()
    if not args.run:
        ap.print_help()
        raise SystemExit(1)
    raise SystemExit(run())

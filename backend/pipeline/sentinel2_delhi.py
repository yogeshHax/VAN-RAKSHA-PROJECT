"""
VAN-RAKSHA · Sentinel-2 ingestion pipeline for Delhi (IN-DL)

What this does
--------------
1. Searches a public STAC catalogue for Sentinel-2 L2A scenes over Delhi in a date window.
2. For each selected monitoring zone, reads a small pixel window for B04/B08/B11/B12.
3. Computes NDVI, NDMI and NBR, plus distribution statistics and an NDVI preview image.
4. Writes observations + vegetation_measurements to the VAN-RAKSHA SQLite database with
   data_provenance = 'REAL_OBSERVATION' and full acquisition/quality metadata.
5. Records the run (SUCCEEDED / FAILED / BLOCKED) so the interface can report the true state.

What this does not do
---------------------
* It does not label any change as unauthorised removal.
* It does not invent scenes, values or coverage. A failure is recorded as a failure.

Seasonal baseline mode (--baseline)
-----------------------------------
Instead of the newest scenes in a window, this mode walks month by month: for every selected
zone and every calendar month it picks the clearest usable scene (lowest scene-level cloud cover)
and ingests one window. The result is a real multi-month time series per zone from which a
month-of-year baseline can be computed (`backend/pipeline/seasonal_baseline.py`). A month with no
scene below the cloud limit is recorded as a gap, never filled with an older or cloudier scene
presented as if it were that month.

Usage
-----
    py backend/pipeline/sentinel2_delhi.py --check
    py backend/pipeline/sentinel2_delhi.py --run --zones 6 --max-scenes 2 --days 90
    py backend/pipeline/sentinel2_delhi.py --run --date-from 2026-10-01 --date-to 2026-11-20
    py backend/pipeline/sentinel2_delhi.py --baseline --months 12 --zones 8 --workers 4
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

DB_PATH = ROOT / "data" / "van-raksha.db"
PREVIEW_DIR = ROOT / "public" / "observations"
PIPELINE_NAME = "sentinel2_delhi"
PROCESSING_VERSION = "van-raksha-index-0.1"
DELHI_BBOX = [76.84, 28.40, 77.35, 28.89]

now_utc = lambda: datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")  # noqa: E731


# Windows consoles default to cp1252, which cannot encode arrows or middots.
try:  # pragma: no cover - platform dependent
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def log(msg: str) -> None:
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"), flush=True)


def check_dependencies() -> tuple[bool, str]:
    missing = []
    try:
        import numpy  # noqa: F401
    except Exception:
        missing.append("numpy")
    try:
        import rasterio  # noqa: F401
    except Exception:
        missing.append("rasterio")
    try:
        import requests  # noqa: F401
    except Exception:
        missing.append("requests")
    try:
        import PIL  # noqa: F401
    except Exception:
        missing.append("pillow")
    if missing:
        return False, "missing Python packages: " + ", ".join(missing)
    return True, "Python dependencies present (numpy, rasterio, requests, pillow)"


def db_connect() -> sqlite3.Connection:
    if not DB_PATH.exists():
        raise SystemExit(
            "Database not found. Build it first with `npm run db:reset` (or seed-demo.mjs --clean)."
        )
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def start_run(con: sqlite3.Connection, config: dict) -> str:
    run_id = f"ingest-{uuid.uuid4()}"
    con.execute(
        """INSERT INTO ingest_runs (id,pipeline,started_at,status,scenes_found,scenes_processed,message,config)
           VALUES (?,?,?,?,?,?,?,?)""",
        (run_id, PIPELINE_NAME, now_utc(), "RUNNING", 0, 0, "Ingestion started.", json.dumps(config)),
    )
    con.commit()
    return run_id


def finish_run(con, run_id, status, found, processed, message) -> None:
    con.execute(
        "UPDATE ingest_runs SET finished_at=?, status=?, scenes_found=?, scenes_processed=?, message=? WHERE id=?",
        (now_utc(), status, found, processed, message, run_id),
    )
    con.commit()


def set_source_status(con, status: str, detail: str) -> None:
    con.execute(
        "UPDATE data_sources SET status=?, status_detail=?, checked_at=? WHERE id='ds-s2'",
        (status, detail, now_utc()),
    )
    con.commit()


def select_zones(con: sqlite3.Connection, limit: int, state_code: str | None = None) -> list[sqlite3.Row]:
    """Prefer forest zones and named parks: sensible analysis units for a 10 m product.

    The same pipeline runs in every registered state. `state_code` restricts the selection to one
    state/UT (for example IN-KA) so a second region is processed by exactly the same code path as
    Delhi; the per-zone window is derived from the zone centroid, not from a hard-coded bbox.
    """
    if state_code:
        return con.execute(
            """SELECT id, code, name, district, environment, zone_type, centroid_lon, centroid_lat, area_ha
               FROM monitoring_zones
               WHERE zone_type != 'urban_canopy' AND centroid_lon IS NOT NULL AND state_code = ?
               ORDER BY CASE environment WHEN 'FOREST' THEN 0 ELSE 1 END, area_ha DESC
               LIMIT ?""",
            (state_code, limit),
        ).fetchall()
    return con.execute(
        """SELECT id, code, name, district, environment, zone_type, centroid_lon, centroid_lat, area_ha
           FROM monitoring_zones
           WHERE zone_type != 'urban_canopy' AND centroid_lon IS NOT NULL
           ORDER BY CASE environment WHEN 'FOREST' THEN 0 ELSE 1 END, area_ha DESC
           LIMIT ?""",
        (limit,),
    ).fetchall()


def window_bbox(row: sqlite3.Row) -> list[float]:
    import math

    area_m2 = max(10_000.0, (row["area_ha"] or 1.0) * 10_000.0)
    radius = max(250.0, min(1200.0, math.sqrt(area_m2) / 2.0))
    lat = row["centroid_lat"]
    lon = row["centroid_lon"]
    dlat = radius / 111_320.0
    dlon = radius / (111_320.0 * math.cos(math.radians(lat)))
    return [lon - dlon, lat - dlat, lon + dlon, lat + dlat]


def baseline_window(months: int) -> tuple[str, str]:
    """Twelve whole months ending with the last completed calendar month.

    A partial current month is excluded on purpose: it would make the newest month look
    like a seasonal average when it is only a few days of data.
    """
    today = date.today()
    end = date(today.year, today.month, 1) - timedelta(days=1)
    y, m = end.year, end.month - (months - 1)
    while m <= 0:
        m += 12
        y -= 1
    return date(y, m, 1).isoformat(), end.isoformat()


def month_spans(date_from: str, date_to: str) -> list[tuple[str, str, str]]:
    """Split a date range into (label, first day, last day) calendar-month spans."""
    start = date.fromisoformat(date_from)
    end = date.fromisoformat(date_to)
    spans: list[tuple[str, str, str]] = []
    y, m = start.year, start.month
    while (y, m) <= (end.year, end.month):
        first = date(y, m, 1)
        last = date(y + (1 if m == 12 else 0), (m % 12) + 1, 1) - timedelta(days=1)
        spans.append((f"{y:04d}-{m:02d}", max(first, start).isoformat(), min(last, end).isoformat()))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return spans


def fetch_baseline_month(zone, span, max_cloud, max_scenes, window_px, existing_ids=None):
    """Pick the clearest usable scene for one zone-month and compute its indices.

    Runs in a worker thread: network reads and index computation only. Database writes stay
    on the main thread.
    """
    from backend.app import indices, sentinel

    label, date_from, date_to = span
    bbox = window_bbox(zone)
    try:
        scenes = sentinel.search_scenes(
            bbox, date_from, date_to, max_cloud=max_cloud, limit=10, newest_first=False
        )
    except Exception as exc:
        return None, f"STAC search failed: {exc.__class__.__name__}: {exc}"
    if not scenes:
        return None, f"no Sentinel-2 L2A scene below {max_cloud:g}% cloud cover"

    ranked = sorted(scenes, key=lambda it: (sentinel.scene_metadata(it).get("cloud_pct") or 100.0))
    reason = "no usable scene"
    for scene in ranked[:max_scenes]:
        meta = sentinel.scene_metadata(scene)
        if existing_ids is not None and (zone["id"], str(meta.get("scene_id"))) in existing_ids:
            # Already in the time series: do not spend four signed COG reads re-fetching it.
            return {"month": label, "meta": meta, "duplicate": True}, None
        try:
            arrays = sentinel.read_window(scene, bbox, size=window_px)
            result = indices.compute_all(arrays["red"], arrays["nir"], arrays["swir1"], arrays["swir2"])
        except Exception as exc:
            reason = f"{meta.get('scene_id')}: {exc.__class__.__name__}: {exc}"
            continue
        if result["valid_fraction"] < 0.05:
            reason = f"{meta.get('scene_id')}: <5% valid pixels after cloud masking"
            continue
        return {
            "month": label,
            "meta": meta,
            "stats": result["stats"],
            "ndvi": result["arrays"]["NDVI"],
            "valid_fraction": result["valid_fraction"],
        }, None
    return None, reason


def write_observation(con, zone, scene_meta, arrays, stats, preview_path: str | None) -> int:
    from backend.app import indices

    # Duplicate detection: the same zone + scene + acquisition must not be ingested twice.
    # Re-running the pipeline is idempotent rather than multiplying observation counts.
    duplicate = con.execute(
        """SELECT id FROM observations
           WHERE zone_id=? AND scene_id=? AND acquired_at=? AND data_provenance='REAL_OBSERVATION'""",
        (zone["id"], scene_meta.get("scene_id"), scene_meta.get("acquired_at")),
    ).fetchone()
    if duplicate:
        return 0

    obs_id = f"obs-{uuid.uuid4()}"
    con.execute(
        """INSERT INTO observations
           (id, zone_id, source, sensor, platform, scene_id, tile_id, acquired_at, processed_at, resolution_m,
            cloud_pct, coverage_pct, quality_note, licence, attribution, processing_version, preview_ref,
            data_provenance, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            obs_id,
            zone["id"],
            "SENTINEL-2 L2A",
            "MSI",
            scene_meta.get("platform") or "Sentinel-2",
            scene_meta.get("scene_id"),
            scene_meta.get("tile_id"),
            scene_meta.get("acquired_at"),
            now_utc(),
            20.0,
            scene_meta.get("cloud_pct"),
            round(stats["NDVI"]["valid_pixels"] / max(1, stats["NDVI"]["total_pixels"]) * 100, 2),
            f"Cloud cover {scene_meta.get('cloud_pct')}% at scene level; window valid-pixel fraction computed per zone.",
            scene_meta.get("licence"),
            "Copernicus Sentinel data / Microsoft Planetary Computer",
            PROCESSING_VERSION,
            preview_path,
            "REAL_OBSERVATION",
            now_utc(),
        ),
    )

    for name in ("NDVI", "NDMI", "NBR"):
        s = stats[name]
        prev = con.execute(
            """SELECT AVG(vm.mean_value) AS baseline FROM vegetation_measurements vm
               JOIN observations o ON o.id = vm.observation_id
               WHERE vm.zone_id=? AND vm.index_name=? AND vm.mean_value IS NOT NULL""",
            (zone["id"], name),
        ).fetchone()
        baseline = prev["baseline"] if prev and prev["baseline"] is not None else None
        anomaly = None
        if baseline is not None and s["mean"] is not None:
            anomaly = round(s["mean"] - baseline, 5)
        con.execute(
            """INSERT INTO vegetation_measurements
               (id, observation_id, zone_id, index_name, mean_value, median_value, p10, p90, std_dev,
                valid_pixels, total_pixels, baseline_mean, anomaly, computed_at, data_provenance)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                f"vm-{uuid.uuid4()}",
                obs_id,
                zone["id"],
                name,
                s["mean"],
                s["median"],
                s["p10"],
                s["p90"],
                s["std"],
                s["valid_pixels"],
                s["total_pixels"],
                baseline,
                anomaly,
                now_utc(),
                "REAL_OBSERVATION",
            ),
        )
    return 1


def run_check() -> int:
    ok, detail = check_dependencies()
    log(f"[deps] {'OK' if ok else 'FAIL'} — {detail}")
    if not ok:
        log("Install with: py -m pip install -r backend/requirements.txt")
    log(f"[db] {'found' if DB_PATH.exists() else 'MISSING'} — {DB_PATH}")
    try:
        from backend.app import sentinel

        available, message = sentinel.catalogue_available()
        log(f"[stac] {'OK' if available else 'FAIL'} — {message}")
        if available:
            today = date.today()
            items = sentinel.search_scenes(
                DELHI_BBOX,
                (today - timedelta(days=30)).isoformat(),
                today.isoformat(),
                max_cloud=25,
                limit=3,
            )
            log(f"[scenes] {len(items)} Sentinel-2 L2A scenes over Delhi in the last 30 days (cloud < 25%)")
            for it in items:
                meta = sentinel.scene_metadata(it)
                log(f"   · {meta['scene_id']} {meta['acquired_at']} cloud={meta['cloud_pct']}%")
            if not items:
                log("   (no scenes matched; this can be normal for a short window with a cloud filter)")
    except Exception as exc:
        log(f"[stac] ERROR — {exc.__class__.__name__}: {exc}")
        ok = False
    return 0 if ok else 2


def run_ingest(args) -> int:
    ok, detail = check_dependencies()
    if not ok:
        log(f"Cannot run ingestion: {detail}")
        con = db_connect()
        run_id = start_run(con, {"reason": detail})
        finish_run(con, run_id, "BLOCKED", 0, 0, f"Blocked: {detail}")
        con.close()
        return 2

    from backend.app import indices, sentinel

    con = db_connect()
    # A crash in a previous process can leave a RUNNING row; mark it as interrupted rather than
    # reporting progress that is not happening.
    con.execute(
        "UPDATE ingest_runs SET status='FAILED', finished_at=?, message=COALESCE(message,'') || ' [interrupted: process exited without completing]' WHERE status='RUNNING'",
        (now_utc(),),
    )
    con.commit()
    date_to = args.date_to or date.today().isoformat()
    date_from = args.date_from or (date.today() - timedelta(days=args.days)).isoformat()
    config = {
        "region": args.state or "ALL_REGISTERED",
        "bbox": DELHI_BBOX if (args.state in (None, "IN-DL")) else None,
        "date_from": date_from,
        "date_to": date_to,
        "max_cloud": args.max_cloud,
        "max_scenes": args.max_scenes,
        "zones": args.zones,
    }
    run_id = start_run(con, config)
    log(f"[run] {run_id} · {date_from} → {date_to} · cloud<{args.max_cloud}% · zones={args.zones}")

    zones = select_zones(con, args.zones, args.state)
    log(f"[zones] {len(zones)} selected" + (f" in {args.state}" if args.state else ""))
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    processed = 0
    skipped_duplicates = 0
    errors: list[str] = []
    scene_ids: set[str] = set()
    searched = 0

    # Search per zone: a single MGRS tile rarely covers the whole NCT, so a city-wide search can
    # return a scene whose footprint misses the zone entirely.
    for zone in zones:
        bbox = window_bbox(zone)
        try:
            scenes = sentinel.search_scenes(
                bbox, date_from, date_to, max_cloud=args.max_cloud, limit=args.max_scenes
            )
        except Exception as exc:
            message = f"STAC search failed: {exc.__class__.__name__}: {exc}"
            log(f"[fail] {message}")
            finish_run(con, run_id, "FAILED", len(scene_ids), processed, message)
            set_source_status(con, "FAILED", message)
            con.close()
            return 1
        searched += 1
        log(f"[zone] {zone['code']} {zone['name']}: {len(scenes)} scene(s) intersecting the zone window")
        for scene in reversed(scenes):  # oldest first so anomaly baselines accumulate in order
            meta = sentinel.scene_metadata(scene)
            scene_ids.add(str(meta["scene_id"]))
            log(f"   scene {meta['scene_id']} {meta['acquired_at']} cloud={meta['cloud_pct']}%")
            try:
                arrays = sentinel.read_window(scene, bbox, size=args.window_px)
                result = indices.compute_all(arrays["red"], arrays["nir"], arrays["swir1"], arrays["swir2"])
                if result["valid_fraction"] < 0.05:
                    log(f"     ! <5% valid pixels (cloud/shadow), observation not written")
                    continue
                preview_rel = None
                try:
                    import base64

                    datauri = indices.ndvi_png_base64(result["arrays"]["NDVI"])
                    payload = datauri.split(",", 1)[1]
                    fname = f"{zone['code']}_{str(meta['acquired_at'])[:10]}_{str(meta['scene_id'])[-6:]}.png"
                    (PREVIEW_DIR / fname).write_bytes(base64.b64decode(payload))
                    preview_rel = f"/observations/{fname}"
                except Exception as exc:
                    log(f"     preview rendering skipped: {exc}")
                written = write_observation(con, zone, meta, arrays, result["stats"], preview_rel)
                con.commit()
                s = result["stats"]["NDVI"]
                if written:
                    processed += 1
                    log(
                        f"     OK NDVI mean={s['mean']:.3f} p10={s['p10']:.3f} p90={s['p90']:.3f} "
                        f"valid={result['valid_fraction']*100:.0f}%"
                    )
                else:
                    skipped_duplicates += 1
                    log("     already ingested for this zone/scene/acquisition — skipped (no duplicate row)")
            except Exception as exc:
                msg = f"{zone['code']} {meta['scene_id']}: {exc.__class__.__name__}: {exc}"
                errors.append(msg)
                log(f"     ! {msg}")

    if searched and not scene_ids:
        message = (
            f"No Sentinel-2 L2A scene met the criteria between {date_from} and {date_to} "
            f"with cloud cover below {args.max_cloud}% for the selected zones. "
            "Widen the window or relax the cloud filter."
        )
        finish_run(con, run_id, "SUCCEEDED", 0, 0, message)
        set_source_status(con, "CONNECTED", "STAC reachable; no scene matched the query (this is a real result).")
        con.close()
        log(f"[done] {message}")
        return 0

    status = "SUCCEEDED" if (processed or skipped_duplicates) else "FAILED"
    message = (
        f"{processed} zone-scene observations written from {len(scene_ids)} scenes. "
        + (f"{skipped_duplicates} already present and skipped. " if skipped_duplicates else "")
        + (f"{len(errors)} zone reads failed. " if errors else "")
        + "Values are computed from real Sentinel-2 L2A pixel windows."
    )
    finish_run(con, run_id, status, len(scene_ids), processed, message)
    if processed:
        set_source_status(
            con,
            "CONNECTED",
            f"Last ingestion {now_utc()[:10]}: {processed} zone-scene windows processed from {len(scenes)} scenes.",
        )
    con.close()
    log(f"[done] {status}: {message}")
    if errors:
        log("[errors] " + " | ".join(errors[:5]))
    # A re-run that finds everything already stored is a success: it proves idempotency, not failure.
    return 0 if (processed or skipped_duplicates) else 1


def run_baseline(args) -> int:
    """One clearest scene per zone per month, over a whole-month window."""
    ok, detail = check_dependencies()
    if not ok:
        log(f"Cannot run baseline ingestion: {detail}")
        con = db_connect()
        run_id = start_run(con, {"mode": "SEASONAL_BASELINE", "reason": detail})
        finish_run(con, run_id, "BLOCKED", 0, 0, f"Blocked: {detail}")
        con.close()
        return 2

    from backend.app import indices, sentinel

    con = db_connect()
    con.execute(
        "UPDATE ingest_runs SET status='FAILED', finished_at=?, message=COALESCE(message,'') || ' [interrupted: process exited without completing]' WHERE status='RUNNING'",
        (now_utc(),),
    )
    con.commit()

    if args.date_from and args.date_to:
        date_from, date_to = args.date_from, args.date_to
    else:
        date_from, date_to = baseline_window(args.months)
    spans = month_spans(date_from, date_to)
    zones = select_zones(con, args.zones, args.state)
    config = {
        "mode": "SEASONAL_BASELINE",
        "region": args.state or "ALL_REGISTERED",
        "bbox": DELHI_BBOX,
        "date_from": date_from,
        "date_to": date_to,
        "months": [s[0] for s in spans],
        "max_cloud": args.max_cloud,
        "max_scenes_per_month": args.max_scenes,
        "zones": args.zones,
    }
    run_id = start_run(con, config)
    log(f"[baseline] {run_id} · {date_from} → {date_to} · {len(spans)} months · cloud<{args.max_cloud}%")
    log(f"[zones] {len(zones)} selected; one clearest scene per zone-month")
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)

    written = 0
    duplicates = 0
    gaps: list[str] = []
    errors: list[str] = []
    scene_ids: set[str] = set()

    existing_ids = {
        (row[0], str(row[1]))
        for row in con.execute(
            "SELECT zone_id, scene_id FROM observations "
            "WHERE data_provenance='REAL_OBSERVATION' AND scene_id IS NOT NULL"
        )
    }
    tasks = [(zone, span) for zone in zones for span in spans]
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = {
            pool.submit(
                fetch_baseline_month,
                zone,
                span,
                args.max_cloud,
                args.max_scenes,
                args.window_px,
                existing_ids,
            ): (zone, span)
            for zone, span in tasks
        }
        for future in as_completed(futures):
            zone, span = futures[future]
            try:
                payload, reason = future.result()
            except Exception as exc:
                msg = f"{zone['code']} {span[0]}: {exc.__class__.__name__}: {exc}"
                errors.append(msg)
                log(f"[error] {msg}")
                continue
            if payload is None:
                gaps.append(f"{zone['code']} {span[0]}: {reason}")
                log(f"[gap] {zone['code']} {span[0]}: {reason}")
                continue
            if payload.get("duplicate"):
                duplicates += 1
                log(f"[dup] {span[0]} {zone['code']}: scene already in the time series — skipped")
                continue

            meta = payload["meta"]
            stats = payload["stats"]
            scene_ids.add(str(meta["scene_id"]))
            preview_rel = None
            try:
                import base64

                datauri = indices.ndvi_png_base64(payload["ndvi"])
                fname = f"{zone['code']}_{str(meta['acquired_at'])[:10]}_{str(meta['scene_id'])[-6:]}.png"
                (PREVIEW_DIR / fname).write_bytes(base64.b64decode(datauri.split(",", 1)[1]))
                preview_rel = f"/observations/{fname}"
            except Exception as exc:
                log(f"     preview rendering skipped: {exc}")

            try:
                inserted = write_observation(con, zone, meta, {}, stats, preview_rel)
                con.commit()
            except Exception as exc:
                msg = f"{zone['code']} {span[0]}: write failed: {exc.__class__.__name__}: {exc}"
                errors.append(msg)
                log(f"[error] {msg}")
                continue

            s = stats["NDVI"]
            if inserted:
                written += 1
                log(
                    f"[ok] {span[0]} {zone['code']} {zone['name'][:28]:28s} "
                    f"{str(meta['acquired_at'])[:10]} cloud={meta['cloud_pct']:.2f}% "
                    f"NDVI={s['mean']:.3f} valid={payload['valid_fraction']*100:.0f}%"
                )
            else:
                duplicates += 1
                log(f"[dup] {span[0]} {zone['code']}: already ingested for this scene — skipped")

    if not written and not duplicates:
        message = (
            f"No usable Sentinel-2 scene between {date_from} and {date_to} for the selected zones "
            f"with cloud cover below {args.max_cloud}%. No baseline was written."
        )
        finish_run(con, run_id, "FAILED", len(scene_ids), 0, message)
        set_source_status(con, "FAILED", message)
        con.close()
        log(f"[done] FAILED: {message}")
        return 1

    message = (
        f"{written} zone-month observations written from {len(scene_ids)} scenes for {len(zones)} zones. "
        + (f"{duplicates} zone-months already present. " if duplicates else "")
        + (f"{len(gaps)} zone-months had no usable scene (recorded as gaps). " if gaps else "")
        + (f"{len(errors)} errors. " if errors else "")
        + "One clearest scene per calendar month; no month is filled from another month."
    )
    finish_run(con, run_id, "SUCCEEDED", len(scene_ids), written, message)
    if written or duplicates:
        # Report the series the database actually holds, not just this run's window, so a retry of
        # one month cannot make the source panel look like the whole baseline is one month long.
        coverage = con.execute(
            """SELECT COUNT(DISTINCT substr(acquired_at,1,7)) AS months,
                      MIN(acquired_at) AS first_at, MAX(acquired_at) AS last_at
               FROM observations WHERE data_provenance='REAL_OBSERVATION'"""
        ).fetchone()
        set_source_status(
            con,
            "CONNECTED",
            f"Seasonal baseline ingestion {now_utc()[:10]}: {written} new zone-month windows from "
            f"{len(scene_ids)} Sentinel-2 scenes. Database now holds {coverage['months']} month(s) of "
            f"observations ({str(coverage['first_at'])[:10]} → {str(coverage['last_at'])[:10]}).",
        )
    con.close()
    log(f"[done] {message}")
    if gaps:
        log("[gaps] " + " | ".join(gaps[:8]))
    if errors:
        log("[errors] " + " | ".join(errors[:8]))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="VAN-RAKSHA Sentinel-2 ingestion for Delhi")
    parser.add_argument("--check", action="store_true", help="Verify dependencies, database and STAC access")
    parser.add_argument("--run", action="store_true", help="Execute ingestion")
    parser.add_argument(
        "--baseline",
        action="store_true",
        help="Ingest one clearest scene per zone per calendar month to build a seasonal baseline",
    )
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--months", type=int, default=12, help="whole months for --baseline (default 12)")
    parser.add_argument("--date-from")
    parser.add_argument("--date-to")
    parser.add_argument("--cloud", dest="max_cloud", type=float, default=20.0)
    parser.add_argument("--max-scenes", type=int, default=2, help="candidate scenes tried per zone-month")
    parser.add_argument("--zones", type=int, default=6)
    parser.add_argument(
        "--state",
        help="restrict ingestion to one state/UT code (for example IN-KA). The zone window is still derived per zone.",
    )
    parser.add_argument("--window-px", type=int, default=256)
    parser.add_argument("--workers", type=int, default=4, help="concurrent zone-month reads (default 4)")
    args = parser.parse_args()

    if not args.check and not args.run and not args.baseline:
        parser.print_help()
        return 1
    if args.check:
        return run_check()
    if args.baseline:
        return run_baseline(args)
    return run_ingest(args)


if __name__ == "__main__":
    raise SystemExit(main())

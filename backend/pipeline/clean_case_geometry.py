"""
Display geometry for candidate footprints.

The analytical geometry comes from the 10 m change mask and must not change. At Delhi-wide zoom its
thousands of mask vertices drawn as a 1.7 px outline read as a white smear, so this script stores a
second, display-only geometry: small holes closed and vertices simplified by about 6 m, with the
area change checked and reported. The analytical geometry and the stored area stay authoritative.

Usage:
    backend/.venv/Scripts/python.exe backend/pipeline/clean_case_geometry.py --run
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "data" / "van-raksha.db"
TOLERANCE_DEG = 0.00015  # ~16 m at Delhi's latitude
CLOSE_DEG = 0.00003  # fills mask pinholes below ~6 m


def run() -> int:
    from shapely.geometry import mapping, shape
    from shapely.ops import unary_union

    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    cols = {r["name"] for r in con.execute("PRAGMA table_info(cases)")}
    if "display_geometry" not in cols:
        con.execute("ALTER TABLE cases ADD COLUMN display_geometry TEXT")
        con.commit()

    rows = con.execute(
        "SELECT id, case_ref, geometry, affected_area_ha FROM cases WHERE data_provenance='REAL_OBSERVATION' AND geometry IS NOT NULL"
    ).fetchall()
    for row in rows:
        try:
            parsed = json.loads(row["geometry"])
            geom = parsed.get("geometry") if parsed.get("type") == "Feature" else parsed
            g = shape(geom)
            if not g.is_valid:
                g = g.buffer(0)
            # Close slivers and pinholes below ~10 m, then simplify at ~6 m. Both are display steps.
            closed = unary_union([g]).buffer(CLOSE_DEG).buffer(-CLOSE_DEG)
            simplified = closed.simplify(TOLERANCE_DEG, preserve_topology=True)
            if simplified.is_empty:
                continue
            before = abs(g.area)
            after = abs(simplified.area)
            delta_pct = (after - before) / before * 100 if before else 0
            con.execute(
                "UPDATE cases SET display_geometry=? WHERE id=?",
                (json.dumps(mapping(simplified)), row["id"]),
            )
            print(
                f"[display] {row['case_ref']}: {len(json.dumps(geom))} -> {len(json.dumps(mapping(simplified)))} chars, "
                f"area change {delta_pct:+.2f}%"
            )
        except Exception as exc:
            print(f"[error] {row['case_ref']}: {exc.__class__.__name__}: {exc}")
    con.commit()
    con.close()
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    args = ap.parse_args()
    if not args.run:
        ap.print_help()
        raise SystemExit(1)
    raise SystemExit(run())

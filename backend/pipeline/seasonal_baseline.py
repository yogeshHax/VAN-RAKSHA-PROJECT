"""
VAN-RAKSHA · seasonal baseline from real Sentinel-2 observations

What this does
--------------
Builds a month-of-year climatology per monitoring zone and index (NDVI / NDMI / NBR) from the
REAL_OBSERVATION rows already in the database, and writes it to `seasonal_baselines`.

Why it matters
--------------
A decline measured between two arbitrary scenes cannot be told apart from the normal seasonal
drawdown (monsoon greening, post-monsoon senescence, dry-season moisture loss). Comparing an
observation with the same calendar month in the baseline is the minimum needed to say anything
seasonal at all. This script only describes what the imagery already contains.

What this does not do
---------------------
* It does not invent, interpolate or back-fill a month that has no acquisitions. A missing month
  is a gap and is reported as a gap.
* It does not call any change unauthorised, illegal or removed.
* It does not use DEMONSTRATION or FIELD measurement rows.

Usage
-----
    py backend/pipeline/seasonal_baseline.py
    py backend/pipeline/seasonal_baseline.py --zone zone-frst-04
    py backend/pipeline/seasonal_baseline.py --min-observations 2
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "data" / "van-raksha.db"
SCHEMA_PATH = ROOT / "db" / "schema.sql"
INDEXES = ("NDVI", "NDMI", "NBR")
MONTH_NAMES = (
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
)

now_utc = lambda: datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")  # noqa: E731

METHOD = (
    "month-of-year climatology of per-acquisition zone means from REAL_OBSERVATION "
    "Sentinel-2 L2A windows; each acquisition carries equal weight (not each pixel); "
    "months without a clear acquisition are absent, not interpolated"
)

try:  # pragma: no cover - platform dependent
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def log(msg: str) -> None:
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"), flush=True)


def percentile(values: list[float], q: float) -> float:
    """Linear-interpolated percentile; returns the single value when n == 1."""
    s = sorted(values)
    if len(s) == 1:
        return s[0]
    k = (len(s) - 1) * q
    lo = int(k)
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


def ensure_schema(con: sqlite3.Connection) -> None:
    """Create any missing table from schema.sql (all statements are IF NOT EXISTS)."""
    con.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))


def load_measurements(con: sqlite3.Connection, zone_filter: str | None):
    sql = """
        SELECT vm.zone_id, vm.index_name, vm.mean_value, o.acquired_at
        FROM vegetation_measurements vm
        JOIN observations o ON o.id = vm.observation_id
        WHERE o.data_provenance = 'REAL_OBSERVATION'
          AND vm.data_provenance = 'REAL_OBSERVATION'
          AND vm.mean_value IS NOT NULL
          AND vm.index_name IN ('NDVI','NDMI','NBR')
    """
    args: list[str] = []
    if zone_filter:
        sql += " AND vm.zone_id = ?"
        args.append(zone_filter)
    return con.execute(sql, args).fetchall()


def main() -> int:
    parser = argparse.ArgumentParser(description="Compute VAN-RAKSHA seasonal baselines")
    parser.add_argument("--zone", help="restrict computation to one zone id")
    parser.add_argument(
        "--min-observations",
        type=int,
        default=1,
        help="only report months supported by at least N acquisitions (rows are always written)",
    )
    args = parser.parse_args()

    if not DB_PATH.exists():
        raise SystemExit(f"Database not found: {DB_PATH}")

    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    ensure_schema(con)

    rows = load_measurements(con, args.zone)
    if not rows:
        log("[baseline] no REAL_OBSERVATION measurements found — nothing to compute.")
        log("           Run `npm run pipeline:baseline` first (or the regular pipeline).")
        con.close()
        return 1

    buckets: dict[tuple[str, str, int], list[tuple[float, str]]] = {}
    for r in rows:
        acquired = str(r["acquired_at"])
        try:
            month = int(acquired[5:7])
        except ValueError:
            continue
        if not 1 <= month <= 12:
            continue
        buckets.setdefault((r["zone_id"], r["index_name"], month), []).append(
            (float(r["mean_value"]), acquired)
        )

    now = now_utc()
    # Derived table: recomputed from the measurements on every run, so replacing it wholesale is
    # safe and makes re-runs idempotent. Primary observations are untouched.
    if args.zone:
        con.execute("DELETE FROM seasonal_baselines WHERE zone_id = ?", (args.zone,))
    else:
        con.execute("DELETE FROM seasonal_baselines")

    inserts = 0
    for (zone_id, index_name, month), samples in sorted(buckets.items()):
        values = [v for v, _ in samples]
        dates = sorted(d for _, d in samples)
        years = sorted({d[:4] for d in dates})
        con.execute(
            """INSERT INTO seasonal_baselines
               (id, zone_id, index_name, calendar_month, mean_value, median_value, p10, p90, std_dev,
                observation_count, years, first_observation_at, last_observation_at, method,
                data_provenance, computed_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(zone_id, index_name, calendar_month) DO UPDATE SET
                 mean_value=excluded.mean_value, median_value=excluded.median_value,
                 p10=excluded.p10, p90=excluded.p90, std_dev=excluded.std_dev,
                 observation_count=excluded.observation_count, years=excluded.years,
                 first_observation_at=excluded.first_observation_at,
                 last_observation_at=excluded.last_observation_at,
                 method=excluded.method, data_provenance=excluded.data_provenance,
                 computed_at=excluded.computed_at""",
            (
                f"sb-{zone_id}-{index_name.lower()}-{month:02d}",
                zone_id,
                index_name,
                month,
                round(sum(values) / len(values), 5),
                round(percentile(values, 0.5), 5),
                round(percentile(values, 0.1), 5),
                round(percentile(values, 0.9), 5),
                round((sum((v - sum(values) / len(values)) ** 2 for v in values) / len(values)) ** 0.5, 5),
                len(values),
                json.dumps(years),
                dates[0],
                dates[-1],
                METHOD,
                "REAL_OBSERVATION",
                now,
            ),
        )
        inserts += 1
    con.commit()

    zones = con.execute(
        """SELECT z.code, z.name, z.environment,
                  COUNT(DISTINCT s.calendar_month) AS months,
                  MAX(s.observation_count) AS max_n,
                  SUM(CASE WHEN s.index_name='NDVI' THEN s.observation_count ELSE 0 END) AS ndvi_n,
                  MIN(CASE WHEN s.index_name='NDVI' THEN s.mean_value END) AS ndvi_lo,
                  MAX(CASE WHEN s.index_name='NDVI' THEN s.mean_value END) AS ndvi_hi
           FROM seasonal_baselines s JOIN monitoring_zones z ON z.id = s.zone_id
           WHERE s.data_provenance='REAL_OBSERVATION'
           GROUP BY z.id ORDER BY z.environment, z.code"""
    ).fetchall()

    log(f"[baseline] {inserts} zone-index-month rows written to seasonal_baselines")
    log(f"{'zone':10s} {'months':>6s} {'obs':>5s} {'NDVI month means':>18s}")
    for z in zones:
        lo = f"{z['ndvi_lo']:.3f}" if z["ndvi_lo"] is not None else "—"
        hi = f"{z['ndvi_hi']:.3f}" if z["ndvi_hi"] is not None else "—"
        log(f"{z['code']:10s} {int(z['months']):3d}/12 {int(z['ndvi_n'] or 0):5d}   {lo} … {hi}")

    ndvi = con.execute(
        """SELECT z.code, s.calendar_month, s.mean_value, s.observation_count
           FROM seasonal_baselines s JOIN monitoring_zones z ON z.id = s.zone_id
           WHERE s.index_name='NDVI' ORDER BY z.code, s.calendar_month"""
    ).fetchall()
    if ndvi:
        log("[NDVI] per zone, month: mean (n)")
        for row in ndvi:
            log(
                f"   {row['code']:10s} {MONTH_NAMES[int(row['calendar_month']) - 1]} "
                f"{row['mean_value']:.3f} (n={row['observation_count']})"
            )

    thin = con.execute(
        "SELECT COUNT(*) FROM seasonal_baselines WHERE observation_count < ?",
        (max(1, args.min_observations),),
    ).fetchone()[0]
    if thin:
        log(
            f"[note] {thin} month rows rest on fewer than {max(1, args.min_observations)} acquisition(s) "
            "and should be treated as provisional. Months with no clear scene are gaps, not zeros."
        )
    con.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

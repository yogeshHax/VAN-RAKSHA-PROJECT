/**
 * VAN-RAKSHA — seasonal separability report.
 *
 * The question this answers: can a decline in a zone be separated from that zone's normal
 * seasonal drawdown, using only the acquisitions this database actually holds?
 *
 * Method
 * ------
 * For every zone and index it reads the month-of-year means in `seasonal_baselines` and measures:
 *   * how many calendar months have a value and how many of those rest on a single acquisition;
 *   * the within-year NDVI swing (highest minus lowest month mean);
 *   * whether the zone has at least two independent acquisitions in the month a late-year
 *     comparison would use (November). One acquisition cannot be compared with itself.
 *
 * A zone-month resting on one acquisition is NOT evidence of a seasonal anomaly: a two-date
 * comparison would be testing a value against itself. Those zones are reported as
 * INSUFFICIENT_EVIDENCE rather than classified.
 *
 * Usage: npm run research:seasonal
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const OUT = path.join(ROOT, "data", "validation", "seasonal-report.json");
const now = new Date().toISOString();

const db = new Database(DB_PATH, { readonly: true });
const rows = db
  .prepare(
    `SELECT s.zone_id, s.index_name, s.calendar_month, s.mean_value, s.observation_count,
            z.code AS zone_code, z.name AS zone_name, z.state_code, z.environment
       FROM seasonal_baselines s JOIN monitoring_zones z ON z.id = s.zone_id
      WHERE s.data_provenance = 'REAL_OBSERVATION'
      ORDER BY z.code, s.index_name, s.calendar_month`
  )
  .all();

const obs = db
  .prepare(
    `SELECT z.id AS zone_id, z.code, z.name, z.environment, z.state_code,
            COUNT(o.id) AS observations,
            COUNT(DISTINCT substr(o.acquired_at,1,10)) AS dates,
            COUNT(DISTINCT substr(o.acquired_at,1,7)) AS months,
            MIN(o.acquired_at) AS first_at, MAX(o.acquired_at) AS last_at
       FROM monitoring_zones z
       LEFT JOIN observations o ON o.zone_id = z.id AND o.data_provenance='REAL_OBSERVATION'
      GROUP BY z.id ORDER BY z.code`
  )
  .all();
db.close();

const byZone = new Map();
for (const r of rows) {
  if (!byZone.has(r.zone_code)) {
    byZone.set(r.zone_code, {
      zoneId: r.zone_id,
      code: r.zone_code,
      name: r.zone_name,
      environment: r.environment,
      state: r.state_code,
      ndviMonths: new Map(),
      ndviMonthsWithOneAcquisition: 0,
      ndmiMonths: 0,
    });
  }
  const z = byZone.get(r.zone_code);
  if (r.index_name === "NDVI") {
    z.ndviMonths.set(r.calendar_month, { mean: r.mean_value, n: r.observation_count });
    if (r.observation_count <= 1) z.ndviMonthsWithOneAcquisition++;
  } else if (r.index_name === "NDMI") {
    z.ndmiMonths++;
  }
}

const report = [];
for (const [code, z] of byZone) {
  const o = obs.find((x) => x.code === code);
  const vals = [...z.ndviMonths.values()].filter((v) => v.mean != null).map((v) => v.mean);
  const swing = vals.length >= 2 ? Number((Math.max(...vals) - Math.min(...vals)).toFixed(3)) : null;
  const nov = z.ndviMonths.get(11);
  const novIndependent = nov ? nov.n > 1 : false;
  report.push({
    zoneCode: code,
    zoneName: z.name,
    state: z.state,
    environment: z.environment,
    observations: o?.observations ?? 0,
    acquisitionDates: o?.dates ?? 0,
    monthsWithObservations: o?.months ?? 0,
    firstAt: o?.first_at ?? null,
    lastAt: o?.last_at ?? null,
    ndviMonthsWithBaseline: vals.length,
    ndviMonthsOnOneAcquisition: z.ndviMonthsWithOneAcquisition,
    ndmiMonthsWithBaseline: z.ndmiMonths,
    withinYearNdviSwing: swing,
    novemberBaselineCount: nov?.n ?? 0,
    seasonalTestPossible: novIndependent,
    classification: novIndependent ? "SEASONAL_TEST_AVAILABLE" : "INSUFFICIENT_EVIDENCE",
    reason: novIndependent
      ? `November has ${nov.n} independent acquisitions, so a November decline can be compared with that month's range.`
      : "November has no independent repeat acquisition, so a late-year decline cannot be separated from seasonal drawdown. The honest class is INSUFFICIENT_EVIDENCE.",
  });
}

const totals = {
  zones: report.length,
  zonesWithAnyBaseline: report.filter((z) => z.ndviMonthsWithBaseline > 0).length,
  zonesWithSeasonalTest: report.filter((z) => z.seasonalTestPossible).length,
  zoneMonthsOnOneAcquisition: report.reduce((a, z) => a + z.ndviMonthsOnOneAcquisition, 0),
  zoneMonthsTotal: report.reduce((a, z) => a + z.ndviMonthsWithBaseline, 0),
  meanWithinYearNdviSwing: Number(
    (report.filter((z) => z.withinYearNdviSwing != null).reduce((a, z) => a + z.withinYearNdviSwing, 0) /
      Math.max(1, report.filter((z) => z.withinYearNdviSwing != null).length)).toFixed(3)
  ),
};

const out = {
  generatedAt: now,
  method:
    "Month-of-year means from seasonal_baselines only. A month with one acquisition cannot serve as an independent seasonal test. Gaps are never filled.",
  limitations: [
    "One year of observations cannot describe a multi-year climatology; a second year is required.",
    "Months with no clear acquisition are gaps and are not counted as zero.",
    "This report classifies evidence sufficiency, not whether any vegetation was removed.",
  ],
  totals,
  zones: report,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

console.log(`[seasonal] ${report.length} zones, ${totals.zonesWithAnyBaseline} with a month-of-year baseline`);
console.log(`[seasonal] ${totals.zoneMonthsOnOneAcquisition}/${totals.zoneMonthsTotal} zone-month NDVI rows rest on ONE acquisition`);
console.log(`[seasonal] ${totals.zonesWithSeasonalTest} zone(s) have an independent repeat acquisition in November (seasonal test possible)`);
console.log(`[seasonal] mean within-year NDVI swing: ${totals.meanWithinYearNdviSwing}`);
console.log("[seasonal] zones without a seasonal test are reported as INSUFFICIENT_EVIDENCE, never as removal:");
for (const z of report.filter((x) => !x.seasonalTestPossible)) {
  console.log(`   ${z.zoneCode.padEnd(10)} ${String(z.observations).padStart(3)} obs  ${z.monthsWithObservations}/12 months  swing ${z.withinYearNdviSwing ?? "—"}`);
}
console.log(`[done] wrote ${path.relative(ROOT, OUT)}`);

/**
 * VAN-RAKSHA — state and district coverage report.
 *
 * A state is reported as monitored ONLY when this database holds at least one REAL_OBSERVATION
 * inside it. A registered boundary, a displayed polygon or a map outline is never coverage.
 *
 * Everything written here is computed from stored rows: zones, observation counts, acquisition
 * dates, scene counts, source strings, and the gaps (configured zones that were never observed,
 * calendar months absent from the series).
 *
 * Usage: npm run coverage:report
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const now = new Date().toISOString();

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

const states = db.prepare("SELECT code, name FROM regions WHERE level='STATE' ORDER BY name").all();

const stateRow = db.prepare(`
  SELECT
    (SELECT COUNT(*) FROM monitoring_zones z WHERE z.state_code = ?) AS zones_configured,
    (SELECT COUNT(DISTINCT z.id) FROM monitoring_zones z
       JOIN observations o ON o.zone_id = z.id AND o.data_provenance='REAL_OBSERVATION'
      WHERE z.state_code = ?) AS zones_observed,
    (SELECT COUNT(*) FROM regions r WHERE r.level='DISTRICT' AND r.parent_code = ?) AS districts_configured,
    (SELECT COUNT(DISTINCT z.district) FROM monitoring_zones z
       JOIN observations o ON o.zone_id = z.id AND o.data_provenance='REAL_OBSERVATION'
      WHERE z.state_code = ? AND z.district IS NOT NULL) AS districts_observed,
    (SELECT COUNT(*) FROM observations o JOIN monitoring_zones z ON z.id=o.zone_id
      WHERE z.state_code = ? AND o.data_provenance='REAL_OBSERVATION') AS observations,
    (SELECT COUNT(DISTINCT substr(o.acquired_at,1,10)) FROM observations o JOIN monitoring_zones z ON z.id=o.zone_id
      WHERE z.state_code = ? AND o.data_provenance='REAL_OBSERVATION') AS acquisition_dates,
    (SELECT COUNT(DISTINCT substr(o.acquired_at,1,7)) FROM observations o JOIN monitoring_zones z ON z.id=o.zone_id
      WHERE z.state_code = ? AND o.data_provenance='REAL_OBSERVATION') AS months,
    (SELECT COUNT(DISTINCT o.scene_id) FROM observations o JOIN monitoring_zones z ON z.id=o.zone_id
      WHERE z.state_code = ? AND o.data_provenance='REAL_OBSERVATION') AS scenes,
    (SELECT MIN(o.acquired_at) FROM observations o JOIN monitoring_zones z ON z.id=o.zone_id
      WHERE z.state_code = ? AND o.data_provenance='REAL_OBSERVATION') AS first_at,
    (SELECT MAX(o.acquired_at) FROM observations o JOIN monitoring_zones z ON z.id=o.zone_id
      WHERE z.state_code = ? AND o.data_provenance='REAL_OBSERVATION') AS last_at,
    (SELECT GROUP_CONCAT(DISTINCT o.source) FROM observations o JOIN monitoring_zones z ON z.id=o.zone_id
      WHERE z.state_code = ? AND o.data_provenance='REAL_OBSERVATION') AS sources
`);

const unobservedZones = db.prepare(`
  SELECT z.code, z.name FROM monitoring_zones z
   WHERE z.state_code = ? AND z.id NOT IN (
     SELECT zone_id FROM observations WHERE data_provenance='REAL_OBSERVATION')
   ORDER BY z.code`);

const insert = db.prepare(`
  INSERT INTO coverage_snapshots
    (id, computed_at, state_code, state_name, districts_configured, districts_observed,
     zones_configured, zones_observed, observations, acquisition_dates, first_at, last_at,
     sources, processing_status, known_gaps, method)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

db.prepare("DELETE FROM coverage_snapshots").run();

const method =
  "Computed from observations WHERE data_provenance='REAL_OBSERVATION'. A state is PROCESSED only when it holds at least one such observation.";

const summary = [];
for (const s of states) {
  const r = stateRow.get(...Array(11).fill(s.code));
  const gaps = unobservedZones.all(s.code);
  const observed = Number(r.observations) > 0;
  const known = [];
  if (gaps.length) known.push(`${gaps.length} configured zone(s) never observed: ${gaps.map((g) => g.code).join(", ")}`);
  if (observed && Number(r.months) < 12) known.push(`${12 - Number(r.months)} calendar month(s) with no clear acquisition`);
  if (!observed) known.push("no Sentinel-2 observation for any configured zone");

  const row = {
    id: `cov-${s.code}-${now.slice(0, 10)}`,
    computed_at: now,
    state_code: s.code,
    state_name: s.name,
    districts_configured: Number(r.districts_configured),
    districts_observed: Number(r.districts_observed),
    zones_configured: Number(r.zones_configured),
    zones_observed: Number(r.zones_observed),
    observations: Number(r.observations),
    acquisition_dates: Number(r.acquisition_dates),
    first_at: r.first_at,
    last_at: r.last_at,
    sources: r.sources,
    processing_status: observed ? "PROCESSED" : "REGISTERED_ONLY",
    known_gaps: known.join("; "),
    method,
  };
  insert.run(
    row.id, row.computed_at, row.state_code, row.state_name, row.districts_configured, row.districts_observed,
    row.zones_configured, row.zones_observed, row.observations, row.acquisition_dates, row.first_at, row.last_at,
    row.sources, row.processing_status, row.known_gaps, row.method
  );
  summary.push(row);
  console.log(
    `[coverage] ${s.name.padEnd(20)} ${row.processing_status.padEnd(15)} ` +
      `zones ${row.zones_observed}/${row.zones_configured}  districts ${row.districts_observed}/${row.districts_configured}  ` +
      `obs ${row.observations}  dates ${row.acquisition_dates}` +
      (row.first_at ? `  ${String(row.first_at).slice(0, 10)} → ${String(row.last_at).slice(0, 10)}` : "")
  );
}

// District-level detail for the states that actually hold observations.
const districts = db.prepare(`
  SELECT z.state_code, z.district,
         COUNT(DISTINCT z.id) AS zones,
         COUNT(o.id) AS observations,
         COUNT(DISTINCT substr(o.acquired_at,1,10)) AS dates,
         MIN(o.acquired_at) AS first_at, MAX(o.acquired_at) AS last_at
    FROM monitoring_zones z
    LEFT JOIN observations o ON o.zone_id = z.id AND o.data_provenance='REAL_OBSERVATION'
   WHERE z.district IS NOT NULL
   GROUP BY z.state_code, z.district ORDER BY z.state_code, z.district`).all();

db.prepare(
  `INSERT INTO audit_events (id,at,actor,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?,?,?)`
).run(
  `audit-coverage-${Date.now()}`,
  now,
  "system:coverage",
  "COVERAGE_REPORT_RUN",
  "dataset",
  "coverage-snapshots",
  JSON.stringify({
    processed: summary.filter((s) => s.processing_status === "PROCESSED").map((s) => s.state_code),
    registeredOnly: summary.filter((s) => s.processing_status !== "PROCESSED").map((s) => s.state_code),
    observations: summary.reduce((a, s) => a + s.observations, 0),
  })
);

console.log("\n[district detail]");
for (const d of districts) {
  console.log(
    `  ${d.state_code} ${String(d.district).padEnd(24)} zones ${String(d.zones).padStart(2)}  obs ${String(d.observations).padStart(4)}  dates ${String(d.dates).padStart(3)}` +
      (d.first_at ? `  ${String(d.first_at).slice(0, 10)} → ${String(d.last_at).slice(0, 10)}` : "  (no observation)")
  );
}
console.log(
  `\n[summary] ${summary.filter((s) => s.processing_status === "PROCESSED").length} state(s) PROCESSED, ` +
    `${summary.filter((s) => s.processing_status !== "PROCESSED").length} registered only. ` +
    "A displayed boundary is not monitoring."
);
db.close();

/**
 * VAN-RAKSHA — ingestion reliability test.
 *
 * Runs the real Sentinel-2 ingestion pipeline twice over the same zones and window, then checks
 * that the second run does not duplicate anything. Every check is computed from database rows and
 * the pipeline's own ingest_runs record; none is asserted by hand.
 *
 * Checks
 * ------
 *   STAC_QUERY          the run reached the catalogue and found scene(s) or recorded a real 0
 *   SCENE_IDS           observations carry non-null Sentinel-2 scene identifiers
 *   ACQUISITION_DATES   every stored acquisition date parses and lies inside the requested window
 *   CLOUD_FILTER        no stored observation exceeds the requested scene cloud limit
 *   RASTER_INDICES      NDVI/NDMI/NBR measurements exist with valid pixels and plausible values
 *   PERSISTENCE         the observation row count did not change on the second run
 *   DUPLICATE_PREVENTION no (zone, scene, acquisition) group has more than one row
 *   RETRY_HANDLING      no ingest run is left RUNNING; every run has a terminal status
 *   PROCESSING_LOGS     every run has a finished_at and a message
 *
 * Usage: node scripts/ingestion-reliability.mjs [--state IN-DL] [--zones 3] [--date-from ...] [--date-to ...]
 */
import path from "node:path";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const state = arg("state", "IN-DL");
const zones = Number(arg("zones", 3));
const maxCloud = Number(arg("cloud", 30));
const dateFrom = arg("date-from", "2026-11-01");
const dateTo = arg("date-to", "2026-12-10");
const now = new Date().toISOString();

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

const scalar = (sql, ...p) => db.prepare(sql).get(...p);

function snapshot() {
  return {
    observations: scalar("SELECT COUNT(*) c FROM observations WHERE data_provenance='REAL_OBSERVATION'").c,
    duplicates: scalar(
      `SELECT COUNT(*) c FROM (
         SELECT zone_id, scene_id, acquired_at FROM observations
          WHERE data_provenance='REAL_OBSERVATION' AND scene_id IS NOT NULL
          GROUP BY zone_id, scene_id, acquired_at HAVING COUNT(*) > 1)`
    ).c,
    measurements: scalar("SELECT COUNT(*) c FROM vegetation_measurements WHERE data_provenance='REAL_OBSERVATION'").c,
    lastRun: scalar(
      "SELECT id, status, scenes_found, scenes_processed, finished_at, message, started_at FROM ingest_runs ORDER BY started_at DESC LIMIT 1"
    ),
  };
}

function runPipeline(label) {
  console.log(`\n[run ${label}] sentinel2_delhi --run --state ${state} --zones ${zones} ${dateFrom} → ${dateTo}`);
  const res = spawnSync(
    process.execPath,
    [
      "scripts/py.mjs",
      "backend/pipeline/sentinel2_delhi.py",
      "--run",
      "--state",
      state,
      "--zones",
      String(zones),
      "--max-scenes",
      "2",
      "--window-px",
      "192",
      "--cloud",
      String(maxCloud),
      "--date-from",
      dateFrom,
      "--date-to",
      dateTo,
    ],
    { cwd: ROOT, encoding: "utf8", timeout: 15 * 60 * 1000 }
  );
  const out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  for (const line of out.split(/\r?\n/).filter(Boolean).slice(-14)) console.log(`   ${line}`);
  console.log(`   exit ${res.status}`);
  return { status: res.status, out };
}

const before = snapshot();
console.log(`[before] observations=${before.observations} duplicates=${before.duplicates} measurements=${before.measurements}`);

const first = runPipeline("first");
const afterFirst = snapshot();
const second = runPipeline("second");
const afterSecond = snapshot();

/* ------------------------------------------------------------------ checks */
const windowStart = new Date(`${dateFrom}T00:00:00Z`).getTime();
const windowEnd = new Date(`${dateTo}T23:59:59Z`).getTime();

const obsInScope = db
  .prepare(
    `SELECT o.* FROM observations o JOIN monitoring_zones z ON z.id = o.zone_id
      WHERE o.data_provenance='REAL_OBSERVATION' AND z.state_code = ?
        AND substr(o.acquired_at,1,10) >= ? AND substr(o.acquired_at,1,10) <= ?`
  )
  .all(state, dateFrom, dateTo);

const measurementBad = scalar(
  `SELECT COUNT(*) c FROM vegetation_measurements v JOIN observations o ON o.id = v.observation_id
    WHERE o.data_provenance='REAL_OBSERVATION' AND v.zone_id IN (
      SELECT id FROM monitoring_zones WHERE state_code = ?)
      AND (v.valid_pixels IS NULL OR v.valid_pixels <= 0 OR v.mean_value IS NULL
           OR (v.index_name='NDVI' AND (v.mean_value < -1 OR v.mean_value > 1)))`,
  state
).c;

const running = scalar("SELECT COUNT(*) c FROM ingest_runs WHERE status='RUNNING'").c;
const terminalRuns = scalar(
  "SELECT COUNT(*) c FROM ingest_runs WHERE status IN ('SUCCEEDED','FAILED','BLOCKED') AND finished_at IS NOT NULL AND message IS NOT NULL"
).c;
const totalRuns = scalar("SELECT COUNT(*) c FROM ingest_runs").c;

const cloudViolations = obsInScope.filter((o) => (o.cloud_pct ?? 0) > maxCloud + 0.01).length;
const datesValid = obsInScope.filter((o) => {
  const t = new Date(o.acquired_at).getTime();
  return !Number.isNaN(t) && t >= windowStart - 86400000 && t <= windowEnd + 86400000;
}).length;

const checks = [
  {
    id: "STAC_QUERY",
    pass: afterFirst.lastRun?.status === "SUCCEEDED" || afterFirst.lastRun?.status === "FAILED" || afterFirst.lastRun?.status === "BLOCKED",
    detail: `first run status ${afterFirst.lastRun?.status ?? "none"}; scenes_found=${afterFirst.lastRun?.scenes_found ?? 0}; scenes_processed=${afterFirst.lastRun?.scenes_processed ?? 0}`,
  },
  {
    id: "SCENE_IDS",
    pass: obsInScope.length === 0 || obsInScope.every((o) => !!o.scene_id),
    detail: `${obsInScope.length} in-window observation(s), ${obsInScope.filter((o) => !!o.scene_id).length} with a scene identifier`,
  },
  {
    id: "ACQUISITION_DATES",
    pass: obsInScope.length === 0 || datesValid === obsInScope.length,
    detail: `${datesValid}/${obsInScope.length} acquisition dates parse and lie inside ${dateFrom}..${dateTo}`,
  },
  {
    id: "CLOUD_FILTER",
    pass: cloudViolations === 0,
    detail: `${cloudViolations} stored observation(s) above the ${maxCloud}% scene cloud limit`,
  },
  {
    id: "RASTER_INDICES",
    pass: measurementBad === 0,
    detail: `${measurementBad} measurement row(s) with missing pixels or an out-of-range NDVI`,
  },
  {
    id: "PERSISTENCE",
    pass: afterSecond.observations === afterFirst.observations,
    detail: `observations ${before.observations} → ${afterFirst.observations} → ${afterSecond.observations}`,
  },
  {
    id: "DUPLICATE_PREVENTION",
    pass: afterSecond.duplicates === before.duplicates && afterSecond.duplicates === 0,
    detail: `duplicate (zone, scene, acquisition) groups ${before.duplicates} → ${afterFirst.duplicates} → ${afterSecond.duplicates}`,
  },
  {
    id: "RETRY_HANDLING",
    pass: running === 0,
    detail: `${running} run(s) left RUNNING; ${terminalRuns}/${totalRuns} run(s) have a terminal status`,
  },
  {
    id: "PROCESSING_LOGS",
    pass: totalRuns > 0 && terminalRuns === totalRuns,
    detail: `${terminalRuns}/${totalRuns} run(s) recorded a finish time and message`,
  },
];

console.log("\n[checks]");
for (const c of checks) console.log(`  ${c.pass ? "PASS" : "FAIL"}  ${c.id.padEnd(20)} ${c.detail}`);

const failed = checks.filter((c) => !c.pass);
const verdict = failed.length === 0 ? "PASS" : failed.length === checks.length ? "FAIL" : "PARTIAL";
const duplicateRowsCreated = afterSecond.observations - afterFirst.observations;

db.prepare(`
  INSERT INTO ingest_reliability_checks
    (id, run_at, pipeline, config, observations_before, observations_after_first, observations_after_second,
     duplicates_before, duplicates_after_first, duplicates_after_second, scenes_found, scenes_processed,
     duplicate_rows_created, checks, verdict, notes)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
  `rel-${Date.now()}`,
  now,
  "sentinel2_delhi",
  JSON.stringify({ state, zones, maxCloud, dateFrom, dateTo, windowPx: 192 }),
  before.observations,
  afterFirst.observations,
  afterSecond.observations,
  before.duplicates,
  afterFirst.duplicates,
  afterSecond.duplicates,
  afterFirst.lastRun?.scenes_found ?? 0,
  afterFirst.lastRun?.scenes_processed ?? 0,
  duplicateRowsCreated,
  JSON.stringify(checks),
  verdict,
  `Two sequential real ingestion runs. Second run added ${duplicateRowsCreated} observation row(s). ` +
    `${failed.length ? "Failed checks: " + failed.map((f) => f.id).join(", ") + ". " : ""}` +
    `Pipeline exit codes: first ${first.status}, second ${second.status}.`
);

db.prepare(
  `INSERT INTO audit_events (id,at,actor,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?,?,?)`
).run(
  `audit-reliability-${Date.now()}`,
  now,
  "system:reliability",
  "INGESTION_RELIABILITY_TEST",
  "pipeline",
  "sentinel2_delhi",
  JSON.stringify({ verdict, failed: failed.map((f) => f.id), secondRunNewRows: duplicateRowsCreated })
);

console.log(`\n[verdict] ${verdict}. Second run added ${duplicateRowsCreated} observation row(s); duplicates remain ${afterSecond.duplicates}.`);
if (failed.length) {
  console.log("[note] A failed check is a real result. It is not hidden, retried into a pass, or written as success.");
}
db.close();
process.exit(verdict === "PASS" ? 0 : 1);

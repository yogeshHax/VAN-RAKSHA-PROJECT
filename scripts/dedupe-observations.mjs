/**
 * Remove duplicate real observations (same zone + scene + acquisition).
 *
 * Earlier ingestion runs could write the same zone/scene twice, inflating observation and
 * measurement counts. The pipeline now refuses duplicates; this one-off cleanup keeps the
 * earliest row in each group and deletes the later copies together with their measurements.
 *
 * Idempotent and provenance-safe: only rows with data_provenance='REAL_OBSERVATION' are grouped;
 * the retained row is genuine source-derived data, never modified.
 *
 * Usage: node scripts/dedupe-observations.mjs [--dry-run]
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const DB_PATH = path.join(process.cwd(), "data", "van-raksha.db");
const DRY_RUN = process.argv.includes("--dry-run");
if (!fs.existsSync(DB_PATH)) {
  console.error("Database not found.");
  process.exit(1);
}

const db = new Database(DB_PATH);
const groups = db
  .prepare(
    `SELECT zone_id, scene_id, acquired_at, COUNT(*) AS n
     FROM observations
     WHERE data_provenance = 'REAL_OBSERVATION'
     GROUP BY zone_id, scene_id, acquired_at
     HAVING n > 1`
  )
  .all();

let removed = 0;
const plan = [];
for (const g of groups) {
  const rows = db
    .prepare(
      `SELECT id FROM observations
       WHERE zone_id=? AND scene_id=? AND acquired_at=? AND data_provenance='REAL_OBSERVATION'
       ORDER BY created_at, rowid`
    )
    .all(g.zone_id, g.scene_id, g.acquired_at);
  const keep = rows[0].id;
  const drop = rows.slice(1).map((r) => r.id);
  plan.push({ keep, drop, group: g });
  removed += drop.length;
}

console.log(`Duplicate real observations: ${removed} across ${groups.length} zone/scene groups.`);
if (DRY_RUN) {
  for (const p of plan) console.log(`  keep ${p.keep}; drop ${p.drop.join(", ")}`);
  db.close();
  process.exit(0);
}

const dedupe = db.transaction(() => {
  for (const p of plan) {
    for (const id of p.drop) {
      db.prepare("DELETE FROM vegetation_measurements WHERE observation_id = ?").run(id);
      db.prepare("DELETE FROM observations WHERE id = ?").run(id);
    }
  }
  if (removed) {
    db.prepare(
      "INSERT INTO audit_events (id, at, actor, action, entity_type, entity_id, detail) VALUES (?,?,?,?,?,?,?)"
    ).run(
      `audit-${crypto.randomUUID()}`,
      new Date().toISOString(),
      "system:migration",
      "DUPLICATE_OBSERVATIONS_REMOVED",
      "system",
      "observations",
      JSON.stringify({ removed, groups: groups.length })
    );
  }
});
dedupe();
db.close();
console.log(`Removed ${removed} duplicate observations and their measurements; retained one row per zone/scene/date.`);

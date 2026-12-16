/**
 * Targeted migration: move "no significant change" detector results out of the case register.
 *
 * Earlier pipeline runs wrote every zone comparison into `cases`, so comparisons that found
 * nothing appeared as incidents. That conflates "we looked and found no disturbance" with
 * "a disturbance exists". This migration copies those rows into `zone_change_assessments`
 * (an audit record), then removes the mislabelled case rows and their dependants.
 *
 * Real observations, vegetation measurements, demonstration fixtures and genuine disturbance
 * cases are untouched. Idempotent: a second run finds nothing to move.
 *
 * Usage:
 *   node scripts/migrate-nochange-cases.mjs --dry-run
 *   node scripts/migrate-nochange-cases.mjs
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const SCHEMA = path.join(ROOT, "db", "schema.sql");
const DRY_RUN = process.argv.includes("--dry-run");

if (!fs.existsSync(DB_PATH)) {
  console.error("Database not found. Run `npm run db:reset` first.");
  process.exit(1);
}

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.exec(fs.readFileSync(SCHEMA, "utf8"));

const rows = db
  .prepare(
    `SELECT * FROM cases
     WHERE observation_class = 'NO_SIGNIFICANT_CHANGE'
       AND data_provenance IN ('REAL_OBSERVATION','FIELD_VERIFIED')`
  )
  .all();

console.log(`Found ${rows.length} no-change detector rows stored as cases.`);
if (DRY_RUN) {
  for (const r of rows) console.log(`  would move ${r.case_ref} (${r.detection_date}, zone ${r.zone_id})`);
  db.close();
  process.exit(0);
}

const insertAssessment = db.prepare(
  `INSERT INTO zone_change_assessments
   (id, zone_id, first_observation_at, last_observation_at, first_scene_id, last_scene_id,
    mean_delta_ndvi, decline_area_ha, decline_fraction, classification, outcome, method,
    model_version, data_provenance, created_at, notes)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
);
const existing = db.prepare(
  `SELECT 1 FROM zone_change_assessments
   WHERE zone_id = ? AND last_observation_at = ? AND created_at = ?`
);

db.pragma("foreign_keys = OFF");
const move = db.transaction(() => {
  let moved = 0;
  for (const r of rows) {
    if (!existing.get(r.zone_id, r.last_observation_date, r.created_at)) {
      insertAssessment.run(
        `zca-migrated-${r.id}`,
        r.zone_id,
        null,
        r.last_observation_date,
        null,
        null,
        r.delta_ndvi,
        r.affected_area_ha,
        null,
        "NO_SIGNIFICANT_CHANGE",
        "BELOW_THRESHOLD",
        "imported from a legacy detector case record; pixel-level NDVI comparison",
        r.model_version,
        "REAL_OBSERVATION",
        r.created_at,
        "Migrated from the case register: this was a zone comparison that found no significant change, not an incident."
      );
    }
    for (const table of [
      "labels",
      "detection_results",
      "evidence_records",
      "case_authorisation_checks",
      "cause_assessments",
      "human_reviews",
      "case_updates",
      "referrals",
      "field_reports",
    ]) {
      db.prepare(`DELETE FROM ${table} WHERE case_id = ?`).run(r.id);
    }
    db.prepare("DELETE FROM cases WHERE id = ?").run(r.id);
    moved += 1;
  }
  db.prepare(
    "INSERT INTO audit_events (id, at, actor, action, entity_type, entity_id, detail) VALUES (?,?,?,?,?,?,?)"
  ).run(
    `audit-${crypto.randomUUID()}`,
    new Date().toISOString(),
    "system:migration",
    "NO_CHANGE_CASES_MOVED",
    "system",
    "zone_change_assessments",
    JSON.stringify({ moved, note: "No-change comparisons moved out of the incident register." })
  );
  return moved;
});
const moved = move();
db.pragma("foreign_keys = ON");
db.close();
console.log(`Moved ${moved} no-change rows into zone_change_assessments; case register now holds only disturbance candidates.`);

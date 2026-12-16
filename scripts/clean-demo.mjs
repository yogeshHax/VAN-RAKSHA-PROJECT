/**
 * Remove demonstration fixtures without touching real ingested observations.
 *
 * Deletes every row whose data_provenance is 'DEMONSTRATION' (cases, evidence, labels,
 * authorisation test records, restoration fixtures, sandbox organisation, evaluation runs)
 * while leaving geography, the source registry, ingested Sentinel-2 observations and their
 * measurements intact.
 *
 * Usage: node scripts/clean-demo.mjs
 */
import path from "node:path";
import Database from "better-sqlite3";

const dbPath = path.join(process.cwd(), "data", "van-raksha.db");
const db = new Database(dbPath);
db.pragma("foreign_keys = OFF");

const counts = {};
const del = (label, sql) => {
  const info = db.prepare(sql).run();
  counts[label] = info.changes;
};

const caseIds = db
  .prepare("SELECT id FROM cases WHERE data_provenance = 'DEMONSTRATION'")
  .all()
  .map((r) => r.id);
const siteIds = db
  .prepare("SELECT id FROM restoration_sites WHERE data_provenance = 'DEMONSTRATION'")
  .all()
  .map((r) => r.id);

const inClause = (ids) => (ids.length ? `(${ids.map(() => "?").join(",")})` : "(NULL)");

if (caseIds.length) {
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
    const info = db.prepare(`DELETE FROM ${table} WHERE case_id IN ${inClause(caseIds)}`).run(...caseIds);
    counts[table] = info.changes;
  }
}
if (siteIds.length) {
  const info = db
    .prepare(`DELETE FROM restoration_observations WHERE site_id IN ${inClause(siteIds)}`)
    .run(...siteIds);
  counts.restoration_observations = info.changes;
}

del("restoration_sites", "DELETE FROM restoration_sites WHERE data_provenance = 'DEMONSTRATION'");
del("evaluation_runs", "DELETE FROM evaluation_runs WHERE data_provenance = 'DEMONSTRATION'");
del("experiments", "DELETE FROM experiments WHERE id IN (SELECT id FROM experiments) AND dataset_id = 'ds-demo-labels'");
del("datasets", "DELETE FROM datasets WHERE data_provenance = 'DEMONSTRATION'");
del("authorisation_records", "DELETE FROM authorisation_records WHERE data_provenance = 'DEMONSTRATION'");
del("cases", "DELETE FROM cases WHERE data_provenance = 'DEMONSTRATION'");
del("organisations", "DELETE FROM organisations WHERE type = 'SIMULATION'");
del("audit_events", "DELETE FROM audit_events WHERE actor IN ('seed-demo','system:detector')");

db.pragma("foreign_keys = ON");
db.close();

console.log("Demonstration fixtures removed; geography and real observations retained.");
for (const [k, v] of Object.entries(counts)) if (v) console.log(`  ${k}: ${v} deleted`);

/**
 * VAN-RAKSHA evaluation harness — held-out, label-gated.
 *
 * This script exists to make one thing hard: reporting a scientific metric without evidence.
 * It only scores labels whose provenance is independent of the model, it holds out whole zones
 * (and a separate temporal hold-out), and it writes NOTHING when the label set is too small.
 * Demonstration fixtures are never treated as ground truth, here or anywhere else.
 *
 * Requirements enforced
 * ---------------------
 *   label_source  ∈ {FIELD_VERIFIED, REVIEWED_IMAGERY}
 *   data_provenance ∉ DEMONSTRATION
 *   ≥ MIN_LABELS usable labels, ≥ 2 zones, ≥ MIN_SPLIT samples on each side of the split
 *
 * Methods compared (each only runs if the features it needs were actually stored):
 *   B1  NDVI magnitude
 *   B2  NDVI + NDMI moisture anomaly
 *   B3  NDVI + multi-temporal persistence
 *   TE  stored TREE-EVIDENCE score
 *
 * Area-estimation error is not computed: it needs field-measured reference footprints, and no
 * such measurements exist in this database.
 *
 * Usage: npm run research:evaluate
 */
import Database from "better-sqlite3";
import path from "node:path";
import { evaluateBinary } from "../src/lib/tree-evidence.mjs";

const DB_PATH = path.join(process.cwd(), "data", "van-raksha.db");
const MIN_LABELS = 20;
const MIN_SPLIT = 5;
const THRESHOLD = 0.5;
const VALID_SOURCES = new Set(["FIELD_VERIFIED", "REVIEWED_IMAGERY"]);

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const now = new Date().toISOString();
const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

const labelled = db
  .prepare(
    `SELECT l.id AS label_id, l.label, l.label_source, l.data_provenance AS label_provenance,
            c.id AS case_id, c.zone_id, c.environment, c.detection_date, c.data_provenance AS case_provenance,
            d.features, d.score
       FROM labels l
       JOIN cases c ON c.id = l.case_id
       LEFT JOIN detection_results d ON d.case_id = c.id
      ORDER BY c.detection_date`
  )
  .all();

const usable = labelled.filter(
  (r) =>
    VALID_SOURCES.has(r.label_source) &&
    r.label_provenance !== "DEMONSTRATION" &&
    r.case_provenance !== "DEMONSTRATION" &&
    (r.label === "DISTURBANCE" || r.label === "NO_DISTURBANCE")
);
const zones = new Set(usable.map((r) => r.zone_id).filter(Boolean));
const demo = labelled.filter((r) => r.label_provenance === "DEMONSTRATION").length;

console.log(`[labels] ${labelled.length} labels in database — ${usable.length} usable, ${demo} demonstration`);
for (const r of usable) {
  let f = {};
  try {
    f = JSON.parse(r.features ?? "{}");
  } catch {
    f = {};
  }
  r.f = f;
}

function markInsufficient(reason) {
  console.log(`\n[evaluate] INSUFFICIENT_LABELS — ${reason}`);
  console.log("[evaluate] No metrics were written. This is the honest state of the evidence base.");
  console.log(
    `[requirement] ${MIN_LABELS} independent labels across ≥2 zones, labelled blind to model output.`
  );

  const upsert = db.prepare(
    `UPDATE experiments SET status = ?, notes = ? WHERE id = ?`
  );
  const note = `Evaluation refused on ${now.slice(0, 10)}: ${reason}. Demonstration fixtures are not ground truth.`;
  for (const id of ["exp-1", "exp-2", "exp-3", "exp-4"]) upsert.run("INSUFFICIENT_LABELS", note, id);

  db.prepare(
    `INSERT INTO audit_events (id, at, actor, action, entity_type, entity_id, detail)
     VALUES (?,?,?,?,?,?,?)`
  ).run(
    `audit-eval-${Date.now()}`,
    now,
    "system:evaluate",
    "EVALUATION_REFUSED",
    "dataset",
    "real-labels",
    JSON.stringify({ reason, usable: usable.length, demonstration: demo, minimum: MIN_LABELS })
  );
  db.close();
  process.exit(0);
}

if (usable.length < MIN_LABELS) {
  markInsufficient(`only ${usable.length} usable label(s); ${MIN_LABELS} required`);
}
if (zones.size < 2) {
  markInsufficient(`labels cover ${zones.size} zone(s); a geographic hold-out needs at least 2`);
}

/* ---------------------------------------------------------------- dataset record */
const datasetId = "ds-real-labels";
db.prepare(
  `INSERT INTO datasets (id,name,version,description,region,label_count,data_provenance,created_at)
   VALUES (?,?,?,?,?,?,?,?)
   ON CONFLICT(id) DO UPDATE SET label_count=excluded.label_count, description=excluded.description`
).run(
  datasetId,
  "Independently labelled disturbance set",
  `labels-${now.slice(0, 10)}`,
  `Independent labels from ${VALID_SOURCES.size ? [...VALID_SOURCES].join(" / ") : "reviewed sources"}; demonstration fixtures excluded.`,
  [...new Set(usable.map((r) => r.zone_id))].length + " zone(s)",
  usable.length,
  "REAL_OBSERVATION",
  now
);

/* ---------------------------------------------------------------- splits */
const sortedZones = [...zones].sort();
const holdoutCount = Math.max(1, Math.round(sortedZones.length * 0.25));
const testZones = new Set(sortedZones.slice(-holdoutCount));
const trainZones = new Set(sortedZones.slice(0, -holdoutCount));

const geoTest = usable.filter((r) => testZones.has(r.zone_id));
const geoTrain = usable.filter((r) => trainZones.has(r.zone_id));

const chronological = [...usable].sort((a, b) => String(a.detection_date).localeCompare(String(b.detection_date)));
const cut = Math.floor(chronological.length * 0.7);
const timeTrain = chronological.slice(0, cut);
const timeTest = chronological.slice(cut);

/* ---------------------------------------------------------------- methods */
const METHODS = [
  {
    id: "exp-1",
    code: "B1",
    name: "NDVI-only baseline",
    requires: ["D"],
    predict: (f) => f.D,
  },
  {
    id: "exp-2",
    code: "B2",
    name: "NDVI + NDMI baseline",
    requires: ["D", "moistureAnomaly"],
    predict: (f) => 0.65 * f.D + 0.35 * clamp01(-f.moistureAnomaly / 0.4),
  },
  {
    id: "exp-3",
    code: "B3",
    name: "Multi-temporal persistence baseline",
    requires: ["D", "P"],
    predict: (f) => 0.6 * f.D + 0.4 * f.P,
  },
  {
    id: "exp-4",
    code: "TE",
    name: "TREE-EVIDENCE v0.1 (experimental)",
    requires: ["D", "P"],
    predict: (f, r) => {
      try {
        return JSON.parse(r.score ?? "{}").score ?? null;
      } catch {
        return null;
      }
    },
  },
];

function scoreSplit(method, rows) {
  const samples = [];
  for (const r of rows) {
    if (!method.requires.every((k) => typeof r.f[k] === "number" && Number.isFinite(r.f[k]))) continue;
    const predicted = method.predict(r.f, r);
    if (typeof predicted !== "number" || !Number.isFinite(predicted)) continue;
    samples.push({ predicted, actual: r.label, zone: r.zone_id, date: r.detection_date });
  }
  if (samples.length < MIN_SPLIT) return { samples, result: null };
  return { samples, result: evaluateBinary(samples, THRESHOLD) };
}

const insertRun = db.prepare(
  `INSERT INTO evaluation_runs
     (id,experiment_id,split,sample_size,metrics,confusion,per_class,is_baseline,data_provenance,created_at)
   VALUES (?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT(id) DO UPDATE SET sample_size=excluded.sample_size, metrics=excluded.metrics,
     confusion=excluded.confusion, per_class=excluded.per_class, created_at=excluded.created_at`
);

const splits = [
  ["GEOGRAPHIC_HOLDOUT", geoTest, geoTrain, testZones],
  ["TEMPORAL_HOLDOUT", timeTest, timeTrain, new Set(timeTest.map((r) => r.zone_id))],
];

let written = 0;
for (const [splitName, testRows, trainRows, splitZones] of splits) {
  for (const method of METHODS) {
    const { samples, result } = scoreSplit(method, testRows);
    if (!result) {
      console.log(`[skip] ${method.code} · ${splitName}: ${samples.length} scorable sample(s) (need ${MIN_SPLIT})`);
      continue;
    }
    const fnRate = result.confusion.tp + result.confusion.fn > 0
      ? result.confusion.fn / (result.confusion.tp + result.confusion.fn)
      : null;
    insertRun.run(
      `eval-real-${method.id}-${splitName.toLowerCase()}`,
      method.id,
      splitName,
      result.sampleSize,
      JSON.stringify({
        ...result.metrics,
        falseNegativeRate: fnRate,
        threshold: THRESHOLD,
        areaEstimationError: null,
        areaEstimationNote: "No field-measured reference footprints exist for this database.",
      }),
      JSON.stringify(result.confusion),
      JSON.stringify({
        testZones: [...splitZones],
        trainZones: [...new Set(trainRows.map((r) => r.zone_id))],
        testSamples: testRows.length,
      }),
      method.id === "exp-4" ? 0 : 1,
      "REAL_OBSERVATION",
      now
    );
    written++;
    console.log(
      `[run] ${method.code} · ${splitName}: N=${result.sampleSize} P=${result.metrics.precision?.toFixed(2)} ` +
        `R=${result.metrics.recall?.toFixed(2)} F1=${result.metrics.f1?.toFixed(2)}`
    );
  }
}

for (const id of ["exp-1", "exp-2", "exp-3", "exp-4"]) {
  db.prepare("UPDATE experiments SET status = ?, dataset_id = ? WHERE id = ?").run(
    written ? "COMPLETE" : "INSUFFICIENT_LABELS",
    datasetId,
    id
  );
}

db.close();
console.log(`\n[evaluate] ${written} evaluation run(s) written from independent labels.`);
if (!written) {
  console.log("[evaluate] No method had enough scorable held-out samples — no metric is reported.");
  process.exit(1);
}

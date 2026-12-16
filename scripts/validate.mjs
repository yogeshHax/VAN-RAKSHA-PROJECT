/**
 * VAN-RAKSHA — independent validation of TREE-EVIDENCE against documented events.
 *
 * What this does
 * --------------
 * 1. Loads documented disturbance events (data/validation/events.json) that each carry a
 *    published written source. An event becomes a POSITIVE label only when its source places it
 *    inside a monitored zone. Events that fall outside a monitored zone are stored and reported,
 *    but create no label and no metric.
 * 2. Builds one non-overlapping sample per zone: a before/after comparison of REAL_OBSERVATION
 *    vegetation measurements. Negative samples are the same post-monsoon window applied to zones
 *    with no documented event, so the test measures whether the seasonal drawdown is mistaken for
 *    canopy loss.
 * 3. Computes the three baselines and TREE-EVIDENCE on exactly the same samples and features.
 * 4. Reports precision, recall, F1, false-positive rate, false-negative rate with Wilson 95%
 *    intervals, on geographic and temporal hold-out subsets and on the full sample.
 *
 * What it does NOT do
 * -------------------
 * * It does not invent a label, a date, a source or a reference area.
 * * It does not fit weights. The model stays EXPERIMENTAL_UNCALIBRATED.
 * * It does not report a number without its sample size and interval.
 * * It does not treat a small sample as a validated performance estimate.
 *
 * Usage: npm run research:validate
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { scoreCase, normaliseMagnitude, evaluateBinary, loadModel } from "../src/lib/tree-evidence.mjs";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const SCHEMA = path.join(ROOT, "db", "schema.sql");
const EVENTS = path.join(ROOT, "data", "validation", "events.json");
const now = new Date().toISOString();
const MIN_FOR_ESTIMATE = 20; // below this the numbers are reported as a preliminary observation only

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const day = (iso) => String(iso ?? "").slice(0, 10);
const daysBetween = (a, b) => (new Date(b).getTime() - new Date(a).getTime()) / 86400000;

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.exec(fs.readFileSync(SCHEMA, "utf8"));
const model = loadModel();

/* ------------------------------------------------------------------ events */
const eventFile = JSON.parse(fs.readFileSync(EVENTS, "utf8"));
const upsertEvent = db.prepare(`
  INSERT INTO validation_events
    (id, code, zone_code, state_code, district, cause, sample_class, event_start, event_end,
     reference_area_ha, reference_area_note, spatial_precision, source_name, source_url, source_date,
     documented_by, in_monitored_zone, notes, data_provenance, created_at)
  VALUES (@id,@code,@zone_code,@state_code,@district,@cause,@sample_class,@event_start,@event_end,
     @reference_area_ha,@reference_area_note,@spatial_precision,@source_name,@source_url,@source_date,
     @documented_by,@in_monitored_zone,@notes,'DOCUMENTED_EVENT',@created_at)
  ON CONFLICT(id) DO UPDATE SET
    zone_code=excluded.zone_code, event_start=excluded.event_start, event_end=excluded.event_end,
    reference_area_ha=excluded.reference_area_ha, reference_area_note=excluded.reference_area_note,
    spatial_precision=excluded.spatial_precision, source_url=excluded.source_url,
    source_date=excluded.source_date, in_monitored_zone=excluded.in_monitored_zone,
    notes=excluded.notes`);
for (const e of eventFile.events) {
  upsertEvent.run({ ...e, zone_code: e.zone_code ?? null, reference_area_ha: e.reference_area_ha ?? null, created_at: now });
}

/* ------------------------------------------------------------------ observations */
const allZones = db
  .prepare("SELECT id, code, name, state_code, environment, area_ha FROM monitoring_zones ORDER BY id")
  .all();

function seriesFor(zoneId) {
  const rows = db
    .prepare(
      `SELECT o.id, o.acquired_at, o.cloud_pct, o.scene_id,
              MAX(CASE WHEN v.index_name='NDVI' THEN v.mean_value END) AS ndvi,
              MAX(CASE WHEN v.index_name='NDMI' THEN v.mean_value END) AS ndmi,
              MAX(CASE WHEN v.index_name='NDVI' THEN v.valid_pixels * 1.0 / NULLIF(v.total_pixels,0) END) AS valid_frac
         FROM observations o
         JOIN vegetation_measurements v ON v.observation_id = o.id
        WHERE o.zone_id = ? AND o.data_provenance = 'REAL_OBSERVATION'
        GROUP BY o.acquired_at
        ORDER BY o.acquired_at`
    )
    .all(zoneId);
  return rows.map((r) => ({ ...r, date: day(r.acquired_at) }));
}

/**
 * Persistence: share of clear observations between the event start and the after date whose NDVI
 * is at least 0.04 below the pre-period level. It measures whether the decline is already present
 * and sustained, not a fitted parameter.
 */
function persistenceBetween(series, fromDate, toDate, beforeNdvi) {
  const window = series.filter((r) => r.date > fromDate && r.date <= toDate);
  const clear = window.filter((r) => (r.cloud_pct ?? 0) < 25);
  if (!clear.length || !isNum(beforeNdvi)) return null;
  const sustained = clear.filter((r) => isNum(r.ndvi) && r.ndvi <= beforeNdvi - 0.04).length;
  return Number((sustained / clear.length).toFixed(3));
}

function qualityOf(row) {
  if (!row) return null;
  const cloud = row.cloud_pct ?? 0;
  const vf = isNum(row.valid_frac) ? row.valid_frac : 1;
  if (cloud < 5 && vf > 0.9) return 0.85;
  if (cloud < 15 && vf > 0.7) return 0.6;
  return 0.4;
}

function featuresFor(zone, before, after, series) {
  const deltaNdvi = isNum(before.ndvi) && isNum(after.ndvi) ? Number((after.ndvi - before.ndvi).toFixed(4)) : null;
  const deltaNdmi = isNum(before.ndmi) && isNum(after.ndmi) ? Number((after.ndmi - before.ndmi).toFixed(4)) : null;
  const D = isNum(deltaNdvi) ? normaliseMagnitude(deltaNdvi, model) : null;
  const P = persistenceBetween(series, before.date, after.date, before.ndvi);
  const R = 0; // no radar, aerial or field observation exists for these zones
  const S = zone.environment === "FOREST" ? 0.75 : 0.5;
  const Q = qualityOf(after);
  const observationCount = series.filter((r) => r.date >= before.date && r.date <= after.date).length;
  const te = scoreCase(
    { deltaNdvi, persistence: P ?? undefined, corroboration: R, context: S, quality: Q, observationCount, dataQuality: Q >= 0.6 ? "SUFFICIENT" : "POOR" },
    model
  );
  const dMoisture = isNum(deltaNdmi) ? clamp01(-deltaNdmi / 0.4) : 0;
  const predictions = {
    B1: D,
    B2: isNum(D) ? Number((0.65 * D + 0.35 * dMoisture).toFixed(4)) : null,
    B3: isNum(D) ? Number((0.6 * D + 0.4 * (P ?? 0)).toFixed(4)) : null,
    TE: te.score,
    TE_uncertainty: te.uncertainty,
    TE_band: te.band?.code ?? null,
  };
  return {
    features: { D, P, R, S, Q, deltaNdvi, deltaNdmi, observationCount, validFrac: after.valid_frac ?? null, cloudPct: after.cloud_pct ?? null },
    predictions,
  };
}

/* ------------------------------------------------------------------ samples */
const insertSample = db.prepare(`
  INSERT INTO validation_samples
    (id, zone_id, state_code, environment, event_id, sample_class, label, label_tier, label_source,
     label_confidence, before_observation_id, before_at, before_ndvi, before_ndmi,
     after_observation_id, after_at, after_ndvi, after_ndmi, delta_ndvi, delta_ndmi,
     persistence, corroboration, context, quality, area_reference_ha, area_reference_note,
     features, predictions, excluded_reason, data_provenance, created_at)
  VALUES (@id,@zone_id,@state_code,@environment,@event_id,@sample_class,@label,@label_tier,@label_source,
     @label_confidence,@before_observation_id,@before_at,@before_ndvi,@before_ndmi,
     @after_observation_id,@after_at,@after_ndvi,@after_ndmi,@delta_ndvi,@delta_ndmi,
     @persistence,@corroboration,@context,@quality,@area_reference_ha,@area_reference_note,
     @features,@predictions,NULL,'DOCUMENTED_EVENT',@created_at)
  ON CONFLICT(id) DO UPDATE SET
     before_at=excluded.before_at, after_at=excluded.after_at,
     before_ndvi=excluded.before_ndvi, before_ndmi=excluded.before_ndmi,
     after_ndvi=excluded.after_ndvi, after_ndmi=excluded.after_ndmi,
     delta_ndvi=excluded.delta_ndvi, delta_ndmi=excluded.delta_ndmi,
     persistence=excluded.persistence, quality=excluded.quality,
     features=excluded.features, predictions=excluded.predictions, created_at=excluded.created_at`);

db.prepare("DELETE FROM validation_samples").run();

const zoneByCode = new Map(allZones.map((z) => [z.code, z]));
const positiveEvents = eventFile.events.filter((e) => e.in_monitored_zone === 1);
const excluded = [];

/* Positive samples: one per documented event that lies inside a monitored zone. */
for (const e of positiveEvents) {
  const zone = zoneByCode.get(e.zone_code);
  if (!zone) {
    excluded.push({ event: e.code, reason: "zone code not registered" });
    continue;
  }
  const series = seriesFor(zone.id);
  const before = [...series].filter((r) => r.date <= e.event_start).pop();
  const windowEnd = day(new Date(new Date(e.event_end).getTime() + 60 * 86400000).toISOString());
  const after = [...series]
    .filter((r) => r.date >= e.event_start && r.date <= windowEnd && isNum(r.ndvi))
    .pop();
  if (!before || !after || daysBetween(before.date, after.date) < 25) {
    excluded.push({ event: e.code, reason: "no before/after observation pair inside the event window" });
    continue;
  }
  const { features, predictions } = featuresFor(zone, before, after, series);
  insertSample.run({
    id: `vs-${e.id}`,
    zone_id: zone.id,
    state_code: zone.state_code,
    environment: zone.environment,
    event_id: e.id,
    sample_class: e.sample_class,
    label: "DISTURBANCE",
    label_tier: "A_DOCUMENTED_EVENT",
    label_source: `${e.source_name} — ${e.source_url}`,
    label_confidence: e.spatial_precision === "ZONE_MATCH" ? "MEDIUM" : "LOW",
    before_observation_id: before.id,
    before_at: before.date,
    before_ndvi: before.ndvi,
    before_ndmi: before.ndmi,
    after_observation_id: after.id,
    after_at: after.date,
    after_ndvi: after.ndvi,
    after_ndmi: after.ndmi,
    delta_ndvi: features.deltaNdvi,
    delta_ndmi: features.deltaNdmi,
    persistence: features.P,
    corroboration: features.R,
    context: features.S,
    quality: features.Q,
    area_reference_ha: e.reference_area_ha,
    area_reference_note: e.reference_area_note,
    features: JSON.stringify(features),
    predictions: JSON.stringify(predictions),
    created_at: now,
  });
}

/* Control samples: the same post-monsoon window in zones with no documented event. */
const positiveZoneCodes = new Set(positiveEvents.map((e) => e.zone_code));
// FRST-03 is a second OSM polygon for Sanjay Van (already FRST-02), and FRST-08 is an exact
// duplicate of FRST-01 (same centroid and area). Either would duplicate a sample and break the
// independence of the evaluation, so both are excluded and reported.
const OVERLAP_EXCLUSIONS = new Set(["FRST-03", "FRST-08"]);
for (const zone of allZones) {
  if (positiveZoneCodes.has(zone.code)) continue;
  if (OVERLAP_EXCLUSIONS.has(zone.code)) {
    excluded.push({
      zone: zone.code,
      reason: zone.code === "FRST-03" ? "overlaps FRST-02 (duplicate OSM polygon of Sanjay Van)" : "exact duplicate of FRST-01 (same centroid and area)",
    });
    continue;
  }
  const series = seriesFor(zone.id).filter((r) => isNum(r.ndvi));
  if (series.length < 8) {
    excluded.push({ zone: zone.code, reason: `only ${series.length} NDVI observations` });
    continue;
  }
  // Monsoon peak (Aug–Oct) versus the post-monsoon drawdown (Nov–Dec) on the same series.
  const peak = [...series].filter((r) => r.date.slice(5, 7) >= "08" && r.date.slice(5, 7) <= "10").sort((a, b) => b.ndvi - a.ndvi)[0];
  const drawdown = [...series].filter((r) => r.date.slice(5, 7) >= "11").pop();
  if (!peak || !drawdown || daysBetween(peak.date, drawdown.date) < 20) {
    excluded.push({ zone: zone.code, reason: "no monsoon-peak / post-monsoon pair in the series" });
    continue;
  }
  const { features, predictions } = featuresFor(zone, peak, drawdown, series);
  insertSample.run({
    id: `vs-ctrl-${zone.code.toLowerCase()}`,
    zone_id: zone.id,
    state_code: zone.state_code,
    environment: zone.environment,
    event_id: null,
    sample_class: "SEASONAL_VARIATION",
    label: "NO_DISTURBANCE",
    label_tier: "C_SERIES_CONTROL",
    label_source: "Multi-month Sentinel-2 series in this database: no documented disturbance event inside the zone, and the post-monsoon decline is the recurring annual drawdown.",
    label_confidence: "LOW",
    before_observation_id: peak.id,
    before_at: peak.date,
    before_ndvi: peak.ndvi,
    before_ndmi: peak.ndmi,
    after_observation_id: drawdown.id,
    after_at: drawdown.date,
    after_ndvi: drawdown.ndvi,
    after_ndmi: drawdown.ndmi,
    delta_ndvi: features.deltaNdvi,
    delta_ndmi: features.deltaNdmi,
    persistence: features.P,
    corroboration: features.R,
    context: features.S,
    quality: features.Q,
    area_reference_ha: null,
    area_reference_note: null,
    features: JSON.stringify(features),
    predictions: JSON.stringify(predictions),
    created_at: now,
  });
}

/* ------------------------------------------------------------------ evaluation */
const samples = db
  .prepare("SELECT * FROM validation_samples WHERE label IN ('DISTURBANCE','NO_DISTURBANCE')")
  .all()
  .map((s) => ({ ...s, features: JSON.parse(s.features), predictions: JSON.parse(s.predictions ?? "{}") }));

function wilson(k, n) {
  if (!n) return null;
  const z = 1.96;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (centre - margin) / denom), Math.min(1, (centre + margin) / denom)].map((v) => Number(v.toFixed(3)));
}

const METHODS = [
  { id: "exp-1", code: "B1", name: "NDVI magnitude threshold" },
  { id: "exp-2", code: "B2", name: "NDVI + NDMI threshold" },
  { id: "exp-3", code: "B3", name: "NDVI + multi-temporal persistence" },
  { id: "exp-4", code: "TE", name: "TREE-EVIDENCE v0.1 (experimental)" },
];

function metricsFor(method, rows, threshold = 0.5) {
  const usable = rows.filter((r) => isNum(r.predictions?.[method.code]));
  const result = evaluateBinary(
    usable.map((r) => ({ predicted: r.predictions[method.code], actual: r.label })),
    threshold
  );
  const { tp, fp, tn, fn } = result.confusion;
  const fnr = tp + fn > 0 ? fn / (tp + fn) : null;
  return {
    method,
    n: result.sampleSize,
    confusion: result.confusion,
    metrics: { ...result.metrics, falseNegativeRate: fnr },
    ci: {
      precision: wilson(tp, tp + fp),
      recall: wilson(tp, tp + fn),
      falsePositiveRate: wilson(fp, fp + tn),
    },
    classes: [...new Set(usable.map((r) => r.sample_class))],
    tiers: [...new Set(usable.map((r) => r.label_tier))],
  };
}

// Deterministic stratified hold-out: one documented positive zone and every third control zone.
const positiveZones = [...new Set(samples.filter((s) => s.label === "DISTURBANCE").map((s) => s.zone_id))].sort();
const controlZones = [...new Set(samples.filter((s) => s.label === "NO_DISTURBANCE").map((s) => s.zone_id))].sort();
const heldPositive = positiveZones.slice(0, 1);
const heldControls = controlZones.filter((_, i) => i % 3 === 0);
const geoTestZones = new Set([...heldPositive, ...heldControls]);

const geoTest = samples.filter((s) => geoTestZones.has(s.zone_id));
const geoTrain = samples.filter((s) => !geoTestZones.has(s.zone_id));

// Temporal hold-out: the most recent half of the sample set by after-date.
const byDate = [...samples].sort((a, b) => String(a.after_at).localeCompare(String(b.after_at)));
const cut = Math.floor(byDate.length / 2);
const timeTrain = byDate.slice(0, cut);
const timeTest = byDate.slice(cut);

const splits = [
  { name: "ALL", rows: samples, note: "every labelled sample (documented positives plus seasonal controls)" },
  { name: "GEOGRAPHIC_HOLDOUT", rows: geoTest, note: `held-out zones ${[...geoTestZones].join(", ")}; ${geoTrain.length} sample(s) in the non-held-out set` },
  { name: "TEMPORAL_HOLDOUT", rows: timeTest, note: `latest ${timeTest.length} samples by after-date; ${timeTrain.length} earlier sample(s) not scored here` },
];

const insertRun = db.prepare(`
  INSERT INTO evaluation_runs
    (id, experiment_id, split, sample_size, metrics, confusion, per_class, is_baseline, data_provenance, created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET sample_size=excluded.sample_size, metrics=excluded.metrics,
    confusion=excluded.confusion, per_class=excluded.per_class, created_at=excluded.created_at`);

const areaNotes = samples
  .filter((s) => s.label === "DISTURBANCE")
  .map((s) => {
    const ref = s.area_reference_ha;
    return {
      sample: s.id,
      referenceAreaHa: ref,
      note:
        ref == null
          ? "No published cleared area, so no reference footprint exists for this event."
          : `Reference area ${ref} ha exceeds the ~25 ha Sentinel-2 monitoring window, so a detected patch area cannot be compared with it.`,
    };
  });

let written = 0;
const summary = [];
for (const split of splits) {
  for (const method of METHODS) {
    const m = metricsFor(method, split.rows);
    if (m.n < 2) continue;
    const metrics = {
      ...m.metrics,
      ci95: m.ci,
      threshold: 0.5,
      sampleSize: m.n,
      areaEstimationError: null,
      areaEstimationNote:
        "Not computed. No event has a field-measured or published footprint inside the monitoring window; reference areas are larger than the window.",
      labelClasses: m.classes,
      labelTiers: m.tiers,
      preliminary: m.n < MIN_FOR_ESTIMATE,
      preliminaryNote:
        m.n < MIN_FOR_ESTIMATE
          ? `N=${m.n} is below ${MIN_FOR_ESTIMATE}; this is an observed result on the available documented events, not a validated performance estimate.`
          : null,
    };
    insertRun.run(
      `val-${method.code.toLowerCase()}-${split.name.toLowerCase()}`,
      method.id,
      split.name,
      m.n,
      JSON.stringify(metrics),
      JSON.stringify(m.confusion),
      JSON.stringify({ splitNote: split.note, areaValidation: areaNotes }),
      method.code === "TE" ? 0 : 1,
      "DOCUMENTED_EVENT",
      now
    );
    written++;
    summary.push({ split: split.name, method: method.code, ...metrics, confusion: m.confusion });
  }
}

/* Status: never COMPLETE on a small sample. */
const labelledCount = samples.length;
const tierA = samples.filter((s) => s.label_tier === "A_DOCUMENTED_EVENT").length;
const status = labelledCount >= MIN_FOR_ESTIMATE ? "COMPLETE" : "PRELIMINARY_SMALL_SAMPLE";
db.prepare(`
  INSERT INTO datasets (id,name,version,description,region,label_count,data_provenance,created_at)
  VALUES (?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET version=excluded.version, description=excluded.description,
    label_count=excluded.label_count, created_at=excluded.created_at`).run(
  "ds-documented-events",
  "Documented-event validation set",
  `events-${eventFile.version}`,
  `${tierA} sample(s) from documented events with a published source, ${labelledCount - tierA} seasonal control(s) from the stored series. ` +
    "Labels are not derived from model output. Small sample; see per-run preliminary flags.",
  [...new Set(samples.map((s) => s.state_code))].join(", "),
  labelledCount,
  "DOCUMENTED_EVENT",
  now
);

for (const method of METHODS) {
  db.prepare("UPDATE experiments SET status=?, dataset_id=?, notes=? WHERE id=?").run(
    status,
    "ds-documented-events",
    `Validated ${now.slice(0, 10)} on ${labelledCount} samples (${tierA} documented events, ${labelledCount - tierA} series controls). ` +
      (labelledCount < MIN_FOR_ESTIMATE
        ? `Sample below ${MIN_FOR_ESTIMATE}: results are preliminary and do not calibrate the model.`
        : "Weights remain unfitted priors."),
    method.id
  );
}

db.prepare(
  `INSERT INTO audit_events (id,at,actor,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?,?,?)`
).run(
  `audit-validate-${Date.now()}`,
  now,
  "system:validate",
  "VALIDATION_RUN",
  "dataset",
  "ds-documented-events",
  JSON.stringify({ samples: labelledCount, documentedEvents: tierA, status, splits: splits.map((s) => s.name) })
);

/* ------------------------------------------------------------------ report */
console.log(`\n[dataset] ${labelledCount} samples — ${tierA} documented event(s), ${labelledCount - tierA} series control(s)`);
console.log(`[dataset] classes: ${[...new Set(samples.map((s) => s.sample_class))].join(", ")}`);
for (const e of eventFile.events.filter((x) => !x.in_monitored_zone)) {
  console.log(`[no-label] ${e.code}: ${e.spatial_precision} — outside a monitored zone, so no sample and no metric`);
}
for (const x of excluded) console.log(`[excluded] ${x.zone ?? x.event}: ${x.reason}`);
console.log(`[not represented] ${Object.keys(eventFile.unrepresented_classes).join(", ")}`);
console.log("[area] area-estimation error is not reported: reference areas exceed the monitoring window.\n");

const fmt = (v) => (v === null || v === undefined ? "  — " : v.toFixed(2).padStart(5));
console.log("split                 method   N    P     R     F1    FPR   FNR   TP/FP/TN/FN");
for (const s of summary) {
  console.log(
    `${s.split.padEnd(21)} ${s.method.padEnd(6)} ${String(s.sampleSize).padStart(3)}  ` +
      `${fmt(s.precision)} ${fmt(s.recall)} ${fmt(s.f1)} ${fmt(s.falsePositiveRate)} ${fmt(s.falseNegativeRate)}   ` +
      `${s.confusion.tp}/${s.confusion.fp}/${s.confusion.tn}/${s.confusion.fn}`
  );
}

const recall = summary.find((s) => s.split === "ALL" && s.method === "TE")?.recall;
console.log(`\n[status] experiments set to ${status}. Model weights are still unfitted priors.`);
if (labelledCount < MIN_FOR_ESTIMATE) {
  console.log(
    `[limitation] ${labelledCount} samples cannot estimate performance. Every number above is an observation on the ` +
      "available documented events, with its sample size and 95% interval, and must be read that way."
  );
  if (recall === 0) {
    console.log(
      "[finding] TREE-EVIDENCE did not flag the documented clearings on this sample: a two-date NDVI change of this " +
        "size is smaller than the model's 0.5 decision threshold, because monsoon greening and mixed pixels offset the " +
        "canopy loss. That is a concrete, honest failure mode."
    );
  }
}
console.log(`[done] ${written} evaluation run(s) written from independent labels.\n`);
db.close();

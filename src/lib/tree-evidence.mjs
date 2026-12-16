/**
 * TREE-EVIDENCE — Temporal, Reliability-weighted Environmental Evidence and Event Evaluation.
 *
 * This is the serving implementation (plain ESM so both the Next.js server routes and the
 * Node tooling share exactly one code path). Model parameters live in
 * models/tree-evidence.v0.1-experimental.json and are versioned.
 *
 * Formal model (experimental):
 *   E = wD*D + wP*P + wR*R + wS*S + wQ*Q
 *
 * Each feature is normalised to 0..1. The output E is an *evidence indicator* about
 * genuine canopy disturbance. It is explicitly NOT a probability of unlawful activity
 * and it is not calibrated until a labelled reference dataset exists.
 */
import fs from "node:fs";
import path from "node:path";

const MODEL_PATH = path.join(process.cwd(), "models", "tree-evidence.v0.1-experimental.json");

let cachedModel = null;

export function loadModel() {
  if (!cachedModel) cachedModel = JSON.parse(fs.readFileSync(MODEL_PATH, "utf8"));
  return cachedModel;
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Normalise the delta-NDVI magnitude into D (0..1).
 * Magnitude range in the model spec is [-0.5, 0]; positive deltas are greening, not loss.
 */
export function normaliseMagnitude(deltaNdvi, model) {
  if (!isNum(deltaNdvi)) return null;
  const [lo, hi] = model.features.D.range;
  if (deltaNdvi >= 0) return 0;
  return clamp01((hi - deltaNdvi) / (hi - lo));
}

/**
 * Score a case.
 * @param {{deltaNdvi?:number, persistence?:number, corroboration?:number,
 *          context?:number, quality?:number, observationCount?:number,
 *          dataQuality?:string, cloudPct?:number|null}} input
 * @param {object} [model]
 */
export function scoreCase(input, model = loadModel()) {
  const spec = model.features;
  const w = model.weights;
  const missing = [];

  const raw = {
    D: isNum(input.deltaNdvi) ? normaliseMagnitude(input.deltaNdvi, model) : null,
    P: isNum(input.persistence) ? clamp01(input.persistence) : null,
    R: isNum(input.corroboration) ? clamp01(input.corroboration) : null,
    S: isNum(input.context) ? clamp01(input.context) : null,
    Q: isNum(input.quality) ? clamp01(input.quality) : null,
  };

  const scores = {};
  const contributions = {};
  for (const key of ["D", "P", "R", "S", "Q"]) {
    const meta = spec[key];
    let value = raw[key];
    if (value === null) {
      missing.push(key);
      value = meta.missing_policy === "penalise_uncertainty" ? 0 : meta.neutral;
    }
    scores[key] = Number(value.toFixed(4));
    contributions[key] = Number((value * w[key]).toFixed(4));
  }

  const score = Number(Object.values(contributions).reduce((a, b) => a + b, 0).toFixed(4));

  // Uncertainty is a function of evidence completeness and measurement quality.
  const u = model.uncertainty;
  let uncertainty = u.base;
  uncertainty += missing.length * u.missing_feature_penalty;
  if (raw.Q !== null && raw.Q < 0.4) uncertainty += u.low_quality_penalty;
  if ((input.observationCount ?? 0) < 3) uncertainty += u.single_observation_penalty;
  if (input.dataQuality === "INSUFFICIENT") uncertainty += 0.15;
  else if (input.dataQuality === "POOR") uncertainty += 0.08;
  uncertainty = Number(Math.min(0.9, uncertainty).toFixed(3));

  const band = model.bands.find((b) => score >= b.min) ?? model.bands[model.bands.length - 1];

  const explanations = [];
  if (raw.D !== null) {
    if (scores.D >= 0.6) explanations.push("Large vegetation change relative to the seasonal baseline.");
    else if (scores.D >= 0.3) explanations.push("Moderate vegetation change detected against the baseline.");
    else if (scores.D > 0) explanations.push("Small change; the signal is close to baseline variability.");
    else explanations.push("No vegetation decline relative to the baseline.");
  } else explanations.push("Vegetation change magnitude could not be measured for this site.");

  if (raw.P !== null) {
    if (scores.P >= 0.66) explanations.push("Change persists across multiple clear observations, which is inconsistent with simple cloud or shadow artefacts.");
    else if (scores.P >= 0.34) explanations.push("Change is only partly persistent across observations.");
    else explanations.push("Change does not persist; seasonal or atmospheric variation remains likely.");
  } else explanations.push("Persistence cannot be evaluated: too few clear post-event observations.");

  if (raw.R !== null) {
    if (scores.R >= 0.6) explanations.push("Independent evidence corroborates the change (radar or higher-resolution observation).");
    else if (scores.R >= 0.2) explanations.push("Weak independent corroboration only.");
    else explanations.push("No independent corroboration available; optical evidence stands alone.");
  } else explanations.push("Corroboration is missing: no radar, aerial or field observation for this site.");

  if (raw.S !== null && scores.S >= 0.6)
    explanations.push("Spatial context is consistent with canopy structure loss rather than a point artefact.");
  if (raw.Q !== null && scores.Q < 0.4)
    explanations.push("Optical imagery quality is insufficient for a strong conclusion (cloud, resolution or view geometry).");
  if (missing.length) explanations.push(`Missing input features: ${missing.join(", ")}.`);

  return {
    modelVersion: model.version,
    calibrationStatus: model.calibration_status,
    score,
    uncertainty,
    band: { code: band.code, label: band.label },
    features: raw,
    normalised: scores,
    contributions,
    missing,
    explanations,
  };
}

export function scoreBand(score, model = loadModel()) {
  return model.bands.find((b) => score >= b.min) ?? model.bands[model.bands.length - 1];
}

/**
 * Evaluate binary disturbance detection against labels.
 * @param {{predicted:number, actual:string}[]} samples  predicted = evidence score
 * @param {number} threshold
 */
export function evaluateBinary(samples, threshold = 0.5) {
  let tp = 0, fp = 0, tn = 0, fn = 0, excluded = 0;
  for (const s of samples) {
    const positiveActual = s.actual === "DISTURBANCE";
    if (!positiveActual && s.actual !== "NO_DISTURBANCE") { excluded++; continue; }
    const positivePred = s.predicted >= threshold;
    if (positivePred && positiveActual) tp++;
    else if (positivePred && !positiveActual) fp++;
    else if (!positivePred && !positiveActual) tn++;
    else fn++;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;
  const f1 = precision !== null && recall !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : null;
  const specificity = tn + fp > 0 ? tn / (tn + fp) : null;
  const fpr = tn + fp > 0 ? fp / (tn + fp) : null;
  const accuracy = tp + tn + fp + fn > 0 ? (tp + tn) / (tp + tn + fp + fn) : null;
  return {
    threshold,
    sampleSize: tp + fp + tn + fn,
    excludedUncertain: excluded,
    confusion: { tp, fp, tn, fn },
    metrics: {
      precision,
      recall,
      f1,
      specificity,
      falsePositiveRate: fpr,
      accuracy,
    },
  };
}

/** ROC-style sweep used by the research lab (threshold sensitivity). */
export function thresholdSweep(samples, steps = [0.3, 0.4, 0.5, 0.6, 0.7]) {
  return steps.map((t) => evaluateBinary(samples, t));
}

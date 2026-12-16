/**
 * VAN-RAKSHA controlled vocabulary.
 *
 * Every status shown in the interface comes from this file so that wording stays
 * careful and consistent across modules. Two rules encoded here:
 *   1. A vegetation change is never labelled "illegal felling".
 *   2. A missing permission record is never described as "unauthorised removal".
 */

export const OBSERVATION_CLASSES = {
  NO_SIGNIFICANT_CHANGE: {
    label: "No significant vegetation change",
    short: "No change",
    tone: "neutral",
    definition: "Observations are within the variability of the seasonal baseline for the zone.",
  },
  LIKELY_SEASONAL: {
    label: "Likely seasonal variation",
    short: "Seasonal",
    tone: "info",
    definition:
      "The change tracks the zone's seasonal phenology baseline and reverses in later observations.",
  },
  POSSIBLE_STRESS: {
    label: "Possible vegetation stress",
    short: "Stress",
    tone: "watch",
    definition:
      "Greenness or moisture declined without clear canopy structural loss; drought, heat or disease remain plausible.",
  },
  POSSIBLE_NATURAL_DISTURBANCE: {
    label: "Possible natural disturbance",
    short: "Natural",
    tone: "watch",
    definition:
      "Change pattern is consistent with windthrow, fire or water, but cause is not established.",
  },
  SUSPECTED_CANOPY_REMOVAL: {
    label: "Suspected canopy removal",
    short: "Suspected removal",
    tone: "alert",
    definition:
      "A persistent, spatially coherent canopy loss is present. Cause and legal status are not established.",
  },
  REMOVAL_AUTHORISED: {
    label: "Removal observed; authorisation verified",
    short: "Authorised removal",
    tone: "ok",
    definition:
      "A reviewer has verified a permission record matching this location, area and period in a primary source.",
  },
  REMOVAL_NO_MATCH_FOUND: {
    label: "Removal observed; authorisation not found in available records",
    short: "No record found",
    tone: "alert",
    definition:
      "No matching record exists in the records available to this system. This does not establish that no permission was granted.",
  },
  AUTHORISATION_UNKNOWN: {
    label: "Authorisation status unknown",
    short: "Auth. unknown",
    tone: "watch",
    definition: "The available authorisation records cannot answer the question for this site.",
  },
  INSUFFICIENT_BASELINE: {
    label: "Insufficient evidence (no independent seasonal baseline)",
    short: "Insufficient evidence",
    tone: "neutral",
    definition:
      "The zone has no independent acquisition in the same calendar month, so a decline cannot be separated from normal seasonal drawdown. No disturbance case is opened.",
  },
  REQUIRES_VERIFICATION: {
    label: "Requires human verification",
    short: "Needs review",
    tone: "watch",
    definition: "Automated output is insufficient for any conclusion. A human reviewer must assess the evidence.",
  },
  REVIEWED_OUTCOME_RECORDED: {
    label: "Confirmed outcome recorded by an authorised reviewer",
    short: "Reviewed",
    tone: "ok",
    definition: "A named reviewer recorded a decision with rationale; the decision is auditable.",
  },
} as const;

export type ObservationClass = keyof typeof OBSERVATION_CLASSES;

export const CASE_STATUSES = {
  DETECTED: { label: "Detected", tone: "info", order: 1 },
  AWAITING_EVIDENCE: { label: "Awaiting evidence", tone: "watch", order: 2 },
  UNDER_REVIEW: { label: "Under review", tone: "watch", order: 3 },
  FIELD_VERIFICATION_REQUESTED: { label: "Field verification requested", tone: "watch", order: 4 },
  REFERRED_TO_AUTHORITY: { label: "Referred to authority", tone: "info", order: 5 },
  REFERRED_TO_NGO: { label: "Referred to participating organisation", tone: "info", order: 6 },
  AUTHORISATION_VERIFIED: { label: "Authorisation verified", tone: "ok", order: 7 },
  NATURAL_CAUSE_CONFIRMED: { label: "Natural cause confirmed", tone: "neutral", order: 8 },
  OUTCOME_RECORDED: { label: "Investigation outcome recorded", tone: "ok", order: 9 },
  RESTORATION_MONITORING: { label: "Restoration monitoring", tone: "canopy", order: 10 },
  CLOSED: { label: "Closed", tone: "neutral", order: 11 },
} as const;

export type CaseStatus = keyof typeof CASE_STATUSES;

export const REVIEW_STATUSES = {
  NOT_REVIEWED: { label: "Not reviewed", tone: "neutral" },
  QUEUED: { label: "Queued for review", tone: "info" },
  IN_REVIEW: { label: "In review", tone: "watch" },
  CHANGES_REQUESTED: { label: "More evidence requested", tone: "watch" },
  REVIEWED_CONFIRMED: { label: "Reviewer confirmed", tone: "ok" },
  REVIEWED_REJECTED: { label: "Reviewer rejected signal", tone: "neutral" },
} as const;

export const AUTHORISATION_STATUSES = {
  NOT_APPLICABLE: { label: "Not applicable", tone: "neutral" },
  NOT_CHECKED: { label: "Not yet checked", tone: "neutral" },
  NO_MATCH_IN_AVAILABLE_RECORDS: { label: "No match in available records", tone: "alert" },
  POSSIBLE_MATCH_NEEDS_REVIEW: { label: "Possible match — needs review", tone: "watch" },
  VERIFIED_MATCH: { label: "Matching authorisation verified", tone: "ok" },
  AUTHORISATION_UNKNOWN: { label: "Authorisation status unknown", tone: "watch" },
  EXCEPTION_REQUIRES_OFFICIAL_VERIFICATION: {
    label: "Exception — requires official verification",
    tone: "watch",
  },
} as const;

export const DATA_QUALITY = {
  GOOD: { label: "Good", tone: "ok" },
  MODERATE: { label: "Moderate", tone: "watch" },
  POOR: { label: "Poor", tone: "alert" },
  INSUFFICIENT: { label: "Insufficient", tone: "alert" },
} as const;

export const EVIDENCE_AVAILABILITY = {
  NONE: { label: "None", tone: "alert" },
  OPTICAL_ONLY: { label: "Optical only", tone: "watch" },
  MULTIPLE_SOURCES: { label: "Multiple independent sources", tone: "ok" },
  GROUND_VERIFIED: { label: "Ground verified", tone: "ok" },
} as const;

export const CAUSES = {
  SEASONAL_VARIATION: "Seasonal variation",
  VEGETATION_STRESS: "Vegetation stress",
  DROUGHT: "Drought / moisture deficit",
  FIRE: "Fire",
  STORM: "Storm damage",
  NATURAL_TREE_FALL: "Natural tree fall",
  PRUNING: "Pruning / maintenance",
  CONSTRUCTION: "Construction or infrastructure works",
  SUSPECTED_PHYSICAL_REMOVAL: "Suspected physical removal",
  UNKNOWN: "Unknown",
} as const;

export type CauseCode = keyof typeof CAUSES;

export const PROVENANCE = {
  REAL_OBSERVATION: { label: "Real observation", tone: "ok", description: "Derived from a processed satellite or field observation." },
  FIELD_VERIFIED: { label: "Field verified", tone: "ok", description: "Recorded from a documented ground observation." },
  DEMONSTRATION: { label: "Demo fixture", tone: "watch", description: "Synthetic test record used to exercise the workflow. Not an environmental finding." },
  OSM_GEOGRAPHY: { label: "OSM geography", tone: "info", description: "Boundary geometry from OpenStreetMap." },
  PUBLIC_DIRECTORY: { label: "Public directory", tone: "info", description: "Public organisation record compiled from its own or an official government page." },
} as const;

export const ENV_LABEL: Record<string, string> = {
  FOREST: "Forest",
  URBAN: "Urban",
};

/** Text reused wherever the interface could otherwise imply a legal conclusion. */
export const TERMINOLOGY_NOTES = {
  score:
    "The evidence indicator describes how strongly the recorded evidence supports a genuine canopy disturbance. It is not a probability of unlawful activity, and it is not a legal determination.",
  authorisation:
    "Absence of a permission record in this system's available records does not establish that no permission was granted.",
  restoration:
    "Remote vegetation recovery indicators show that vegetation responded. They do not by themselves prove ecological restoration or tree survival.",
  detection:
    "A vegetation index change can be caused by seasonality, drought, fire, pruning, construction, disease or removal. Detection alone never establishes a cause.",
  imagery:
    "Medium-resolution Sentinel-2 pixels (10 m) cannot resolve individual trees in a dense urban canopy.",
} as const;

export const TONE_CLASS: Record<string, string> = {
  ok: "border-ink bg-canopy text-white",
  watch: "border-ink bg-watch text-white",
  alert: "border-ink bg-alert text-white",
  info: "border-ink bg-surface text-ink",
  neutral: "border-ink/60 bg-surface text-ink-2",
  canopy: "border-ink bg-canopy text-white",
};

export function classMeta(code: string) {
  return (
    OBSERVATION_CLASSES[code as ObservationClass] ?? {
      label: code,
      short: code,
      tone: "neutral",
      definition: "",
    }
  );
}

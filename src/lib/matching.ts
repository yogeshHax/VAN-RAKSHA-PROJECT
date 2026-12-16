/**
 * Proximity + relevance matching between a disturbance and Delhi organisations.
 *
 * Distance is the great-circle distance (haversine) between the persisted case centroid and the
 * persisted organisation coordinate. An organisation with no coordinate is never matched by
 * distance. Relevance is a documented keyword score over the organisation's own recorded
 * activities and tree-protection experience, so a conservation group 8 km away can outrank an
 * unrelated environmental body 3 km away.
 *
 * These are recommendations for human follow-up. They do not assert jurisdiction, capacity,
 * willingness or any partnership.
 */

export interface MatchOrg {
  id: string;
  name: string;
  type: string;
  district: string | null;
  latitude: number | null;
  longitude: number | null;
  public_email: string | null;
  website: string | null;
  activities: string | null;
  tree_experience: string | null;
  government_relationship: string | null;
  verification_status: string | null;
  contact_status: string | null;
  relevance_confidence: string | null;
  source_url: string | null;
  coordinate_precision: string | null;
  coordinate_uncertainty_m: number | null;
}

export interface OrgMatch {
  org: MatchOrg;
  distanceKm: number | null;
  distanceMinKm: number | null;
  distanceMaxKm: number | null;
  precision: string;
  uncertaintyM: number | null;
  distanceQuality: "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN";
  relevanceScore: number;
  relevanceLabels: string[];
  reasons: string[];
  suggestedRole: string;
  contactable: boolean;
}

const PRECISION_UNCERTAINTY: Record<string, number> = {
  STREET: 250,
  NEIGHBOURHOOD: 800,
  POSTCODE: 2000,
  DISTRICT: 5000,
};

/** Convert a stored coordinate precision into a conservative distance band. */
export function precisionInfo(org: MatchOrg) {
  const precision = org.coordinate_precision ?? "UNAVAILABLE";
  const uncertaintyM =
    org.coordinate_uncertainty_m ?? (precision in PRECISION_UNCERTAINTY ? PRECISION_UNCERTAINTY[precision] : null);
  const distanceQuality: OrgMatch["distanceQuality"] =
    uncertaintyM == null ? "UNKNOWN" : uncertaintyM <= 200 ? "HIGH" : uncertaintyM <= 1000 ? "MEDIUM" : "LOW";
  return { precision, uncertaintyM, distanceQuality };
}

const ACTIVITY_RULES: { label: string; weight: number; pattern: RegExp; role: string }[] = [
  {
    label: "Tree protection / felling response",
    weight: 5,
    pattern: /(tree protection|tree felling|protect(ing)? trees|tree cover|canopy|tree officer|preservation of trees)/i,
    role: "Ask for local knowledge of the disturbance and any tree-protection action already taken.",
  },
  {
    label: "Urban forestry / plantation",
    weight: 4,
    pattern: /(urban forest|afforest|plantation|planting|sapling|miyawaki|rewild|greening)/i,
    role: "Ask whether the site is part of a plantation, restoration or maintenance programme.",
  },
  {
    label: "Forest / habitat conservation",
    weight: 4,
    pattern: /(forest|habitat|biodiversity|wildlife|conservation|sanctuary|ridge)/i,
    role: "Ask for independent field knowledge of the site and its recent condition.",
  },
  {
    label: "Environmental law / advocacy",
    weight: 3,
    pattern: /(law|legal|litigation|advocacy|governance|policy)/i,
    role: "Ask which authority is competent and whether any public permission or order exists.",
  },
  {
    label: "Environmental research / monitoring",
    weight: 2,
    pattern: /(research|monitoring|ecology|environmental|river|wetland)/i,
    role: "Ask for relevant public reports or field observations and offer to share future findings.",
  },
];

export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371.0088;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function scoreRelevance(org: MatchOrg): { score: number; labels: string[]; reasons: string[]; role: string } {
  const text = [org.activities ? JSON.parse(org.activities).join(" ") : "", org.tree_experience ?? ""].join(" ");
  let score = 0;
  const labels: string[] = [];
  const reasons: string[] = [];
  let role = "Ask whether the organisation has independent knowledge of this location.";
  for (const rule of ACTIVITY_RULES) {
    if (rule.pattern.test(text)) {
      score += rule.weight;
      labels.push(rule.label);
      if (rule.weight >= 4) role = rule.role;
    }
  }
  if (labels.length) reasons.push(`Recorded work: ${labels.join("; ")}.`);
  if (org.tree_experience) reasons.push(org.tree_experience);
  if (org.government_relationship && !/NONE_VERIFIED/i.test(org.government_relationship)) {
    reasons.push(`Government relationship on record: ${org.government_relationship}.`);
  }
  if (org.contact_status === "EMAIL_UNCONFIRMED") reasons.push("Public email has not been re-confirmed on the source page.");
  const normalised = Math.min(1, score / 13);
  return { score: normalised, labels, reasons, role };
}

const RADII = [5, 10, 25, 50];

export interface MatchResult {
  matches: OrgMatch[];
  authorities: OrgMatch[];
  radiusKm: number;
  expanded: boolean;
  within5: number;
  within10: number;
  note: string;
  unlocated: number;
}

export function matchOrganisations(
  point: { lat: number; lon: number },
  orgs: MatchOrg[],
  opts: { limit?: number; minRelevant?: number } = {}
): MatchResult {
  const limit = opts.limit ?? 8;
  const minRelevant = opts.minRelevant ?? 3;
  const scored: OrgMatch[] = [];
  let unlocated = 0;

  for (const org of orgs) {
    if (org.latitude == null || org.longitude == null) {
      unlocated += 1;
      continue;
    }
    const relevance = scoreRelevance(org);
    const distanceKm = haversineKm(point, { lat: org.latitude, lon: org.longitude });
    const info = precisionInfo(org);
    const deltaKm = info.uncertaintyM == null ? null : info.uncertaintyM / 1000;
    scored.push({
      org,
      distanceKm,
      distanceMinKm: deltaKm == null ? null : Math.max(0, distanceKm - deltaKm),
      distanceMaxKm: deltaKm == null ? null : distanceKm + deltaKm,
      precision: info.precision,
      uncertaintyM: info.uncertaintyM,
      distanceQuality: info.distanceQuality,
      relevanceScore: relevance.score,
      relevanceLabels: relevance.labels,
      reasons: relevance.reasons,
      suggestedRole: relevance.role,
      contactable: Boolean(org.public_email) && org.contact_status === "EMAIL_CONFIRMED_ON_SOURCE",
    });
  }

  const ngos = scored.filter((m) => m.org.type !== "GOVERNMENT" && m.org.type !== "MUNICIPAL");
  const authoritiesAll = scored.filter((m) => m.org.type === "GOVERNMENT" || m.org.type === "MUNICIPAL");

  // Counts are conservative: an organisation counts as within a radius only when the outer edge of
  // its uncertainty band is inside that radius. A PIN-level point cannot create a false "within 5 km".
  const within5 = ngos.filter((m) => (m.distanceMaxKm ?? Infinity) <= 5 && m.relevanceScore > 0).length;
  const within10 = ngos.filter((m) => (m.distanceMaxKm ?? Infinity) <= 10 && m.relevanceScore > 0).length;

  let radiusKm = RADII[RADII.length - 1];
  let selected: OrgMatch[] = [];
  for (const r of RADII) {
    const pool = ngos.filter((m) => (m.distanceKm ?? Infinity) <= r && m.relevanceScore > 0);
    if (pool.length >= Math.min(limit, 5)) {
      radiusKm = r;
      selected = pool;
      break;
    }
    radiusKm = r;
    selected = pool;
  }
  if (selected.length < minRelevant) {
    // Not enough relevant organisations at any radius: return the relevant ones we do have rather
    // than pad the list with irrelevant bodies just because they are close.
    selected = ngos.filter((m) => m.relevanceScore > 0).sort((a, b) => a.distanceKm! - b.distanceKm!);
  }

  const matches = selected
    .sort(
      (a, b) =>
        b.relevanceScore - a.relevanceScore ||
        (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)
    )
    .slice(0, limit);

  const authorities = authoritiesAll
    .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity))
    .slice(0, 3);

  const expanded = radiusKm > 10;
  const note = expanded
    ? `Fewer than ${Math.min(limit, 5)} relevant organisations were found within 10 km, so the search radius was expanded to ${radiusKm} km. Distances show the coordinate precision band; within-radius counts are conservative.`
    : `Relevant organisations within ${radiusKm} km. Distances show the coordinate precision band.`;
  return { matches, authorities, radiusKm, expanded, within5, within10, note, unlocated };
}

export const OUTREACH_STATUSES: Record<string, string> = {
  DRAFT: "Draft",
  AWAITING_APPROVAL: "Awaiting approval",
  APPROVED: "Approved",
  SENT: "Sent to provider",
  DELIVERY_CONFIRMED: "Delivery confirmed by provider",
  FAILED: "Failed",
  RESPONSE_RECEIVED: "Response received",
};

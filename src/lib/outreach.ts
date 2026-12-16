/**
 * Evidence-based outreach email generator.
 *
 * The body is built only from the stored case record and the stored organisation record. It never
 * names a suspect, never states that felling was illegal, and always says the finding is
 * preliminary and needs independent verification. Questions are chosen from the organisation's
 * recorded activities, so two recipients do not receive the same generic message.
 */

import type { OrgMatch } from "./matching";

export interface OutreachCase {
  id: string;
  case_ref: string;
  district: string | null;
  observation_class: string;
  detection_date: string;
  last_observation_date: string | null;
  affected_area_ha: number | null;
  centroid_lon: number;
  centroid_lat: number;
  ndvi_before: number | null;
  ndvi_after: number | null;
  data_provenance: string;
  zone_name?: string | null;
  zone_code?: string | null;
}

const CLASS_TEXT: Record<string, string> = {
  SUSPECTED_CANOPY_REMOVAL: "an apparent loss of canopy cover",
  POSSIBLE_STRESS: "an apparent decline in vegetation greenness",
  POSSIBLE_NATURAL_DISTURBANCE: "an apparent vegetation disturbance",
  REQUIRES_VERIFICATION: "an apparent change in vegetation cover",
  LIKELY_SEASONAL: "a seasonal-looking change in vegetation cover",
  NO_SIGNIFICANT_CHANGE: "no significant change in vegetation cover",
};

const BASE_QUESTIONS = [
  "Are you familiar with this location?",
  "Have you observed any recent tree-cover loss or vegetation disturbance here?",
  "Do you know approximately when the change occurred?",
  "Has your organisation, or another organisation you know of, investigated it?",
  "Is the area part of an ongoing plantation, restoration or development programme?",
  "Is there publicly available information about the activity or any relevant permission?",
  "Which government authority is responsible for this particular location?",
  "Are there existing public reports, field observations or official documents we should consult?",
  "Would your organisation be willing to help independently verify the observation?",
  "Would you like us to share future verified monitoring findings relevant to your work?",
];

function tailoredQuestions(org: OrgMatch): string[] {
  const labels = org.relevanceLabels.join(" ").toLowerCase();
  const extra: string[] = [];
  if (/tree protection|felling/i.test(labels)) {
    extra.push("Has any tree-protection complaint or inspection been recorded for this site?");
  }
  if (/plantation|urban forestry/i.test(labels)) {
    extra.push("Are the trees at this site part of a plantation or maintenance programme with a published plan?");
  }
  if (/law|advocacy/i.test(labels)) {
    extra.push("Is there a public order, notice or court direction that covers this location?");
  }
  if (/research|monitoring/i.test(labels)) {
    extra.push("Would your team share any public field data or reports for this area?");
  }
  return [...BASE_QUESTIONS.slice(0, 6), ...extra, ...BASE_QUESTIONS.slice(6)].slice(0, 10);
}

export function buildOutreachDraft(
  c: OutreachCase,
  org: OrgMatch,
  opts: { baseUrl: string; senderName: string }
) {
  const area = c.affected_area_ha != null ? `about ${c.affected_area_ha.toFixed(2)} hectares` : "an area that is not yet measured";
  const coords = `${c.centroid_lat.toFixed(5)} N, ${c.centroid_lon.toFixed(5)} E`;
  const mapUrl = `${opts.baseUrl.replace(/\/$/, "")}/incidents?case=${encodeURIComponent(c.id)}`;
  const before = c.ndvi_before != null ? c.ndvi_before.toFixed(3) : "not recorded";
  const after = c.ndvi_after != null ? c.ndvi_after.toFixed(3) : "not recorded";
  const change = CLASS_TEXT[c.observation_class] ?? "an apparent vegetation change";
  const activity = org.org.activities ? (JSON.parse(org.org.activities) as string[]).slice(0, 2).join(" and ") : "environmental work";

  const subject = `Preliminary satellite observation of vegetation change — ${c.case_ref} (${c.district ?? "Delhi"})`;

  const body = `Dear ${org.org.name},

I am writing on behalf of VAN-RAKSHA, a student-led environmental monitoring project. We map vegetation change in Delhi from open satellite data and share preliminary observations with organisations that work on trees, forests and urban ecology.

We identified ${change} at approximately ${coords}${c.district ? `, ${c.district}` : ""}. The affected area is ${area}. The observation compares Sentinel-2 satellite images from ${c.detection_date}${c.last_observation_date && c.last_observation_date !== c.detection_date ? ` to ${c.last_observation_date}` : ""}. The vegetation index (NDVI) in the comparison window changed from ${before} to ${after}.

Map and evidence record: ${mapUrl}

This finding is preliminary. It comes from satellite imagery only and requires independent verification. It does not establish the cause, the legal status of any activity, or who is responsible, and we do not make any such claim. We are contacting you because your organisation's published work includes ${activity}.

We would be grateful for your help with the following questions:
${tailoredQuestions(org)
  .map((q, i) => `${i + 1}. ${q}`)
  .join("\n")}

If our interpretation is inaccurate, we would welcome a correction. We will record your response as additional evidence, not as proof.

We will not publish your response without your agreement. Please reply to this email if you would like to discuss the observation.

Kind regards,
${opts.senderName}
VAN-RAKSHA — student-led environmental monitoring project
${mapUrl}

--
Data source: Copernicus Sentinel-2 Level-2A via Microsoft Planetary Computer. Detection method: pixel-level NDVI comparison of the same window between two acquisition dates. This message was prepared for human review before any sending.`;

  return { subject, body };
}

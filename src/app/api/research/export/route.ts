import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Export the labelled evaluation rows as CSV so the evaluation can be reproduced in Python. */
export async function GET() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.case_ref, c.environment, c.district, c.detection_date, c.observation_class,
              c.evidence_score, c.uncertainty, c.data_quality, c.ndvi_before, c.ndvi_after, c.delta_ndvi,
              l.label, l.label_source, l.data_provenance AS label_provenance,
              d.features
       FROM cases c
       LEFT JOIN labels l ON l.case_id = c.id
       LEFT JOIN detection_results d ON d.case_id = c.id
       ORDER BY c.case_ref`
    )
    .all() as any[];

  const cols = [
    "case_id", "case_ref", "environment", "district", "detection_date", "observation_class", "evidence_score",
    "uncertainty", "data_quality", "ndvi_before", "ndvi_after", "delta_ndvi", "label", "label_source",
    "label_provenance", "feature_D", "feature_P", "feature_R", "feature_S", "feature_Q",
  ];
  const esc = (v: any) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [cols.join(",")];
  for (const r of rows) {
    const f = r.features ? JSON.parse(r.features) : {};
    lines.push(
      [
        r.id, r.case_ref, r.environment, r.district, r.detection_date, r.observation_class, r.evidence_score,
        r.uncertainty, r.data_quality, r.ndvi_before, r.ndvi_after, r.delta_ndvi, r.label, r.label_source,
        r.label_provenance, f.D, f.P, f.R, f.S, f.Q,
      ]
        .map(esc)
        .join(",")
    );
  }

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="van-raksha-labelled-cases.csv"',
    },
  });
}

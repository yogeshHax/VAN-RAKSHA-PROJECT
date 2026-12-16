import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";
import { REVIEW_STATUSES, CASE_STATUSES } from "@/lib/taxonomy";

const DECISION_TO_REVIEW: Record<string, string> = {
  CONFIRMED: "REVIEWED_CONFIRMED",
  REJECTED: "REVIEWED_REJECTED",
  NEEDS_FIELD_VERIFICATION: "CHANGES_REQUESTED",
  NEEDS_MORE_EVIDENCE: "CHANGES_REQUESTED",
  RECLASSIFIED: "REVIEWED_CONFIRMED",
};

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const { reviewer, decision, rationale, newStatus, observationClass } = body as Record<string, string>;
  if (!reviewer?.trim()) return NextResponse.json({ error: "A reviewer identity is required" }, { status: 400 });
  if (!decision || !DECISION_TO_REVIEW[decision])
    return NextResponse.json({ error: "Unknown decision" }, { status: 400 });
  if (!rationale || rationale.trim().length < 12)
    return NextResponse.json({ error: "A written rationale of at least 12 characters is required" }, { status: 400 });
  if (newStatus && !CASE_STATUSES[newStatus as keyof typeof CASE_STATUSES])
    return NextResponse.json({ error: "Unknown case status" }, { status: 400 });

  const db = getDb();
  const existing = db.prepare("SELECT * FROM cases WHERE id = ?").get(id) as any;
  if (!existing) return NextResponse.json({ error: "Case not found" }, { status: 404 });

  const reviewStatus = DECISION_TO_REVIEW[decision];
  const targetStatus = newStatus || existing.case_status;
  const now = new Date().toISOString();

  db.prepare(
    "INSERT INTO human_reviews (id, case_id, reviewer, decision, rationale, previous_status, new_status, decided_at) VALUES (?,?,?,?,?,?,?,?)"
  ).run(`hr-${crypto.randomUUID()}`, id, reviewer, decision, rationale, existing.case_status, targetStatus, now);

  db.prepare(
    `UPDATE cases SET review_status = ?, case_status = ?, observation_class = COALESCE(?, observation_class),
     updated_at = ? WHERE id = ?`
  ).run(reviewStatus, targetStatus, observationClass || null, now, id);

  addCaseUpdate(
    id,
    reviewer,
    "REVIEW",
    `Reviewer decision: ${decision}. ${rationale}`,
    existing.case_status,
    targetStatus
  );
  audit(reviewer, "REVIEW_RECORDED", "case", id, { decision, reviewStatus, previous: existing.case_status, next: targetStatus });

  return NextResponse.json({
    ok: true,
    reviewStatus,
    reviewStatusLabel: REVIEW_STATUSES[reviewStatus as keyof typeof REVIEW_STATUSES].label,
    caseStatus: targetStatus,
  });
}

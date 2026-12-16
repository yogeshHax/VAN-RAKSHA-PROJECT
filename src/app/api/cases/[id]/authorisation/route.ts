import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";

/**
 * Record the outcome of an authorisation check.
 *
 * The system cannot query a permission API (none exists publicly), so this endpoint records a
 * named reviewer's assessment against a specific record or against the absence of a record.
 * "NO_MATCH_FOUND" never changes the wording into an allegation: the stored status remains
 * "authorisation not found in available records".
 */
const OUTCOMES = [
  "VERIFIED_MATCH",
  "POSSIBLE_MATCH",
  "NO_MATCH_FOUND",
  "UNKNOWN",
  "EXCEPTION_NEEDS_OFFICIAL_VERIFICATION",
];

const OUTCOME_TO_STATUS: Record<string, string> = {
  VERIFIED_MATCH: "VERIFIED_MATCH",
  POSSIBLE_MATCH: "POSSIBLE_MATCH_NEEDS_REVIEW",
  NO_MATCH_FOUND: "NO_MATCH_IN_AVAILABLE_RECORDS",
  UNKNOWN: "AUTHORISATION_UNKNOWN",
  EXCEPTION_NEEDS_OFFICIAL_VERIFICATION: "EXCEPTION_REQUIRES_OFFICIAL_VERIFICATION",
};

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const { outcome, authorisationId, assessedBy, notes, matchDistanceM, overlapPct } = body ?? {};

  if (!OUTCOMES.includes(outcome)) return NextResponse.json({ error: "Unknown outcome" }, { status: 400 });
  if (!assessedBy?.toString().trim())
    return NextResponse.json({ error: "A reviewer identity is required for every authorisation decision" }, { status: 400 });
  if (!notes?.toString().trim() || notes.toString().trim().length < 12)
    return NextResponse.json({ error: "Record what was checked and where (min 12 characters)" }, { status: 400 });

  const db = getDb();
  const c = db.prepare("SELECT * FROM cases WHERE id = ?").get(id) as any;
  if (!c) return NextResponse.json({ error: "Case not found" }, { status: 404 });

  const auth = authorisationId
    ? (db.prepare("SELECT * FROM authorisation_records WHERE id = ?").get(authorisationId) as any)
    : null;

  if (outcome === "VERIFIED_MATCH" && !auth)
    return NextResponse.json(
      { error: "A verified match must reference a specific permission record. None was supplied." },
      { status: 400 }
    );

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO case_authorisation_checks
     (id, case_id, authorisation_id, outcome, match_distance_m, match_area_overlap_pct, assessed_by, assessed_at, notes)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(
    `cac-${crypto.randomUUID()}`,
    id,
    auth?.id ?? null,
    outcome,
    matchDistanceM ?? null,
    overlapPct ?? null,
    assessedBy,
    now,
    notes
  );

  const newStatus = OUTCOME_TO_STATUS[outcome];
  db.prepare("UPDATE cases SET authorisation_status = ?, updated_at = ? WHERE id = ?").run(newStatus, now, id);
  addCaseUpdate(
    id,
    assessedBy,
    "AUTHORISATION",
    `Authorisation check recorded: ${newStatus}. ${notes}`,
    c.case_status,
    c.case_status
  );
  audit(assessedBy, "AUTHORISATION_CHECK", "case", id, { outcome, authorisationId: auth?.id ?? null });

  return NextResponse.json({ ok: true, authorisationStatus: newStatus });
}

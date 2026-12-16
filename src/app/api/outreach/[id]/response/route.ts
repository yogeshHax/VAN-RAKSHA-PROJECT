import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";

/** Record an organisation's reply as additional evidence, not as proof. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as Record<string, any> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  const actor = body.actor as string | undefined;
  if (!actor?.trim()) return NextResponse.json({ error: "A named recorder is required" }, { status: 400 });
  if (!body.information || String(body.information).trim().length < 10)
    return NextResponse.json({ error: "Record what the organisation said (at least 10 characters)" }, { status: 400 });

  const db = getDb();
  const msg = db.prepare("SELECT * FROM outreach_messages WHERE id = ?").get(id) as any;
  if (!msg) return NextResponse.json({ error: "Outreach record not found" }, { status: 404 });
  if (!["SENT", "DELIVERY_CONFIRMED", "RESPONSE_RECEIVED"].includes(msg.status))
    return NextResponse.json(
      { error: `A response can only be recorded for a sent message. Current status: ${msg.status}.` },
      { status: 409 }
    );

  const now = new Date().toISOString();
  const choice = (v: any) => (["YES", "NO", "UNKNOWN"].includes(v) ? v : "UNKNOWN");
  db.prepare(
    `INSERT INTO outreach_responses
     (id, outreach_id, case_id, organisation_id, received_at, recorded_by, recognises_location,
      has_independent_evidence, has_investigated, information, suggested_authority, source_url,
      is_verified, verification_note, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    `ores-${crypto.randomUUID()}`,
    id,
    msg.case_id,
    msg.organisation_id,
    body.receivedAt || now,
    actor,
    choice(body.recognisesLocation),
    choice(body.hasIndependentEvidence),
    choice(body.hasInvestigated),
    String(body.information).trim(),
    body.suggestedAuthority ?? null,
    body.sourceUrl ?? null,
    body.isVerified ? 1 : 0,
    body.verificationNote ?? null,
    now
  );
  db.prepare("UPDATE outreach_messages SET status='RESPONSE_RECEIVED' WHERE id=?").run(id);
  addCaseUpdate(msg.case_id, actor, "NGO_RESPONSE", `Response recorded from ${msg.to_email}: ${String(body.information).slice(0, 180)}`, msg.status, "RESPONSE_RECEIVED");
  audit(actor, "OUTREACH_RESPONSE_RECORDED", "outreach", id, {
    caseId: msg.case_id,
    verified: Boolean(body.isVerified),
  });
  return NextResponse.json({ ok: true, status: "RESPONSE_RECEIVED" });
}

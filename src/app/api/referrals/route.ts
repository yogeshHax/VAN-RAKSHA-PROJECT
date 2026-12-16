import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";

/**
 * Create a referral.
 *
 * There is no outbound transport in this system. Every referral is recorded with
 * channel = 'SIMULATED'; nothing is emailed, posted or transmitted. A referral to a real
 * organisation is refused unless that organisation's record carries recorded referral
 * consent, which can only be entered by a reviewer with a reference to the consent record.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const caseId = body?.caseId?.toString();
  const organisationId = body?.organisationId?.toString();
  const actor = body?.actor?.toString().trim();
  const notes = body?.notes?.toString().trim() || "";

  if (!caseId || !organisationId) return NextResponse.json({ error: "caseId and organisationId are required" }, { status: 400 });
  if (!actor) return NextResponse.json({ error: "An author is required" }, { status: 400 });

  const db = getDb();
  const c = db.prepare("SELECT * FROM cases WHERE id = ?").get(caseId) as any;
  const org = db.prepare("SELECT * FROM organisations WHERE id = ?").get(organisationId) as any;
  if (!c) return NextResponse.json({ error: "Case not found" }, { status: 404 });
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });

  if (!org.referral_consent) {
    return NextResponse.json(
      {
        error:
          "No recorded consent. This system will not send or record a referral to an organisation that has not agreed to receive one.",
        organisation: org.name,
      },
      { status: 409 }
    );
  }

  const now = new Date().toISOString();
  const id = `ref-${crypto.randomUUID()}`;
  db.prepare(
    "INSERT INTO referrals (id, case_id, organisation_id, status, channel, created_at, sent_at, notes) VALUES (?,?,?,?,?,?,?,?)"
  ).run(id, caseId, organisationId, "TEST_SENT", "SIMULATED", now, now, notes);

  const nextStatus = org.type === "GOVERNMENT" ? "REFERRED_TO_AUTHORITY" : "REFERRED_TO_NGO";
  db.prepare("UPDATE cases SET case_status = ?, updated_at = ? WHERE id = ?").run(nextStatus, now, caseId);
  addCaseUpdate(
    caseId,
    actor,
    "REFERRAL",
    `Referral recorded to ${org.name} through the simulated channel. No message left this machine. ${notes}`,
    c.case_status,
    nextStatus
  );
  audit(actor, "REFERRAL_SIMULATED", "case", caseId, { organisationId, organisation: org.name, channel: "SIMULATED" });

  return NextResponse.json({ ok: true, referralId: id, caseStatus: nextStatus, channel: "SIMULATED" });
}

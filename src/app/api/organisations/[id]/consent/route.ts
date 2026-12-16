import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/audit";

/**
 * Record (or withdraw) an organisation's consent to receive referrals.
 * Consent cannot be inferred: a reference to the written consent and the person who
 * recorded it are mandatory, and the change is written to the audit trail.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const consent = Boolean(body?.consent);
  const recordedBy = body?.recordedBy?.toString().trim();
  const reference = body?.reference?.toString().trim();

  if (!recordedBy) return NextResponse.json({ error: "Who recorded this consent?" }, { status: 400 });
  if (!reference || reference.length < 4)
    return NextResponse.json(
      { error: "A reference to the written consent is required (email reference, MoU id, letter number)." },
      { status: 400 }
    );

  const db = getDb();
  const org = db.prepare("SELECT * FROM organisations WHERE id = ?").get(id) as any;
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });
  if (org.type === "SIMULATION")
    return NextResponse.json({ error: "The local simulation sink is not an organisation" }, { status: 400 });

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE organisations SET referral_consent = ?, participation_status = ?, consent_recorded_at = ?,
     last_verified_at = ?, source_note = ? WHERE id = ?`
  ).run(
    consent ? 1 : 0,
    consent ? "AGREED" : "DECLINED",
    now,
    now,
    `${org.source_note ?? ""}\nConsent reference: ${reference} (recorded by ${recordedBy}).`.trim(),
    id
  );
  audit(recordedBy, consent ? "CONSENT_RECORDED" : "CONSENT_WITHDRAWN", "organisation", id, { reference });

  return NextResponse.json({ ok: true, consent, participation: consent ? "AGREED" : "DECLINED" });
}

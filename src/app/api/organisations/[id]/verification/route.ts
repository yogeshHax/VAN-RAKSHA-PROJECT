import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/audit";

/**
 * Record a verification check for an organisation before it can receive a referral.
 *
 * The check is a human act: someone confirms the organisation's public identity, its current
 * coverage and, where applicable, the written consent on file. Nothing is inferred from a website
 * being reachable. The outcome is stored verbatim so later steps can require a VERIFIED record.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const verifiedBy = body?.verifiedBy?.toString().trim();
  const method = body?.method?.toString().trim().toUpperCase();
  const coverage = body?.coverageConfirmed?.toString().trim() ?? "";
  const evidenceRef = body?.evidenceRef?.toString().trim();
  const outcome = body?.outcome?.toString().trim().toUpperCase();
  const notes = body?.notes?.toString().trim() ?? "";

  if (!verifiedBy) return NextResponse.json({ error: "A named reviewer is required" }, { status: 400 });
  if (!["WEBSITE_CHECK", "WRITTEN_CONSENT", "NONE"].includes(method))
    return NextResponse.json({ error: "method must be WEBSITE_CHECK, WRITTEN_CONSENT or NONE" }, { status: 400 });
  if (!["VERIFIED", "UNVERIFIED", "CONFLICT"].includes(outcome))
    return NextResponse.json({ error: "outcome must be VERIFIED, UNVERIFIED or CONFLICT" }, { status: 400 });
  if (!evidenceRef || evidenceRef.length < 4)
    return NextResponse.json(
      { error: "An evidence reference is required (letter or email reference, archive URL, consent id)." },
      { status: 400 }
    );

  const db = getDb();
  const org = db.prepare("SELECT * FROM organisations WHERE id = ?").get(id) as any;
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });
  if (org.type === "SIMULATION")
    return NextResponse.json({ error: "The local simulation sink is not verified as an organisation" }, { status: 400 });

  const now = new Date().toISOString();
  const verificationId = `ov-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO organisation_verifications
      (id, organisation_id, verified_by, verified_at, method, coverage_confirmed, evidence_ref, outcome, notes)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(verificationId, id, verifiedBy, now, method, coverage || null, evidenceRef, outcome, notes || null);

  db.prepare("UPDATE organisations SET last_verified_at = ? WHERE id = ?").run(now, id);
  audit(verifiedBy, "ORGANISATION_VERIFIED", "organisation", id, {
    verificationId,
    method,
    outcome,
    coverage,
    evidenceRef,
  });

  return NextResponse.json({ ok: true, verificationId, outcome });
}

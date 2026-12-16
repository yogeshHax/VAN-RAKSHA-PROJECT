import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";
import { buildOutreachDraft } from "@/lib/outreach";
import { scoreRelevance, precisionInfo } from "@/lib/matching";

/** Create one reviewable email draft for a specific case and organisation. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  const { caseId, organisationId, actor } = body as Record<string, string>;
  if (!actor?.trim()) return NextResponse.json({ error: "A named operator is required" }, { status: 400 });
  if (!caseId || !organisationId)
    return NextResponse.json({ error: "caseId and organisationId are required" }, { status: 400 });

  const db = getDb();
  const c = db
    .prepare(
      `SELECT c.*, z.name AS zone_name, z.code AS zone_code FROM cases c
       LEFT JOIN monitoring_zones z ON z.id = c.zone_id WHERE c.id = ?`
    )
    .get(caseId) as any;
  if (!c) return NextResponse.json({ error: "Case not found" }, { status: 404 });
  const org = db.prepare("SELECT * FROM organisations WHERE id = ? AND type != 'SIMULATION'").get(organisationId) as any;
  if (!org) return NextResponse.json({ error: "Organisation not found" }, { status: 404 });
  if (!org.public_email)
    return NextResponse.json(
      { error: "This organisation has no verified public organisational email address. No draft was created." },
      { status: 409 }
    );

  const duplicate = db
    .prepare("SELECT id, status FROM outreach_messages WHERE case_id = ? AND organisation_id = ? AND to_email = ?")
    .get(caseId, organisationId, org.public_email) as any;
  if (duplicate)
    return NextResponse.json(
      { error: `An outreach record already exists for this case and recipient (${duplicate.status}).`, id: duplicate.id },
      { status: 409 }
    );

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  const relevance = scoreRelevance(org);
  const precision = precisionInfo(org);
  const match = {
    org,
    distanceKm: null,
    distanceMinKm: null,
    distanceMaxKm: null,
    precision: precision.precision,
    uncertaintyM: precision.uncertaintyM,
    distanceQuality: precision.distanceQuality,
    relevanceScore: relevance.score,
    relevanceLabels: relevance.labels,
    reasons: relevance.reasons,
    suggestedRole: relevance.role,
    contactable: org.contact_status === "EMAIL_CONFIRMED_ON_SOURCE",
  };
  const { subject, body: text } = buildOutreachDraft(c, match as any, { baseUrl, senderName: actor });

  const id = `out-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO outreach_messages (id, case_id, organisation_id, to_email, subject, body, status, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(id, caseId, organisationId, org.public_email, subject, text, "DRAFT", actor, now);
  addCaseUpdate(caseId, actor, "OUTREACH", `Email draft prepared for ${org.name} (${org.public_email}); not sent.`, c.case_status, c.case_status);
  audit(actor, "OUTREACH_DRAFT_CREATED", "outreach", id, { caseId, organisationId, to: org.public_email });

  return NextResponse.json({ ok: true, id, status: "DRAFT" });
}

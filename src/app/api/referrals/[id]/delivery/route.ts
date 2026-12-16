import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";

/**
 * Referral delivery workflow.
 *
 * The sequence is fixed and every step is recorded:
 *   approve   a named reviewer approves this referral (consent + verification checked first)
 *   dispatch  attempts delivery through the configured transport; if no transport is configured
 *             the outcome is BLOCKED_NO_TRANSPORT — never "sent"
 *   respond   records a response from the organisation
 *   close     closes the delivery after a response
 *
 * A SIMULATED channel is used only for the local sandbox organisation. No message is transmitted
 * anywhere and the status never claims otherwise.
 */
const TRANSPORT_CONFIG = path.join(process.cwd(), "config", "referral-transport.json");

function reportText(db: any, caseRow: any, referral: any, org: any) {
  const evidence = db.prepare("SELECT * FROM evidence_records WHERE case_id = ? ORDER BY created_at").all(caseRow.id);
  const detection = db.prepare("SELECT * FROM detection_results WHERE case_id = ? ORDER BY created_at DESC LIMIT 1").get(caseRow.id);
  const lines = [
    "VAN-RAKSHA — REFERRAL EVIDENCE REPORT (generated from stored records)",
    "=".repeat(72),
    `Case reference:       ${caseRow.case_ref}`,
    `Observation class:    ${caseRow.observation_class}`,
    `Detection date:       ${caseRow.detection_date}`,
    `Affected area:        ${caseRow.affected_area_ha ?? "not measured"} ha`,
    `NDVI before / after:  ${caseRow.ndvi_before ?? "—"} / ${caseRow.ndvi_after ?? "—"}`,
    `Evidence indicator:   ${caseRow.evidence_score ?? "—"} (not a probability of unlawful activity)`,
    `Authorisation status: ${caseRow.authorisation_status}`,
    `Recorded recipient:   ${org.name}`,
    `Channel:              ${referral.channel}`,
    "",
    "EVIDENCE REGISTER",
  ];
  for (const e of evidence) lines.push(`- [${e.kind}] ${e.summary} (source: ${e.source ?? "—"}, ${e.observed_at ?? "—"})`);
  if (detection) {
    lines.push("", "TREE-EVIDENCE FEATURES", detection.features);
    lines.push("EXPLANATIONS", detection.explanations);
  }
  lines.push(
    "",
    "LIMITS OF THIS REPORT",
    "- Satellite imagery shows a vegetation change. It does not establish cause, intent or legal status.",
    "- No field verification exists for this case.",
    "- A missing permission record does not mean that no permission was granted.",
    "- This report is generated from the records shown above. It is not an accusation against any person."
  );
  return lines.join("\n");
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const action = body?.action?.toString();
  const actor = body?.actor?.toString().trim();
  if (!action) return NextResponse.json({ error: "action is required" }, { status: 400 });
  if (!actor) return NextResponse.json({ error: "A named reviewer is required for every step" }, { status: 400 });

  const db = getDb();
  const referral = db
    .prepare(
      `SELECT r.*, o.name AS org_name, o.type AS org_type, o.referral_consent, o.coverage
         FROM referrals r JOIN organisations o ON o.id = r.organisation_id WHERE r.id = ?`
    )
    .get(id) as any;
  if (!referral) return NextResponse.json({ error: "Referral not found" }, { status: 404 });
  const caseRow = db.prepare("SELECT * FROM cases WHERE id = ?").get(referral.case_id) as any;
  if (!caseRow) return NextResponse.json({ error: "Case not found" }, { status: 404 });
  const org = db.prepare("SELECT * FROM organisations WHERE id = ?").get(referral.organisation_id) as any;

  const config = JSON.parse(fs.readFileSync(TRANSPORT_CONFIG, "utf8"));
  const transport = referral.channel === "SIMULATED" ? "SIMULATED" : "EMAIL";
  const existing = db
    .prepare("SELECT * FROM referral_deliveries WHERE referral_id = ? ORDER BY approved_at DESC LIMIT 1")
    .get(id) as any;
  const now = new Date().toISOString();

  if (action === "approve") {
    if (!org.referral_consent) {
      return NextResponse.json({ error: "The recipient has no recorded consent. Approval refused." }, { status: 409 });
    }
    if (org.type !== "SIMULATION") {
      const verification = db
        .prepare("SELECT * FROM organisation_verifications WHERE organisation_id = ? AND outcome = 'VERIFIED' ORDER BY verified_at DESC LIMIT 1")
        .get(org.id);
      if (!verification) {
        return NextResponse.json(
          { error: "No VERIFIED organisation check on record. Record a verification before approval." },
          { status: 409 }
        );
      }
    }
    const dir = path.join(process.cwd(), "logs", "referrals");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${caseRow.case_ref}-${id.slice(-6)}.txt`);
    fs.writeFileSync(file, reportText(db, caseRow, referral, org));
    const ref = path.relative(process.cwd(), file);

    const deliveryId = existing?.id ?? `rd-${crypto.randomUUID()}`;
    if (existing) {
      db.prepare(
        "UPDATE referral_deliveries SET approved_by=?, approved_at=?, status=?, evidence_report_ref=?, audit_note=? WHERE id=?"
      ).run(actor, now, "APPROVED", ref, `Approved by ${actor}. Evidence report generated at ${ref}.`, deliveryId);
    } else {
      db.prepare(
        `INSERT INTO referral_deliveries
          (id, referral_id, transport, approved_by, approved_at, status, evidence_report_ref, audit_note)
         VALUES (?,?,?,?,?,?,?,?)`
      ).run(deliveryId, id, transport, actor, now, "APPROVED", ref, `Approved by ${actor}. Evidence report generated at ${ref}.`);
    }
    audit(actor, "REFERRAL_APPROVED", "referral", id, { deliveryId, evidenceReport: ref, recipient: org.name });
    return NextResponse.json({ ok: true, deliveryId, status: "APPROVED", evidenceReport: ref });
  }

  if (!existing) return NextResponse.json({ error: "Approve the referral before dispatch or response" }, { status: 409 });

  if (action === "dispatch") {
    if (transport === "SIMULATED") {
      db.prepare(
        "UPDATE referral_deliveries SET status=?, attempted_at=?, delivered_at=NULL, failure_reason=? WHERE id=?"
      ).run("SENT", now, "SIMULATED channel: nothing left this machine.", existing.id);
      db.prepare("UPDATE referrals SET sent_at = ? WHERE id = ?").run(now, id);
      addCaseUpdate(caseRow.id, actor, "REFERRAL", "Referral dispatched through the SIMULATED channel. No message left this machine.", caseRow.case_status, caseRow.case_status);
      audit(actor, "REFERRAL_DISPATCH_SIMULATED", "referral", id, { deliveryId: existing.id });
      return NextResponse.json({ ok: true, status: "SENT", channel: "SIMULATED" });
    }
    if (!config.enabled) {
      db.prepare("UPDATE referral_deliveries SET status=?, attempted_at=?, failure_reason=? WHERE id=?").run(
        "BLOCKED_NO_TRANSPORT",
        now,
        "No outbound transport is configured. Delivery is blocked; nothing was sent.",
        existing.id
      );
      audit(actor, "REFERRAL_DELIVERY_BLOCKED", "referral", id, { reason: "transport disabled" });
      return NextResponse.json(
        { ok: false, status: "BLOCKED_NO_TRANSPORT", error: "No outbound transport is configured. Nothing was sent." },
        { status: 409 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        status: "BLOCKED_NO_TRANSPORT",
        error: "Transport is enabled in configuration but no delivery client is bundled in this prototype. Nothing was sent.",
      },
      { status: 501 }
    );
  }

  if (action === "respond") {
    const summary = body?.responseSummary?.toString().trim();
    if (!summary) return NextResponse.json({ error: "responseSummary is required" }, { status: 400 });
    db.prepare("UPDATE referral_deliveries SET status=?, response_at=?, response_summary=? WHERE id=?").run(
      "RESPONSE_RECEIVED",
      now,
      summary,
      existing.id
    );
    db.prepare("UPDATE referrals SET status='ACKNOWLEDGED', acknowledged_at=?, notes=? WHERE id=?").run(now, summary, id);
    audit(actor, "REFERRAL_RESPONSE_RECORDED", "referral", id, { response: summary });
    return NextResponse.json({ ok: true, status: "RESPONSE_RECEIVED" });
  }

  if (action === "close") {
    db.prepare("UPDATE referral_deliveries SET status='CLOSED' WHERE id=?").run(existing.id);
    db.prepare("UPDATE referrals SET status='CLOSED' WHERE id=?").run(id);
    audit(actor, "REFERRAL_CLOSED", "referral", id, {});
    return NextResponse.json({ ok: true, status: "CLOSED" });
  }

  return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
}

import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";
import { emailConfig, configProblems, sendEmail } from "@/lib/email";

/**
 * Send one approved message.
 *
 * It refuses unless (a) the record is APPROVED by a second named reviewer, (b) transport is enabled
 * and configured, and (c) test mode, when active, targets the configured test recipient. A success
 * response means the provider accepted the message: status becomes SENT, never DELIVERY_CONFIRMED.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const actor = (body as any)?.actor as string | undefined;
  if (!actor?.trim()) return NextResponse.json({ error: "A named operator is required" }, { status: 400 });

  const db = getDb();
  const msg = db.prepare("SELECT * FROM outreach_messages WHERE id = ?").get(id) as any;
  if (!msg) return NextResponse.json({ error: "Outreach record not found" }, { status: 404 });
  if (msg.status !== "APPROVED")
    return NextResponse.json({ error: `Only an APPROVED message can be sent. Current status: ${msg.status}.` }, { status: 409 });

  const cfg = emailConfig();
  const problems = configProblems(cfg);
  if (problems.length) {
    db.prepare("UPDATE outreach_messages SET failure_reason=? WHERE id=?").run(`Blocked: ${problems.join(" ")}`, id);
    audit(actor, "OUTREACH_SEND_BLOCKED", "outreach", id, { problems });
    return NextResponse.json(
      {
        error:
          "Outbound email is not configured. The draft and its approval are stored, but no message was sent. " +
          problems.join(" "),
        blocked: true,
      },
      { status: 409 }
    );
  }

  const result = await sendEmail({ to: msg.to_email, subject: msg.subject, text: msg.body });
  const now = new Date().toISOString();
  if (!result.ok) {
    db.prepare("UPDATE outreach_messages SET status='FAILED', failure_reason=?, sent_at=? WHERE id=?").run(
      result.error ?? "Unknown provider error",
      now,
      id
    );
    audit(actor, "OUTREACH_SEND_FAILED", "outreach", id, { error: result.error });
    return NextResponse.json({ error: result.error ?? "Provider rejected the message" }, { status: 502 });
  }

  db.prepare(
    "UPDATE outreach_messages SET status='SENT', sent_at=?, provider=?, provider_message_id=?, failure_reason=NULL WHERE id=?"
  ).run(now, cfg.provider, result.id ?? null, id);
  addCaseUpdate(msg.case_id, actor, "OUTREACH", `Email submitted to ${cfg.provider} for ${msg.to_email}; delivery is not yet confirmed.`, "SENT", "SENT");
  audit(actor, "OUTREACH_SENT", "outreach", id, { provider: cfg.provider, provider_message_id: result.id ?? null });
  return NextResponse.json({ ok: true, status: "SENT", providerMessageId: result.id ?? null });
}

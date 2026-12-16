import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/audit";
import { emailConfig } from "@/lib/email";

/**
 * Provider delivery webhook.
 *
 * Delivery is upgraded only when a shared secret matches and the provider message id is the one
 * stored for the outreach record. Without a configured secret every request is rejected, so the
 * application cannot claim a delivery that the provider never confirmed.
 */
export async function POST(req: Request) {
  const cfg = emailConfig();
  const provided = req.headers.get("x-vr-webhook-secret");
  if (!cfg.webhookSecret || provided !== cfg.webhookSecret)
    return NextResponse.json({ error: "Webhook secret is not configured or does not match" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as any;
  const messageId = body?.messageId ?? body?.data?.email_id;
  const event = String(body?.event ?? body?.type ?? "").toLowerCase();
  if (!messageId || !event) return NextResponse.json({ error: "messageId and event are required" }, { status: 400 });

  const db = getDb();
  const msg = db.prepare("SELECT * FROM outreach_messages WHERE provider_message_id = ?").get(messageId) as any;
  if (!msg) return NextResponse.json({ error: "Unknown provider message id" }, { status: 404 });

  const now = new Date().toISOString();
  if (/delivered/.test(event)) {
    db.prepare("UPDATE outreach_messages SET status='DELIVERY_CONFIRMED', delivery_confirmed_at=? WHERE id=?").run(now, msg.id);
    audit("provider-webhook", "OUTREACH_DELIVERY_CONFIRMED", "outreach", msg.id, { messageId, event });
  } else if (/bounce|complaint|failed/.test(event)) {
    db.prepare("UPDATE outreach_messages SET status='FAILED', failure_reason=? WHERE id=?").run(`Provider event: ${event}`, msg.id);
    audit("provider-webhook", "OUTREACH_DELIVERY_FAILED", "outreach", msg.id, { messageId, event });
  }
  return NextResponse.json({ ok: true });
}

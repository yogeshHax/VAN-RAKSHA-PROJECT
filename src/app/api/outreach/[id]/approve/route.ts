import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";

/** Human approval of a specific draft. Approval does not send anything. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const actor = (body as any)?.actor as string | undefined;
  if (!actor?.trim()) return NextResponse.json({ error: "A named approver is required" }, { status: 400 });

  const db = getDb();
  const msg = db.prepare("SELECT * FROM outreach_messages WHERE id = ?").get(id) as any;
  if (!msg) return NextResponse.json({ error: "Outreach record not found" }, { status: 404 });
  if (!["DRAFT", "AWAITING_APPROVAL"].includes(msg.status))
    return NextResponse.json({ error: `This message is ${msg.status} and cannot be approved again.` }, { status: 409 });
  if (actor.trim() === msg.created_by)
    return NextResponse.json(
      { error: "The person who prepared the draft cannot also approve it. A second named reviewer is required." },
      { status: 409 }
    );

  const now = new Date().toISOString();
  db.prepare("UPDATE outreach_messages SET status='APPROVED', approved_by=?, approved_at=? WHERE id=?").run(
    actor,
    now,
    id
  );
  addCaseUpdate(msg.case_id, actor, "OUTREACH", `Email approved for sending to ${msg.to_email}. Nothing has been transmitted yet.`, "APPROVED", "APPROVED");
  audit(actor, "OUTREACH_APPROVED", "outreach", id, { caseId: msg.case_id, to: msg.to_email });
  return NextResponse.json({ ok: true, status: "APPROVED" });
}

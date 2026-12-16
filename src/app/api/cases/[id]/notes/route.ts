import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { audit, addCaseUpdate } from "@/lib/audit";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const actor = (body?.actor ?? "").toString().trim();
  const note = (body?.note ?? "").toString().trim();
  if (!actor) return NextResponse.json({ error: "An author is required" }, { status: 400 });
  if (note.length < 4) return NextResponse.json({ error: "Note is too short" }, { status: 400 });

  const db = getDb();
  const existing = db.prepare("SELECT * FROM cases WHERE id = ?").get(id) as any;
  if (!existing) return NextResponse.json({ error: "Case not found" }, { status: 404 });

  addCaseUpdate(id, actor, "NOTE", note, existing.case_status, existing.case_status);
  db.prepare("UPDATE cases SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  audit(actor, "NOTE_ADDED", "case", id, { length: note.length });

  return NextResponse.json({ ok: true });
}

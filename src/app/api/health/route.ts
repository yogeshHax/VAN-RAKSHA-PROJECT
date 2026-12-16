import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    const cases = (db.prepare("SELECT COUNT(*) c FROM cases").get() as any).c;
    const zones = (db.prepare("SELECT COUNT(*) c FROM monitoring_zones").get() as any).c;
    return NextResponse.json({ ok: true, database: "sqlite", cases, zones, time: new Date().toISOString() });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

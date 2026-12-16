import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Reports the real state of the analysis service and the last ingestion run. Never invents progress. */
export async function GET() {
  const db = getDb();
  const runs = db.prepare("SELECT * FROM ingest_runs ORDER BY started_at DESC LIMIT 5").all() as any[];
  const obs = db
    .prepare(`SELECT source, COUNT(*) AS n, MIN(acquired_at) AS first, MAX(acquired_at) AS latest
      FROM observations GROUP BY source`)
    .all() as any[];

  const base = process.env.ANALYSIS_SERVICE_URL ?? "http://127.0.0.1:8000";
  let service: { available: boolean; detail: string; version?: string; rasterio?: string } = {
    available: false,
    detail: "Analysis service not reachable",
  };
  try {
    const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500), cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      service = { available: true, detail: "FastAPI analysis service online", version: json.version, rasterio: json.rasterio };
    } else {
      service = { available: false, detail: `Analysis service responded HTTP ${res.status}` };
    }
  } catch (e) {
    service = {
      available: false,
      detail: `No analysis service at ${base}. Start it with: py -m uvicorn backend.app.main:app --port 8000`,
    };
  }

  return NextResponse.json({
    service,
    runs,
    observations: obs,
    satelliteDataIngested: obs.length > 0,
    note: obs.length
      ? "Observations listed here were produced by a real ingestion run."
      : "No satellite observation has been ingested. Nothing on the map is presented as live satellite monitoring.",
  });
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

interface Status {
  service: { available: boolean; detail: string; version?: string; rasterio?: string };
  runs: any[];
  observations: any[];
  satelliteDataIngested: boolean;
  note: string;
}

export function PipelineStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/pipeline/status", { cache: "no-store" });
      setStatus(await res.json());
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 ${status?.service.available ? "bg-canopy" : "bg-alert"}`} />
          <div>
            <div className="text-[11.5px] text-ink">
              {loading ? "Checking analysis service…" : status?.service.available ? "Analysis service online" : "Analysis service offline"}
            </div>
            <div className="text-[10px] leading-snug text-ink-3">{status?.service.detail ?? ""}</div>
          </div>
        </div>
        <button type="button" onClick={load} className="btn btn-ghost h-[24px] px-1.5 text-[10.5px]" disabled={loading}>
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} /> refresh
        </button>
      </div>

      <div className="border border-line bg-surface-2/40 p-2">
        <div className="label-xs">Satellite observations in database</div>
        {status?.observations.length ? (
          <ul className="mt-1 space-y-1">
            {status.observations.map((o, i) => (
              <li key={i} className="flex justify-between text-[10.5px]">
                <span className="text-ink-2">{o.source}</span>
                <span className="mono text-ink-3">
                  {o.n} · {String(o.first).slice(0, 10)} → {String(o.latest).slice(0, 10)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[10.5px] leading-snug text-watch">
            None. The Sentinel-2 pipeline has not been executed against Delhi, so no vegetation index, before/after view or
            change layer is derived from imagery.
          </p>
        )}
      </div>

      <div>
        <div className="label-xs mb-1">Ingestion runs</div>
        {status?.runs.length ? (
          <ul className="space-y-1">
            {status.runs.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-2 border-b border-line/50 pb-1 text-[10.5px]">
                <div className="min-w-0">
                  <div className="text-ink-2">{r.pipeline}</div>
                  <div className="text-[9.5px] leading-snug text-ink-3">{r.message}</div>
                </div>
                <span className="mono shrink-0 text-[9.5px] text-ink-3">{r.status}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[10.5px] text-ink-3">No ingestion runs recorded.</p>
        )}
      </div>

      <p className="text-[10px] leading-snug text-ink-3">
        The analysis service is a local FastAPI process (rasterio / NumPy) used for index computation and pipeline execution.
        Start it with <span className="mono">py -m uvicorn backend.app.main:app --port 8000</span>. The web application does
        not require it to run; it degrades to explicit empty states.
      </p>
    </div>
  );
}

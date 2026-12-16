import { Panel, Badge, EmptyState } from "@/components/ui";
import { getReliabilityChecks } from "@/lib/queries";
import { fmtDate, fmtInt } from "@/lib/format";

/**
 * The two-run ingestion reliability test, as recorded by scripts/ingestion-reliability.mjs.
 * Every check below is computed from database rows; a failed check is displayed as failed.
 */
export function IngestionReliability({ className }: { className?: string }) {
  const runs = getReliabilityChecks();
  const latest = runs[0];

  return (
    <Panel
      className={className}
      title="Ingestion reliability"
      subtitle="Two sequential runs over the same zones and window — did the second duplicate anything?"
      actions={
        latest ? (
          <Badge tone={latest.verdict === "PASS" ? "ok" : latest.verdict === "FAIL" ? "alert" : "watch"}>
            {latest.verdict}
          </Badge>
        ) : (
          <Badge tone="watch">not tested</Badge>
        )
      }
      dense
    >
      {!latest ? (
        <div className="p-2.5">
          <EmptyState compact title="No reliability test recorded">
            Run <span className="mono">npm run ingest:reliability</span> to execute the pipeline twice and check for
            duplicates.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-2 p-2.5">
          <div className="grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2">
            <Row k="Run at" v={fmtDate(latest.run_at, true)} />
            <Row
              k="Observations (before → run 1 → run 2)"
              v={`${fmtInt(latest.observations_before)} → ${fmtInt(latest.observations_after_first)} → ${fmtInt(
                latest.observations_after_second
              )}`}
            />
            <Row
              k="Duplicate (zone, scene, acquisition) groups"
              v={`${latest.duplicates_before} → ${latest.duplicates_after_first} → ${latest.duplicates_after_second}`}
            />
            <Row
              k="Rows added by the second run"
              v={`${latest.duplicate_rows_created}`}
            />
            <Row
              k="Scenes found / processed (first run)"
              v={`${fmtInt(latest.scenes_found)} / ${fmtInt(latest.scenes_processed)}`}
            />
            <Row
              k="Config"
              v={
                latest.config
                  ? `${latest.config.state}, ${latest.config.zones} zone(s), cloud ≤ ${latest.config.maxCloud}%, ${latest.config.dateFrom} → ${latest.config.dateTo}`
                  : "—"
              }
            />
          </div>

          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Result</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {latest.checks.map((c: any) => (
                  <tr key={c.id} className="align-top">
                    <td className="mono text-[10px] text-ink-2">{c.id}</td>
                    <td>
                      <Badge tone={c.pass ? "ok" : "alert"}>{c.pass ? "pass" : "fail"}</Badge>
                    </td>
                    <td className="text-[10px] leading-snug text-ink-3">{c.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-[10px] leading-snug text-ink-3">{latest.notes}</p>
          {runs.length > 1 && (
            <div className="mono text-[9.5px] text-ink-3">
              earlier test{latest ? "s" : ""}: {runs.slice(1).map((r) => `${fmtDate(r.run_at)} ${r.verdict}`).join(" · ")}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/50 py-1 last:border-0">
      <span className="shrink-0 text-ink-3">{k}</span>
      <span className="min-w-0 text-right text-ink">{v}</span>
    </div>
  );
}

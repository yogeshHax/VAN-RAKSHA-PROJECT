import { Panel, Badge, EmptyState } from "@/components/ui";
import { getCoverageSnapshots } from "@/lib/queries";
import { fmtDate, fmtInt } from "@/lib/format";

/**
 * Per-state coverage, as computed by scripts/coverage-report.mjs from stored observations.
 * A state row exists for every registered state; PROCESSED is written only when at least one
 * REAL_OBSERVATION was ingested inside it, so a registered boundary never appears as monitoring.
 */
export function CoverageDetail({ className }: { className?: string }) {
  const { at, rows } = getCoverageSnapshots();
  const processed = rows.filter((r) => r.processing_status === "PROCESSED");
  const registered = rows.filter((r) => r.processing_status !== "PROCESSED");

  return (
    <Panel
      className={className}
      title="State and district coverage"
      subtitle="Computed from stored observations by npm run coverage:report"
      actions={
        at ? (
          <Badge tone="watch">
            {processed.length} processed · {rows.length - processed.length} registered only
          </Badge>
        ) : (
          <Badge tone="watch">not computed</Badge>
        )
      }
      dense
    >
      {rows.length === 0 ? (
        <div className="p-2.5">
          <EmptyState compact title="No coverage snapshot">
            Run <span className="mono">npm run coverage:report</span> to compute it from the database.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-2 p-2.5">
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>State / UT</th>
                  <th>Status</th>
                  <th className="text-right">Zones observed</th>
                  <th className="text-right">Districts</th>
                  <th className="text-right">Observations</th>
                  <th className="text-right">Dates</th>
                  <th>Acquisition range</th>
                  <th>Sources</th>
                  <th>Known gaps</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="text-[11px] text-ink">
                      {r.state_name}
                      <div className="mono text-[9px] text-ink-3">{r.state_code}</div>
                    </td>
                    <td>
                      <Badge tone={r.processing_status === "PROCESSED" ? "ok" : "neutral"}>
                        {r.processing_status.replaceAll("_", " ").toLowerCase()}
                      </Badge>
                    </td>
                    <td className="mono text-right text-[10px]">
                      {r.zones_observed} / {r.zones_configured}
                    </td>
                    <td className="mono text-right text-[10px]">
                      {r.districts_observed} / {r.districts_configured}
                    </td>
                    <td className="mono text-right text-[10px]">{fmtInt(r.observations)}</td>
                    <td className="mono text-right text-[10px]">{r.acquisition_dates}</td>
                    <td className="text-[9.5px] text-ink-2">
                      {r.first_at ? `${fmtDate(r.first_at)} → ${fmtDate(r.last_at)}` : "no acquisition"}
                    </td>
                    <td className="text-[9.5px] text-ink-3">{r.sources ?? "—"}</td>
                    <td className="max-w-[300px] text-[9.5px] leading-snug text-ink-3">{r.known_gaps}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-l-2 border-watch/60 pl-2 text-[10px] leading-snug text-ink-2">
            A row is PROCESSED only when it holds at least one observation with provenance
            REAL_OBSERVATION. {registered.length} state(s) are registered without observations and produce no monitoring
            statistic. District coverage counts the districts that contain at least one observed zone, not every district
            polygon on the map.
          </p>
          {at && <div className="mono text-[9.5px] text-ink-3">snapshot computed {fmtDate(at, true)}</div>}
        </div>
      )}
    </Panel>
  );
}

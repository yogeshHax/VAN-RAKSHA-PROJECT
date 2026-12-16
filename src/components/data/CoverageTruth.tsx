import { Panel, Badge } from "@/components/ui";
import { getCoverageTruth } from "@/lib/queries";
import { fmtDate, fmtInt } from "@/lib/format";

/**
 * States, in one place and from database rows only, what the platform actually covers.
 * A national outline on a map would not mean national monitoring; this panel says so.
 */
export function CoverageTruth({ className }: { className?: string }) {
  const c = getCoverageTruth();
  const observedStates = c.byState.filter((s) => Number(s.observations) > 0);
  const registeredOnly = c.byState.filter((s) => Number(s.observations) === 0);
  const covered = observedStates.map((s) => s.code);
  const hasData = (c.obs.real_n ?? 0) > 0;
  const bbox = c.bbox;
  const lastRun = c.lastIngest;

  return (
    <Panel
      className={className}
      title="Coverage extent and freshness"
      subtitle="Computed from the observations actually stored — not from a boundary drawn on the map"
      actions={
        <Badge tone="watch">
          {observedStates.length} state / UT with observations · not India-wide
        </Badge>
      }
      dense
    >
      <div className="space-y-2 p-2.5 text-[11px]">
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <Row
            k="Covered state / UT"
            v={observedStates.length ? `${observedStates.map((s) => s.name).join(", ")} (${covered.join(", ")})` : "none with observations"}
          />
          <Row k="States / UTs with observations" v={`${observedStates.length} of ${c.statesInRelease}`} />
          <Row
            k="Registered, no observations"
            v={registeredOnly.length ? registeredOnly.map((s) => s.name).join(", ") : "none"}
          />
          <Row k="Districts in region definition" v={fmtInt(c.districts.n)} />
          <Row k="Zones with real observations" v={`${fmtInt(c.zonesWithObs.n)} of ${fmtInt(c.zones.n)}`} />
          <Row
            k="Observation dates"
            v={hasData ? `${c.obs.dates} date(s) · ${fmtDate(c.obs.first_at)} → ${fmtDate(c.obs.last_at)}` : "none"}
          />
          <Row k="Processed observations" v={`${fmtInt(c.obs.real_n)} from ${fmtInt(c.obs.scenes)} scene(s)`} />
        </div>

        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th>State / UT</th>
                <th className="text-right">Zones observed</th>
                <th className="text-right">Observations</th>
                <th className="text-right">Months</th>
                <th>Acquisition range</th>
                <th>Source</th>
                <th>Known gaps</th>
              </tr>
            </thead>
            <tbody>
              {c.byState.map((s) => {
                const observed = Number(s.observations) > 0;
                const unobservedZones = Number(s.zones) - Number(s.observed_zones || 0);
                return (
                  <tr key={s.code} className="align-top">
                    <td className="text-[10.5px] text-ink">
                      {s.name}
                      <div className="mono text-[9px] text-ink-3">{s.code}</div>
                    </td>
                    <td className="mono text-right text-[10px]">
                      {observed ? `${s.observed_zones} of ${s.zones}` : `0 of ${s.zones}`}
                    </td>
                    <td className="mono text-right text-[10px]">{observed ? fmtInt(s.observations) : "—"}</td>
                    <td className="mono text-right text-[10px]">{observed ? s.months : "—"}</td>
                    <td className="text-[9.5px] text-ink-2">
                      {observed ? `${fmtDate(s.first_at)} → ${fmtDate(s.last_at)}` : "no acquisition"}
                    </td>
                    <td className="text-[9.5px] text-ink-3">{observed ? s.sources ?? "—" : "—"}</td>
                    <td className="text-[9.5px] text-ink-3">
                      {observed
                        ? `${unobservedZones} configured zone(s) never observed`
                        : "none — area registered only"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {hasData && bbox?.w != null && (
          <div className="mono text-[10px] leading-snug text-ink-3">
            observed extent: {Number(bbox.s).toFixed(4)}°N, {Number(bbox.w).toFixed(4)}°E → {Number(bbox.n).toFixed(4)}°N,{" "}
            {Number(bbox.e).toFixed(4)}°E
          </div>
        )}

        <div className="border-l-2 border-watch/60 pl-2 text-[10.5px] leading-snug text-ink-2">
          <b>No national coverage is claimed.</b>{" "}
          {observedStates.length
            ? `Every ingested observation lies inside ${observedStates.map((s) => s.name).join(", ")}.`
            : "No ingested observation exists yet, so no monitoring is claimed anywhere."}{" "}
          The database holds no observation for the other {Math.max(0, c.statesInRelease - covered.length)} states and union
          territories, so no marker, polygon or statistic on this platform represents monitoring there. A registered or
          displayed boundary is never coverage.
        </div>

        <div className="text-[10px] leading-snug text-ink-3">
          <b>Periodically updated, not live.</b> Sentinel-2 revisits about every 5 days, but this database reflects discrete
          ingestion runs.{" "}
          {lastRun
            ? `Last successful ingestion: ${fmtDate(lastRun.finished_at ?? lastRun.started_at, true)} (${fmtInt(
                lastRun.scenes_processed ?? 0
              )} zone-scene reads).`
            : "No ingestion run has succeeded, so no observation-derived value is available."}{" "}
          Zone comparisons performed: {fmtInt(c.assessments.n)} · real disturbance candidates: {fmtInt(c.candidates.n)}.
        </div>
      </div>
    </Panel>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/50 py-1 last:border-0">
      <span className="shrink-0 text-ink-3">{k}</span>
      <span className="min-w-0 truncate text-right text-ink">{v}</span>
    </div>
  );
}

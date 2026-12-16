import { Panel, Badge } from "@/components/ui";
import { listSeasonalBaselines } from "@/lib/queries";
import { fmtInt, fmtNum, fmtDate } from "@/lib/format";

const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

/**
 * The month-of-year baseline, drawn only from stored REAL_OBSERVATION sums.
 *
 * A seasonal curve is only as good as its coverage, so months without a clear acquisition are
 * rendered as empty slots rather than interpolated. Nothing here is a forecast.
 */
export function SeasonalBaseline({ className }: { className?: string }) {
  const rows = listSeasonalBaselines();
  const ndvi = rows.filter((r) => r.index_name === "NDVI" && r.mean_value != null);
  const indices = Array.from(new Set(rows.map((r) => r.index_name as string))).sort();

  if (!rows.length) {
    return (
      <Panel
        className={className}
        title="Seasonal baseline"
        subtitle="Month-of-year index climatology from real acquisitions"
        actions={<Badge tone="watch">not built</Badge>}
        dense
      >
        <div className="p-2.5 text-[11px] leading-snug text-ink-2">
          No seasonal baseline has been computed. A two-date comparison cannot separate a real
          canopy decline from the normal seasonal drawdown, so no seasonal claim is made. Build the
          time series with <span className="mono">npm run pipeline:baseline</span>, then{" "}
          <span className="mono">npm run db:baseline</span>.
        </div>
      </Panel>
    );
  }

  const zoneIds = Array.from(new Set(ndvi.map((r) => r.zone_id as string)));
  const values = ndvi.map((r) => Number(r.mean_value));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;

  const byZone = zoneIds.map((id) => {
    const zr = ndvi.filter((r) => r.zone_id === id);
    const months = new Map(zr.map((r) => [Number(r.calendar_month), r]));
    const obs = zr.reduce((a, r) => a + (r.observation_count ?? 0), 0);
    const multi = zr.filter((r) => (r.observation_count ?? 0) >= 2).length;
    return {
      id,
      code: zr[0].zone_code as string,
      name: zr[0].zone_name as string,
      environment: zr[0].environment as string,
      months,
      obs,
      multi,
      last: zr.map((r) => r.last_observation_at as string).sort().slice(-1)[0],
    };
  });

  const totalMonths = ndvi.length;

  return (
    <Panel
      className={className}
      title="Seasonal baseline"
      subtitle="Month-of-year index means computed from stored Sentinel-2 observations — gaps are left empty"
      actions={<Badge tone="info">{indices.join(" / ")}</Badge>}
      dense
    >
      <div className="space-y-2 p-2.5 text-[11px]">
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-3">
          <Row k="Zones with a baseline" v={`${fmtInt(byZone.length)}`} />
          <Row k="Zone-month rows" v={`${fmtInt(totalMonths)} NDVI`} />
          <Row k="Months with 2+ acquisitions" v={fmtInt(ndvi.filter((r) => (r.observation_count ?? 0) >= 2).length)} />
        </div>

        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th>Zone</th>
                <th className="w-[210px]">NDVI by calendar month</th>
                <th className="text-right">Months</th>
                <th className="text-right">Acq.</th>
              </tr>
            </thead>
            <tbody>
              {byZone.map((z) => (
                <tr key={z.id} className="align-middle">
                  <td className="text-[10.5px]">
                    <div className="text-ink">{z.name}</div>
                    <div className="text-[9.5px] text-ink-3">
                      {z.code} · {z.environment.toLowerCase()} · latest {fmtDate(z.last)}
                    </div>
                  </td>
                  <td>
                    <div className="flex items-end gap-[2px]" aria-label={`NDVI seasonal profile for ${z.name}`}>
                      {MONTHS.map((label, i) => {
                        const row = z.months.get(i + 1);
                        const v = row ? Number(row.mean_value) : null;
                        const h = v == null ? 3 : 6 + Math.round(((v - lo) / span) * 22);
                        return (
                          <div
                            key={i}
                            className="flex w-[14px] flex-col items-center gap-[2px]"
                            title={
                              row
                                ? `${label}: NDVI ${fmtNum(v, 3)} (n=${row.observation_count})`
                                : `${label}: no clear acquisition — gap`
                            }
                          >
                            <div
                              className={`w-full ${v == null ? "bg-line" : (row.observation_count ?? 0) >= 2 ? "bg-canopy/80" : "bg-canopy/40"}`}
                              style={{ height: `${h}px` }}
                            />
                            <span className="text-[8px] leading-none text-ink-3">{label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </td>
                  <td className="mono text-right text-[10px] text-ink-2">{z.months.size}/12</td>
                  <td className="mono text-right text-[10px] text-ink-2">{z.obs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border-l-2 border-watch/60 pl-2 text-[10.5px] leading-snug text-ink-2">
          <b>Descriptive, not predictive.</b> Each bar is the mean of that calendar month across the
          acquisitions actually ingested, so a month with a single clear scene is provisional. Empty
          slots are months with no usable scene (monsoon cloud) — they are not zero, and nothing is
          interpolated. A decline should be read against the same month here before any disturbance
          claim is made.
        </div>
      </div>
    </Panel>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/50 py-1">
      <span className="shrink-0 text-ink-3">{k}</span>
      <span className="min-w-0 truncate text-right text-ink">{v}</span>
    </div>
  );
}

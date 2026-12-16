import Link from "next/link";
import { PageHeader, Panel, Badge, EmptyState, Notice, Stat } from "@/components/ui";
import { listRestorationSites } from "@/lib/queries";
import { RecoveryChart } from "@/components/charts/LazyCharts";
import { fmtDate, fmtHa, fmtInt, fmtNum } from "@/lib/format";
import { TERMINOLOGY_NOTES } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";


const FOLLOW_UP_DAYS = 90;

export default function RestorationPage() {
  const sites = listRestorationSites();
  const totalPlanted = sites.reduce((a, s) => a + (s.planted_count ?? 0), 0);
  const verified = sites.filter((s) => s.verification_status === "FIELD_VERIFIED").length;
  const now = Date.now();

  const rows = sites.map((s) => {
    const obs = s.observations ?? [];
    const last = obs[obs.length - 1];
    const chart = obs.map((o: any) => ({
      date: fmtDate(o.observed_at),
      ndvi: o.ndvi,
      canopy: o.canopy_cover_pct,
    }));
    const due = last ? new Date(new Date(last.observed_at).getTime() + FOLLOW_UP_DAYS * 86400000) : null;
    return { site: s, obs, last, chart, due, overdue: due ? due.getTime() < now : false };
  });

  return (
    <div className="page">
      <PageHeader
        eyebrow="Operations · Restoration monitoring"
        title="Restoration & vegetation recovery"
        description="Longitudinal tracking of sites where disturbance was recorded and an intervention was reported. Remote recovery indicators are shown exactly as that — indicators — because planting counts are not surviving trees and greening is not ecological restoration."
      >
        <Badge tone="neutral">{sites.length} sites</Badge>
        <Badge tone="watch">{verified} field verified</Badge>
      </PageHeader>

      <Notice tone="watch" title="Wording is deliberate">
        {TERMINOLOGY_NOTES.restoration} A rising NDVI series below is labelled a <em>vegetation recovery indicator</em>; it is
        not evidence of tree survival, species composition or ecosystem function.
      </Notice>

      <div className="grid grid-cols-2 gap-x-6 gap-y-7 md:grid-cols-4">
        <Stat label="Restoration sites" value={fmtInt(sites.length)} hint="linked to a disturbance case where possible" />
        <Stat label="Reported plantings" value={fmtInt(totalPlanted)} hint="reported count, not survival" />
        <Stat label="Follow-up observations" value={fmtInt(sites.reduce((a, s) => a + (s.observations?.length ?? 0), 0))} hint="all from demonstration records" />
        <Stat label="Field verified sites" value={fmtInt(verified)} hint="requires documented ground observation" tone={verified ? "canopy" : "watch"} />
      </div>

      {sites.length === 0 ? (
        <EmptyState title="No restoration sites tracked">
          A restoration site is created after a disturbance case and a reported intervention. No site exists in this database.
        </EmptyState>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {rows.map(({ site, obs, last, chart, due, overdue }) => (
            <Panel
              key={site.id}
              title={site.name}
              subtitle={`${site.environment === "FOREST" ? "Forest" : "Urban"} · ${site.district ?? "district unknown"} · ${fmtHa(site.area_ha)}`}
              actions={
                <Badge tone={site.verification_status === "FIELD_VERIFIED" ? "ok" : "watch"}>
                  {site.verification_status.replaceAll("_", " ").toLowerCase()}
                </Badge>
              }
              dense
            >
              <div className="space-y-2 p-2.5">
                <div className="grid grid-cols-2 gap-x-4 text-[11px]">
                  <div className="flex justify-between border-b border-line/50 py-1">
                    <span className="text-ink-3">Disturbance</span>
                    <span>{fmtDate(site.disturbance_date)}</span>
                  </div>
                  <div className="flex justify-between border-b border-line/50 py-1">
                    <span className="text-ink-3">Activity</span>
                    <span className="max-w-[150px] truncate text-right">{site.activity}</span>
                  </div>
                  <div className="flex justify-between border-b border-line/50 py-1">
                    <span className="text-ink-3">Planted (reported)</span>
                    <span className="mono">{fmtInt(site.planted_count)}</span>
                  </div>
                  <div className="flex justify-between border-b border-line/50 py-1">
                    <span className="text-ink-3">Species</span>
                    <span className="max-w-[150px] truncate text-right">{site.planted_species ?? "—"}</span>
                  </div>
                  <div className="flex justify-between border-b border-line/50 py-1">
                    <span className="text-ink-3">Last observation</span>
                    <span>{fmtDate(last?.observed_at)}</span>
                  </div>
                  <div className="flex justify-between border-b border-line/50 py-1">
                    <span className="text-ink-3">Next follow-up</span>
                    <span className={overdue ? "text-watch" : ""}>
                      {due ? fmtDate(due.toISOString()) : "—"}
                      {overdue ? " (due)" : ""}
                    </span>
                  </div>
                </div>

                <div className="border border-line p-1.5">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="label-xs">Vegetation recovery indicator</span>
                    <span className="mono text-[10px] text-ink-3">
                      NDVI {last ? fmtNum(last.ndvi, 3) : "—"} · canopy {last ? fmtNum(last.canopy_cover_pct, 1) : "—"}%
                    </span>
                  </div>
                  <RecoveryChart data={chart} />
                </div>

                <div className="overflow-x-auto">
                  <table className="table-base">
                    <thead>
                      <tr>
                        <th>Observed</th>
                        <th className="text-right">NDVI</th>
                        <th className="text-right">NDMI</th>
                        <th className="text-right">Canopy %</th>
                        <th>Ground observation</th>
                        <th>Quality</th>
                      </tr>
                    </thead>
                    <tbody>
                      {obs.map((o: any) => (
                        <tr key={o.id}>
                          <td className="whitespace-nowrap text-[10.5px]">{fmtDate(o.observed_at)}</td>
                          <td className="mono text-right text-[10.5px]">{fmtNum(o.ndvi, 3)}</td>
                          <td className="mono text-right text-[10.5px]">{fmtNum(o.ndmi, 3)}</td>
                          <td className="mono text-right text-[10.5px]">{fmtNum(o.canopy_cover_pct, 1)}</td>
                          <td className="max-w-[190px] text-[10px] text-ink-3">{o.ground_observation ?? "none recorded"}</td>
                          <td className="text-[10px] text-ink-3">{o.quality ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-1.5 text-[10px] text-ink-3">
                  <span>
                    Provenance: <span className="text-watch">{site.data_provenance.toLowerCase()}</span> · source:{" "}
                    {obs[0]?.source ?? "—"}
                  </span>
                  {site.case_id && (
                    <Link href={`/incidents/${site.case_id}`} className="text-canopy hover:underline">
                      linked case →
                    </Link>
                  )}
                </div>
              </div>
            </Panel>
          ))}
        </div>
      )}

      <Panel title="What would be needed for a real restoration assessment" dense>
        <ul className="space-y-1.5 p-3 text-[11.5px] leading-relaxed text-ink-2">
          <li>· A documented intervention report (species, sapling counts, method, date) from the implementing agency.</li>
          <li>· Repeated processed imagery at the same footprint, with the same sensor and season, so index change is comparable.</li>
          <li>· Ground survival surveys on a recorded sampling design — sapling counts alone cannot substitute.</li>
          <li>· A statement of what was planted versus what naturally regenerated, since both look identical in an index.</li>
          <li>· Recognition that a canopy indicator at 10–20 m cannot distinguish a surviving sapling from grass or shrub regrowth.</li>
        </ul>
      </Panel>
    </div>
  );
}

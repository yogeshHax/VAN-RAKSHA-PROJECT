import Link from "next/link";
import { PageHeader, Panel, Stat, Badge, StatusChip, EmptyState, Notice, Bar } from "@/components/ui";
import { getDb } from "@/lib/db";
import { listZones, listCases } from "@/lib/queries";
import { fmtDate, fmtHa, fmtNum, fmtInt, fmtCoord } from "@/lib/format";
import { TERMINOLOGY_NOTES } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

export default function UrbanPage() {
  const db = getDb();
  const zones = listZones("URBAN");
  const parks = zones.filter((z) => z.zone_type !== "urban_canopy");
  const districtZones = zones.filter((z) => z.zone_type === "urban_canopy");
  const cases = listCases({ environment: "URBAN", limit: 500 });
  const construction = cases.filter((c: any) => /CONSTRUCTION|PRUNING/.test(c.possible_causes ?? ""));
  const canopyRows = db
    .prepare(`SELECT z.name, z.district, z.area_ha,
        (SELECT COUNT(*) FROM cases c WHERE c.zone_id = z.id) cases
      FROM monitoring_zones z WHERE z.zone_type='urban_canopy' ORDER BY z.area_ha DESC`)
    .all() as any[];
  const treeInventoryAvailable = false;
  const urbanObs = db
    .prepare(`SELECT COUNT(*) n FROM observations WHERE zone_id IN (SELECT id FROM monitoring_zones WHERE environment='URBAN')`)
    .get() as any;

  return (
    <div className="page">
      <PageHeader
        eyebrow="Operations · Urban tree monitoring engine"
        title="Urban canopy workspace"
        description="Delhi's urban canopy is monitored at park, district and corridor scale. Where no georeferenced individual-tree inventory exists, the interface states the limitation instead of drawing invented trees."
      >
        <Badge tone="neutral">{parks.length} parks & green spaces</Badge>
        <Badge tone="neutral">{districtZones.length} district canopy zones</Badge>
        <Link href="/monitoring" className="btn h-[27px]">Map workspace</Link>
      </PageHeader>

      <div className="grid grid-cols-2 gap-x-6 gap-y-7 md:grid-cols-4">
        <Stat label="Urban zones" value={fmtInt(zones.length)} hint={`${parks.length} green spaces · ${districtZones.length} district units`} />
        <Stat label="Urban cases" value={fmtInt(cases.length)} hint="candidate detections" href="/incidents?env=URBAN" tone={cases.length ? "watch" : undefined} />
        <Stat label="Construction / pruning hypotheses" value={fmtInt(construction.length)} hint="recorded as hypotheses, not conclusions" />
        <Stat label="Processed urban observations" value={fmtInt(urbanObs.n)} hint={urbanObs.n ? "from ingestion pipeline" : "pipeline not run"} tone={urbanObs.n ? "canopy" : "watch"} />
      </div>

      <Notice tone="alert" title="Individual-tree analysis is not available">
        {treeInventoryAvailable
          ? ""
          : "No reliable georeferenced individual-tree inventory for Delhi is available to this system. Individual roadside trees, tree pits and pruning records are therefore not mapped, and no tree coordinates are generated. Urban analysis is limited to canopy patches (park-scale polygons) and district-level canopy indicators."}{" "}
        {TERMINOLOGY_NOTES.imagery}
      </Notice>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel title="Parks and public green spaces" subtitle="Real OSM polygons used as canopy-patch analysis units" dense>
          <div className="max-h-[360px] overflow-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Green space</th>
                  <th>District</th>
                  <th>Type</th>
                  <th className="text-right">Area</th>
                  <th className="text-right">Cases</th>
                  <th>Centre</th>
                </tr>
              </thead>
              <tbody>
                {parks.map((z) => (
                  <tr key={z.id}>
                    <td>
                      <div className="text-[11.5px] text-ink">{z.name}</div>
                      <div className="mono text-[10px] text-ink-3">{z.code}</div>
                    </td>
                    <td className="text-[11px]">{z.district ?? "—"}</td>
                    <td className="text-[10.5px] uppercase tracking-wide text-ink-3">{z.zone_type.replaceAll("_", " ")}</td>
                    <td className="mono text-right text-[11px]">{fmtHa(z.area_ha)}</td>
                    <td className="mono text-right text-[11px]">{cases.filter((c: any) => c.zone_id === z.id).length}</td>
                    <td className="mono text-[10px] text-ink-3">{fmtCoord(z.centroid_lon, z.centroid_lat)}</td>
                  </tr>
                ))}
                {!parks.length && (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-[11px] text-ink-3">No urban park polygons loaded</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="space-y-3">
          <Panel title="District canopy indicators" subtitle="Aggregate units — not a tree count" dense>
            <div className="space-y-2 p-2.5">
              {canopyRows.map((r) => (
                <div key={r.name}>
                  <div className="flex items-baseline justify-between gap-2 text-[11px]">
                    <span className="truncate text-ink-2">{r.name.replace(" — district canopy", "")}</span>
                    <span className="mono text-ink-3">{fmtHa(r.area_ha)} · {r.cases} cases</span>
                  </div>
                  <Bar value={r.area_ha ?? 0} max={Math.max(...canopyRows.map((x) => x.area_ha ?? 1))} tone="info" />
                </div>
              ))}
            </div>
            <div className="border-t border-line px-2.5 py-1.5 text-[10px] leading-snug text-ink-3">
              District canopy fractions require vegetation-index aggregation from ingested imagery. No aggregation has been
              computed in this database, so no canopy percentage is displayed.
            </div>
          </Panel>

          <Panel title="Individual tree inventory" subtitle="Data availability determines what is shown">
            <div className="p-2.5">
              <EmptyState compact title="No individual-tree records">
                To enable this panel the system needs a georeferenced inventory (municipal tree census, survey or verified
                field dataset) with per-tree location, species and condition. None is connected. Coordinate-level tree data
                would never be inferred from medium-resolution imagery.
              </EmptyState>
              <div className="mt-2 grid grid-cols-3 gap-1.5 text-[10px] text-ink-3">
                {["Tree pits", "Roadside corridors", "Pruning records"].map((x) => (
                  <div key={x} className="border border-dashed border-line px-1.5 py-1">not available · {x}</div>
                ))}
              </div>
            </div>
          </Panel>
        </div>
      </div>

      <Panel
        title="Construction / pruning-related canopy changes"
        subtitle="Cases whose recorded hypotheses include works or maintenance — hypotheses, not findings"
        dense
      >
        {construction.length === 0 ? (
          <div className="p-3">
            <EmptyState compact title="No construction or pruning hypotheses recorded" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Green space / zone</th>
                  <th>District</th>
                  <th>Class</th>
                  <th>Detected</th>
                  <th className="text-right">Area</th>
                  <th>Authorisation</th>
                  <th>Provenance</th>
                </tr>
              </thead>
              <tbody>
                {construction.map((c: any) => (
                  <tr key={c.id}>
                    <td><Link href={`/incidents/${c.id}`} className="mono text-[11px] text-canopy hover:underline">{c.case_ref}</Link></td>
                    <td className="max-w-[180px] truncate text-[11px]">{c.zone_name}</td>
                    <td className="text-[11px]">{c.district}</td>
                    <td><StatusChip kind="class" code={c.observation_class} /></td>
                    <td className="whitespace-nowrap text-[11px]">{fmtDate(c.detection_date)}</td>
                    <td className="mono text-right text-[11px]">{fmtHa(c.affected_area_ha)}</td>
                    <td><StatusChip kind="auth" code={c.authorisation_status} /></td>
                    <td>{c.data_provenance === "DEMONSTRATION" ? <Badge tone="watch">demo</Badge> : <Badge tone="ok">observed</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Urban case history" dense>
        {cases.length === 0 ? (
          <div className="p-3"><EmptyState compact title="No urban cases" /></div>
        ) : (
          <div className="max-h-[320px] overflow-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Zone</th>
                  <th>Class</th>
                  <th>Detected</th>
                  <th className="text-right">Area</th>
                  <th className="text-right">ΔNDVI</th>
                  <th>Review</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c: any) => (
                  <tr key={c.id}>
                    <td><Link href={`/incidents/${c.id}`} className="mono text-[11px] text-canopy hover:underline">{c.case_ref}</Link></td>
                    <td className="max-w-[180px] truncate text-[11px]">{c.zone_name}</td>
                    <td><StatusChip kind="class" code={c.observation_class} /></td>
                    <td className="whitespace-nowrap text-[11px]">{fmtDate(c.detection_date)}</td>
                    <td className="mono text-right text-[11px]">{fmtHa(c.affected_area_ha)}</td>
                    <td className="mono text-right text-[11px]">{fmtNum(c.delta_ndvi, 3)}</td>
                    <td><StatusChip kind="review" code={c.review_status} /></td>
                    <td><StatusChip kind="case" code={c.case_status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

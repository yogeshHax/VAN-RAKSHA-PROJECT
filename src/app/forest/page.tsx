import Link from "next/link";
import { PageHeader, Panel, Stat, Badge, StatusChip, EmptyState, Notice, Bar } from "@/components/ui";
import { getDb } from "@/lib/db";
import { listZones, listCases } from "@/lib/queries";
import { fmtDate, fmtHa, fmtNum, fmtInt } from "@/lib/format";
import { TERMINOLOGY_NOTES } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

export default function ForestPage() {
  const db = getDb();
  const zones = listZones("FOREST");
  const cases = listCases({ environment: "FOREST", limit: 500 });
  const totalArea = zones.reduce((a, z) => a + (z.area_ha ?? 0), 0);
  const affected = cases.reduce((a, c: any) => a + (c.affected_area_ha ?? 0), 0);
  const districtRows = db
    .prepare(`SELECT district, COUNT(*) zones, SUM(area_ha) area FROM monitoring_zones WHERE environment='FOREST' GROUP BY district ORDER BY area DESC`)
    .all() as any[];
  const fireStorm = cases.filter((c: any) => /FIRE|STORM/.test(c.possible_causes ?? ""));
  const restorationForest = db.prepare("SELECT * FROM restoration_sites WHERE environment='FOREST'").all() as any[];
  const obs = db
    .prepare(`SELECT COUNT(*) n FROM observations WHERE zone_id IN (SELECT id FROM monitoring_zones WHERE environment='FOREST')`)
    .get() as any;

  return (
    <div className="page">
      <PageHeader
        eyebrow="Operations · Forest monitoring engine"
        title="Forest & Ridge disturbance workspace"
        description="Canopy-patch analysis for Delhi's forests, sanctuaries and Ridge segments. Medium-resolution optical imagery describes patches; it cannot resolve individual trees. Fire and storm attribution requires corroborating evidence that this database does not yet hold."
      >
        <Badge tone="neutral">{zones.length} forest zones</Badge>
        <Link href="/monitoring" className="btn h-[27px]">Map workspace</Link>
      </PageHeader>

      <div className="grid grid-cols-2 gap-x-6 gap-y-7 md:grid-cols-4">
        <Stat label="Forest zone area" value={fmtHa(totalArea)} hint={`${zones.length} zones across ${districtRows.length} districts`} />
        <Stat label="Forest cases" value={fmtInt(cases.length)} hint="all candidate detections" href="/incidents?env=FOREST" tone={cases.length ? "watch" : undefined} />
        <Stat label="Affected area (est.)" value={fmtHa(affected)} hint="union not computed; sum of case footprints" />
        <Stat label="Processed forest observations" value={fmtInt(obs.n)} hint={obs.n ? "from ingestion pipeline" : "pipeline not run"} tone={obs.n ? "canopy" : "watch"} />
      </div>

      <Notice tone="watch" title="Resolution limit, stated explicitly">
        {TERMINOLOGY_NOTES.imagery} A 10 m Sentinel-2 pixel covers roughly ten roadside trees in dense canopy; forest zones are
        therefore analysed as canopy patches, never as individual stems.
      </Notice>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Panel title="Forest monitoring zones" subtitle="Geometry from OpenStreetMap named forest and protected-area polygons" dense>
          <div className="max-h-[420px] overflow-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Zone</th>
                  <th>District</th>
                  <th>Type</th>
                  <th className="text-right">Area</th>
                  <th className="text-right">Cases</th>
                  <th>Latest detection</th>
                </tr>
              </thead>
              <tbody>
                {zones.map((z) => {
                  const zc = cases.filter((c: any) => c.zone_id === z.id);
                  return (
                    <tr key={z.id}>
                      <td>
                        <div className="text-[11.5px] text-ink">{z.name}</div>
                        <div className="mono text-[10px] text-ink-3">{z.code}</div>
                      </td>
                      <td className="text-[11px]">{z.district ?? "—"}</td>
                      <td className="text-[10.5px] uppercase tracking-wide text-ink-3">{z.zone_type.replaceAll("_", " ")}</td>
                      <td className="mono text-right text-[11px]">{fmtHa(z.area_ha)}</td>
                      <td className="mono text-right text-[11px]">
                        {zc.length ? <Link href={`/incidents?q=${z.name}`} className="text-canopy hover:underline">{zc.length}</Link> : 0}
                      </td>
                      <td className="whitespace-nowrap text-[11px]">{zc[0] ? fmtDate(zc[0].detection_date) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="space-y-3">
          <Panel title="District coverage" subtitle="Forest zone area by district" dense>
            <div className="space-y-2 p-2.5">
              {districtRows.map((r) => (
                <div key={r.district}>
                  <div className="flex items-baseline justify-between text-[11px]">
                    <span className="truncate text-ink-2">{r.district}</span>
                    <span className="mono text-ink-3">{fmtHa(r.area)} · {r.zones}</span>
                  </div>
                  <Bar value={r.area ?? 0} max={Math.max(...districtRows.map((d) => d.area ?? 1))} />
                </div>
              ))}
              {!districtRows.length && <EmptyState compact title="No forest zones" />}
            </div>
            <div className="border-t border-line px-2.5 py-1.5 text-[10px] text-ink-3">
              Coverage is partial: named OSM polygons only. This is not a complete forest inventory of Delhi.
            </div>
          </Panel>

          <Panel title="Fire & storm assessment" subtitle="Requires burn or wind evidence, not just a decline">
            {fireStorm.length === 0 ? (
              <div className="p-2.5">
                <EmptyState compact title="No fire or storm hypotheses recorded">
                  No case carries a fire or storm hypothesis. NBR-based burn assessment and wind-damage records would be
                  required; neither exists in this database.
                </EmptyState>
              </div>
            ) : (
              <ul className="divide-y divide-line/60">
                {fireStorm.map((c: any) => (
                  <li key={c.id} className="px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/incidents/${c.id}`} className="mono text-[11px] text-canopy hover:underline">{c.case_ref}</Link>
                      <StatusChip kind="class" code={c.observation_class} />
                    </div>
                    <div className="mt-1 text-[10.5px] text-ink-3">
                      Hypotheses: {JSON.parse(c.possible_causes || "[]").filter((x: string) => /FIRE|STORM/.test(x)).join(", ")}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line px-2.5 py-1.5 text-[10px] leading-snug text-ink-3">
              NBR decline greater than NDVI decline is consistent with burning but does not establish it; no active-fire
              record has been checked here.
            </div>
          </Panel>

          <Panel title="Forest restoration" dense>
            {restorationForest.length === 0 ? (
              <div className="p-2.5">
                <EmptyState compact title="No forest restoration sites tracked" />
              </div>
            ) : (
              <ul className="divide-y divide-line/60">
                {restorationForest.map((s) => (
                  <li key={s.id} className="px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-ink">{s.name}</span>
                      <Badge tone={s.verification_status === "FIELD_VERIFIED" ? "ok" : "watch"}>
                        {s.verification_status.replaceAll("_", " ").toLowerCase()}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-[10px] text-ink-3">
                      {fmtHa(s.area_ha)} · planted {s.planted_count ?? "—"} · {fmtDate(s.activity_date)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line px-2.5 py-1.5 text-[10px] text-ink-3">
              <Link href="/restoration" className="text-canopy hover:underline">Restoration module →</Link>
            </div>
          </Panel>
        </div>
      </div>

      <Panel title="Forest case history" subtitle="Candidate disturbances in forest zones" dense>
        {cases.length === 0 ? (
          <div className="p-3">
            <EmptyState title="No forest cases" compact>
              Either no forest disturbance candidate has been detected, or the database holds geography only.
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Zone</th>
                  <th>Class</th>
                  <th>Detected</th>
                  <th className="text-right">Area</th>
                  <th className="text-right">ΔNDVI</th>
                  <th className="text-right">Indicator</th>
                  <th>Authorisation</th>
                  <th>Status</th>
                  <th>Provenance</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c: any) => (
                  <tr key={c.id}>
                    <td><Link href={`/incidents/${c.id}`} className="mono text-[11px] text-canopy hover:underline">{c.case_ref}</Link></td>
                    <td className="max-w-[170px] truncate text-[11px]">{c.zone_name}</td>
                    <td><StatusChip kind="class" code={c.observation_class} /></td>
                    <td className="whitespace-nowrap text-[11px]">{fmtDate(c.detection_date)}</td>
                    <td className="mono text-right text-[11px]">{fmtHa(c.affected_area_ha)}</td>
                    <td className={`mono text-right text-[11px] ${c.delta_ndvi < -0.2 ? "text-alert" : "text-ink-2"}`}>{fmtNum(c.delta_ndvi, 3)}</td>
                    <td className="mono text-right text-[11px]">{fmtNum(c.evidence_score, 2)}</td>
                    <td><StatusChip kind="auth" code={c.authorisation_status} /></td>
                    <td><StatusChip kind="case" code={c.case_status} /></td>
                    <td>{c.data_provenance === "DEMONSTRATION" ? <Badge tone="watch">demo</Badge> : <Badge tone="ok">observed</Badge>}</td>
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

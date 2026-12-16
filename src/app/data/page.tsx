import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { Chapter, SectionHead, Panel, Badge, Kpi, KpiStrip, Notice, EmptyState } from "@/components/ui";
import { listDataSources, listIngestRuns, listAudit } from "@/lib/queries";
import { getDb } from "@/lib/db";
import { PipelineStatus } from "@/components/data/PipelineStatus";
import { CoverageTruth } from "@/components/data/CoverageTruth";
import { CoverageDetail } from "@/components/data/CoverageDetail";
import { IngestionReliability } from "@/components/data/IngestionReliability";
import { SeasonalBaseline } from "@/components/data/SeasonalBaseline";
import { fmtDate, fmtInt, relativeTime } from "@/lib/format";

export const dynamic = "force-dynamic";

function geoMeta(file: string) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "public", "geo", file), "utf8"));
    return { count: raw.features?.length ?? 0, ...(raw.metadata ?? {}) };
  } catch {
    return null;
  }
}

const STATUS_TONE: Record<string, string> = {
  CONNECTED: "ok",
  AVAILABLE_UNUSED: "info",
  REQUIRES_CREDENTIALS: "watch",
  NOT_AVAILABLE: "alert",
  FAILED: "alert",
};

export default function DataPage() {
  const sources = listDataSources();
  const runs = listIngestRuns();
  const audits = listAudit(15);
  const db = getDb();
  const geo = {
    nct: geoMeta("delhi-nct.geojson"),
    districts: geoMeta("delhi-districts.geojson"),
    greens: geoMeta("delhi-greenspaces.geojson"),
    karnataka: geoMeta("karnataka-greenspaces.geojson"),
  };
  const counts = {
    cases: (db.prepare("SELECT COUNT(*) c FROM cases").get() as any).c,
    demoCases: (db.prepare("SELECT COUNT(*) c FROM cases WHERE data_provenance='DEMONSTRATION'").get() as any).c,
    realCases: (db.prepare("SELECT COUNT(*) c FROM cases WHERE data_provenance='REAL_OBSERVATION'").get() as any).c,
    observations: (db.prepare("SELECT COUNT(*) c FROM observations").get() as any).c,
    realObs: (db.prepare("SELECT COUNT(*) c FROM observations WHERE data_provenance='REAL_OBSERVATION'").get() as any).c,
    measurements: (db.prepare("SELECT COUNT(*) c FROM vegetation_measurements").get() as any).c,
    assessments: (db.prepare("SELECT COUNT(*) c FROM zone_change_assessments").get() as any).c,
  };

  return (
    <div className="page">
      <Chapter
        eyebrow="Data · Provenance"
        title="What this system actually has."
        description="A registry of every data source, its licence, whether it is connected, and what the database currently contains. If a source is unavailable, it is listed as unavailable and the dependent feature says so."
      >
        <Badge tone="neutral">{sources.length} registered sources</Badge>
        <Link href="/research" className="btn btn-ghost">
          Research validation
        </Link>
      </Chapter>

      <KpiStrip>
        <Kpi label="Cases" value={fmtInt(counts.cases)} note={`${counts.demoCases} demo · ${counts.realCases} observed`} />
        <Kpi
          label="Observations"
          value={fmtInt(counts.observations)}
          note={`${fmtInt(counts.realObs)} real ingestion rows`}
          tone={counts.realObs ? "moss" : "ochre"}
        />
        <Kpi label="Index measurements" value={fmtInt(counts.measurements)} note="NDVI / NDMI / NBR rows" />
        <Kpi label="Zone comparisons" value={fmtInt(counts.assessments)} note="every detector run, not all incidents" />
        <Kpi
          label="Geography features"
          value={fmtInt((geo.districts?.count ?? 0) + (geo.greens?.count ?? 0))}
          note="districts + greenspaces"
        />
        <Kpi
          label="Sources connected"
          value={`${sources.filter((s) => s.status === "CONNECTED").length}/${sources.length}`}
          note="registry status, not aspiration"
        />
      </KpiStrip>

      <section className="space-y-5">
        <SectionHead
          index="01"
          title="Coverage and freshness"
          description="Computed from the observations actually stored, never from a boundary drawn on the map. A registered state without observations is coverage of nothing."
        />
        <div className="space-y-5">
          <CoverageTruth />
          <CoverageDetail />
        </div>
      </section>

      <section className="space-y-5">
        <SectionHead
          index="02"
          title="Reliability and seasonality"
          description="Two sequential ingestion runs over the same window, and the month-of-year baseline built from stored acquisitions. Gaps stay gaps."
        />
        <div className="space-y-5">
          <IngestionReliability />
          <SeasonalBaseline />
        </div>
      </section>

      <section className="space-y-5">
        <SectionHead
          index="03"
          title="Source registry"
          description="Status is verified, not aspirational. Access method, licence and the exact reason for the current status are recorded for each source."
          aside={<Badge tone="neutral">{sources.length} sources</Badge>}
        />
        <div className="grid gap-10 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
          <div className="overflow-x-auto border-t border-line/70">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Category</th>
                  <th>Access</th>
                  <th>Licence</th>
                  <th>Status</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="max-w-[190px]">
                      <div className="text-[11px] text-ink">{s.name}</div>
                      <div className="text-[9.5px] text-ink-3">{s.provider}</div>
                      {s.url && (
                        <a href={s.url} target="_blank" rel="noreferrer noopener" className="text-[9.5px] text-canopy hover:underline">
                          source ↗
                        </a>
                      )}
                    </td>
                    <td className="text-[9px] uppercase tracking-[0.12em] text-ink-3">{s.category.replaceAll("_", " ")}</td>
                    <td className="max-w-[150px] text-[10px] text-ink-3">{s.access_method}</td>
                    <td className="max-w-[130px] text-[9.5px] text-ink-3">{s.licence}</td>
                    <td>
                      <Badge tone={STATUS_TONE[s.status] ?? "neutral"}>{s.status.replaceAll("_", " ").toLowerCase()}</Badge>
                    </td>
                    <td className="max-w-[300px] text-[10px] leading-snug text-ink-3">{s.status_detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-8">
            <div>
              <div className="eyebrow">Analysis service</div>
              <div className="mt-3">
                <PipelineStatus />
              </div>
            </div>
            <div>
              <div className="eyebrow">Ingestion history</div>
              {runs.length === 0 ? (
                <p className="mt-3 text-[11.5px] text-ink-3">No ingestion run recorded.</p>
              ) : (
                <ul className="mt-2">
                  {runs.slice(0, 8).map((r) => (
                    <li key={r.id} className="border-b border-line/40 py-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[11px] text-ink-2">{r.pipeline}</span>
                        <Badge tone={r.status === "SUCCEEDED" ? "ok" : r.status === "RUNNING" ? "info" : "alert"}>
                          {r.status.toLowerCase()}
                        </Badge>
                      </div>
                      <div className="mono mt-1 text-[9.5px] text-ink-3">
                        {fmtDate(r.started_at, true)} · scenes {r.scenes_found ?? 0}/{r.scenes_processed ?? 0}
                      </div>
                      <p className="mt-0.5 text-[10px] leading-snug text-ink-3">{r.message}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <SectionHead
          index="04"
          title="Storage, separation and events"
          description="Geography on disk, the split between measured and simulated records, and the audit trail of system actions."
        />
        <div className="grid gap-10 border-t border-line/70 pt-5 lg:grid-cols-3">
          <div>
            <div className="eyebrow">Geographic datasets on disk</div>
            <div className="mt-2">
              {[
                ["Delhi NCT outline", geo.nct],
                ["Delhi district boundaries", geo.districts],
                ["Delhi forests, sanctuaries, parks", geo.greens],
                ["Karnataka boundary and protected areas", geo.karnataka],
              ].map(([label, meta]: any) => (
                <div key={label} className="border-b border-line/40 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-ink">{label}</span>
                    <span className="mono text-[9.5px] text-ink-3">{meta?.count ?? 0}</span>
                  </div>
                  <div className="mt-0.5 text-[9.5px] leading-snug text-ink-3">{meta?.source}</div>
                  <div className="text-[9.5px] text-ink-3">
                    {meta?.licence} · retrieved {meta?.retrieved ?? "—"}
                  </div>
                  {meta?.coverage === "PARTIAL" && (
                    <div className="mt-1 border-l border-watch/50 pl-2 text-[9.5px] leading-snug text-watch">
                      Partial coverage: {meta.coverageNote}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="eyebrow">Measured versus simulated</div>
            <table className="table-base mt-2">
              <thead>
                <tr>
                  <th>Record type</th>
                  <th className="text-right">Real</th>
                  <th className="text-right">Demo</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["Cases", counts.realCases, counts.demoCases],
                  ["Observations", counts.realObs, counts.observations - counts.realObs],
                  ["Labels", 0, (db.prepare("SELECT COUNT(*) c FROM labels WHERE data_provenance='DEMONSTRATION'").get() as any).c],
                  [
                    "Authorisations",
                    (db.prepare("SELECT COUNT(*) c FROM authorisation_records WHERE data_provenance='REAL_OBSERVATION'").get() as any).c,
                    (db.prepare("SELECT COUNT(*) c FROM authorisation_records WHERE data_provenance='DEMONSTRATION'").get() as any).c,
                  ],
                ].map(([label, real, demo]: any) => (
                  <tr key={label}>
                    <td className="text-[11px]">{label}</td>
                    <td className="mono text-right text-[11px] text-canopy">{real}</td>
                    <td className="mono text-right text-[11px] text-watch">{demo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
              Fixtures come from <span className="mono">scripts/seed-demo.mjs</span>. Run{" "}
              <span className="mono">npm run db:clean-demo</span> to remove them while keeping geography, observations and
              real cases.
            </p>
          </div>

          <div>
            <div className="eyebrow">Recent system events</div>
            <ul className="mt-2">
              {audits.map((a) => (
                <li key={a.id} className="border-b border-line/40 py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-ink-2">
                      {a.action.replaceAll("_", " ")}
                    </span>
                    <span className="text-[9px] text-ink-3">{relativeTime(a.at)}</span>
                  </div>
                  <div className="mono text-[9px] text-ink-3">
                    {a.actor} · {a.entity_type}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <SectionHead index="05" title="How real observations enter" description="Commands and architecture, so the pipeline can be reproduced on this machine." />
        <div className="grid gap-10 border-t border-line/70 pt-5 md:grid-cols-2">
          <div>
            <pre className="overflow-x-auto border border-line/70 bg-surface-2/30 p-4 font-mono text-[10.5px] leading-relaxed text-ink-2">{`# web application
npm install
npm run db:refresh      # reseed reference data, keep observations
npm run dev             # http://127.0.0.1:3000

# analysis service (separate process)
py -m uvicorn backend.app.main:app --port 8000

# satellite pipeline
npm run pipeline:check    # STAC availability + dependency check
npm run pipeline:run      # ingest Sentinel-2, compute NDVI/NDMI/NBR
npm run pipeline:baseline # one clearest scene per zone per month
npm run db:baseline       # month-of-year baseline from real rows`}</pre>
            <p className="mt-3 text-[11px] leading-relaxed text-ink-2">
              The pipeline queries public STAC catalogues, reads only the pixel windows covering monitoring zones and writes
              observations and index statistics to the same SQLite database. It never writes synthetic values: a failed run is
              recorded as FAILED or BLOCKED with its reason.
            </p>
          </div>
          <div>
            <div className="eyebrow">Architecture</div>
            <ul className="mt-3 space-y-2 text-[11.5px] leading-relaxed text-ink-2">
              <li>· Next.js 15 (App Router, TypeScript) serves the interface and the case-management API.</li>
              <li>
                · SQLite via better-sqlite3 for the prototype; geometry stored as GeoJSON text with bounding boxes, mapped 1:1
                to PostgreSQL/PostGIS for deployment.
              </li>
              <li>· FastAPI + rasterio + NumPy for index computation and ingestion.</li>
              <li>· MapLibre GL JS for 2D and 3D mapping, with terrain from a public DEM.</li>
              <li>
                · Model parameters are externalised in{" "}
                <span className="mono">models/tree-evidence.v0.1-experimental.json</span> so every score is reproducible.
              </li>
            </ul>
            <div className="mt-4">
              <Notice tone="watch" title="Not a live feed">
                No part of the interface reports live monitoring. Real observation counts show as zero wherever ingestion has
                not run, and demonstration fixtures are labelled on every record.
              </Notice>
            </div>
          </div>
        </div>
      </section>

      <Notice tone="info" title="Attribution">
        Boundaries: geoBoundaries (ODbL) and © OpenStreetMap contributors (ODbL). Basemap imagery: Esri, Maxar, Earthstar
        Geographics and the GIS User Community — display only, never used for measurement. Elevation: AWS Terrain Tiles.
        Vector tiles: OpenFreeMap. Sentinel data, when ingested, is © Copernicus / ESA.
      </Notice>
    </div>
  );
}

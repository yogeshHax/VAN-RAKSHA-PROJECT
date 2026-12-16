import Link from "next/link";
import { getOverview, getGeoFeatures, getCoverageTruth, getCoverageSnapshots } from "@/lib/queries";
import { OverviewMap } from "@/components/map/OverviewMap";
import { Chapter, SectionHead, Kpi, KpiStrip, Progression, Badge, StatusChip, Panel, Notice, Bar, EmptyState } from "@/components/ui";
import { fmtDate, fmtHa, fmtInt, fmtNum, relativeTime } from "@/lib/format";
import { classMeta, TERMINOLOGY_NOTES } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

export default function OverviewPage() {
  const o = getOverview();
  const geo = getGeoFeatures();
  const c = getCoverageTruth();
  const coverage = getCoverageSnapshots();
  const cases = geo.cases;
  const totalCases = o.caseCounts.total ?? 0;
  const realCases = o.caseCounts.real ?? 0;
  const demoCases = o.caseCounts.demo ?? 0;
  const awaiting = o.byReview
    .filter((r) => ["NOT_REVIEWED", "QUEUED", "IN_REVIEW", "CHANGES_REQUESTED"].includes(r.status))
    .reduce((a, b) => a + b.n, 0);
  const reviewed = totalCases - awaiting;
  const authChecked = totalCases - (o.byAuth.find((a) => a.status === "NOT_CHECKED")?.n ?? 0);
  const authVerified = o.byAuth.find((a) => a.status === "VERIFIED_MATCH")?.n ?? 0;
  const authNoRecord = o.byAuth.find((a) => a.status === "NO_MATCH_IN_AVAILABLE_RECORDS")?.n ?? 0;
  const observedStates = c.byState.filter((s) => Number(s.observations) > 0);
  const districtsObserved = coverage.rows.reduce((a, r) => a + (r.districts_observed ?? 0), 0);
  const districtsConfigured = coverage.rows.reduce((a, r) => a + (r.districts_configured ?? 0), 0);
  const lastRun = o.ingest[0];

  const queue = o.recentCases.slice(0, 5);

  return (
    <div className="page">
      <Chapter
        index="01"
        eyebrow="Overview · Environmental intelligence"
        title="Environmental incident intelligence."
        description="Satellite change detection, evidence review and authorisation checks in one workspace. Every number is counted from this database, and every limit is stated beside it. A detected change is a lead for a reviewer, never a legal finding."
      >
        <Link href="/incidents" className="btn btn-primary">
          Open incident queue
        </Link>
        <Link href="/data" className="btn">
          Observation status
        </Link>
      </Chapter>

      <KpiStrip>
        <Kpi
          label="States with observations"
          value={observedStates.length}
          unit={`/ ${c.statesInRelease}`}
          note={observedStates.length ? observedStates.map((s) => s.code).join(" · ") : "none yet"}
          href="/data"
        />
        <Kpi
          label="Districts observed"
          value={districtsObserved}
          unit={districtsConfigured ? `/ ${districtsConfigured}` : undefined}
          note="At least one observed zone"
          href="/data"
        />
        <Kpi
          label="Satellite observations"
          value={fmtInt(c.obs.real_n ?? 0)}
          note={`${fmtInt(c.obs.scenes ?? 0)} scenes · ${fmtInt(c.obs.dates ?? 0)} dates`}
          tone="moss"
          href="/data"
        />
        <Kpi
          label="Incident leads"
          value={fmtInt(totalCases)}
          note={`${fmtInt(realCases)} observed · ${fmtInt(demoCases)} demonstration`}
          tone={realCases ? "red" : "neutral"}
          href="/incidents"
        />
        <Kpi
          label="Awaiting review"
          value={fmtInt(awaiting)}
          note="Automated output is not a decision"
          tone="ochre"
          href="/incidents?review=NOT_REVIEWED"
        />
        <Kpi
          label="Latest acquisition"
          value={c.obs.last_at ? fmtDate(c.obs.last_at) : "—"}
          note={lastRun ? "Periodically updated, not live" : "No ingestion run has succeeded"}
          href="/data"
        />
      </KpiStrip>

      {demoCases > 0 && (
        <Notice tone="watch" title="Demonstration fixtures are loaded">
          {demoCases} synthetic case{demoCases === 1 ? "" : "s"} exercise the review workflow. They are labelled on every row
          and excluded from every research number.
        </Notice>
      )}

      <section className="space-y-4">
        <SectionHead
          index="02"
          title="Forest intelligence map"
          description="Real Delhi and Karnataka boundaries with the monitoring zones and incident footprints stored in this database. Only reading a stored geometry draws a shape."
          aside={
            <>
              <Badge>{cases.length} footprints</Badge>
              <Link href="/monitoring" className="btn text-[11px]">
                Full map
              </Link>
            </>
          }
        />
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="h-[440px] border-2 border-ink bg-surface shadow-hard">
            <OverviewMap
              cases={cases.map((x) => ({
                id: x.id,
                case_ref: x.case_ref,
                district: x.district,
                environment: x.environment,
                centroid_lon: x.centroid_lon,
                centroid_lat: x.centroid_lat,
                detection_date: x.detection_date,
                observation_class: x.observation_class,
                case_status: x.case_status,
                review_status: x.review_status,
                evidence_score: x.evidence_score,
                affected_area_ha: x.affected_area_ha,
                data_provenance: x.data_provenance,
                geometry: x.geometry,
              }))}
            />
          </div>

          <Panel title="Queue preview" subtitle="Ordered by detection date" dense>
            <ul className="divide-y divide-ink/15">
              {queue.length === 0 && (
                <li className="px-4 py-4 text-[11.5px] text-ink-3">No incident lead is stored.</li>
              )}
              {queue.map((x: any) => (
                <li key={x.id}>
                  <Link href={`/incidents?case=${x.id}`} className="block px-4 py-2.5 hover:bg-surface-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="mono text-[10px] text-ink-3">{x.case_ref}</span>
                      <span className="mono text-[9px] uppercase tracking-[0.06em] text-ink-3">
                        {fmtDate(x.detection_date)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11.5px] font-semibold leading-tight text-ink">
                      {classMeta(x.observation_class).short}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[10px] text-ink-3">
                        {x.district ?? "district unknown"} · {fmtHa(x.affected_area_ha)}
                      </span>
                      <StatusChip kind="review" code={x.review_status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="border-t-2 border-ink px-4 py-2.5">
              <Link href="/incidents" className="text-[11px] font-semibold underline underline-offset-2 hover:no-underline">
                All leads and evidence →
              </Link>
            </div>
          </Panel>
        </div>
      </section>

      <section className="space-y-4">
        <SectionHead
          index="03"
          title="From a pixel to a decision"
          description="Five stages, each counted independently from its own records. This is not a funnel: a lead can enter at referral without passing every earlier stage."
          aside={<Badge>counts independent</Badge>}
        />
        <Progression
          steps={[
            {
              label: "Observation",
              value: fmtInt(o.observations.n ?? 0),
              note: `${fmtInt(c.obs.real_n ?? 0)} real rows over ${fmtInt(c.zonesWithObs.n ?? 0)} zones`,
              tone: "moss",
            },
            {
              label: "Change assessment",
              value: fmtInt(o.assessments.n ?? 0),
              note: "Zone comparisons, including no-change results",
            },
            {
              label: "Evidence review",
              value: fmtInt(reviewed),
              note: `${fmtInt(awaiting)} lead${awaiting === 1 ? "" : "s"} awaiting a named reviewer`,
              tone: "ochre",
            },
            {
              label: "Authorisation check",
              value: fmtInt(authChecked),
              note: `${fmtInt(authVerified)} verified · ${fmtInt(authNoRecord)} no match found`,
            },
            {
              label: "Reports & follow-up",
              value: fmtInt(o.restoration.sites ?? 0),
              note: "Restoration sites with follow-up observations",
              tone: "moss",
            },
          ]}
        />
        <p className="text-[11px] leading-relaxed text-ink-3">
          {TERMINOLOGY_NOTES.authorisation} {TERMINOLOGY_NOTES.detection}
        </p>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel title="Recorded incident categories" subtitle="Classes present, not causes proven">
          <div className="space-y-3">
            {o.byClass.length === 0 && <EmptyState compact title="No classification stored" />}
            {o.byClass.map((row) => (
              <div key={row.cls}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[11.5px] text-ink-2" title={classMeta(row.cls).definition}>
                    {classMeta(row.cls).label}
                  </span>
                  <span className="mono shrink-0 text-[10.5px] text-ink-3">{row.n}</span>
                </div>
                <div className="mt-1">
                  <Bar
                    value={row.n}
                    max={Math.max(1, totalCases)}
                    tone={row.cls === "SUSPECTED_CANOPY_REMOVAL" ? "alert" : row.cls === "LIKELY_SEASONAL" ? "info" : "canopy"}
                  />
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Recent activity" subtitle="Ingestion, observation and case records" dense>
          <ul className="divide-y divide-ink/15">
            {lastRun && (
              <li className="px-4 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-ink">Ingestion · {lastRun.pipeline}</span>
                  <span className="mono text-[9px] text-ink-3">{relativeTime(lastRun.started_at)}</span>
                </div>
                <p className="mt-0.5 text-[10.5px] leading-snug text-ink-3">
                  {fmtInt(lastRun.scenes_processed ?? 0)} of {fmtInt(lastRun.scenes_found ?? 0)} scenes processed ·{" "}
                  {String(lastRun.status).toLowerCase()}
                </p>
              </li>
            )}
            {o.recentActivity.slice(0, 5).map((a: any) => (
              <li key={a.id} className="px-4 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/incidents?case=${a.case_id}`} className="mono text-[10px] font-semibold underline underline-offset-2 hover:no-underline">
                    {a.case_ref}
                  </Link>
                  <span className="mono text-[9px] text-ink-3">{relativeTime(a.at)}</span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-ink-2">{a.body}</p>
              </li>
            ))}
            {o.recentActivity.length === 0 && !lastRun && (
              <li className="px-4 py-4 text-[11.5px] text-ink-3">No activity recorded.</li>
            )}
          </ul>
        </Panel>
      </div>

      <Notice tone="info" title="What this platform does not claim">
        Only {observedStates.length ? observedStates.map((s) => s.name).join(" and ") : "no state"} hold stored observations;
        the other {Math.max(0, c.statesInRelease - observedStates.length)} states and union territories are not monitored here.
        A boundary on a map is never coverage. NDVI decline does not prove that a tree was cut, and a missing permission
        record does not prove that permission was never granted.
      </Notice>
    </div>
  );
}

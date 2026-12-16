import Link from "next/link";
import { notFound } from "next/navigation";
import { getCaseById, listMeasurements } from "@/lib/queries";
import { CaseMap } from "@/components/map/CaseMap";
import { PrintButton } from "@/components/case/PrintButton";
import { Badge, StatusChip, Notice } from "@/components/ui";
import { fmtDate, fmtHa, fmtNum, fmtCoord } from "@/lib/format";
import { classMeta, CAUSES, TERMINOLOGY_NOTES } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = getCaseById(id);
  if (!data) notFound();
  const { case: c, evidence, detection, assessments, reviews, checks, zone, measurements } = data;
  const cls = classMeta(c.observation_class);
  const assess = assessments[0];
  const observations = measurements.filter((m) => m.zone_id === c.zone_id);
  const score = detection ? JSON.parse(detection.score) : null;

  return (
    <div className="mx-auto max-w-[900px] p-4 print:max-w-none print:p-0">
      <div className="mb-3 flex items-center justify-between print:hidden">
        <Link href={`/incidents/${c.id}`} className="text-[11.5px] text-ink-2 hover:text-ink">
          ← Back to case
        </Link>
        <PrintButton />
      </div>

      <article className="border border-line bg-surface p-6 print:border-0 print:bg-white print:p-0 print:text-black">
        <header className="border-b-2 border-ink/40 pb-3">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-3 print:text-gray-600">
                VAN-RAKSHA · Environmental Intelligence · Delhi
              </div>
              <h1 className="mt-1 text-[21px] font-semibold leading-tight">Disturbance case report</h1>
              <div className="mono mt-0.5 text-[12px] text-ink-2 print:text-gray-700">{c.case_ref}</div>
            </div>
            <div className="text-right text-[10px] text-ink-3 print:text-gray-600">
              <div>Generated {new Date().toISOString().slice(0, 10)}</div>
              <div className="mt-1">
                <StatusChip kind="class" code={c.observation_class} />
              </div>
            </div>
          </div>
        </header>

        {c.data_provenance === "DEMONSTRATION" && (
          <div className="mt-3 border border-watch/50 bg-watch/10 px-3 py-2 text-[11px] leading-snug">
            <strong>DEMONSTRATION RECORD.</strong> This case is a synthetic fixture generated to test the workflow. None of the
            values describe real vegetation, and this report must not be cited or forwarded as an observation.
          </div>
        )}

        <Section title="1 · Incident location">
          <div className="grid grid-cols-2 gap-x-6 gap-y-0 text-[11.5px]">
            <Row k="Coordinates" v={<span className="mono">{fmtCoord(c.centroid_lon, c.centroid_lat)}</span>} />
            <Row k="District" v={c.district ?? "unknown"} />
            <Row k="Monitoring zone" v={zone ? `${zone.code} · ${zone.name}` : "—"} />
            <Row k="Classification" v={c.environment === "FOREST" ? "Forest canopy patch" : "Urban canopy"} />
            <Row k="Detection date" v={fmtDate(c.detection_date)} />
            <Row k="Last observation" v={fmtDate(c.last_observation_date)} />
            <Row k="Affected area (estimated)" v={fmtHa(c.affected_area_ha)} />
            <Row k="Data quality" v={c.data_quality.toLowerCase()} />
          </div>
          <div className="mt-3">
            <CaseMap
              caseProps={{
                id: c.id,
                case_ref: c.case_ref,
                district: c.district,
                environment: c.environment,
                centroid_lon: c.centroid_lon,
                centroid_lat: c.centroid_lat,
                detection_date: c.detection_date,
                observation_class: c.observation_class,
                case_status: c.case_status,
                review_status: c.review_status,
                evidence_score: c.evidence_score,
                affected_area_ha: c.affected_area_ha,
                data_provenance: c.data_provenance,
              }}
            />
            <p className="mt-1 text-[10px] leading-snug text-ink-3 print:text-gray-600">
              Interactive map centred on the case footprint. Basemap imagery: Esri World Imagery (display only). Case
              footprint geometry: {c.data_provenance === "DEMONSTRATION" ? "synthetic fixture" : "detection record"}.
            </p>
          </div>
        </Section>

        <Section title="2 · Before / after vegetation condition">
          {observations.length === 0 ? (
            <p className="text-[11.5px] leading-relaxed">
              <strong>No processed imagery is attached.</strong> The database contains no ingested Sentinel-2 observation for
              this zone, so no before/after raster or index time series can be shown. The summary values below are case
              attributes: {fmtNum(c.ndvi_before, 3)} → {fmtNum(c.ndvi_after, 3)} (Δ {fmtNum(c.delta_ndvi, 3)}).
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-line text-left text-ink-3">
                    <th className="py-1">Acquired</th>
                    <th className="py-1">Source</th>
                    <th className="py-1">Index</th>
                    <th className="py-1 text-right">Mean</th>
                    <th className="py-1 text-right">Anomaly</th>
                  </tr>
                </thead>
                <tbody>
                  {observations.map((m, i) => (
                    <tr key={i} className="border-b border-line/50">
                      <td className="py-1">{fmtDate(m.acquired_at)}</td>
                      <td className="py-1">{m.source}</td>
                      <td className="py-1">{m.index_name}</td>
                      <td className="py-1 text-right mono">{fmtNum(m.mean_value, 3)}</td>
                      <td className="py-1 text-right mono">{fmtNum(m.anomaly, 3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="3 · Evidence summary">
          {evidence.length === 0 ? (
            <p className="text-[11.5px]">No evidence records exist for this case.</p>
          ) : (
            <ul className="space-y-1 text-[11.5px] leading-relaxed">
              {evidence.map((ev) => (
                <li key={ev.id} className="flex gap-2">
                  <span className="mt-[3px] h-1 w-1 shrink-0 bg-ink-3" />
                  <span>
                    <span className="text-ink-3">[{ev.kind}]</span> {ev.summary}{" "}
                    <span className="text-ink-3">({ev.direction.replaceAll("_", " ").toLowerCase()})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="4 · Cause assessment and alternative explanations">
          {!assess ? (
            <p className="text-[11.5px]">No cause assessment has been recorded.</p>
          ) : (
            <>
              <p className="text-[11.5px]">
                <strong>Working hypothesis:</strong> {CAUSES[assess.hypothesis as keyof typeof CAUSES] ?? assess.hypothesis}
              </p>
              <div className="mt-2 grid gap-2 text-[11px] sm:grid-cols-2">
                <Block title="Supporting evidence" items={JSON.parse(assess.supporting || "[]")} />
                <Block title="Evidence against" items={JSON.parse(assess.contradicting || "[]")} />
                <Block title="Missing information" items={JSON.parse(assess.missing || "[]")} />
                <Block title="Alternative explanations" items={JSON.parse(assess.alternatives || "[]")} />
              </div>
              <p className="mt-2 text-[11.5px]">
                <strong>Recommended next step:</strong> {assess.next_step}
              </p>
            </>
          )}
        </Section>

        <Section title="5 · Data-quality limitations">
          <ul className="space-y-1 text-[11.5px] leading-relaxed">
            {(assess ? JSON.parse(assess.limitations || "[]") : []).map((l: string, i: number) => (
              <li key={i}>· {l}</li>
            ))}
            <li>· {TERMINOLOGY_NOTES.imagery}</li>
            <li>· {TERMINOLOGY_NOTES.score}</li>
          </ul>
        </Section>

        <Section title="6 · Authorisation status">
          <p className="text-[11.5px] leading-relaxed">
            Recorded status: <strong>{c.authorisation_status.replaceAll("_", " ").toLowerCase()}</strong>.
          </p>
          {checks.length > 0 ? (
            <table className="mt-1 w-full text-[11px]">
              <thead>
                <tr className="border-b border-line text-left text-ink-3">
                  <th className="py-1">Outcome</th>
                  <th className="py-1">Record</th>
                  <th className="py-1">Checked by / when</th>
                </tr>
              </thead>
              <tbody>
                {checks.map((ck) => (
                  <tr key={ck.id} className="border-b border-line/50 align-top">
                    <td className="py-1">{ck.outcome.replaceAll("_", " ").toLowerCase()}</td>
                    <td className="py-1">{ck.permission_ref ?? "no record referenced"}</td>
                    <td className="py-1">
                      {ck.assessed_by} · {fmtDate(ck.assessed_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mt-1 text-[11.5px]">No authorisation check has been recorded for this case.</p>
          )}
          <p className="mt-2 border-l-2 border-watch pl-2 text-[10.5px] leading-snug">{TERMINOLOGY_NOTES.authorisation}</p>
        </Section>

        <Section title="7 · Human reviewer status and requested follow-up">
          {reviews.length === 0 ? (
            <p className="text-[11.5px]">
              <strong>Not reviewed.</strong> Automated output is not a decision. A named reviewer must assess the evidence
              before any escalation.
            </p>
          ) : (
            <ul className="space-y-1.5 text-[11.5px]">
              {reviews.map((r) => (
                <li key={r.id}>
                  <strong>{r.decision.replaceAll("_", " ").toLowerCase()}</strong> — {r.reviewer}, {fmtDate(r.decided_at)}.
                  <div className="text-ink-2 print:text-gray-700">{r.rationale}</div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[11.5px]">
            <strong>Requested follow-up:</strong> {assess?.next_step ?? "Field verification of canopy condition and a records check with the competent authority."}
          </p>
          {score && (
            <div className="mt-2 text-[10.5px] text-ink-3 print:text-gray-600">
              Evidence indicator {score.score.toFixed(2)} ({score.band.label}), uncertainty ±{score.uncertainty.toFixed(2)},
              model {detection?.model_version}. Not a probability of unlawful activity.
            </div>
          )}
        </Section>

        <footer className="mt-4 border-t border-line pt-2 text-[9.5px] leading-relaxed text-ink-3 print:text-gray-600">
          VAN-RAKSHA combines satellite observation records with human review. This report is an investigative summary, not a
          legal determination. Organisations listed in the response network appear only where recorded consent exists; no
          referral has been transmitted by this system. Prepared with demonstration labels.
          <div className="mt-1 flex items-center gap-2">
            <Badge tone="neutral">case {c.case_ref}</Badge>
            <Badge tone="neutral">model {c.model_version}</Badge>
            <Badge tone="neutral">provenance {c.data_provenance.toLowerCase()}</Badge>
          </div>
        </footer>
      </article>

      <Notice tone="info" title="PDF export">
        Use “Print / save as PDF”. The browser print dialog produces a vector PDF of this page; no server-side PDF renderer is
        bundled, so the map appears exactly as rendered on screen.
      </Notice>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4 border-t border-line pt-2.5 print:break-inside-avoid">
      <h2 className="mb-1.5 text-[12px] font-semibold uppercase tracking-[0.1em] text-ink-2 print:text-gray-700">{title}</h2>
      {children}
    </section>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-line/50 py-1">
      <span className="text-ink-3 print:text-gray-600">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}

function Block({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-3 print:text-gray-600">{title}</div>
      <ul className="mt-0.5 space-y-0.5">
        {items.length ? items.map((it, i) => <li key={i}>· {it}</li>) : <li>—</li>}
      </ul>
    </div>
  );
}

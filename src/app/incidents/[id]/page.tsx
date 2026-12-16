import Link from "next/link";
import { notFound } from "next/navigation";
import { getCaseById, listOrganisations, listUsers } from "@/lib/queries";
import { Badge, StatusChip, Panel, KeyValue, Notice, EmptyState, Bar } from "@/components/ui";
import { ReviewForm, NoteForm, AuthorisationForm, ReferralForm } from "@/components/case/CaseForms";
import { CaseMap } from "@/components/map/CaseMap";
import { fmtDate, fmtHa, fmtNum, fmtCoord, fmtSigned, cn } from "@/lib/format";
import { classMeta, TERMINOLOGY_NOTES, CAUSES, AUTHORISATION_STATUSES, PROVENANCE } from "@/lib/taxonomy";
import model from "../../../../models/tree-evidence.v0.1-experimental.json";

export const dynamic = "force-dynamic";

const DIRECTION_LABEL: Record<string, { label: string; tone: string }> = {
  SUPPORTS_DISTURBANCE: { label: "Supports disturbance", tone: "alert" },
  SUPPORTS_SEASONAL: { label: "Supports seasonal variation", tone: "info" },
  SUPPORTS_NATURAL: { label: "Supports natural cause", tone: "watch" },
  SUPPORTS_REMOVAL: { label: "Supports removal", tone: "alert" },
  INCONCLUSIVE: { label: "Inconclusive", tone: "neutral" },
  MISSING: { label: "Missing evidence", tone: "watch" },
};

const KIND_LABEL: Record<string, string> = {
  OPTICAL: "Optical",
  RADAR: "Radar",
  IMAGERY_QUALITY: "Image quality",
  WEATHER: "Weather",
  FIELD: "Field",
  PERMISSION: "Permission",
  CONTEXT: "Context",
};

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = getCaseById(id);
  if (!data) notFound();
  const { case: c, evidence, detection, assessments, reviews, updates, checks, labels, referrals, measurements, zone, nearbyAuth, audits } = data;
  const users = listUsers();
  const orgs = listOrganisations();

  const features = detection ? JSON.parse(detection.features) : null;
  const contributions = detection ? JSON.parse(detection.component_scores) : null;
  const explanations: string[] = detection ? JSON.parse(detection.explanations) : [];
  const score = detection ? JSON.parse(detection.score) : null;
  const currentAssessment = assessments.find((a) => a.is_current) ?? assessments[0];
  const authMeta = AUTHORISATION_STATUSES[c.authorisation_status as keyof typeof AUTHORISATION_STATUSES];
  const cls = classMeta(c.observation_class);
  const isDemo = c.data_provenance === "DEMONSTRATION";

  const caseProps = {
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
  };

  const ndviSeries = measurements
    .filter((m) => m.index_name === "NDVI")
    .map((m) => ({ date: fmtDate(m.acquired_at), value: m.mean_value }));

  return (
    <div className="page">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[10.5px] text-ink-3">
            <Link href="/incidents" className="hover:text-ink">
              Case register
            </Link>
            <span>/</span>
            <span className="mono">{c.case_ref}</span>
          </div>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[19px] font-semibold tracking-tight text-ink">
            {cls.label}
            {isDemo && <Badge tone="watch">DEMONSTRATION FIXTURE</Badge>}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-2">
            <span>{c.district ?? "district unknown"}</span>
            <span className="text-ink-3">·</span>
            <span>{c.environment === "FOREST" ? "Forest monitoring" : "Urban canopy monitoring"}</span>
            <span className="text-ink-3">·</span>
            <span className="mono">{fmtCoord(c.centroid_lon, c.centroid_lat)}</span>
            <span className="text-ink-3">·</span>
            <span>detected {fmtDate(c.detection_date)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusChip kind="case" code={c.case_status} />
          <StatusChip kind="review" code={c.review_status} />
          <StatusChip kind="auth" code={c.authorisation_status} />
          <Link href={`/incidents/${c.id}/report`} className="btn btn-primary h-[27px]">
            Case report
          </Link>
        </div>
      </div>

      {isDemo && (
        <Notice tone="watch" title="This is a demonstration record">
          Every value on this page belongs to a synthetic fixture created by <span className="mono">scripts/seed-demo.mjs</span>.
          It exercises the investigation workflow; it is not an environmental finding and must not be cited as one.
        </Notice>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_368px]">
        <div className="min-w-0 space-y-3">
          <Panel title="Observation summary" subtitle={zone ? `Monitoring zone ${zone.code} · ${zone.name}` : undefined}>
            <div className="grid gap-x-6 sm:grid-cols-2">
              <KeyValue
                items={[
                  ["Case ID", <span className="mono">{c.case_ref}</span>],
                  ["Coordinates", <span className="mono">{fmtCoord(c.centroid_lon, c.centroid_lat)}</span>],
                  ["District", c.district ?? "—"],
                  ["Monitoring zone", zone ? `${zone.code} · ${zone.zone_type.replaceAll("_", " ")}` : "—"],
                  ["Environment", c.environment === "FOREST" ? "Forest / canopy patch" : "Urban canopy"],
                  ["Detection date", fmtDate(c.detection_date)],
                ]}
              />
              <KeyValue
                items={[
                  ["Last observation", fmtDate(c.last_observation_date)],
                  ["Affected area (estimate)", fmtHa(c.affected_area_ha)],
                  ["NDVI before → after", `${fmtNum(c.ndvi_before, 3)} → ${fmtNum(c.ndvi_after, 3)}`],
                  ["Change", <span className={c.delta_ndvi && c.delta_ndvi < -0.15 ? "text-alert" : ""}>{fmtSigned(c.delta_ndvi)}</span>],
                  ["Data quality", <StatusChip kind="quality" code={c.data_quality} />],
                  ["Evidence availability", <StatusChip kind="evidence" code={c.evidence_availability} />],
                ]}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="label-xs">Possible causes under consideration</span>
              {(JSON.parse(c.possible_causes || "[]") as string[]).map((code) => (
                <Badge key={code} tone="neutral">
                  {CAUSES[code as keyof typeof CAUSES] ?? code}
                </Badge>
              ))}
            </div>
          </Panel>

          <Panel
            title="Evidence register"
            subtitle="What the record actually contains — including what is missing"
            actions={<Badge tone="neutral">{evidence.length} entries</Badge>}
          >
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Evidence</th>
                    <th>Bearing</th>
                    <th>Observed</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {evidence.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-ink-3">
                        No evidence records. The case cannot be assessed without evidence.
                      </td>
                    </tr>
                  )}
                  {evidence.map((ev) => {
                    const dir = DIRECTION_LABEL[ev.direction] ?? { label: ev.direction, tone: "neutral" };
                    return (
                      <tr key={ev.id}>
                        <td className="whitespace-nowrap text-[11px] text-ink-3">{KIND_LABEL[ev.kind] ?? ev.kind}</td>
                        <td className="max-w-[420px] text-[11.5px]">{ev.summary}</td>
                        <td>
                          <Badge tone={dir.tone}>{dir.label}</Badge>
                        </td>
                        <td className="whitespace-nowrap text-[11px] text-ink-3">{fmtDate(ev.observed_at)}</td>
                        <td className="text-[10.5px] text-ink-3">
                          {ev.source}
                          {ev.data_provenance === "DEMONSTRATION" && (
                            <span className="ml-1 text-watch">· demo</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel
            title="TREE-EVIDENCE assessment"
            subtitle={`${model.name} · ${model.calibration_status.replaceAll("_", " ").toLowerCase()}`}
            actions={<Badge tone="info">E = Σ w·feature</Badge>}
          >
            <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
              <div>
                <div className="label-xs">Evidence indicator</div>
                <div className="mono mt-1 text-[30px] leading-none text-ink">
                  {score ? score.score.toFixed(2) : "—"}
                </div>
                <div className="mt-1 text-[11px] text-ink-2">{score?.band?.label ?? "not computed"}</div>
                <div className="mt-3">
                  <div className="label-xs">Uncertainty</div>
                  <div className="mono mt-1 text-[13px] text-ink-2">±{score ? score.uncertainty.toFixed(2) : "—"}</div>
                </div>
                <div className="mt-3">
                  <div className="label-xs">Model version</div>
                  <div className="mono mt-1 break-all text-[10.5px] text-ink-3">{c.model_version}</div>
                </div>
                <div className="mt-3">
                  <div className="label-xs">Weights</div>
                  <div className="mono mt-1 space-y-0.5 text-[10px] text-ink-3">
                    {Object.entries(model.weights).map(([k, v]) => (
                      <div key={k}>
                        w{k} = {v.toFixed(2)}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="space-y-2.5">
                {(["D", "P", "R", "S", "Q"] as const).map((key) => {
                  const meta = model.features[key];
                  const norm = detection ? JSON.parse(detection.features)[key] : null;
                  const contribution = contributions?.[key] ?? 0;
                  const missing = features?.[key] === null || features?.[key] === undefined;
                  return (
                    <div key={key}>
                      <div className="flex items-baseline justify-between gap-2 text-[11px]">
                        <span className="text-ink-2">
                          <span className="mono mr-1 text-canopy">{key}</span>
                          {meta.label}
                        </span>
                        <span className="mono text-[10.5px] text-ink-3">
                          {missing ? "missing" : `${(contribution as number).toFixed(3)}`}
                        </span>
                      </div>
                      <div className="mt-1">
                        <Bar value={missing ? 0 : (contribution as number)} max={0.32} tone={missing ? "watch" : "canopy"} />
                      </div>
                    </div>
                  );
                })}
                <div className="mt-3 space-y-1 border-t border-line pt-2">
                  <div className="label-xs">Interpretation</div>
                  {explanations.map((e, i) => (
                    <p key={i} className="text-[11.5px] leading-relaxed text-ink-2">
                      · {e}
                    </p>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-3">
              <Notice tone="watch" title="How to read this number">
                {TERMINOLOGY_NOTES.score}
              </Notice>
            </div>
          </Panel>

          <Panel title="Cause assessment" subtitle={currentAssessment ? `Hypothesis: ${CAUSES[currentAssessment.hypothesis as keyof typeof CAUSES] ?? currentAssessment.hypothesis} · assessed by ${currentAssessment.assessed_by}` : undefined}>
            {!currentAssessment ? (
              <EmptyState title="No cause assessment recorded" compact>
                A reviewer must record the hypotheses, the evidence for and against each, and the missing information.
              </EmptyState>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {(
                  [
                    ["Evidence supporting", currentAssessment.supporting, "text-ink-2"],
                    ["Evidence against", currentAssessment.contradicting, "text-ink-2"],
                    ["Missing information", currentAssessment.missing, "text-watch"],
                    ["Alternative explanations", currentAssessment.alternatives, "text-ink-2"],
                    ["Data-quality limitations", currentAssessment.limitations, "text-ink-2"],
                  ] as [string, string, string][]
                ).map(([title, json, tone]) => {
                  const items: string[] = JSON.parse(json || "[]");
                  return (
                    <div key={title}>
                      <div className="label-xs">{title}</div>
                      <ul className={cn("mt-1 space-y-1 text-[11.5px] leading-relaxed", tone)}>
                        {items.length ? items.map((it, i) => <li key={i}>· {it}</li>) : <li className="text-ink-3">—</li>}
                      </ul>
                    </div>
                  );
                })}
                <div className="md:col-span-2 border-t border-line pt-2">
                  <div className="label-xs">Recommended next verification step</div>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink">{currentAssessment.next_step}</p>
                </div>
              </div>
            )}
          </Panel>

          <Panel
            title="Authorisation verification"
            subtitle="Delhi permission records · manual evidence entry only"
            actions={<StatusChip kind="auth" code={c.authorisation_status} />}
          >
            <Notice tone={c.authorisation_status === "VERIFIED_MATCH" ? "canopy" : "watch"}>{TERMINOLOGY_NOTES.authorisation}</Notice>
            <div className="mt-2">
              <div className="label-xs mb-1">Recorded checks</div>
              {checks.length === 0 ? (
                <EmptyState title="No authorisation check recorded" compact>
                  Detection and authorisation are deliberately separate. A vegetation change says nothing about legal status
                  until someone checks the applicable permission records and records where they looked.
                </EmptyState>
              ) : (
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Outcome</th>
                      <th>Record</th>
                      <th>Assessed</th>
                      <th>Where checked</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checks.map((ck) => (
                      <tr key={ck.id}>
                        <td>
                          <Badge tone={ck.outcome === "VERIFIED_MATCH" ? "ok" : ck.outcome === "NO_MATCH_FOUND" ? "alert" : "watch"}>
                            {AUTHORISATION_STATUSES[ck.outcome === "POSSIBLE_MATCH" ? "POSSIBLE_MATCH_NEEDS_REVIEW" : ck.outcome === "NO_MATCH_FOUND" ? "NO_MATCH_IN_AVAILABLE_RECORDS" : ck.outcome === "EXCEPTION_NEEDS_OFFICIAL_VERIFICATION" ? "EXCEPTION_REQUIRES_OFFICIAL_VERIFICATION" : ck.outcome === "UNKNOWN" ? "AUTHORISATION_UNKNOWN" : "VERIFIED_MATCH"]?.label ?? ck.outcome}
                          </Badge>
                        </td>
                        <td className="text-[11px]">
                          {ck.permission_ref ? (
                            <>
                              <span className="mono">{ck.permission_ref}</span>
                              <div className="text-[10px] text-ink-3">{ck.issuing_authority}</div>
                              {ck.auth_provenance === "DEMONSTRATION" && <span className="text-[10px] text-watch">demo record</span>}
                            </>
                          ) : (
                            <span className="text-ink-3">no record referenced</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-[10.5px] text-ink-3">
                          {fmtDate(ck.assessed_at)} · {ck.assessed_by}
                        </td>
                        <td className="max-w-[320px] text-[11px]">{ck.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {nearbyAuth.length > 0 && (
              <details className="mt-3 border border-line">
                <summary className="cursor-pointer px-2.5 py-1.5 text-[11.5px] text-ink-2">
                  Permission records on file for {c.district} ({nearbyAuth.length})
                </summary>
                <div className="border-t border-line p-2">
                  <table className="table-base">
                    <thead>
                      <tr>
                        <th>Reference</th>
                        <th>Site</th>
                        <th>Validity</th>
                        <th>Record status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {nearbyAuth.map((a) => (
                        <tr key={a.id}>
                          <td className="mono text-[10.5px]">{a.permission_ref}</td>
                          <td className="text-[11px]">{a.site_name}</td>
                          <td className="text-[10.5px] text-ink-3">
                            {fmtDate(a.valid_from)} → {fmtDate(a.valid_to)}
                          </td>
                          <td>
                            <Badge tone={a.record_status === "DEMONSTRATION_ONLY" ? "watch" : "neutral"}>
                              {a.record_status.replaceAll("_", " ").toLowerCase()}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </Panel>

          <div className="grid gap-3 md:grid-cols-2">
            <Panel title="Review history" dense>
              {reviews.length === 0 ? (
                <div className="p-3">
                  <EmptyState compact title="Not reviewed" >
                    No named reviewer has recorded a decision. Automated output is not a decision.
                  </EmptyState>
                </div>
              ) : (
                <ul className="divide-y divide-line/60">
                  {reviews.map((r) => (
                    <li key={r.id} className="p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone={r.decision === "REJECTED" ? "neutral" : "ok"}>{r.decision.replaceAll("_", " ").toLowerCase()}</Badge>
                        <span className="text-[10px] text-ink-3">
                          {fmtDate(r.decided_at)} · {r.reviewer}
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-ink-2">{r.rationale}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Case timeline" dense>
              {updates.length === 0 ? (
                <div className="p-3">
                  <EmptyState compact title="No timeline entries" />
                </div>
              ) : (
                <ul className="divide-y divide-line/60">
                  {updates.slice(0, 8).map((u) => (
                    <li key={u.id} className="px-2.5 py-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[10px] uppercase tracking-wider text-ink-3">
                          {u.kind} · {u.actor}
                        </span>
                        <span className="mono shrink-0 text-[10px] text-ink-3">{fmtDate(u.at)}</span>
                      </div>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-ink-2">{u.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <Panel title="Labels & references" dense>
            <div className="grid gap-3 p-3 sm:grid-cols-2">
              <div>
                <div className="label-xs mb-1">Research labels</div>
                {labels.length === 0 ? (
                  <p className="text-[11px] text-ink-3">No label. An unlabelled case cannot enter the evaluation set.</p>
                ) : (
                  labels.map((l) => (
                    <div key={l.id} className="flex items-center gap-1.5 py-0.5">
                      <Badge tone={l.label === "DISTURBANCE" ? "alert" : l.label === "NO_DISTURBANCE" ? "neutral" : "watch"}>
                        {l.label.replaceAll("_", " ").toLowerCase()}
                      </Badge>
                      <span className="text-[10px] text-ink-3">
                        {l.label_source.replaceAll("_", " ").toLowerCase()} · {l.labelled_by}
                      </span>
                    </div>
                  ))
                )}
              </div>
              <div>
                <div className="label-xs mb-1">Referrals</div>
                {referrals.length === 0 ? (
                  <p className="text-[11px] text-ink-3">No referral recorded for this case.</p>
                ) : (
                  referrals.map((r) => (
                    <div key={r.id} className="py-0.5 text-[11px] text-ink-2">
                      {r.org_name} · <span className="text-ink-3">{r.status} via {r.channel}</span>
                    </div>
                  ))
                )}
                {audits.length > 0 && (
                  <div className="mt-2 border-t border-line pt-1.5">
                    <div className="label-xs mb-1">Audit ({audits.length})</div>
                    {audits.slice(0, 4).map((a) => (
                      <div key={a.id} className="mono text-[10px] text-ink-3">
                        {fmtDate(a.at)} {a.action} — {a.actor}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Panel>
        </div>

        {/* right rail */}
        <div className="space-y-3">
          <Panel title="Location" subtitle={zone ? `${zone.name} · ${fmtHa(zone.area_ha)} zone` : undefined} dense>
            <div className="p-2">
              <CaseMap caseProps={caseProps} />
              <p className="mt-1.5 text-[10px] leading-snug text-ink-3">
                Satellite basemap is a display layer (Esri World Imagery), not an analysis input. Case footprint geometry is
                {isDemo ? " a synthetic fixture footprint." : " derived from the detection record."}
              </p>
            </div>
          </Panel>

          <Panel title="Recorded vegetation indices" dense>
            {measurements.length === 0 ? (
              <div className="p-2.5">
                <EmptyState compact title="No processed index series">
                  NDVI/NDMI time series come from the ingestion pipeline. None exists for this zone, so no series is drawn —
                  the fixture values above are attributes, not imagery.
                </EmptyState>
              </div>
            ) : (
              <div className="p-2.5">
                <div className="mono text-[10.5px] text-ink-3">
                  {ndviSeries.length} NDVI observations from processed scenes
                </div>
                <table className="table-base mt-1">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>NDVI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ndviSeries.map((s, i) => (
                      <tr key={i}>
                        <td>{s.date}</td>
                        <td className="mono">{fmtNum(s.value, 3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="Reviewer action" subtitle="Every decision requires a named reviewer and a rationale">
            <ReviewForm
              caseId={c.id}
              users={users.map((u) => ({ name: u.name, role: u.role }))}
              currentClass={c.observation_class}
              currentStatus={c.case_status}
            />
          </Panel>

          <Panel title="Authorisation check" subtitle="Manual evidence entry — no permission API exists">
            <AuthorisationForm
              caseId={c.id}
              users={users.map((u) => ({ name: u.name }))}
              records={nearbyAuth.map((a) => ({
                id: a.id,
                permission_ref: a.permission_ref,
                issuing_authority: a.issuing_authority,
                record_status: a.record_status,
              }))}
            />
          </Panel>

          <Panel title="Referral" subtitle="Consent-gated · simulated channel">
            <ReferralForm
              caseId={c.id}
              users={users.map((u) => ({ name: u.name }))}
              organisations={orgs.map((o) => ({ id: o.id, name: o.name, type: o.type, referral_consent: o.referral_consent }))}
            />
          </Panel>

          <Panel title="Case notes">
            <NoteForm caseId={c.id} users={users.map((u) => ({ name: u.name }))} />
          </Panel>

          <Panel title="Provenance" dense>
            <div className="space-y-1.5 p-2.5 text-[10.5px] leading-snug text-ink-3">
              <div className="flex items-center justify-between">
                <span>Case data</span>
                <StatusChip kind="provenance" code={c.data_provenance} />
              </div>
              <div className="flex items-center justify-between">
                <span>Geometry source</span>
                <span>{isDemo ? "synthetic fixture footprint" : "detection output"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Zone geometry</span>
                <span>{zone?.source ?? "—"}</span>
              </div>
              <p className="border-t border-line pt-1.5">
                {PROVENANCE[c.data_provenance as keyof typeof PROVENANCE]?.description}
              </p>
              <p>{TERMINOLOGY_NOTES.detection}</p>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}


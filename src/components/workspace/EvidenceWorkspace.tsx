import Link from "next/link";
import { Panel, Badge, StatusChip, EmptyState, KeyValue, Bar, Notice as AlertBox } from "@/components/ui";
import { CaseMap } from "@/components/map/CaseMap";
import { ReviewForm, NoteForm, AuthorisationForm, ReferralForm } from "@/components/case/CaseForms";
import { OutreachPanel } from "./OutreachPanel";
import type { MatchResult } from "@/lib/matching";
import { fmtDate, fmtHa, fmtNum, fmtCoord, fmtSigned } from "@/lib/format";
import { classMeta, CAUSES, AUTHORISATION_STATUSES, PROVENANCE, TERMINOLOGY_NOTES } from "@/lib/taxonomy";
import model from "../../../models/tree-evidence.v0.1-experimental.json";

const DIRECTION: Record<string, { label: string; tone: string }> = {
  SUPPORTS_DISTURBANCE: { label: "Supports disturbance", tone: "alert" },
  SUPPORTS_SEASONAL: { label: "Supports seasonal variation", tone: "info" },
  SUPPORTS_NATURAL: { label: "Supports natural cause", tone: "watch" },
  SUPPORTS_REMOVAL: { label: "Supports removal", tone: "alert" },
  INCONCLUSIVE: { label: "Inconclusive", tone: "neutral" },
  MISSING: { label: "Missing evidence", tone: "watch" },
};

const KIND: Record<string, string> = {
  OPTICAL: "Optical",
  RADAR: "Radar",
  IMAGERY_QUALITY: "Image quality",
  WEATHER: "Weather",
  FIELD: "Field",
  PERMISSION: "Permission",
  CONTEXT: "Context",
  NEWS: "News report",
  REPORT: "Official report",
};

type CaseData = {
  case: any;
  evidence: any[];
  detection: any;
  assessments: any[];
  reviews: any[];
  updates: any[];
  checks: any[];
  labels: any[];
  referrals: any[];
  measurements: any[];
  zone: any;
  nearbyAuth: any[];
  audits: any[];
};

/**
 * Pane 3 of the incident workspace: the evidence record and the action rail.
 * Every action posts to an existing API route and writes an auditable row.
 */
export function EvidenceWorkspace({
  data,
  users,
  orgs,
  nearby,
  outreach,
  responses,
}: {
  data: CaseData;
  users: { name: string; role: string }[];
  orgs: { id: string; name: string; type: string; referral_consent: number }[];
  nearby: MatchResult;
  outreach: any[];
  responses: any[];
}) {
  const { case: c, evidence, detection, assessments, reviews, updates, checks, labels, referrals, measurements, zone, nearbyAuth } = data;
  const cls = classMeta(c.observation_class);
  const isDemo = c.data_provenance === "DEMONSTRATION";
  const score = detection ? JSON.parse(detection.score) : null;
  const contributions = detection ? JSON.parse(detection.component_scores) : null;
  const featureValues = detection ? JSON.parse(detection.features) : null;
  const explanations: string[] = detection ? JSON.parse(detection.explanations) : [];
  const currentAssessment = assessments.find((a) => a.is_current) ?? assessments[0];
  const ndviSeries = measurements.filter((m) => m.index_name === "NDVI");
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
    geometry: c.geometry,
  };

  return (
    <div className="space-y-5">
      <div className="border-2 border-ink bg-surface p-4 shadow-hard">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono text-[11px] font-semibold text-ink">{c.case_ref}</span>
              {isDemo ? <Badge tone="watch">demonstration fixture</Badge> : <Badge tone="ok">observed record</Badge>}
            </div>
            <h2 className="display mt-1.5 text-[19px] font-bold leading-tight text-ink">{cls.label}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] text-ink-3">
              <span>{c.district ?? "district unknown"}</span>
              <span>·</span>
              <span>{fmtCoord(c.centroid_lon, c.centroid_lat)}</span>
              <span>·</span>
              <span>detected {fmtDate(c.detection_date)}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusChip kind="review" code={c.review_status} />
            <StatusChip kind="case" code={c.case_status} />
            <Link href={`/incidents/${c.id}`} className="btn text-[11px]">
              Full record
            </Link>
            <Link href={`/incidents/${c.id}/report`} className="btn btn-primary text-[11px]">
              Case report
            </Link>
          </div>
        </div>
      </div>

      {isDemo && (
        <AlertBox tone="watch" title="Demonstration record">
          This fixture exercises the investigation workflow. Its values are not environmental findings and must not be cited as
          one.
        </AlertBox>
      )}

      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_330px]">
        <div className="min-w-0 space-y-5">
          <Panel title="Incident information" subtitle={zone ? `Monitoring zone ${zone.code} · ${zone.name}` : "No monitoring zone linked"} dense>
            <div className="grid gap-x-6 px-4 py-3 sm:grid-cols-2">
              <KeyValue
                items={[
                  ["Incident ID", <span className="mono">{c.case_ref}</span>],
                  ["Coordinates", <span className="mono">{fmtCoord(c.centroid_lon, c.centroid_lat)}</span>],
                  ["District", c.district ?? "—"],
                  ["State", zone?.state_code ?? "IN-DL"],
                ]}
              />
              <KeyValue
                items={[
                  ["Detected / reported", fmtDate(c.detection_date)],
                  ["Last observation", fmtDate(c.last_observation_date)],
                  ["Discovery source", "Satellite change detection"],
                  ["Data provenance", <StatusChip kind="provenance" code={c.data_provenance} />],
                ]}
              />
            </div>
            <div className="border-t-2 border-ink px-4 py-2.5">
              <div className="label-xs">Candidate causes under review</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {(JSON.parse(c.possible_causes || "[]") as string[]).map((code) => (
                  <Badge key={code}>{CAUSES[code as keyof typeof CAUSES] ?? code}</Badge>
                ))}
                {!JSON.parse(c.possible_causes || "[]").length && <span className="text-[11px] text-ink-3">None recorded</span>}
              </div>
            </div>
          </Panel>

          <Panel
            title="Evidence"
            subtitle="Satellite, image-quality and context records held for this incident — including what is missing"
            actions={<Badge>{evidence.length} entries</Badge>}
            dense
          >
            <div className="overflow-x-auto">
              <table className="table-base min-w-[620px]">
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
                      <td colSpan={5} className="py-5 text-center text-ink-3">
                        No evidence records. The incident cannot be assessed without evidence.
                      </td>
                    </tr>
                  )}
                  {evidence.map((ev) => {
                    const dir = DIRECTION[ev.direction] ?? { label: ev.direction, tone: "neutral" };
                    return (
                      <tr key={ev.id}>
                        <td className="whitespace-nowrap font-mono text-[9.5px] uppercase tracking-[0.08em] text-ink-3">
                          {KIND[ev.kind] ?? ev.kind}
                        </td>
                        <td className="max-w-[420px] text-[11.5px]">{ev.summary}</td>
                        <td>
                          <Badge tone={dir.tone}>{dir.label}</Badge>
                        </td>
                        <td className="whitespace-nowrap text-[10.5px] text-ink-3">{fmtDate(ev.observed_at)}</td>
                        <td className="text-[10.5px] text-ink-3">
                          {ev.source}
                          {ev.data_provenance === "DEMONSTRATION" && <span className="ml-1 text-watch">· demo</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="TREE-EVIDENCE assessment" dense>
              <div className="space-y-3 p-4">
                <div className="flex items-end justify-between gap-3 border-b-2 border-ink pb-3">
                  <div>
                    <div className="label-xs">Evidence indicator</div>
                    <div className="display mt-1 text-[34px] font-bold leading-none text-ink">
                      {score ? score.score.toFixed(2) : "—"}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] font-semibold text-ink">{score?.band?.label ?? "not computed"}</div>
                    <div className="mono text-[10px] text-ink-3">±{score ? score.uncertainty.toFixed(2) : "—"}</div>
                    <div className="mono mt-1 text-[8.5px] uppercase tracking-[0.08em] text-ink-3">
                      {model.calibration_status.replaceAll("_", " ").toLowerCase()}
                    </div>
                  </div>
                </div>
                {(["D", "P", "R", "S", "Q"] as const).map((key) => {
                  const meta = model.features[key];
                  const contribution = contributions?.[key] ?? 0;
                  const missing = featureValues?.[key] === null || featureValues?.[key] === undefined;
                  return (
                    <div key={key}>
                      <div className="flex items-baseline justify-between gap-2 text-[10.5px]">
                        <span className="text-ink-2">
                          <span className="mono mr-1 font-semibold text-ink">{key}</span>
                          {meta.label}
                        </span>
                        <span className="mono text-[9.5px] text-ink-3">{missing ? "missing" : contribution.toFixed(3)}</span>
                      </div>
                      <div className="mt-1">
                        <Bar value={missing ? 0 : contribution} max={0.32} tone={missing ? "watch" : "canopy"} />
                      </div>
                    </div>
                  );
                })}
                <div className="border-t-2 border-ink pt-2.5">
                  <div className="label-xs">Interpretation</div>
                  {explanations.map((e, i) => (
                    <p key={i} className="mt-1 text-[10.5px] leading-relaxed text-ink-2">
                      · {e}
                    </p>
                  ))}
                  {!explanations.length && <p className="mt-1 text-[10.5px] text-ink-3">No assessment stored.</p>}
                </div>
                <p className="border-t border-ink/20 pt-2 text-[9.5px] leading-relaxed text-ink-3">
                  {TERMINOLOGY_NOTES.score}
                </p>
              </div>
            </Panel>

            <Panel title="Verification status" dense>
              <div className="space-y-3 p-4">
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ["Evidence availability", c.evidence_availability.replaceAll("_", " ").toLowerCase()],
                    ["Data quality", c.data_quality.toLowerCase()],
                    ["Human review", c.review_status.replaceAll("_", " ").toLowerCase()],
                    ["Authorisation", c.authorisation_status.replaceAll("_", " ").toLowerCase()],
                  ].map(([k, v]) => (
                    <div key={k} className="min-w-0 border-2 border-ink bg-surface-2 px-2.5 py-2">
                      <div className="label-xs">{k}</div>
                      <div className="mt-1 break-words text-[10.5px] font-semibold leading-tight text-ink">{v}</div>
                    </div>
                  ))}
                </div>

                <div>
                  <div className="label-xs">Independent corroboration</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-2">
                    {evidence.filter((e) => e.kind !== "OPTICAL").length} non-optical record
                    {evidence.filter((e) => e.kind !== "OPTICAL").length === 1 ? "" : "s"};{" "}
                    {evidence.filter((e) => e.direction === "SUPPORTS_DISTURBANCE").length} record(s) support a disturbance.
                  </p>
                </div>

                <div>
                  <div className="label-xs">Unresolved questions</div>
                  {currentAssessment ? (
                    <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-ink-2">
                      {(JSON.parse(currentAssessment.missing || "[]") as string[]).map((m, i) => (
                        <li key={i}>· {m}</li>
                      ))}
                      {(JSON.parse(currentAssessment.missing || "[]") as string[]).length === 0 && (
                        <li className="text-ink-3">No missing information recorded.</li>
                      )}
                    </ul>
                  ) : (
                    <p className="mt-1 text-[11px] text-ink-3">No cause assessment recorded.</p>
                  )}
                </div>

                <div className="border-t-2 border-ink pt-2.5">
                  <div className="flex items-center justify-between">
                    <div className="label-xs">Authorisation checks</div>
                    <StatusChip kind="auth" code={c.authorisation_status} />
                  </div>
                  {checks.length === 0 ? (
                    <p className="mt-1 text-[10.5px] leading-relaxed text-ink-3">
                      No permission record has been checked. A missing record is not evidence of an offence.
                    </p>
                  ) : (
                    <ul className="mt-1.5 space-y-1.5">
                      {checks.slice(0, 3).map((ck) => (
                        <li key={ck.id} className="text-[10.5px] leading-snug text-ink-2">
                          <span className="mono text-[9.5px] text-ink-3">{fmtDate(ck.assessed_at)}</span> · {ck.assessed_by} ·{" "}
                          {AUTHORISATION_STATUSES[
                            ck.outcome === "NO_MATCH_FOUND"
                              ? "NO_MATCH_IN_AVAILABLE_RECORDS"
                              : ck.outcome === "POSSIBLE_MATCH"
                                ? "POSSIBLE_MATCH_NEEDS_REVIEW"
                                : ck.outcome === "EXCEPTION_NEEDS_OFFICIAL_VERIFICATION"
                                  ? "EXCEPTION_REQUIRES_OFFICIAL_VERIFICATION"
                                  : ck.outcome === "UNKNOWN"
                                    ? "AUTHORISATION_UNKNOWN"
                                    : "VERIFIED_MATCH"
                          ]?.label ?? ck.outcome}
                          {ck.permission_ref ? ` · ${ck.permission_ref}` : ""}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Panel>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Review history" dense>
              {reviews.length === 0 ? (
                <div className="p-4">
                  <EmptyState compact title="Not reviewed">
                    No named reviewer has recorded a decision. Automated output is not a decision.
                  </EmptyState>
                </div>
              ) : (
                <ul className="divide-y divide-ink/15">
                  {reviews.map((r) => (
                    <li key={r.id} className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone={r.decision === "REJECTED" ? "neutral" : "ok"}>
                          {r.decision.replaceAll("_", " ").toLowerCase()}
                        </Badge>
                        <span className="mono text-[9.5px] text-ink-3">
                          {fmtDate(r.decided_at)} · {r.reviewer}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-ink-2">{r.rationale}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Case timeline" dense>
              {updates.length === 0 ? (
                <div className="p-4">
                  <EmptyState compact title="No timeline entries" />
                </div>
              ) : (
                <ul className="divide-y divide-ink/15">
                  {updates.slice(0, 6).map((u) => (
                    <li key={u.id} className="px-4 py-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-ink-3">
                          {u.kind} · {u.actor}
                        </span>
                        <span className="mono shrink-0 text-[9.5px] text-ink-3">{fmtDate(u.at)}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-ink-2">{u.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>

        {/* Action rail */}
        <div className="space-y-5">
          <Panel title="Geography" subtitle={zone ? `${zone.name} · ${fmtHa(zone.area_ha)}` : undefined} dense>
            <div className="p-2">
              <CaseMap
                caseProps={caseProps}
                organisations={nearby.matches.map((m) => ({
                  id: m.org.id,
                  name: m.org.name,
                  type: m.org.type,
                  latitude: m.org.latitude!,
                  longitude: m.org.longitude!,
                }))}
              />
              <p className="mt-2 px-1 text-[9.5px] leading-snug text-ink-3">
                Basemap is a display layer. The footprint comes from {isDemo ? "a synthetic fixture." : "the detection record."}
              </p>
            </div>
          </Panel>

          <OutreachPanel
            caseId={c.id}
            nearby={nearby}
            outreach={outreach}
            responses={responses}
            users={users.map((u) => ({ name: u.name }))}
          />

          <Panel title="1 · Review decision" subtitle="Confirm, reject or request more evidence. Stored with a named reviewer.">
            <ReviewForm
              caseId={c.id}
              users={users.map((u) => ({ name: u.name, role: u.role }))}
              currentClass={c.observation_class}
              currentStatus={c.case_status}
            />
          </Panel>

          <Panel title="2 · Authorisation outcome" subtitle="Record an official outcome only after checking a permission record.">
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

          <Panel title="3 · Referral" subtitle="Consent-gated. Transport is simulated; nothing leaves this machine.">
            <ReferralForm
              caseId={c.id}
              users={users.map((u) => ({ name: u.name }))}
              organisations={orgs.map((o) => ({ id: o.id, name: o.name, type: o.type, referral_consent: o.referral_consent }))}
            />
          </Panel>

          <Panel title="4 · Case note">
            <NoteForm caseId={c.id} users={users.map((u) => ({ name: u.name }))} />
          </Panel>

          <Panel title="Record provenance" dense>
            <div className="space-y-1.5 p-4 text-[10.5px] leading-snug text-ink-3">
              <div className="flex items-center justify-between">
                <span>Case data</span>
                <StatusChip kind="provenance" code={c.data_provenance} />
              </div>
              <div className="flex justify-between">
                <span>Recorded vegetation indices</span>
                <span className="mono text-ink-2">{ndviSeries.length}</span>
              </div>
              <div className="flex justify-between">
                <span>Referrals recorded</span>
                <span className="mono text-ink-2">{referrals.length}</span>
              </div>
              <div className="flex justify-between">
                <span>Research labels</span>
                <span className="mono text-ink-2">{labels.length}</span>
              </div>
              <p className="border-t border-ink/20 pt-2">
                {PROVENANCE[c.data_provenance as keyof typeof PROVENANCE]?.description}
              </p>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

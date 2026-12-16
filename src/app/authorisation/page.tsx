import Link from "next/link";
import { PageHeader, Panel, Badge, StatusChip, EmptyState, Notice, Stat } from "@/components/ui";
import {
  listAuthorisations,
  listCaseAuthorisationChecks,
  listUsers,
  listAudit,
  getAuthorisationConnectors,
} from "@/lib/queries";
import { PermissionRecordForm } from "@/components/authorisation/PermissionRecordForm";
import { fmtDate, fmtHa, fmtInt, relativeTime } from "@/lib/format";
import { AUTHORISATION_STATUSES, TERMINOLOGY_NOTES } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

export default function AuthorisationPage() {
  const records = listAuthorisations();
  const checks = listCaseAuthorisationChecks();
  const users = listUsers();
  const connectors = getAuthorisationConnectors();
  const auditEvents = listAudit(30).filter((a) => a.action.includes("AUTHORISATION") || a.action.includes("CONSENT"));
  const verified = records.filter((r) => r.record_status === "VERIFIED_PRIMARY_SOURCE").length;
  const demo = records.filter((r) => r.data_provenance === "DEMONSTRATION").length;

  return (
    <div className="page">
      <PageHeader
        eyebrow="Casework · Authorisation verification"
        title="Permission records & verification workflow"
        description="Detection and authorisation are separate questions. This module holds the permission records a reviewer has actually examined, records the outcome of each check, and keeps an auditable trail of who decided what and where they looked."
      >
        <Badge tone="neutral">{records.length} records</Badge>
        <Badge tone="watch">{checks.length} case checks</Badge>
      </PageHeader>

      <Notice tone="alert" title="No machine-readable permission feed was found for either state">
        The Delhi Forest Department / e-Forest resources and the Karnataka Forest Department (Aranya) website were probed:
        both are reachable as public pages, neither exposes a documented API for tree-removal permissions. VAN-RAKSHA
        therefore does not query one and does not infer a permission from a page being online. Records enter through manual
        evidence entry with the source recorded, and every case-level check stores a named assessor. Connector definitions live
        in <span className="mono">config/authorisation-sources.json</span>.
      </Notice>

      <div className="grid grid-cols-2 gap-x-6 gap-y-7 md:grid-cols-4">
        <Stat label="Records on file" value={fmtInt(records.length)} hint={`${verified} verified against a primary source`} />
        <Stat label="Demonstration records" value={fmtInt(demo)} hint="synthetic test records, labelled" tone={demo ? "watch" : undefined} />
        <Stat label="Case checks recorded" value={fmtInt(checks.length)} hint="each has a named assessor and location checked" />
        <Stat label="Verified matches" value={fmtInt(checks.filter((c) => c.outcome === "VERIFIED_MATCH").length)} hint="authorisation verified for a case footprint" tone="canopy" />
      </div>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <Panel title="Permission records" subtitle="Every record states its verification source and record status" dense>
            {records.length === 0 ? (
              <div className="p-3">
                <EmptyState title="No permission records">
                  Add a record only after reading an actual permission. Do not enter inferred or assumed permissions.
                </EmptyState>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Authority / site</th>
                      <th>District</th>
                      <th>Validity</th>
                      <th className="text-right">Area / trees</th>
                      <th>Activity</th>
                      <th>Record status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((r) => (
                      <tr key={r.id}>
                        <td className="mono text-[10.5px]">{r.permission_ref}</td>
                        <td className="max-w-[220px]">
                          <div className="truncate text-[11px]">{r.issuing_authority}</div>
                          <div className="truncate text-[10px] text-ink-3">{r.site_name ?? "—"}</div>
                        </td>
                        <td className="text-[11px]">{r.district ?? "—"}</td>
                        <td className="whitespace-nowrap text-[10.5px] text-ink-3">
                          {fmtDate(r.valid_from)} → {fmtDate(r.valid_to)}
                        </td>
                        <td className="mono text-right text-[10.5px]">
                          {r.area_ha ? fmtHa(r.area_ha) : "—"}
                          {r.tree_count ? ` · ${r.tree_count} trees` : ""}
                        </td>
                        <td className="max-w-[190px] truncate text-[10.5px]">{r.permitted_activity}</td>
                        <td>
                          <Badge tone={r.record_status === "VERIFIED_PRIMARY_SOURCE" ? "ok" : r.record_status === "DEMONSTRATION_ONLY" ? "watch" : "neutral"}>
                            {r.record_status.replaceAll("_", " ").toLowerCase()}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="border-t border-line px-2.5 py-1.5 text-[10px] leading-snug text-ink-3">
              {TERMINOLOGY_NOTES.authorisation}
            </div>
          </Panel>

          <Panel title="Case-level checks" subtitle="Outcome per case, with assessor and notes" dense>
            {checks.length === 0 ? (
              <div className="p-3"><EmptyState compact title="No case checks recorded" /></div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Case</th>
                      <th>Outcome</th>
                      <th>Record</th>
                      <th>Assessor</th>
                      <th>Date</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checks.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link href={`/incidents/${c.case_id}`} className="mono text-[10.5px] text-canopy hover:underline">
                            {c.case_ref}
                          </Link>
                        </td>
                        <td>
                          <Badge tone={c.outcome === "VERIFIED_MATCH" ? "ok" : c.outcome === "NO_MATCH_FOUND" ? "alert" : "watch"}>
                            {AUTHORISATION_STATUSES[
                              c.outcome === "NO_MATCH_FOUND"
                                ? "NO_MATCH_IN_AVAILABLE_RECORDS"
                                : c.outcome === "POSSIBLE_MATCH"
                                  ? "POSSIBLE_MATCH_NEEDS_REVIEW"
                                  : c.outcome === "EXCEPTION_NEEDS_OFFICIAL_VERIFICATION"
                                    ? "EXCEPTION_REQUIRES_OFFICIAL_VERIFICATION"
                                    : c.outcome === "UNKNOWN"
                                      ? "AUTHORISATION_UNKNOWN"
                                      : "VERIFIED_MATCH"
                            ]?.label ?? c.outcome}
                          </Badge>
                        </td>
                        <td className="mono text-[10px]">{c.permission_ref ?? "none"}</td>
                        <td className="text-[10.5px]">{c.assessed_by}</td>
                        <td className="whitespace-nowrap text-[10px] text-ink-3">{fmtDate(c.assessed_at)}</td>
                        <td className="max-w-[280px] text-[10.5px]">{c.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="Workflow" subtitle="How a check is meant to be performed">
            <ol className="space-y-1.5 text-[11.5px] leading-relaxed text-ink-2">
              {[
                "Identify the competent authority for the site (Forest Department, municipal body, or the agency managing the land).",
                "Search the available record systems by site, district and date range. Record exactly what was searched.",
                "Compare location, area, tree count and validity period against the case footprint. Partial overlap is 'possible match', never 'verified'.",
                "Enter the record with its verification source, or record that no matching record was found in the available records.",
                "Never convert 'no record found' into an allegation. It means only that this system's available records do not contain a match.",
              ].map((s, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mono shrink-0 text-canopy">{String(i + 1).padStart(2, "0")}</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <div className="space-y-3">
          <Panel title="Add a permission record" subtitle="Manual evidence entry — no inferred permissions">
            <PermissionRecordForm users={users.map((u) => ({ name: u.name }))} />
          </Panel>

          <Panel title="State permission-source connectors" subtitle="Probed, not assumed" dense>
            {connectors.length === 0 ? (
              <div className="p-2.5 text-[10.5px] text-ink-3">
                No connectors installed. Run <span className="mono">npm run auth:connectors</span>.
              </div>
            ) : (
              <ul className="divide-y divide-line/60">
                {connectors.map((c: any) => (
                  <li key={c.id} className="px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-ink-2">
                        <span className="mono mr-1 text-[9.5px] text-ink-3">{c.state_code}</span>
                        {c.name}
                      </span>
                      <Badge
                        tone={
                          c.status === "AVAILABLE" ? "ok" : c.status === "REACHABLE_NO_API" ? "watch" : "alert"
                        }
                      >
                        {c.status.replaceAll("_", " ").toLowerCase()}
                      </Badge>
                    </div>
                    <div className="text-[9.5px] text-ink-3">
                      {c.authority} · {c.connector_type.replaceAll("_", " ").toLowerCase()}
                      {c.last_http_status ? ` · HTTP ${c.last_http_status}` : ""}
                    </div>
                    <p className="mt-0.5 text-[9.5px] leading-snug text-ink-3">{c.status_detail}</p>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line px-2.5 py-1.5 text-[10px] leading-snug text-ink-3">
              Outcomes stay separate: verified match · no matching record found · unknown · possible legal exception ·
              awaiting official review. A connector that cannot return a record reports “unknown”, never “unauthorised”.
            </div>
          </Panel>

          <Panel title="Authorisation audit trail" dense>
            {auditEvents.length === 0 ? (
              <div className="p-2.5 text-[11px] text-ink-3">No authorisation or consent events recorded.</div>
            ) : (
              <ul className="divide-y divide-line/60">
                {auditEvents.map((a) => (
                  <li key={a.id} className="px-2.5 py-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[10.5px] uppercase tracking-wider text-ink-2">{a.action.replaceAll("_", " ")}</span>
                      <span className="text-[9.5px] text-ink-3">{relativeTime(a.at)}</span>
                    </div>
                    <div className="mono text-[10px] text-ink-3">{a.actor} · {a.entity_type}/{a.entity_id.slice(0, 18)}</div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

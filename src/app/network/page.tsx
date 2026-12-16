import Link from "next/link";
import { PageHeader, Panel, Badge, EmptyState, Notice, Stat } from "@/components/ui";
import { getDb } from "@/lib/db";
import { listDirectory, listDirectorySources, getDirectoryStats, getOutreachMessages, getOutreachResponses } from "@/lib/queries";
import { haversineKm, OUTREACH_STATUSES } from "@/lib/matching";
import { OrganisationMap } from "@/components/network/OrganisationMap";
import { fmtDate, fmtInt } from "@/lib/format";

export const dynamic = "force-dynamic";

const ACTIVITY_FILTERS = [
  ["ALL", "All activities"],
  ["tree", "Tree protection / plantation"],
  ["forest", "Forest / habitat"],
  ["biodiversity", "Biodiversity / wildlife"],
  ["legal", "Environmental law"],
  ["research", "Research / policy"],
  ["river", "River / wetland"],
] as const;

export default async function NetworkPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; district?: string; type?: string; status?: string; activity?: string; case?: string }>;
}) {
  const sp = await searchParams;
  const all = listDirectory();
  const sources = listDirectorySources();
  const stats = getDirectoryStats();
  const outreach = getOutreachMessages();
  const responses = getOutreachResponses();

  const focusCase = sp.case
    ? (getDb().prepare("SELECT id, case_ref, centroid_lat, centroid_lon FROM cases WHERE id = ?").get(sp.case) as any)
    : null;

  const districts = Array.from(new Set(all.map((o) => o.district).filter(Boolean))).sort() as string[];

  const filtered = all.filter((o) => {
    if (sp.type && sp.type !== "ALL" && o.type !== sp.type) return false;
    if (sp.status && sp.status !== "ALL" && (o.verification_status ?? "UNVERIFIED") !== sp.status) return false;
    if (sp.district && sp.district !== "ALL" && o.district !== sp.district) return false;
    if (sp.activity && sp.activity !== "ALL") {
      const text = `${o.activities ?? ""} ${o.tree_experience ?? ""}`.toLowerCase();
      if (!text.includes(sp.activity)) return false;
    }
    if (sp.q) {
      const hay = [o.name, o.district, o.address, o.activities, o.public_email].join(" ").toLowerCase();
      if (!hay.includes(sp.q.toLowerCase())) return false;
    }
    return true;
  });

  const withDistance = filtered.map((o) => ({
    ...o,
    distance:
      focusCase && o.latitude != null && o.longitude != null
        ? haversineKm({ lat: focusCase.centroid_lat, lon: focusCase.centroid_lon }, { lat: o.latitude, lon: o.longitude })
        : null,
  }));
  const precisionCounts = ["STREET", "NEIGHBOURHOOD", "POSTCODE", "DISTRICT", "UNAVAILABLE"].map((p) => ({
    precision: p,
    n: all.filter((o) => (o.coordinate_precision ?? "UNAVAILABLE") === p).length,
  }));
  withDistance.sort((a, b) => {
    if (a.distance != null && b.distance != null) return a.distance - b.distance;
    return a.name.localeCompare(b.name);
  });

  const plotted = filtered
    .filter((o) => o.latitude != null && o.longitude != null)
    .map((o) => ({
      id: o.id,
      name: o.name,
      type: o.type,
      latitude: o.latitude,
      longitude: o.longitude,
      public_email: o.public_email,
      district: o.district,
    }));

  const sourceFor = (id: string) => sources.find((s) => s.organisation_id === id);

  return (
    <div className="page">
      <PageHeader
        eyebrow="Response network · Delhi environmental organisations"
        title="Organisation directory and outreach"
        description="Public organisational records compiled from each organisation's own website or an official government page. Coordinates come from public addresses and are approximate. Verification describes the contact record, not the organisation's current operational capacity or any relationship with VAN-RAKSHA."
      >
        <Badge tone="neutral">{all.length} entries</Badge>
        <Badge tone="ok">{stats.byStatus.find((s: any) => s.status === "VERIFIED")?.n ?? 0} verified contacts</Badge>
      </PageHeader>

      <div className="grid grid-cols-2 gap-x-6 gap-y-7 md:grid-cols-4">
        <Stat label="Organisations & authorities" value={fmtInt(stats.total)} hint="NGOs, research centres, government and municipal bodies" />
        <Stat label="With public email" value={fmtInt(stats.withEmail)} hint="public organisational addresses only" />
        <Stat
          label="Verified contacts"
          value={fmtInt(stats.byStatus.find((s: any) => s.status === "VERIFIED")?.n ?? 0)}
          hint="email found on the fetched source page"
        />
        <Stat label="No coordinate" value={fmtInt(stats.noLocation)} hint="excluded from distance matching" tone={stats.noLocation ? "watch" : undefined} />
      </div>

      <Notice tone="watch" title="What verification means here">
        <strong>VERIFIED</strong> means the public email was found on the cited source page when this directory was rebuilt.{" "}
        <strong>PARTIALLY_VERIFIED</strong> means the page was reachable but the email was not found in its HTML. No entry
        implies a partnership, government affiliation or consent to receive email. Each coordinate carries a precision level
        and an uncertainty radius, shown with every distance.
      </Notice>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Panel title="Directory" subtitle={`${filtered.length} of ${all.length} entries`} dense>
          <form action="/network" method="get" className="grid gap-1.5 border-b-2 border-ink bg-surface-2 p-2.5 sm:grid-cols-5">
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Name, district, activity, email" className="field h-[30px] text-[11px] sm:col-span-2" />
            <select name="district" defaultValue={sp.district ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
              <option value="ALL">All districts</option>
              {districts.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select name="type" defaultValue={sp.type ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
              <option value="ALL">All types</option>
              <option value="NGO">NGO / trust</option>
              <option value="RESEARCH">Research</option>
              <option value="GOVERNMENT">Government</option>
              <option value="MUNICIPAL">Municipal</option>
            </select>
            <select name="activity" defaultValue={sp.activity ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
              {ACTIVITY_FILTERS.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
            <select name="status" defaultValue={sp.status ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
              <option value="ALL">All verification states</option>
              <option value="VERIFIED">Verified</option>
              <option value="PARTIALLY_VERIFIED">Partially verified</option>
              <option value="UNVERIFIED">Unverified</option>
              <option value="CONTACT_UNAVAILABLE">Contact unavailable</option>
            </select>
            {focusCase && <input type="hidden" name="case" value={focusCase.id} />}
            <button type="submit" className="btn btn-primary h-[30px] text-[10.5px] sm:col-span-2">Apply filters</button>
            <Link href="/network" className="btn h-[30px] text-[10.5px] sm:col-span-2">Reset</Link>
          </form>

          {withDistance.length === 0 ? (
            <div className="p-3">
              <EmptyState compact title="No entry matches these filters">
                Clear the filters. The directory reports only records that were actually compiled.
              </EmptyState>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table-base min-w-[900px]">
                <thead>
                  <tr>
                    <th>Organisation</th>
                    <th>Type</th>
                    <th>District</th>
                    {focusCase && <th>Distance</th>}
                    <th>Relevant work</th>
                    <th>Public email</th>
                    <th>Status</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {withDistance.map((o) => {
                    const src = sourceFor(o.id);
                    return (
                      <tr key={o.id}>
                        <td className="max-w-[230px]">
                          <div className="text-[11.5px] font-semibold text-ink">{o.name}</div>
                          <div className="text-[9.5px] leading-snug text-ink-3">{o.address ?? "address not recorded"}</div>
                          {o.website && (
                            <a href={o.website} target="_blank" rel="noreferrer noopener" className="text-[9.5px] text-canopy hover:underline">
                              official website
                            </a>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-[9.5px] uppercase tracking-wider text-ink-3">{o.type.toLowerCase()}</td>
                        <td className="text-[10.5px]">{o.district ?? "—"}</td>
                        {focusCase && (
                          <td className="mono whitespace-nowrap text-[10px]">
                            {o.distance != null
                              ? `${o.distance.toFixed(1)} km ±${((o.coordinate_uncertainty_m ?? 0) / 1000).toFixed(1)}`
                              : "—"}
                          </td>
                        )}
                        <td className="max-w-[210px] text-[10px] leading-snug text-ink-2">
                          {(JSON.parse(o.activities || "[]") as string[]).slice(0, 3).join(" · ")}
                        </td>
                        <td className="max-w-[170px] text-[10px]">
                          {o.public_email ? (
                            <a href={`mailto:${o.public_email}`} className="break-all text-canopy hover:underline">{o.public_email}</a>
                          ) : (
                            <span className="text-ink-3">not published</span>
                          )}
                          <div className="text-[9px] text-ink-3">
                            {(o.coordinate_precision ?? "unavailable").replaceAll("_", " ").toLowerCase()}
                            {o.coordinate_uncertainty_m ? ` · ±${(o.coordinate_uncertainty_m / 1000).toFixed(1)} km` : ""}
                          </div>
                        </td>
                        <td className="whitespace-nowrap">
                          <Badge
                            tone={
                              o.verification_status === "VERIFIED"
                                ? "ok"
                                : o.verification_status === "CONTACT_UNAVAILABLE"
                                  ? "alert"
                                  : "watch"
                            }
                          >
                            {(o.verification_status ?? "UNVERIFIED").replaceAll("_", " ").toLowerCase()}
                          </Badge>
                        </td>
                        <td className="max-w-[150px] text-[9px] leading-snug text-ink-3">
                          {src ? (
                            <>
                              <a href={src.url} target="_blank" rel="noreferrer noopener" className="underline">
                                checked {fmtDate(src.checked_at)}
                              </a>
                              <div>HTTP {src.http_status ?? "—"} · email {src.email_found ? "found" : "not found"}</div>
                            </>
                          ) : (
                            "no source recorded"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="space-y-5">
          <Panel title="Geographic distribution" subtitle="Plotted from stored coordinates only" dense>
            <div className="p-2">
              <OrganisationMap organisations={plotted} />
            </div>
          </Panel>

          <Panel title="District distribution" dense>
            <ul className="divide-y divide-ink/15">
              {stats.byDistrict.map((d: any) => (
                <li key={d.district} className="flex items-center justify-between px-3 py-1.5 text-[10.5px]">
                  <span className="text-ink-2">{d.district}</span>
                  <span className="mono text-ink-3">{d.n}</span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <Panel title="Outreach log" subtitle="Every message is prepared from a specific case and organisation" dense>
        {outreach.length === 0 ? (
          <div className="p-3">
            <EmptyState compact title="No outreach has been prepared">
              Open a case in the incident workspace and prepare a draft for a nearby organisation.
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base min-w-[820px]">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Organisation</th>
                  <th>Recipient</th>
                  <th>Status</th>
                  <th>Drafted</th>
                  <th>Approved</th>
                  <th>Provider / sent</th>
                </tr>
              </thead>
              <tbody>
                {outreach.map((m) => (
                  <tr key={m.id}>
                    <td className="mono text-[10px]">{m.case_id.slice(0, 14)}…</td>
                    <td className="text-[10.5px]">{m.org_name}</td>
                    <td className="text-[10px] text-ink-3">{m.to_email}</td>
                    <td><Badge tone={m.status === "RESPONSE_RECEIVED" ? "ok" : m.status === "FAILED" ? "alert" : "watch"}>{OUTREACH_STATUSES[m.status] ?? m.status}</Badge></td>
                    <td className="whitespace-nowrap text-[9.5px] text-ink-3">{m.created_by} · {fmtDate(m.created_at)}</td>
                    <td className="text-[9.5px] text-ink-3">{m.approved_by ?? "—"}</td>
                    <td className="text-[9.5px] text-ink-3">{m.sent_at ? fmtDate(m.sent_at) : "not sent"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {responses.length > 0 && (
          <ul className="divide-y divide-ink/15 border-t-2 border-ink">
            {responses.map((r) => (
              <li key={r.id} className="px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold">{r.org_name}</span>
                  <Badge tone={r.is_verified ? "ok" : "watch"}>{r.is_verified ? "verified" : "unverified report"}</Badge>
                </div>
                <p className="text-[10px] text-ink-2">{r.information}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Location quality" dense>
        <div className="grid gap-x-6 px-3 py-2 text-[10px] leading-relaxed text-ink-2 sm:grid-cols-2">
          <ul className="space-y-1">
            {precisionCounts.map((p) => (
              <li key={p.precision}>
                · {p.precision.toLowerCase()} coordinate: {p.n}
              </li>
            ))}
          </ul>
          <p className="text-ink-3">
            Precision is the feature type Nominatim matched, not a survey accuracy. Street means a named road or building (±250
            m), neighbourhood means a suburb or locality (±800 m), postcode means the PIN-code area (±2 km), and district means
            a district centroid (±5 km). Matching treats each radius as an uncertainty band, so a PIN-level point cannot create a
            false &quot;within 5 km&quot; result. Districts are assigned from the published address locality; Delhi&apos;s district
            boundaries were reorganised in 2025.
          </p>
        </div>
      </Panel>
    </div>
  );
}

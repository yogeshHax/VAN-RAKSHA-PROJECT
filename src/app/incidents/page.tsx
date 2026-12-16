import Link from "next/link";
import {
  getCaseById,
  listCases,
  listOrganisations,
  listUsers,
  getNearbyForCase,
  getOutreachMessages,
  getOutreachResponses,
} from "@/lib/queries";
import { Badge, EmptyState } from "@/components/ui";
import { EvidenceWorkspace } from "@/components/workspace/EvidenceWorkspace";
import { fmtDate, fmtNum } from "@/lib/format";
import { OBSERVATION_CLASSES, REVIEW_STATUSES, classMeta } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

const AWAITING = ["NOT_REVIEWED", "QUEUED", "IN_REVIEW", "CHANGES_REQUESTED"];

export default async function IncidentQueuePage({
  searchParams,
}: {
  searchParams: Promise<{
    case?: string;
    q?: string;
    env?: string;
    review?: string;
    class?: string;
    district?: string;
    provenance?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const sp = await searchParams;
  const all = listCases({ limit: 500 });
  const districts = Array.from(new Set(all.map((c: any) => c.district).filter(Boolean))).sort() as string[];

  const filtered = all.filter((c: any) => {
    if (sp.env && sp.env !== "ALL" && c.environment !== sp.env) return false;
    if (sp.review && sp.review !== "ALL" && c.review_status !== sp.review) return false;
    if (sp.class && sp.class !== "ALL" && c.observation_class !== sp.class) return false;
    if (sp.district && sp.district !== "ALL" && c.district !== sp.district) return false;
    if (sp.provenance && sp.provenance !== "ALL" && c.data_provenance !== sp.provenance) return false;
    if (sp.from && c.detection_date < sp.from) return false;
    if (sp.to && c.detection_date > sp.to) return false;
    if (sp.q) {
      const needle = sp.q.toLowerCase();
      const hay = [c.case_ref, c.district, c.zone_name, c.case_status, c.observation_class].join(" ").toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const selectedId = sp.case ?? filtered[0]?.id;
  const selected = selectedId ? getCaseById(selectedId) : null;
  const users = listUsers() as any[];
  const orgs = listOrganisations() as any[];
  const nearby = selected ? getNearbyForCase(selected.case) : null;
  const outreach = selected ? getOutreachMessages(selected.case.id) : [];
  const responses = selected ? getOutreachResponses(selected.case.id) : [];

  const baseParams = new URLSearchParams();
  for (const key of ["q", "env", "review", "class", "district", "provenance", "from", "to"] as const) {
    const value = sp[key];
    if (value && value !== "ALL") baseParams.set(key, value);
  }
  const qsFor = (id: string) => {
    const p = new URLSearchParams(baseParams);
    p.set("case", id);
    return `/incidents?${p.toString()}`;
  };

  const awaiting = all.filter((c: any) => AWAITING.includes(c.review_status)).length;
  const demo = all.filter((c: any) => c.data_provenance === "DEMONSTRATION").length;
  const real = all.filter((c: any) => c.data_provenance !== "DEMONSTRATION").length;

  return (
    <div className="mx-auto w-full max-w-[1500px] px-4 py-5 lg:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-ink pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 min-w-6 items-center justify-center border-2 border-ink bg-ink px-1.5 font-mono text-[10px] text-surface">
              Q
            </span>
            <span className="eyebrow">Investigate · Environmental incident queue</span>
          </div>
          <h1 className="display mt-2 text-[24px] font-bold leading-tight tracking-tight text-ink sm:text-[28px]">
            Incident queue and evidence workspace
          </h1>
          <p className="mt-1 max-w-[90ch] text-[12px] leading-relaxed text-ink-2">
            Select a lead to load its stored evidence. A satellite change is a question for a reviewer, not a finding about
            anyone&apos;s conduct. Every review action writes an auditable record.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge>{all.length} leads</Badge>
          <Badge tone="ok">{real} from observations</Badge>
          <Badge tone="watch">{awaiting} awaiting review</Badge>
          {demo > 0 && <Badge tone="watch">{demo} demonstration</Badge>}
        </div>
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)]">
        {/* Pane 2 — queue */}
        <section className="border-2 border-ink bg-surface shadow-hard lg:sticky lg:top-4">
          <div className="border-b-2 border-ink bg-surface-2 px-3 py-2.5">
            <div className="flex items-center justify-between">
              <h2 className="display text-[12px] font-bold uppercase tracking-[0.06em] text-ink">Queue</h2>
              <span className="mono text-[9.5px] text-ink-3">
                {filtered.length} / {all.length}
              </span>
            </div>
            <form action="/incidents" method="get" className="mt-2 space-y-1.5">
              <input
                name="q"
                defaultValue={sp.q ?? ""}
                placeholder="Case, district or zone"
                className="field h-[30px] text-[11.5px]"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <select name="class" defaultValue={sp.class ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
                  <option value="ALL">All categories</option>
                  {Object.entries(OBSERVATION_CLASSES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.short}
                    </option>
                  ))}
                </select>
                <select name="review" defaultValue={sp.review ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
                  <option value="ALL">All review states</option>
                  {Object.entries(REVIEW_STATUSES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <select name="district" defaultValue={sp.district ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
                  <option value="ALL">All districts</option>
                  {districts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <select name="env" defaultValue={sp.env ?? "ALL"} className="field h-[30px] px-1.5 text-[11px]">
                  <option value="ALL">All environments</option>
                  <option value="FOREST">Forest</option>
                  <option value="URBAN">Urban</option>
                </select>
                <input type="date" name="from" defaultValue={sp.from ?? ""} className="field h-[30px] px-1.5 text-[10.5px]" aria-label="Detected from" />
                <input type="date" name="to" defaultValue={sp.to ?? ""} className="field h-[30px] px-1.5 text-[10.5px]" aria-label="Detected to" />
                <select
                  name="provenance"
                  defaultValue={sp.provenance ?? "ALL"}
                  className="field col-span-2 h-[30px] px-1.5 text-[11px]"
                >
                  <option value="ALL">All discovery sources</option>
                  <option value="REAL_OBSERVATION">Satellite observation</option>
                  <option value="FIELD_VERIFIED">Field verified</option>
                  <option value="DEMONSTRATION">Demonstration fixture</option>
                </select>
              </div>
              <div className="flex gap-1.5">
                <button type="submit" className="btn btn-primary h-[28px] flex-1 text-[10.5px]">
                  Apply filters
                </button>
                <Link href="/incidents" className="btn h-[28px] text-[10.5px]">
                  Reset
                </Link>
              </div>
            </form>
          </div>

          <div className="max-h-[58vh] overflow-y-auto lg:max-h-[calc(100vh-250px)]">
            {filtered.length === 0 ? (
              <div className="p-3">
                <EmptyState compact title="No leads match these filters">
                  Clear the filters to see every stored lead. An empty queue is reported as empty; no incident is invented.
                </EmptyState>
              </div>
            ) : (
              <ul className="divide-y-2 divide-ink/15">
                {filtered.map((c: any) => {
                  const active = selected?.case.id === c.id;
                  const priority =
                    c.observation_class === "SUSPECTED_CANOPY_REMOVAL" && AWAITING.includes(c.review_status);
                  return (
                    <li key={c.id}>
                      <Link
                        href={qsFor(c.id)}
                        aria-current={active ? "true" : undefined}
                        className={`block px-3 py-2.5 transition-colors ${
                          active ? "bg-ink text-surface" : "hover:bg-surface-2"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`mono text-[10px] ${active ? "text-surface" : "text-ink-3"}`}>{c.case_ref}</span>
                          {priority && <Badge tone={active ? "neutral" : "alert"}>priority</Badge>}
                        </div>
                        <div className={`mt-1 text-[12px] font-semibold leading-tight ${active ? "text-surface" : "text-ink"}`}>
                          {classMeta(c.observation_class).short}
                        </div>
                        <div className={`mt-0.5 truncate text-[10.5px] ${active ? "text-surface/70" : "text-ink-3"}`}>
                          {c.district ?? "district unknown"} · {c.zone_name ?? "zone unlinked"}
                        </div>
                        <div className={`mt-1.5 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.06em] ${active ? "text-surface/70" : "text-ink-3"}`}>
                          <span>{fmtDate(c.detection_date)}</span>
                          <span>{c.review_status.replaceAll("_", " ").toLowerCase()}</span>
                        </div>
                        <div className={`mt-1 flex items-center justify-between gap-2 text-[9.5px] ${active ? "text-surface/70" : "text-ink-3"}`}>
                          <span className="truncate">
                            {c.evidence_availability.replaceAll("_", " ").toLowerCase()} · indicator{" "}
                            {fmtNum(c.evidence_score, 2)}
                          </span>
                          {c.data_provenance === "DEMONSTRATION" && <span className="shrink-0 text-watch">demo</span>}
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Pane 3 — evidence workspace */}
        <section className="min-w-0">
          {selected ? (
            <EvidenceWorkspace
              data={selected as any}
              users={users.map((u) => ({ name: u.name, role: u.role }))}
              orgs={orgs.map((o) => ({ id: o.id, name: o.name, type: o.type, referral_consent: o.referral_consent }))}
              nearby={nearby!}
              outreach={outreach}
              responses={responses}
            />
          ) : (
            <div className="border-2 border-ink bg-surface p-6 shadow-hard">
              <EmptyState title="No incident selected">
                The queue holds no lead that matches the current filters. Widen the filters, or load observations for a
                monitored region before expecting a lead to exist.
              </EmptyState>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

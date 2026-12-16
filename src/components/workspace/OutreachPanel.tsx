"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, EmptyState, Notice } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { OUTREACH_STATUSES } from "@/lib/matching";
import type { OrgMatch, MatchResult } from "@/lib/matching";

type OutreachRow = {
  id: string;
  to_email: string;
  subject: string;
  body: string;
  status: string;
  created_by: string;
  created_at: string;
  approved_by: string | null;
  sent_at: string | null;
  failure_reason: string | null;
  org_name: string;
};

type ResponseRow = {
  id: string;
  organisation_id: string;
  received_at: string;
  information: string;
  recognises_location: string;
  has_independent_evidence: string;
  is_verified: number;
  org_name: string;
};

function Msg({ state }: { state: { type: "ok" | "err"; text: string } | null }) {
  if (!state) return null;
  return (
    <p
      className={`mt-1.5 border-l-2 px-2 py-1 text-[10.5px] leading-snug ${
        state.type === "ok" ? "border-canopy bg-canopy/10 text-ink-2" : "border-alert bg-alert/10 text-alert"
      }`}
    >
      {state.text}
    </p>
  );
}

function DraftForm({ caseId, org, users }: { caseId: string; org: OrgMatch; users: { name: string }[] }) {
  const router = useRouter();
  const [actor, setActor] = useState(users[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function submit() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/outreach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caseId, organisationId: org.org.id, actor }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error ?? "Draft could not be created" });
    else {
      setMsg({ type: "ok", text: "Draft created. Review the text, then approve it." });
      router.refresh();
    }
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <select
        value={actor}
        onChange={(e) => setActor(e.target.value)}
        className="h-[24px] border border-ink bg-surface px-1 text-[10px]"
        aria-label="Draft author"
      >
        {users.map((u) => (
          <option key={u.name}>{u.name}</option>
        ))}
      </select>
      <button
        type="button"
        onClick={submit}
        disabled={busy || !org.org.public_email || org.org.contact_status !== "EMAIL_CONFIRMED_ON_SOURCE"}
        className="btn h-[24px] px-1.5 text-[10px]"
        title={org.org.contact_status !== "EMAIL_CONFIRMED_ON_SOURCE" ? "Email not confirmed on the source page" : "Prepare a draft"}
      >
        {busy ? "Preparing…" : "Prepare draft"}
      </button>
      <Msg state={msg} />
    </div>
  );
}

function OutreachRowCard({ msg, users }: { msg: OutreachRow; users: { name: string }[] }) {
  const router = useRouter();
  const [actor, setActor] = useState(users[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [showBody, setShowBody] = useState(false);
  const [response, setResponse] = useState({
    recognisesLocation: "UNKNOWN",
    hasIndependentEvidence: "UNKNOWN",
    hasInvestigated: "UNKNOWN",
    information: "",
    suggestedAuthority: "",
    sourceUrl: "",
    isVerified: false,
  });

  async function post(path: string, payload: Record<string, unknown>) {
    setBusy(true);
    setState(null);
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor, ...payload }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setState({ type: "err", text: json.error ?? "Action refused" });
    else {
      setState({ type: "ok", text: "Recorded. The audit trail has a new entry." });
      router.refresh();
    }
  }

  return (
    <li className="border-b border-ink/15 px-3 py-2.5 last:border-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-ink">{msg.org_name}</div>
          <div className="mono truncate text-[9.5px] text-ink-3">{msg.to_email}</div>
        </div>
        <Badge tone={msg.status === "RESPONSE_RECEIVED" ? "ok" : msg.status === "FAILED" ? "alert" : msg.status === "SENT" ? "ok" : "watch"}>
          {OUTREACH_STATUSES[msg.status] ?? msg.status}
        </Badge>
      </div>
      <button
        type="button"
        onClick={() => setShowBody((v) => !v)}
        className="mt-1 block w-full whitespace-normal break-words text-left text-[10.5px] leading-snug text-ink-2 underline decoration-dotted"
      >
        {msg.subject}
      </button>
      {showBody && (
        <pre className="mt-1.5 max-h-[220px] overflow-y-auto whitespace-pre-wrap border border-ink/20 bg-surface-2 p-2 font-sans text-[10px] leading-relaxed text-ink-2">
          {msg.body}
        </pre>
      )}
      <div className="mono mt-1 text-[9px] text-ink-3">
        drafted by {msg.created_by} {fmtDate(msg.created_at)}
        {msg.approved_by ? ` · approved by ${msg.approved_by}` : ""}
        {msg.sent_at ? ` · sent ${fmtDate(msg.sent_at)}` : ""}
      </div>
      {msg.failure_reason && <div className="mt-1 text-[9.5px] leading-snug text-alert">{msg.failure_reason}</div>}

      {(msg.status === "DRAFT" || msg.status === "AWAITING_APPROVAL") && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <select value={actor} onChange={(e) => setActor(e.target.value)} className="h-[24px] border border-ink bg-surface px-1 text-[10px]" aria-label="Approver">
            {users.map((u) => (
              <option key={u.name}>{u.name}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => post(`/api/outreach/${msg.id}/approve`, {})}
            className="btn btn-primary h-[24px] px-1.5 text-[10px]"
          >
            Approve for sending
          </button>
        </div>
      )}

      {msg.status === "APPROVED" && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <select value={actor} onChange={(e) => setActor(e.target.value)} className="h-[24px] border border-ink bg-surface px-1 text-[10px]" aria-label="Sender">
            {users.map((u) => (
              <option key={u.name}>{u.name}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!window.confirm(`Send this email to ${msg.to_email}? This is an external action.`)) return;
              post(`/api/outreach/${msg.id}/send`, {});
            }}
            className="btn btn-primary h-[24px] px-1.5 text-[10px]"
          >
            Send email
          </button>
          <span className="text-[9px] text-ink-3">Requires configured transport and no test-recipient mismatch.</span>
        </div>
      )}

      {["SENT", "DELIVERY_CONFIRMED", "RESPONSE_RECEIVED"].includes(msg.status) && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[10px] text-ink-2">Record a reply from this organisation</summary>
          <div className="mt-1 space-y-1">
            {(
              [
                ["recognisesLocation", "Recognises the location"],
                ["hasIndependentEvidence", "Has independent evidence"],
                ["hasInvestigated", "Has investigated"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center justify-between gap-2 text-[10px] text-ink-2">
                {label}
                <select
                  value={(response as any)[key]}
                  onChange={(e) => setResponse({ ...response, [key]: e.target.value })}
                  className="h-[22px] border border-ink bg-surface px-1 text-[10px]"
                >
                  <option>YES</option>
                  <option>NO</option>
                  <option>UNKNOWN</option>
                </select>
              </label>
            ))}
            <textarea
              value={response.information}
              onChange={(e) => setResponse({ ...response, information: e.target.value })}
              placeholder="What did they say? Keep it factual."
              className="field min-h-[52px] text-[10.5px]"
            />
            <input
              value={response.suggestedAuthority}
              onChange={(e) => setResponse({ ...response, suggestedAuthority: e.target.value })}
              placeholder="Suggested authority (optional)"
              className="field h-[24px] text-[10.5px]"
            />
            <input
              value={response.sourceUrl}
              onChange={(e) => setResponse({ ...response, sourceUrl: e.target.value })}
              placeholder="Public source or document URL (optional)"
              className="field h-[24px] text-[10.5px]"
            />
            <label className="flex items-center gap-1.5 text-[10px] text-ink-2">
              <input
                type="checkbox"
                checked={response.isVerified}
                onChange={(e) => setResponse({ ...response, isVerified: e.target.checked })}
              />
              I have independently verified this information
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => post(`/api/outreach/${msg.id}/response`, response)}
              className="btn h-[24px] w-full justify-center text-[10px]"
            >
              Record response
            </button>
          </div>
        </details>
      )}
      <Msg state={state} />
    </li>
  );
}

export function OutreachPanel({
  caseId,
  nearby,
  outreach,
  responses,
  users,
}: {
  caseId: string;
  nearby: MatchResult;
  outreach: OutreachRow[];
  responses: ResponseRow[];
  users: { name: string }[];
}) {
  const [filter, setFilter] = useState<"all" | "email" | "5km">("all");
  const shown = nearby.matches.filter((m) =>
    filter === "email" ? m.contactable : filter === "5km" ? (m.distanceMaxKm ?? Infinity) <= 5 : true
  );

  return (
    <div className="space-y-3">
      <div className="border-2 border-ink bg-surface shadow-hard">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink bg-surface-2 px-3 py-2">
          <div>
            <h3 className="display text-[12px] font-bold uppercase tracking-[0.06em] text-ink">Nearby relevant organisations</h3>
            <p className="mt-0.5 text-[10px] text-ink-3">
              {nearby.note} {nearby.within5} within 5 km · {nearby.within10} within 10 km (conservative: the outer
              edge of the coordinate band must fall inside the radius).
              {nearby.unlocated > 0 ? ` ${nearby.unlocated} directory entries have no coordinate and are not matched by distance.` : ""}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {(["all", "5km", "email"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`border-2 border-ink px-1.5 py-0.5 text-[9.5px] ${filter === f ? "bg-ink text-surface" : "bg-surface text-ink"}`}
              >
                {f === "all" ? "All" : f === "5km" ? "Within 5 km" : "Verified email"}
              </button>
            ))}
          </div>
        </div>

        {shown.length === 0 ? (
          <div className="p-3">
            <EmptyState compact title="No relevant organisation matches this filter">
              Distance is measured from the stored case centroid to the stored organisation coordinate. No organisation is
              invented to fill this list.
            </EmptyState>
          </div>
        ) : (
          <ul className="divide-y divide-ink/15">
            {shown.map((m) => (
              <li key={m.org.id} className="px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11.5px] font-semibold text-ink">{m.org.name}</span>
                      <Badge tone={m.org.type === "GOVERNMENT" || m.org.type === "MUNICIPAL" ? "neutral" : "ok"}>
                        {m.org.type.toLowerCase()}
                      </Badge>
                    </div>
                    <div className="mono mt-0.5 text-[9.5px] text-ink-3">
                      {m.distanceKm != null
                        ? `${m.distanceMinKm?.toFixed(1)}–${m.distanceMaxKm?.toFixed(1)} km`
                        : "distance unknown"}{" "}
                      · {m.org.district ?? "district unknown"} ·{" "}
                      {m.org.verification_status?.replaceAll("_", " ").toLowerCase() ?? "unverified"}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px] text-ink-3">
                      <span className="border border-ink/40 px-1 py-0.5">
                        {m.precision.replaceAll("_", " ").toLowerCase()} coordinate
                      </span>
                      <span className={m.distanceQuality === "HIGH" ? "text-canopy" : m.distanceQuality === "LOW" ? "text-watch" : "text-ink-3"}>
                        {m.uncertaintyM != null ? `±${(m.uncertaintyM / 1000).toFixed(1)} km` : "no radius"} · distance confidence{" "}
                        {m.distanceQuality.toLowerCase()}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="label-xs">Relevance</div>
                    <div className="mono text-[10.5px] font-semibold text-ink">{Math.round(m.relevanceScore * 100)}%</div>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {m.relevanceLabels.map((l) => (
                    <span key={l} className="border border-ink/40 px-1 py-0.5 text-[9px] text-ink-2">
                      {l}
                    </span>
                  ))}
                </div>
                <p className="mt-1 text-[10px] leading-snug text-ink-2">{m.suggestedRole}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9.5px]">
                  {m.org.public_email ? (
                    <a className="text-canopy hover:underline" href={`mailto:${m.org.public_email}`}>
                      {m.org.public_email}
                    </a>
                  ) : (
                    <span className="text-ink-3">no public email recorded</span>
                  )}
                  {m.org.website && (
                    <a href={m.org.website} target="_blank" rel="noreferrer noopener" className="text-ink-3 hover:underline">
                      website
                    </a>
                  )}
                  {m.org.source_url && (
                    <a href={m.org.source_url} target="_blank" rel="noreferrer noopener" className="text-ink-3 hover:underline">
                      source
                    </a>
                  )}
                  <span className={m.org.contact_status === "EMAIL_CONFIRMED_ON_SOURCE" ? "text-canopy" : "text-watch"}>
                    {m.org.contact_status === "EMAIL_CONFIRMED_ON_SOURCE" ? "email confirmed on source" : "email unconfirmed"}
                  </span>
                </div>
                {m.org.public_email && <DraftForm caseId={caseId} org={m} users={users} />}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-2 border-ink bg-surface">
        <div className="border-b-2 border-ink bg-surface-2 px-3 py-2">
          <h3 className="display text-[11px] font-bold uppercase tracking-[0.06em] text-ink">Competent authorities (separate from NGOs)</h3>
        </div>
        <ul className="divide-y divide-ink/15">
          {nearby.authorities.length === 0 && (
            <li className="px-3 py-2 text-[10.5px] text-ink-3">No authority coordinate is recorded.</li>
          )}
          {nearby.authorities.map((a) => (
            <li key={a.org.id} className="flex items-start justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-ink">{a.org.name}</div>
                <div className="text-[9.5px] text-ink-3">
                  {a.distanceKm != null
                    ? `${a.distanceMinKm?.toFixed(1)}–${a.distanceMaxKm?.toFixed(1)} km away`
                    : "distance unknown"}{" "}
                  · {a.org.public_email ?? "no public email recorded"}
                </div>
              </div>
              <Badge>statutory</Badge>
            </li>
          ))}
        </ul>
        <p className="border-t border-ink/15 px-3 py-1.5 text-[9.5px] leading-snug text-ink-3">
          An NGO is not a substitute for the statutory authority. Jurisdiction depends on land ownership and the Delhi
          Preservation of Trees Act, 1994. Confirm the competent Tree Officer before any referral.
        </p>
      </div>

      <div className="border-2 border-ink bg-surface">
        <div className="flex items-center justify-between border-b-2 border-ink bg-surface-2 px-3 py-2">
          <h3 className="display text-[11px] font-bold uppercase tracking-[0.06em] text-ink">Email outreach</h3>
          <Badge>{outreach.length} record{outreach.length === 1 ? "" : "s"}</Badge>
        </div>
        {outreach.length === 0 ? (
          <div className="px-3 py-3">
            <EmptyState compact title="No outreach prepared">
              Prepare a draft from a nearby organisation above. Each draft is written from this case's stored evidence and
              needs a second named reviewer before sending.
            </EmptyState>
          </div>
        ) : (
          <ul>
            {outreach.map((m) => (
              <OutreachRowCard key={m.id} msg={m} users={users} />
            ))}
          </ul>
        )}
        {responses.length > 0 && (
          <div className="border-t-2 border-ink">
            <div className="bg-surface-2 px-3 py-1.5 label-xs">Recorded responses (additional evidence, not proof)</div>
            <ul className="divide-y divide-ink/15">
              {responses.map((r) => (
                <li key={r.id} className="px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-ink">{r.org_name}</span>
                    <Badge tone={r.is_verified ? "ok" : "watch"}>{r.is_verified ? "independently verified" : "unverified report"}</Badge>
                  </div>
                  <p className="mt-0.5 text-[10px] leading-snug text-ink-2">{r.information}</p>
                  <div className="mono mt-0.5 text-[9px] text-ink-3">
                    {fmtDate(r.received_at)} · recognises location: {r.recognises_location.toLowerCase()} · independent evidence:{" "}
                    {r.has_independent_evidence.toLowerCase()}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Notice tone="watch" title="Nothing is sent automatically">
          Every email needs a human-approved draft. Status becomes SENT only when the provider accepts it, and
          DELIVERY_CONFIRMED only when the provider's webhook confirms delivery. Without configured credentials the send action
          is refused and the draft stays approved.
        </Notice>
      </div>
    </div>
  );
}

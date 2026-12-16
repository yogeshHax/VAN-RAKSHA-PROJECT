"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, AlertTriangle } from "lucide-react";
import { CASE_STATUSES, OBSERVATION_CLASSES, AUTHORISATION_STATUSES } from "@/lib/taxonomy";

const REVIEW_DECISIONS = [
  ["CONFIRMED", "Confirm the disturbance signal"],
  ["REJECTED", "Reject the signal"],
  ["NEEDS_MORE_EVIDENCE", "Request more evidence"],
  ["NEEDS_FIELD_VERIFICATION", "Request field verification"],
  ["RECLASSIFIED", "Reclassify the observation"],
];

function Msg({ state }: { state: { type: "ok" | "err"; text: string } | null }) {
  if (!state) return null;
  return (
    <div
      className={
        state.type === "ok"
          ? "flex items-start gap-1.5 border-l-2 border-canopy/60 bg-canopy/10 px-2 py-1.5 text-[11px] text-ink-2"
          : "flex items-start gap-1.5 border-l-2 border-alert/60 bg-alert/10 px-2 py-1.5 text-[11px] text-alert"
      }
    >
      {state.type === "ok" ? <Check className="mt-0.5 h-3 w-3 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />}
      <span>{state.text}</span>
    </div>
  );
}

export function ReviewForm({
  caseId,
  users,
  currentClass,
  currentStatus,
}: {
  caseId: string;
  users: { name: string; role: string }[];
  currentClass: string;
  currentStatus: string;
}) {
  const router = useRouter();
  const [reviewer, setReviewer] = useState(users.find((u) => u.role === "REVIEWER")?.name ?? users[0]?.name ?? "");
  const [decision, setDecision] = useState("CONFIRMED");
  const [observationClass, setObservationClass] = useState(currentClass);
  const [newStatus, setNewStatus] = useState(currentStatus);
  const [rationale, setRationale] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/cases/${caseId}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewer, decision, rationale, newStatus, observationClass }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error ?? "Review could not be recorded" });
    else {
      setMsg({ type: "ok", text: `Review recorded. Status: ${json.caseStatus}. Decision written to the audit trail.` });
      setRationale("");
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label-xs">Reviewer</span>
          <select className="field mt-1" value={reviewer} onChange={(e) => setReviewer(e.target.value)}>
            {users.map((u) => (
              <option key={u.name} value={u.name}>
                {u.name} — {u.role.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label-xs">Decision</span>
          <select className="field mt-1" value={decision} onChange={(e) => setDecision(e.target.value)}>
            {REVIEW_DECISIONS.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label-xs">Observation class</span>
          <select className="field mt-1" value={observationClass} onChange={(e) => setObservationClass(e.target.value)}>
            {Object.entries(OBSERVATION_CLASSES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label-xs">Case status</span>
          <select className="field mt-1" value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
            {Object.entries(CASE_STATUSES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className="label-xs">Rationale (required, stored in the audit trail)</span>
        <textarea
          className="field mt-1 min-h-[64px]"
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="What did you verify, and what remains unknown?"
        />
      </label>
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={busy}>
        {busy ? "Recording…" : "Record review decision"}
      </button>
      <Msg state={msg} />
    </form>
  );
}

export function NoteForm({ caseId, users }: { caseId: string; users: { name: string }[] }) {
  const router = useRouter();
  const [actor, setActor] = useState(users[0]?.name ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/cases/${caseId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor, note }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error });
    else {
      setMsg({ type: "ok", text: "Note appended to the case timeline." });
      setNote("");
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <select className="field" value={actor} onChange={(e) => setActor(e.target.value)}>
        {users.map((u) => (
          <option key={u.name}>{u.name}</option>
        ))}
      </select>
      <textarea
        className="field min-h-[56px]"
        placeholder="What was checked, what was found, and what is still missing?"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button type="submit" className="btn w-full justify-center" disabled={busy}>
        {busy ? "Saving…" : "Append note"}
      </button>
      <Msg state={msg} />
    </form>
  );
}

export function AuthorisationForm({
  caseId,
  users,
  records,
}: {
  caseId: string;
  users: { name: string }[];
  records: { id: string; permission_ref: string; issuing_authority: string; record_status: string }[];
}) {
  const router = useRouter();
  const [outcome, setOutcome] = useState("NO_MATCH_FOUND");
  const [authorisationId, setAuthorisationId] = useState("");
  const [assessedBy, setAssessedBy] = useState(users[0]?.name ?? "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/cases/${caseId}/authorisation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome, authorisationId: authorisationId || null, assessedBy, notes }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error });
    else {
      setMsg({
        type: "ok",
        text: `Recorded: ${AUTHORISATION_STATUSES[json.authorisationStatus as keyof typeof AUTHORISATION_STATUSES]?.label ?? json.authorisationStatus}`,
      });
      setNotes("");
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <label className="block">
        <span className="label-xs">Outcome of the authorisation check</span>
        <select className="field mt-1" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="NO_MATCH_FOUND">No matching record in available records</option>
          <option value="POSSIBLE_MATCH">Possible match — needs review</option>
          <option value="VERIFIED_MATCH">Matching authorisation verified</option>
          <option value="UNKNOWN">Authorisation status unknown</option>
          <option value="EXCEPTION_NEEDS_OFFICIAL_VERIFICATION">Exception — official verification required</option>
        </select>
      </label>
      <label className="block">
        <span className="label-xs">Permission record examined</span>
        <select className="field mt-1" value={authorisationId} onChange={(e) => setAuthorisationId(e.target.value)}>
          <option value="">— none / no record available —</option>
          {records.map((r) => (
            <option key={r.id} value={r.id}>
              {r.permission_ref} · {r.record_status.replaceAll("_", " ").toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label-xs">Assessed by</span>
        <select className="field mt-1" value={assessedBy} onChange={(e) => setAssessedBy(e.target.value)}>
          {users.map((u) => (
            <option key={u.name}>{u.name}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label-xs">Where was it checked? (required)</span>
        <textarea
          className="field mt-1 min-h-[56px]"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. e-Forest portal search by district and site name on 2026-11-20; no record returned; department office not contacted."
        />
      </label>
      <button type="submit" className="btn w-full justify-center" disabled={busy}>
        {busy ? "Recording…" : "Record authorisation check"}
      </button>
      <Msg state={msg} />
    </form>
  );
}

export function ReferralForm({
  caseId,
  users,
  organisations,
}: {
  caseId: string;
  users: { name: string }[];
  organisations: { id: string; name: string; type: string; referral_consent: number }[];
}) {
  const router = useRouter();
  const consented = organisations.filter((o) => o.referral_consent === 1);
  const [organisationId, setOrganisationId] = useState(consented[0]?.id ?? "");
  const [actor, setActor] = useState(users[0]?.name ?? "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!organisationId) return;
    if (
      !window.confirm(
        "Record a referral to this organisation? It writes a consent-gated referral row and an audit entry. Transport is simulated, so no message is transmitted."
      )
    )
      return;
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/referrals`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caseId, organisationId, actor, notes }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error ?? "Referral refused" });
    else {
      setMsg({ type: "ok", text: `Referral recorded in the simulation channel. No message was transmitted.` });
      setNotes("");
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <label className="block">
        <span className="label-xs">Recipient (consent required)</span>
        <select className="field mt-1" value={organisationId} onChange={(e) => setOrganisationId(e.target.value)}>
          {organisations.map((o) => (
            <option key={o.id} value={o.id} disabled={o.referral_consent !== 1}>
              {o.name}
              {o.referral_consent === 1 ? " — consent recorded" : " — no consent"}
            </option>
          ))}
        </select>
      </label>
      <select className="field" value={actor} onChange={(e) => setActor(e.target.value)}>
        {users.map((u) => (
          <option key={u.name}>{u.name}</option>
        ))}
      </select>
      <textarea
        className="field min-h-[52px]"
        placeholder="What is being requested (field check, records confirmation)?"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <button type="submit" className="btn w-full justify-center" disabled={busy || !organisationId}>
        {busy ? "Recording…" : "Record simulated referral"}
      </button>
      <p className="text-[10px] leading-snug text-ink-3">
        No email, post or API transmission is configured. Referrals are written to the local database with channel
        SIMULATED. Real organisations remain blocked until recorded consent exists.
      </p>
      <Msg state={msg} />
    </form>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, AlertTriangle } from "lucide-react";

/**
 * Record a human verification check for an organisation. No referral can be approved for a real
 * organisation until a VERIFIED record exists, so this form must capture who checked, how, and the
 * evidence reference. Nothing is verified automatically from a website being reachable.
 */
export function VerificationForm({
  organisationId,
  organisationName,
  coverage,
  users,
}: {
  organisationId: string;
  organisationName: string;
  coverage: string;
  users: { name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [verifiedBy, setVerifiedBy] = useState(users[0]?.name ?? "");
  const [method, setMethod] = useState("WEBSITE_CHECK");
  const [outcome, setOutcome] = useState("VERIFIED");
  const [coverageConfirmed, setCoverageConfirmed] = useState(coverage ?? "");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/organisations/${organisationId}/verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verifiedBy, method, outcome, coverageConfirmed, evidenceRef, notes }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error });
    else {
      setMsg({ type: "ok", text: `Recorded ${json.outcome.toLowerCase()} verification.` });
      router.refresh();
    }
  }

  if (!open)
    return (
      <button
        type="button"
        className="text-[10.5px] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink"
        onClick={() => setOpen(true)}
      >
        record verification
      </button>
    );

  return (
    <form onSubmit={submit} className="mt-1 space-y-1.5 border border-line bg-surface-2/50 p-2 text-left">
      <div className="text-[10.5px] text-ink-2">{organisationName}</div>
      <input
        className="field text-[11px]"
        placeholder="Coverage confirmed (districts / state)"
        value={coverageConfirmed}
        onChange={(e) => setCoverageConfirmed(e.target.value)}
      />
      <select className="field text-[11px]" value={method} onChange={(e) => setMethod(e.target.value)}>
        <option value="WEBSITE_CHECK">website check</option>
        <option value="WRITTEN_CONSENT">written consent</option>
        <option value="NONE">no check performed</option>
      </select>
      <input
        className="field text-[11px]"
        placeholder="Evidence reference (letter no. / email / archive URL)"
        value={evidenceRef}
        onChange={(e) => setEvidenceRef(e.target.value)}
      />
      <input
        className="field text-[11px]"
        placeholder="Notes (optional)"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <div className="flex items-center gap-1.5">
        <select className="field text-[11px]" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="VERIFIED">verified</option>
          <option value="UNVERIFIED">unverified</option>
          <option value="CONFLICT">conflict</option>
        </select>
        <select className="field text-[11px]" value={verifiedBy} onChange={(e) => setVerifiedBy(e.target.value)}>
          {users.map((u) => (
            <option key={u.name}>{u.name}</option>
          ))}
        </select>
      </div>
      <div className="flex gap-1.5">
        <button type="submit" className="btn btn-primary flex-1 justify-center text-[11px]" disabled={busy}>
          {busy ? "Saving…" : "Record"}
        </button>
        <button type="button" className="btn text-[11px]" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {msg && (
        <div className={msg.type === "ok" ? "flex items-center gap-1 text-[10px] text-ink-2" : "flex items-center gap-1 text-[10px] text-alert"}>
          {msg.type === "ok" ? <Check className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
          {msg.text}
        </div>
      )}
    </form>
  );
}

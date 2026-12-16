"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, AlertTriangle } from "lucide-react";

export function ConsentForm({
  organisationId,
  organisationName,
  current,
  users,
}: {
  organisationId: string;
  organisationName: string;
  current: number;
  users: { name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [consent, setConsent] = useState(current === 1 ? false : true);
  const [reference, setReference] = useState("");
  const [recordedBy, setRecordedBy] = useState(users[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/organisations/${organisationId}/consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consent, reference, recordedBy }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error });
    else {
      setMsg({ type: "ok", text: consent ? "Consent recorded. Referrals are now permitted (simulated channel only)." : "Consent withdrawn." });
      router.refresh();
    }
  }

  if (!open)
    return (
      <button type="button" className="text-[10.5px] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink" onClick={() => setOpen(true)}>
        {current ? "withdraw consent" : "record consent"}
      </button>
    );

  return (
    <form onSubmit={submit} className="mt-1.5 space-y-1.5 border border-line bg-surface-2/50 p-2">
      <div className="text-[10.5px] text-ink-2">{organisationName}</div>
      <input className="field text-[11px]" placeholder="Consent reference (email / MoU / letter no.)" value={reference} onChange={(e) => setReference(e.target.value)} />
      <div className="flex items-center gap-1.5">
        <select className="field text-[11px]" value={recordedBy} onChange={(e) => setRecordedBy(e.target.value)}>
          {users.map((u) => (
            <option key={u.name}>{u.name}</option>
          ))}
        </select>
        <label className="flex shrink-0 items-center gap-1 text-[10.5px] text-ink-2">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-3 w-3 accent-[rgb(var(--canopy))]" />
          agrees
        </label>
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

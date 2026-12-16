"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, AlertTriangle } from "lucide-react";

export function PermissionRecordForm({ users }: { users: { name: string }[] }) {
  const router = useRouter();
  const [form, setForm] = useState({
    permissionRef: "",
    issuingAuthority: "",
    siteName: "",
    district: "",
    permittedActivity: "",
    validFrom: "",
    validTo: "",
    treeCount: "",
    areaHa: "",
    verificationSource: "",
    conditions: "",
    enteredBy: users[0]?.name ?? "",
    verifiedPrimarySource: false,
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/authorisations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) setMsg({ type: "err", text: json.error ?? "Could not save record" });
    else {
      setMsg({ type: "ok", text: `Record ${form.permissionRef} saved as ${json.recordStatus.replaceAll("_", " ").toLowerCase()}.` });
      setForm((f) => ({ ...f, permissionRef: "", siteName: "", permittedActivity: "", verificationSource: "", conditions: "" }));
      router.refresh();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="label-xs">Permission reference *</span>
          <input className="field mt-1" value={form.permissionRef} onChange={(e) => set("permissionRef", e.target.value)} placeholder="e.g. F.No. 12/DF/2025" />
        </label>
        <label className="block">
          <span className="label-xs">Issuing authority *</span>
          <input className="field mt-1" value={form.issuingAuthority} onChange={(e) => set("issuingAuthority", e.target.value)} placeholder="Delhi Forest Department" />
        </label>
        <label className="block">
          <span className="label-xs">Site name</span>
          <input className="field mt-1" value={form.siteName} onChange={(e) => set("siteName", e.target.value)} />
        </label>
        <label className="block">
          <span className="label-xs">District</span>
          <input className="field mt-1" value={form.district} onChange={(e) => set("district", e.target.value)} />
        </label>
        <label className="block">
          <span className="label-xs">Valid from</span>
          <input type="date" className="field mt-1" value={form.validFrom} onChange={(e) => set("validFrom", e.target.value)} />
        </label>
        <label className="block">
          <span className="label-xs">Valid to</span>
          <input type="date" className="field mt-1" value={form.validTo} onChange={(e) => set("validTo", e.target.value)} />
        </label>
        <label className="block">
          <span className="label-xs">Trees permitted</span>
          <input type="number" className="field mt-1" value={form.treeCount} onChange={(e) => set("treeCount", e.target.value)} />
        </label>
        <label className="block">
          <span className="label-xs">Area covered (ha)</span>
          <input type="number" step="0.01" className="field mt-1" value={form.areaHa} onChange={(e) => set("areaHa", e.target.value)} />
        </label>
      </div>
      <label className="block">
        <span className="label-xs">Permitted activity *</span>
        <input className="field mt-1" value={form.permittedActivity} onChange={(e) => set("permittedActivity", e.target.value)} placeholder="Pruning / transplanting / removal with compensatory planting" />
      </label>
      <label className="block">
        <span className="label-xs">Verification source * — where was this read?</span>
        <textarea className="field mt-1 min-h-[46px]" value={form.verificationSource} onChange={(e) => set("verificationSource", e.target.value)} placeholder="Portal, file number, office visit, RTI reply, date read" />
      </label>
      <label className="block">
        <span className="label-xs">Conditions</span>
        <input className="field mt-1" value={form.conditions} onChange={(e) => set("conditions", e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-[11px] text-ink-2">
          <input type="checkbox" checked={form.verifiedPrimarySource} onChange={(e) => set("verifiedPrimarySource", e.target.checked)} className="h-3 w-3 accent-[rgb(var(--canopy))]" />
          Read directly from the primary source
        </label>
        <select className="field w-[160px]" value={form.enteredBy} onChange={(e) => set("enteredBy", e.target.value)}>
          {users.map((u) => (
            <option key={u.name}>{u.name}</option>
          ))}
        </select>
      </div>
      <button type="submit" className="btn btn-primary w-full justify-center" disabled={busy}>
        {busy ? "Saving…" : "Add permission record"}
      </button>
      {msg && (
        <div className={msg.type === "ok" ? "flex items-center gap-1.5 border-l-2 border-canopy/60 bg-canopy/10 px-2 py-1.5 text-[11px] text-ink-2" : "flex items-center gap-1.5 border-l-2 border-alert/60 bg-alert/10 px-2 py-1.5 text-[11px] text-alert"}>
          {msg.type === "ok" ? <Check className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
          {msg.text}
        </div>
      )}
    </form>
  );
}

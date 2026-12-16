import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { Chapter, SectionHead, Panel, Badge, Kpi, KpiStrip } from "@/components/ui";
import { getDb, dataMode } from "@/lib/db";
import { listAudit, listUsers, listDataSources } from "@/lib/queries";
import { fmtDate, fmtInt, relativeTime } from "@/lib/format";

export const dynamic = "force-dynamic";

function transportConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "config", "referral-transport.json"), "utf8"));
  } catch {
    return null;
  }
}

export default function SettingsPage() {
  const db = getDb();
  const mode = dataMode();
  const users = listUsers() as any[];
  const audits = listAudit(20);
  const sources = listDataSources();
  const transport = transportConfig();
  const counts = {
    observations: (db.prepare("SELECT COUNT(*) c FROM observations WHERE data_provenance='REAL_OBSERVATION'").get() as any).c,
    cases: (db.prepare("SELECT COUNT(*) c FROM cases").get() as any).c,
    checks: (db.prepare("SELECT COUNT(*) c FROM case_authorisation_checks").get() as any).c,
    referrals: (db.prepare("SELECT COUNT(*) c FROM referrals").get() as any).c,
  };

  return (
    <div className="page">
      <Chapter
        index="S"
        eyebrow="Evidence base · Settings"
        title="System state and access."
        description="The recorded state of this installation: data mode, users, referral transport and the audit trail. Nothing here is a preference that changes scientific behaviour."
      >
        <Badge tone={mode === "REAL_ONLY" ? "ok" : "watch"}>{mode.replaceAll("_", " ").toLowerCase()}</Badge>
      </Chapter>

      <KpiStrip>
        <Kpi label="Real observations" value={fmtInt(counts.observations)} note="REAL_OBSERVATION rows" tone="moss" />
        <Kpi label="Cases stored" value={fmtInt(counts.cases)} note="all provenance tags" />
        <Kpi label="Authorisation checks" value={fmtInt(counts.checks)} note="named assessor required" />
        <Kpi label="Referrals" value={fmtInt(counts.referrals)} note="consent-gated" />
        <Kpi label="Registered sources" value={fmtInt(sources.length)} note={`${sources.filter((s: any) => s.status === "CONNECTED").length} connected`} />
        <Kpi label="Audit events" value={fmtInt((db.prepare("SELECT COUNT(*) c FROM audit_events").get() as any).c)} note="append-only trail" />
      </KpiStrip>

      <SectionHead
        index="01"
        title="Referral transport"
        description="Outbound delivery stays disabled until a consenting organisation and a configured transport exist. A referral row is not proof that a message was sent."
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel title="Transport configuration" dense>
          <div className="p-4">
            <pre className="overflow-x-auto border-2 border-ink bg-surface-2 p-3 font-mono text-[10.5px] leading-relaxed text-ink-2">
              {JSON.stringify(transport ?? { note: "config/referral-transport.json not found" }, null, 2)}
            </pre>
            <p className="mt-3 text-[11.5px] leading-relaxed text-ink-2">
              With transport disabled, every dispatch records <span className="mono">BLOCKED_NO_TRANSPORT</span>. The interface
              never reports a delivery unless the transport returns success.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href="/network" className="btn text-[11px]">
                Organisation directory
              </Link>
              <Link href="/authorisation" className="btn text-[11px]">
                Connector status
              </Link>
            </div>
          </div>
        </Panel>

        <Panel title="Users and roles" subtitle="Named actors recorded on reviews and checks" dense>
          <ul className="divide-y divide-ink/15">
            {users.map((u) => (
              <li key={u.id ?? u.name} className="flex items-center justify-between gap-2 px-4 py-2.5">
                <span className="text-[11.5px] text-ink">{u.name}</span>
                <Badge>{u.role}</Badge>
              </li>
            ))}
          </ul>
          <p className="border-t-2 border-ink px-4 py-2.5 text-[10px] leading-relaxed text-ink-3">
            Roles are recorded for the prototype. Authentication is not implemented, so this is not an access control
            boundary.
          </p>
        </Panel>
      </div>

      <SectionHead index="02" title="Audit trail" description="Every review, authorisation check and referral writes here." />
      <Panel dense>
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th>When</th>
                <th>Action</th>
                <th>Actor</th>
                <th>Entity</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {audits.map((a: any) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap font-mono text-[9.5px] text-ink-3">
                    {fmtDate(a.at, true)} · {relativeTime(a.at)}
                  </td>
                  <td className="font-mono text-[9.5px] uppercase tracking-[0.06em] text-ink">{a.action.replaceAll("_", " ")}</td>
                  <td className="text-[10.5px]">{a.actor}</td>
                  <td className="font-mono text-[9.5px] text-ink-3">
                    {a.entity_type}/{String(a.entity_id).slice(0, 12)}
                  </td>
                  <td className="max-w-[420px] text-[10px] text-ink-3">{a.detail ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

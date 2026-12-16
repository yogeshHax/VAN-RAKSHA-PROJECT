import { Chapter, SectionHead, Panel, Badge, EmptyState, Notice } from "@/components/ui";
import { getDb } from "@/lib/db";
import { listDataSources } from "@/lib/queries";
import { fmtDate } from "@/lib/format";

export const dynamic = "force-dynamic";

const STATUS_MEANINGS = [
  {
    code: "SINGLE_SOURCE",
    label: "Single-source report",
    text: "One publisher states the event. Nothing else in the database supports it yet.",
  },
  {
    code: "CORROBORATED",
    label: "Independently corroborated",
    text: "A second, independent record supports the same location and period. Syndicated copies do not count.",
  },
  {
    code: "OFFICIALLY_CONFIRMED",
    label: "Officially confirmed",
    text: "A competent authority states the outcome in a document held in this database.",
  },
  {
    code: "DISPUTED",
    label: "Contradicted or disputed",
    text: "Another record contradicts the report, or the parties disagree about what happened.",
  },
  {
    code: "INSUFFICIENT",
    label: "Insufficient information",
    text: "The article does not place the event precisely enough to test against a monitored zone.",
  },
];

/**
 * News intelligence queue.
 *
 * A report is a lead. It becomes a case only when a reviewer records where it happened and what
 * supports it. No article is loaded in this build, so the queue is empty and says so.
 */
export default function NewsPage() {
  const db = getDb();
  const newsEvidence = db
    .prepare(
      `SELECT e.*, c.case_ref FROM evidence_records e LEFT JOIN cases c ON c.id = e.case_id
        WHERE e.kind IN ('NEWS','REPORT','DOCUMENT') ORDER BY e.observed_at DESC LIMIT 100`
    )
    .all() as any[];
  const sources = listDataSources().filter((s: any) => /NEWS|MEDIA|REPORT|OFFICIAL/i.test(`${s.category} ${s.name}`));

  return (
    <div className="page">
      <Chapter
        index="N"
        eyebrow="Monitor · News intelligence"
        title="Reported incidents, held as leads."
        description="Environmental reporting is a discovery source, not proof. This queue would hold headlines, publishers, publication dates, reported locations and extracted details. Each report keeps its verification status, and no article is treated as true because a model scored it."
      >
        <Badge>{newsEvidence.length} stored reports</Badge>
      </Chapter>

      <SectionHead
        index="01"
        title="Report queue"
        description="Only reports actually stored in this database appear here. An empty queue is an honest result."
        aside={<Badge tone="watch">no automated truth claim</Badge>}
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="Stored reports" subtitle="Headline, publisher, date, location and source link" dense>
          {newsEvidence.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No news report is stored">
                No article, press release or official document has been ingested into this database. No lead is shown, because
                a queue filled with invented stories would be worse than an empty one. Add a report with its publisher, URL
                and publication date before it can be reviewed.
              </EmptyState>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Headline</th>
                    <th>Publisher</th>
                    <th>Published</th>
                    <th>Reported location</th>
                    <th>Linked case</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {newsEvidence.map((n) => (
                    <tr key={n.id}>
                      <td className="max-w-[360px] text-[11.5px] text-ink">{n.summary}</td>
                      <td className="text-[10.5px] text-ink-2">{n.source}</td>
                      <td className="whitespace-nowrap text-[10.5px] text-ink-3">{fmtDate(n.observed_at)}</td>
                      <td className="text-[10.5px] text-ink-3">—</td>
                      <td className="mono text-[10.5px]">{n.case_ref ?? "unlinked"}</td>
                      <td>
                        <Badge tone="watch">single source</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="space-y-5">
          <Panel title="Verification vocabulary" dense>
            <ul className="divide-y divide-ink/15">
              {STATUS_MEANINGS.map((s) => (
                <li key={s.code} className="px-4 py-2.5">
                  <div className="text-[11.5px] font-semibold text-ink">{s.label}</div>
                  <p className="mt-0.5 text-[10.5px] leading-snug text-ink-3">{s.text}</p>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Reporting sources on file" dense>
            {sources.length === 0 ? (
              <p className="p-4 text-[11px] leading-relaxed text-ink-3">
                No news or official-report source is registered in the data-source table. Add one with its licence and access
                method before ingesting articles.
              </p>
            ) : (
              <ul className="divide-y divide-ink/15">
                {sources.map((s: any) => (
                  <li key={s.id} className="px-4 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-ink">{s.name}</span>
                      <Badge tone={s.status === "CONNECTED" ? "ok" : "neutral"}>{s.status.replaceAll("_", " ").toLowerCase()}</Badge>
                    </div>
                    <p className="mt-0.5 text-[9.5px] leading-snug text-ink-3">{s.status_detail}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Notice tone="watch" title="Syndication is not corroboration">
            Two websites printing the same wire story are one source. Corroboration requires an independent record: a separate
            publisher with its own reporting, a satellite observation, or an official document.
          </Notice>
        </div>
      </div>
    </div>
  );
}

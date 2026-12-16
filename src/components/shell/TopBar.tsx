import Link from "next/link";
import { getDb, dataMode } from "@/lib/db";
import { MobileNav } from "./MobileNav";
import { Badge } from "@/components/ui";

const MODE_COPY: Record<string, { label: string; tone: string; title: string }> = {
  EMPTY: { label: "No case data", tone: "neutral", title: "The database contains geography only." },
  DEMONSTRATION: {
    label: "Demo dataset",
    tone: "watch",
    title: "All cases, labels and authorisation records in this database are synthetic fixtures.",
  },
  MIXED: { label: "Mixed data", tone: "watch", title: "Real observations and demonstration fixtures coexist; every record is labelled." },
  REAL_ONLY: { label: "Observed data", tone: "ok", title: "Only records derived from processed observations are present." },
};

export function TopBar() {
  const mode = dataMode();
  const db = getDb();
  const obs = db.prepare("SELECT COUNT(*) c FROM observations WHERE data_provenance='REAL_OBSERVATION'").get() as any;
  const meta = MODE_COPY[mode];

  return (
    <>
      <header className="flex h-[64px] shrink-0 items-center justify-between gap-3 border-b-2 border-ink bg-surface px-4 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <span className="display text-[12px] font-extrabold tracking-[0.08em] text-ink lg:hidden">VAN-RAKSHA</span>
          <span className="hidden items-center gap-2 border-2 border-ink bg-surface-2 px-2.5 py-1 lg:inline-flex">
            <span className="h-2 w-2 bg-canopy" />
            <span className="text-[11.5px] font-semibold text-ink">Delhi · Karnataka</span>
            <span className="mono text-[9px] text-ink-3">IN-DL / IN-KA</span>
          </span>
          <span className="mono hidden text-[9.5px] uppercase tracking-[0.12em] text-ink-3 md:inline">
            {obs.c > 0 ? `${obs.c} processed observations` : "no ingested observations"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/settings" title={meta.title}>
            <Badge tone={meta.tone}>{meta.label}</Badge>
          </Link>
          <span className="mono hidden text-[9px] uppercase tracking-[0.1em] text-ink-3 sm:inline">
            {obs.c > 0 ? `${obs.c} observations` : "no ingestion"}
          </span>
        </div>
      </header>
      <MobileNav />
    </>
  );
}

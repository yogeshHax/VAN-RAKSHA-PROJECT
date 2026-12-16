import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/format";
import {
  TONE_CLASS,
  OBSERVATION_CLASSES,
  CASE_STATUSES,
  REVIEW_STATUSES,
  AUTHORISATION_STATUSES,
  DATA_QUALITY,
  EVIDENCE_AVAILABILITY,
  PROVENANCE,
} from "@/lib/taxonomy";

export function Badge({
  children,
  tone = "neutral",
  className,
  title,
}: {
  children: ReactNode;
  tone?: string;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center whitespace-nowrap border px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase leading-[15px] tracking-[0.06em]",
        TONE_CLASS[tone] ?? TONE_CLASS.neutral,
        className
      )}
    >
      {children}
    </span>
  );
}

const REGISTRIES: Record<string, Record<string, { label: string; tone: string }>> = {
  class: OBSERVATION_CLASSES as any,
  case: CASE_STATUSES as any,
  review: REVIEW_STATUSES as any,
  auth: AUTHORISATION_STATUSES as any,
  quality: DATA_QUALITY as any,
  evidence: EVIDENCE_AVAILABILITY as any,
  provenance: PROVENANCE as any,
};

export function StatusChip({ kind, code, className }: { kind: keyof typeof REGISTRIES; code: string; className?: string }) {
  const meta = REGISTRIES[kind]?.[code];
  if (!meta) return <Badge tone="neutral">{code}</Badge>;
  return (
    <Badge tone={meta.tone} className={className} title={(meta as any).definition ?? (meta as any).description}>
      {meta.label}
    </Badge>
  );
}

/** A bordered, offset-shadow surface. Used for separate functional objects only. */
export function Panel({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
  dense,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  dense?: boolean;
}) {
  return (
    <section className={cn("panel flex min-h-0 flex-col", className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-4 border-b-2 border-ink bg-surface-2 px-4 py-2.5">
          <div className="min-w-0">
            {title && <h2 className="display text-[12.5px] font-bold uppercase tracking-[0.04em] text-ink">{title}</h2>}
            {subtitle && <p className="mt-1 max-w-[72ch] text-[11px] leading-snug text-ink-2">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(dense ? "" : "p-4", "min-h-0 flex-1", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Opening block for every page: a label chip, a strong headline, a short explanation. */
export function Chapter({
  index,
  eyebrow,
  title,
  description,
  aside,
  children,
}: {
  index?: string;
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {index && (
            <span className="inline-flex h-6 min-w-6 items-center justify-center border-2 border-ink bg-ink px-1.5 font-mono text-[10px] text-surface">
              {index}
            </span>
          )}
          <span className="eyebrow">{eyebrow}</span>
        </div>
        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      </div>
      <div className={cn("mt-5 grid gap-x-10 gap-y-6", aside ? "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" : "max-w-[1000px]")}>
        <div>
          <h1 className="chapter-title text-ink">{title}</h1>
          {description && <p className="lede mt-3">{description}</p>}
        </div>
        {aside && <div>{aside}</div>}
      </div>
    </header>
  );
}

export function SectionHead({
  index,
  title,
  description,
  aside,
}: {
  index?: string;
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b-2 border-ink pb-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {index && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center border border-ink px-1 font-mono text-[9px] text-ink">
              {index}
            </span>
          )}
          <h2 className="display text-[17px] font-bold leading-tight tracking-tight text-ink sm:text-[19px]">{title}</h2>
        </div>
        {description && <p className="mt-2 max-w-[88ch] text-[12px] leading-relaxed text-ink-2">{description}</p>}
      </div>
      {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
    </div>
  );
}

export function Kpi({
  label,
  value,
  unit,
  note,
  tone = "neutral",
  href,
}: {
  label: string;
  value: ReactNode;
  unit?: ReactNode;
  note?: ReactNode;
  tone?: "moss" | "lilac" | "ochre" | "red" | "neutral";
  href?: string;
}) {
  const toneClass =
    tone === "moss"
      ? "text-canopy"
      : tone === "ochre"
        ? "text-watch"
        : tone === "red"
          ? "text-alert"
          : "text-ink";
  const body = (
    <>
      <div className="label-xs">{label}</div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className={cn("display text-[26px] font-bold leading-none tracking-tight sm:text-[28px]", toneClass)}>{value}</span>
        {unit && <span className="mono text-[10.5px] text-ink-3">{unit}</span>}
      </div>
      {note && <div className="mt-2 text-[10.5px] leading-snug text-ink-3">{note}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="kpi block transition-transform hover:-translate-y-[2px]">
      {body}
    </Link>
  ) : (
    <div className="kpi">{body}</div>
  );
}

export function KpiStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6", className)}>{children}</div>
  );
}

/** A compact explanatory key: plain definitions, no decoration. */
export function ReadingKey({ title = "Reading key", items }: { title?: string; items: { term: string; text: string }[] }) {
  return (
    <div className="border-2 border-ink bg-surface shadow-hard-sm">
      <div className="border-b-2 border-ink bg-surface-2 px-3 py-2">
        <div className="display text-[11px] font-bold uppercase tracking-[0.08em] text-ink">{title}</div>
      </div>
      <dl className="divide-y divide-ink/15">
        {items.map((item, i) => (
          <div key={item.term} className="grid grid-cols-[22px_minmax(0,1fr)] gap-x-2 px-3 py-2">
            <dt className="mono text-[9.5px] text-ink-3">{String(i + 1).padStart(2, "0")}</dt>
            <dd>
              <div className="text-[11.5px] font-semibold text-ink">{item.term}</div>
              <p className="mt-0.5 text-[10.5px] leading-snug text-ink-2">{item.text}</p>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Stages whose counts are counted independently. Not a funnel. */
export function Progression({
  steps,
}: {
  steps: { label: string; value: ReactNode; note: string; tone?: "moss" | "lilac" | "ochre" | "red" }[];
}) {
  return (
    <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {steps.map((s, i) => (
        <li key={s.label} className="border-2 border-ink bg-surface p-3 shadow-hard-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="mono text-[9px] uppercase tracking-[0.12em] text-ink-3">{s.label}</span>
            <span className="mono text-[9px] text-ink-3">{String(i + 1).padStart(2, "0")}</span>
          </div>
          <div
            className={cn(
              "display mt-2 text-[24px] font-bold leading-none",
              s.tone === "moss" ? "text-canopy" : s.tone === "ochre" ? "text-watch" : s.tone === "red" ? "text-alert" : "text-ink"
            )}
          >
            {s.value}
          </div>
          <p className="mt-2 text-[10px] leading-snug text-ink-3">{s.note}</p>
        </li>
      ))}
    </ol>
  );
}

/** Backwards-compatible stat used by the operational pages. Renders as a KPI tile. */
export function Stat({
  label,
  value,
  hint,
  tone,
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "canopy" | "watch" | "alert" | "info" | "neutral";
  href?: string;
}) {
  const mapped = tone === "canopy" ? "moss" : tone === "watch" ? "ochre" : tone === "alert" ? "red" : "neutral";
  return <Kpi label={label} value={value} note={hint} tone={mapped as any} href={href} />;
}

export function EmptyState({
  title,
  children,
  action,
  compact,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-start justify-center gap-1.5 border-2 border-dashed border-ink/40 bg-surface-2/60",
        compact ? "px-3 py-4" : "px-5 py-8"
      )}
    >
      <h3 className="display text-[12.5px] font-bold text-ink">{title}</h3>
      {children && <div className="max-w-prose text-[11.5px] leading-relaxed text-ink-2">{children}</div>}
      {action}
    </div>
  );
}

export function KeyValue({ items, cols }: { items: [string, ReactNode][]; cols?: 1 | 2 }) {
  return (
    <dl className={cn("grid gap-x-6", cols === 2 ? "grid-cols-2" : "grid-cols-1")}>
      {items.map(([k, v], i) => (
        <div key={i} className="flex items-baseline justify-between gap-3 border-b border-ink/15 py-1.5 last:border-0">
          <dt className="shrink-0 text-[10.5px] text-ink-3">{k}</dt>
          <dd className="min-w-0 truncate text-right text-[11.5px] font-medium text-ink">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Bar({
  value,
  max = 1,
  tone = "canopy",
  label,
  width = "w-full",
}: {
  value: number;
  max?: number;
  tone?: "canopy" | "watch" | "alert" | "info";
  label?: ReactNode;
  width?: string;
}) {
  const pctVal = Math.max(0, Math.min(1, value / max)) * 100;
  return (
    <div className={cn("flex items-center gap-2", width)}>
      <div className="h-2 flex-1 border border-ink/30 bg-surface-2">
        <div
          className={cn(
            "h-full",
            tone === "canopy" && "bg-canopy",
            tone === "watch" && "bg-watch",
            tone === "alert" && "bg-alert",
            tone === "info" && "bg-ink"
          )}
          style={{ width: `${pctVal}%` }}
        />
      </div>
      {label && <span className="mono w-10 text-right text-[10.5px] text-ink-3">{label}</span>}
    </div>
  );
}

/** Page header retained for the operational pages. */
export function PageHeader({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Chapter eyebrow={eyebrow} title={title} description={description}>
      {children}
    </Chapter>
  );
}

export function Notice({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "watch" | "alert" | "canopy";
  title?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "border-2 border-ink bg-surface px-4 py-3 text-[11.5px] leading-relaxed text-ink-2 shadow-hard-sm",
        tone === "watch" && "border-l-[6px] border-l-watch",
        tone === "alert" && "border-l-[6px] border-l-alert",
        tone === "canopy" && "border-l-[6px] border-l-canopy",
        tone === "info" && "border-l-[6px] border-l-ink"
      )}
    >
      {title && <div className="mb-1 font-semibold text-ink">{title}</div>}
      {children}
    </div>
  );
}

export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("overflow-auto", className)}>{children}</div>;
}

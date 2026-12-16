import { Panel, Badge, EmptyState, SectionHead } from "@/components/ui";
import { getValidationSummary } from "@/lib/queries";
import { fmtNum, fmtInt, fmtDate } from "@/lib/format";

/**
 * The only metrics on this platform computed from labels that are independent of the model.
 *
 * Labels come from documented events (a published source places the event inside a monitored zone)
 * plus seasonal control samples drawn from stored series. Nothing here is fitted, and a sample below
 * the stated minimum is reported as preliminary rather than as a validated performance estimate.
 */
export function DocumentedValidation({
  unlabelledEvents,
  unrepresentedClasses,
}: {
  unlabelledEvents: { code: string; cause: string; spatial_precision: string; source_name: string }[];
  unrepresentedClasses: string[];
}) {
  const v = getValidationSummary();
  const all = v.runs.filter((r) => r.split === "ALL");
  const holds = v.runs.filter((r) => r.split !== "ALL");
  const controls = v.samples.filter((s) => s.label === "NO_DISTURBANCE");

  return (
    <div className="space-y-8">
      <section className="space-y-5">
        <SectionHead
          index="01"
          title="Baseline comparison on independent labels"
          description="Every method sees exactly the same samples and features, with a binary decision at 0.50. Precision, recall and F1 are counted from the confusion matrix, with Wilson intervals."
          aside={<Badge tone="watch">N = {all[0]?.sample_size ?? 0} · preliminary</Badge>}
        />
        <Panel dense>
          {all.length === 0 ? (
            <div className="p-3">
              <EmptyState compact title="No documented-event evaluation">
                Run <span className="mono">npm run research:validate</span> to build samples from the documented events and
                score every method.
              </EmptyState>
            </div>
          ) : (
            <div className="overflow-x-auto pt-1">
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Method</th>
                    <th className="text-right">N</th>
                    <th className="text-right">Precision</th>
                    <th className="text-right">Recall</th>
                    <th className="text-right">F1</th>
                    <th className="text-right">False-positive rate</th>
                    <th className="text-right">False-negative rate</th>
                    <th>TP / FP / TN / FN</th>
                    <th>Recall 95% CI</th>
                  </tr>
                </thead>
                <tbody>
                  {all.map((r) => {
                    const exp = v.experiments.find((e) => e.id === r.experiment_id);
                    const isTE = r.experiment_id === "exp-4";
                    return (
                      <tr key={r.id} className={isTE ? "bg-canopy/5" : undefined}>
                        <td>
                          <div className={isTE ? "text-[12px] font-medium text-ink" : "text-[12px] text-ink-2"}>
                            {exp?.name ?? r.experiment_id}
                          </div>
                          <div className="mono text-[9px] text-ink-3">{exp?.code}</div>
                        </td>
                        <td className="mono text-right text-[11px]">{r.sample_size}</td>
                        <td className="mono text-right text-[11px]">{fmtNum(r.metrics.precision, 2)}</td>
                        <td className="mono text-right text-[11px]">{fmtNum(r.metrics.recall, 2)}</td>
                        <td className={`mono text-right text-[11.5px] ${isTE ? "text-canopy" : "text-ink-2"}`}>
                          {fmtNum(r.metrics.f1, 2)}
                        </td>
                        <td className="mono text-right text-[11px]">{fmtNum(r.metrics.falsePositiveRate, 2)}</td>
                        <td className="mono text-right text-[11px]">{fmtNum(r.metrics.falseNegativeRate, 2)}</td>
                        <td className="mono text-[10px] text-ink-3">
                          {r.confusion.tp} / {r.confusion.fp} / {r.confusion.tn} / {r.confusion.fn}
                        </td>
                        <td className="mono text-[10px] text-ink-3">{fmtCi(r.metrics.ci95?.recall)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-3 text-[10.5px] leading-relaxed text-ink-3">
                Area-estimation error is not reported. {all[0]?.metrics.areaEstimationNote} {fmtInt(controls.length)} seasonal
                controls and {v.samples.filter((s) => s.label === "DISTURBANCE").length} documented positives make up N.
              </p>
            </div>
          )}
        </Panel>
      </section>

      {holds.length > 0 && (
        <section className="space-y-5">
          <SectionHead
            index="02"
            title="Held-out splits"
            description="Whole zones held out, and a separate later-period hold-out. A zero recall here means no positive was flagged in these few samples; it is not an established failure rate."
          />
          <div className="overflow-x-auto border-t border-line/70">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Split</th>
                  <th>Method</th>
                  <th className="text-right">N</th>
                  <th className="text-right">Precision</th>
                  <th className="text-right">Recall</th>
                  <th className="text-right">F1</th>
                  <th className="text-right">FPR</th>
                  <th className="text-right">FNR</th>
                  <th>TP/FP/TN/FN</th>
                </tr>
              </thead>
              <tbody>
                {holds.map((r: any) => (
                  <tr key={r.id}>
                    <td className="font-mono text-[9px] uppercase tracking-[0.14em] text-ink-3">
                      {r.split.replaceAll("_", " ")}
                      {r.per_class?.splitNote && (
                        <div className="mt-1 font-sans text-[9.5px] normal-case tracking-normal text-ink-3">
                          {r.per_class.splitNote}
                        </div>
                      )}
                    </td>
                    <td className="mono text-[10px] text-ink-2">{v.experiments.find((e) => e.id === r.experiment_id)?.code}</td>
                    <td className="mono text-right text-[11px]">{r.sample_size}</td>
                    <td className="mono text-right text-[11px]">{fmtNum(r.metrics.precision, 2)}</td>
                    <td className="mono text-right text-[11px] text-watch">{fmtNum(r.metrics.recall, 2)}</td>
                    <td className="mono text-right text-[11px]">{fmtNum(r.metrics.f1, 2)}</td>
                    <td className="mono text-right text-[11px]">{fmtNum(r.metrics.falsePositiveRate, 2)}</td>
                    <td className="mono text-right text-[11px]">{fmtNum(r.metrics.falseNegativeRate, 2)}</td>
                    <td className="mono text-[9.5px] text-ink-3">
                      {r.confusion.tp}/{r.confusion.fp}/{r.confusion.tn}/{r.confusion.fn}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="space-y-5">
        <SectionHead
          index="03"
          title="The labelled samples"
          description="Every row behind the tables above. A sample is a before/after pair from stored measurements, never a model output."
          aside={<Badge tone="neutral">{v.samples.length} samples</Badge>}
        />
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="overflow-x-auto border-t border-line/70">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Zone</th>
                  <th>Label</th>
                  <th>Class</th>
                  <th>Before → after</th>
                  <th className="text-right">ΔNDVI</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {v.samples.map((s: any) => (
                  <tr key={s.id} className="align-top">
                    <td className="text-[10.5px] text-ink">
                      {s.zone_code ?? s.zone_id}
                      <div className="mono text-[9px] text-ink-3">{s.state_code}</div>
                    </td>
                    <td>
                      <Badge tone={s.label === "DISTURBANCE" ? "alert" : "ok"}>
                        {s.label === "DISTURBANCE" ? "disturbance" : "no disturbance"}
                      </Badge>
                    </td>
                    <td className="text-[9.5px] text-ink-3">{String(s.sample_class).replaceAll("_", " ").toLowerCase()}</td>
                    <td className="whitespace-nowrap text-[9.5px] text-ink-2">
                      {fmtDate(s.before_at)} → {fmtDate(s.after_at)}
                    </td>
                    <td className="mono text-right text-[10px]">{fmtNum(s.delta_ndvi, 3)}</td>
                    <td className="max-w-[240px] text-[9px] leading-snug text-ink-3">{s.label_source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-6">
            <div>
              <div className="eyebrow">What this dataset does not contain</div>
              <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-ink-3">
                <li>
                  · <span className="text-ink-2">No positive label for</span>{" "}
                  {unrepresentedClasses.join(", ").toLowerCase()}. Documented incidents of those classes fall outside a
                  monitored zone, so they cannot be tested.
                </li>
                {unlabelledEvents.map((e) => (
                  <li key={e.code}>
                    · <span className="mono text-[9.5px]">{e.code}</span> ({e.cause.toLowerCase()}, {e.spatial_precision.toLowerCase()}) —
                    recorded with its source, but no monitored zone contains it. It creates no label and no metric.
                  </li>
                ))}
                <li>
                  · <span className="text-ink-2">No field-measured footprint</span>, so area-estimation error cannot be computed.
                </li>
                <li>
                  · <span className="text-ink-2">One year of controls</span> from a single post-monsoon drawdown; a multi-year
                  climatology is still missing.
                </li>
                <li>
                  · <span className="text-ink-2">No labels in Karnataka</span>, although three protected areas are processed
                  there. Regional generalisation is untested.
                </li>
              </ul>
            </div>
            <div className="rule pt-4">
              <div className="eyebrow">How a label is created</div>
              <div className="mt-3 space-y-1.5 text-[11px] leading-relaxed text-ink-3">
                <p>1. A documented event enters the validation file with a written source, URL and date.</p>
                <p>2. It becomes a label only when that source places it inside a monitored zone boundary.</p>
                <p>3. A before/after pair is taken from stored Sentinel-2 measurements.</p>
                <p>4. Controls use the same post-monsoon window in zones with no documented event.</p>
                <p>5. Duplicate OSM polygons and zones without observations are excluded and reported.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function fmtCi(ci: unknown): string {
  if (!Array.isArray(ci) || ci.length !== 2) return "—";
  return `${Number(ci[0]).toFixed(2)}–${Number(ci[1]).toFixed(2)}`;
}

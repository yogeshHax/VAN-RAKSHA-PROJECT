import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { Chapter, SectionHead, Panel, Badge, EmptyState, Notice, Stat, Bar } from "@/components/ui";
import { getResearch, getValidationSummary } from "@/lib/queries";
import { ModelComparisonChart } from "@/components/charts/LazyCharts";
import { DocumentedValidation } from "@/components/research/DocumentedValidation";
import { SeasonalEvidence } from "@/components/research/SeasonalEvidence";
import { fmtNum, fmtInt, fmtDate } from "@/lib/format";
import model from "../../../models/tree-evidence.v0.1-experimental.json";

export const dynamic = "force-dynamic";


function validationEvents() {
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "data", "validation", "events.json"), "utf8")
    );
    return {
      unlabelled: (raw.events ?? [])
        .filter((e: any) => e.in_monitored_zone !== 1)
        .map((e: any) => ({
          code: e.code,
          cause: e.cause,
          spatial_precision: e.spatial_precision,
          source_name: e.source_name,
        })),
      unrepresented: Object.keys(raw.unrepresented_classes ?? {}),
    };
  } catch {
    return { unlabelled: [], unrepresented: [] };
  }
}

export default function ResearchPage() {
  const r = getResearch();
  const validation = getValidationSummary();
  const { unlabelled, unrepresented } = validationEvents();

  const te = validation.runs.find((run: any) => run.split === "ALL" && run.experiment_id === "exp-4");
  const holds = validation.runs.filter((run: any) => run.split !== "ALL" && run.experiment_id === "exp-4");
  const positives = validation.samples.filter((s: any) => s.label === "DISTURBANCE").length;
  const controls = validation.samples.filter((s: any) => s.label === "NO_DISTURBANCE").length;

  // Demonstration fixtures are harness checks only. They are never mixed with the documented-event runs.
  const demoRuns = r.experiments.flatMap((e: any) =>
    e.runs.filter((run: any) => run.data_provenance !== "DOCUMENTED_EVENT").map((run: any) => ({ exp: e, run }))
  );
  const demoAll = demoRuns.filter((x) => x.run.split === "ALL");
  const demoLabels = r.labels.filter((l: any) => l.data_provenance === "DEMONSTRATION").reduce((a: number, b: any) => a + b.n, 0);
  const demoChart = demoAll.map((x: any) => ({
    name: x.exp.code + " · " + x.exp.name.split("(")[0].trim(),
    precision: x.run.metrics.precision,
    recall: x.run.metrics.recall,
    f1: x.run.metrics.f1,
  }));

  return (
    <div className="page">
      <Chapter
        eyebrow="Research · Validation"
        title={
          <>
            Can we distinguish canopy disturbance
            <br className="hidden lg:block" /> from natural change?
          </>
        }
        description="Evaluating TREE-EVIDENCE against documented events and seasonal controls. The labels are independent of the model, the weights were not fitted on them, and the sample is small enough that the result is reported as a preliminary observation rather than a performance estimate."
      >
        <a href="/api/research/export" className="btn">
          Export labelled CSV
        </a>
        <Link href="/data" className="btn btn-ghost">
          Data provenance
        </Link>
      </Chapter>

      {/* The finding, given the weight an editorial annotation would get. */}
      <section className="grid gap-x-12 gap-y-8 border-y border-line/80 py-8 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div>
          <div className="eyebrow">Primary finding</div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="display text-[64px] font-light leading-none tracking-tight text-watch">
              {te ? fmtNum(te.metrics.f1, 2) : "—"}
            </span>
            <span className="mono text-[10.5px] text-ink-3">F1</span>
          </div>
          <p className="mt-2 max-w-[30ch] text-[12px] leading-relaxed text-ink-2">
            TREE-EVIDENCE on {te?.sample_size ?? positives + controls} documented-event samples, at a 0.50 threshold.
          </p>
          <dl className="mt-5 space-y-2 border-t border-line/60 pt-4 font-mono text-[11px]">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-3">Precision</dt>
              <dd className="text-ink">{te ? fmtNum(te.metrics.precision, 2) : "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-3">Recall</dt>
              <dd className="text-ink">{te ? fmtNum(te.metrics.recall, 2) : "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-3">Held-out recall, both splits</dt>
              <dd className="text-watch">{holds.length ? holds.map((h: any) => fmtNum(h.metrics.recall, 2)).join(" · ") : "—"}</dd>
            </div>
          </dl>
        </div>

        <div className="lg:pt-1">
          <h2 className="display text-[20px] leading-snug tracking-tight text-ink sm:text-[24px]">
            The model is not yet validated, and the numbers say so.
          </h2>
          <div className="mt-4 space-y-3 text-[12.5px] leading-relaxed text-ink-2">
            <p>
              {positives} documented positive{positives === 1 ? "" : "s"} and {controls} seasonal control{controls === 1 ? "" : "s"} are
              available. That is below the 20-sample minimum this project uses for a performance estimate. On both held-out
              splits, TREE-EVIDENCE flagged none of the positives, so its held-out recall is zero.
            </p>
            <p>
              A zero here means “no positive was flagged in these few samples”. It does not estimate a failure rate, because
              four or five samples cannot. The weights were not fitted on any of these samples, so this is a prior being
              measured, not a model being tuned.
            </p>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line/60 pt-4 sm:grid-cols-4">
            {[
              ["Samples", String(te?.sample_size ?? positives + controls), "below the 20 minimum"],
              ["Labels", `${positives} + ${controls}`, "positives + controls"],
              ["Weights", "prior", "not fitted"],
              ["Status", "experimental", "uncalibrated"],
            ].map(([k, v, note]) => (
              <div key={k}>
                <div className="label-xs">{k}</div>
                <div className="mono mt-1 text-[12px] text-ink">{v}</div>
                <div className="mt-0.5 text-[9.5px] leading-snug text-ink-3">{note}</div>
              </div>
            ))}
          </div>
          <div className="mt-5">
            <Notice tone="watch" title="The dataset, not the model, is the bottleneck">
              Adding dashboard features cannot fix this. What would help is more documented labels inside monitored zones —
              fire, storm, cloud shadow, construction — and a second year of acquisitions for the seasonal comparison.
            </Notice>
          </div>
        </div>
      </section>

      <DocumentedValidation unlabelledEvents={unlabelled} unrepresentedClasses={unrepresented} />

      <SeasonalEvidence />

      <section className="space-y-5">
        <SectionHead
          index="05"
          title="Demonstration harness"
          description="Computed on synthetic fixture labels to prove the scoring code runs end to end. These rows are excluded from every scientific statement on this page."
          aside={<Badge tone="watch">{demoLabels} demo labels · not evidence</Badge>}
        />
        <div className="grid gap-8 border-t border-line/70 pt-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div>
            {demoChart.length === 0 ? (
              <EmptyState title="No demonstration runs">
                Remove the fixtures with <span className="mono">npm run db:clean-demo</span>. This panel is not needed for any
                scientific result.
              </EmptyState>
            ) : (
              <ModelComparisonChart data={demoChart} />
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Method</th>
                  <th className="text-right">N</th>
                  <th className="text-right">P</th>
                  <th className="text-right">R</th>
                  <th className="text-right">F1</th>
                  <th>TP/FP/TN/FN</th>
                </tr>
              </thead>
              <tbody>
                {demoAll.map(({ exp, run }: any) => (
                  <tr key={`${exp.id}-${run.id}`}>
                    <td className="text-[10.5px]">
                      <div className="text-ink-2">{exp.name}</div>
                      <div className="mono text-[9px] text-ink-3">{exp.model_version}</div>
                    </td>
                    <td className="mono text-right text-[10.5px]">{run.sample_size}</td>
                    <td className="mono text-right text-[10.5px]">{fmtNum(run.metrics.precision, 2)}</td>
                    <td className="mono text-right text-[10.5px]">{fmtNum(run.metrics.recall, 2)}</td>
                    <td className="mono text-right text-[10.5px] text-ink">{fmtNum(run.metrics.f1, 2)}</td>
                    <td className="mono text-[9.5px] text-ink-3">
                      {run.confusion.tp}/{run.confusion.fp}/{run.confusion.tn}/{run.confusion.fn}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
              Harness testing only. A high score on synthetic fixtures says nothing about real canopy change.
            </p>
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <SectionHead
          index="06"
          title="Method, parameters and what is missing"
          description="Every score is traceable to a stored weight vector and a stored label set. Metrics that cannot be computed are listed as unavailable rather than estimated."
        />
        <div className="grid gap-8 border-t border-line/70 pt-5 md:grid-cols-3">
          <div>
            <div className="eyebrow">Pipeline</div>
            <ol className="mt-3 space-y-2 text-[11.5px] leading-relaxed text-ink-2">
              <li>1. Documented events enter a validation file with a written source and date.</li>
              <li>2. Only events inside a monitored zone become positive labels.</li>
              <li>3. Before/after pairs come from stored real observations; controls share the window.</li>
              <li>4. Every method is scored on the same samples and features at 0.50.</li>
              <li>5. Precision, recall, F1, FPR and FNR come from the confusion matrix with Wilson intervals.</li>
              <li>6. Whole zones and a later-period subset are held out; duplicate polygons are excluded.</li>
            </ol>
          </div>
          <div>
            <div className="eyebrow">Model parameters · {model.name.split("@")[0]}</div>
            <div className="mt-3 space-y-2">
              {Object.entries(model.weights).map(([k, v]) => (
                <div key={k}>
                  <div className="flex items-baseline justify-between gap-2 text-[10.5px]">
                    <span className="text-ink-2">
                      <span className="mono mr-1 text-canopy">{k}</span>
                      {model.features[k as keyof typeof model.features].label}
                    </span>
                    <span className="mono text-ink-3">{v.toFixed(2)}</span>
                  </div>
                  <div className="mt-1">
                    <Bar value={v} max={0.4} />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
              Provisional priors, not fitted coefficients. Version and weights are stored so every score can be reproduced.
            </p>
          </div>
          <div>
            <div className="eyebrow">Metrics still not available</div>
            <ul className="mt-3 space-y-2 text-[10.5px] leading-relaxed text-ink-3">
              <li>
                · <span className="text-ink-2">Area-estimation error</span> — needs a field-measured footprint; reference areas
                exceed the 25 ha monitoring window.
              </li>
              <li>
                · <span className="text-ink-2">Cross-region score</span> — Karnataka has observations but no documented label
                inside a monitored zone.
              </li>
              <li>
                · <span className="text-ink-2">Detection latency</span> — needs paired detection and confirmation dates.
              </li>
              <li>
                · <span className="text-ink-2">Calibration curve / Brier score</span> — needs many more real labels across score
                levels.
              </li>
              <li>
                · <span className="text-ink-2">Fire, storm, cloud-shadow, construction</span> — no positive sample inside a
                monitored zone.
              </li>
            </ul>
          </div>
        </div>
      </section>

      <div className="grid gap-10 lg:grid-cols-2">
        <section className="space-y-4">
          <SectionHead index="07" title="Labels and datasets" description="Versioned and provenance-tagged." />
          <div className="border-t border-line/70 pt-4">
            <div className="grid grid-cols-2 gap-x-6">
              {r.labels.map((l: any, i: number) => (
                <div key={i} className="flex items-center justify-between border-b border-line/40 py-1.5 text-[10.5px]">
                  <span className="text-ink-2">{l.label.replaceAll("_", " ").toLowerCase()}</span>
                  <span className="mono text-ink-3">
                    {l.n} <span className="text-[9px]">({l.data_provenance.toLowerCase()})</span>
                  </span>
                </div>
              ))}
              {r.bySource.map((s: any, i: number) => (
                <div key={"src" + i} className="flex items-center justify-between border-b border-line/40 py-1.5 text-[10.5px]">
                  <span className="text-ink-3">source: {s.label_source.replaceAll("_", " ").toLowerCase()}</span>
                  <span className="mono text-ink-3">{s.n}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
              The labels table holds case labels entered by reviewers; the documented-event set is separate and stored in{" "}
              <span className="mono">validation_samples</span>. Neither is derived from model output.
            </p>
          </div>
          {r.datasets.length > 0 && (
            <ul className="space-y-3 border-t border-line/70 pt-4">
              {r.datasets.map((d: any) => (
                <li key={d.id}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11.5px] text-ink">{d.name}</span>
                    <Badge tone={d.data_provenance === "DEMONSTRATION" ? "watch" : "ok"}>
                      {d.data_provenance.toLowerCase()}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-[10px] text-ink-3">
                    {d.version} · {d.label_count} labels · {d.region} · {fmtDate(d.created_at)}
                  </div>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-ink-2">{d.description}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4">
          <SectionHead index="08" title="What would make this a result" description="The bar the project has set for itself." />
          <ul className="space-y-2.5 border-t border-line/70 pt-4 text-[12px] leading-relaxed text-ink-2">
            <li>· At least 20 independent labels across environments, labelled blind to model output.</li>
            <li>· Positive examples for fire, storm, cloud shadow and construction inside monitored zones.</li>
            <li>· Fitted weights with confidence intervals, plus a calibration curve.</li>
            <li>· A held-out region and season not used for any decision.</li>
            <li>· Field-measured reference footprints to report area error.</li>
          </ul>
          <p className="border-t border-line/70 pt-4 font-mono text-[10px] leading-relaxed text-ink-3">
            Stored case labels: {fmtInt(r.labels.reduce((a: number, l: any) => a + l.n, 0))} · demonstration: {demoLabels} ·
            documented samples: {validation.samples.length}
          </p>
        </section>
      </div>
    </div>
  );
}

import fs from "node:fs";
import path from "node:path";
import { SectionHead, Badge, Bar } from "@/components/ui";
import { fmtNum } from "@/lib/format";

type ZoneRow = {
  zoneCode: string;
  zoneName: string;
  state: string;
  environment: string;
  monthsWithObservations: number;
  ndviMonthsOnOneAcquisition: number;
  novemberBaselineCount: number;
  withinYearNdviSwing: number | null;
  seasonalTestPossible: boolean;
  classification: string;
  reason: string;
};

type Report = {
  generatedAt: string;
  method: string;
  limitations: string[];
  totals: {
    zones: number;
    zonesWithAnyBaseline: number;
    zonesWithSeasonalTest: number;
    zoneMonthsOnOneAcquisition: number;
    zoneMonthsTotal: number;
    meanWithinYearNdviSwing: number | null;
  };
  zones: ZoneRow[];
};

function readReport(): Report | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "validation", "seasonal-report.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Seasonal separability, as computed by scripts/seasonal-separability.mjs.
 * A zone-month with one acquisition cannot support an independent seasonal test, and is counted as
 * insufficient evidence rather than as a pass.
 */
export function SeasonalEvidence() {
  const report = readReport();
  if (!report) return null;
  const { totals, zones } = report;
  const single = totals.zoneMonthsOnOneAcquisition;
  const multi = totals.zoneMonthsTotal - single;
  const tested = zones.filter((z) => z.seasonalTestPossible);
  const insufficient = zones.filter((z) => !z.seasonalTestPossible);

  return (
    <section className="space-y-5">
      <SectionHead
        index="04"
        title="Can a single acquisition stand in for a season?"
        description={`${totals.zoneMonthsTotal} zone-month rows are stored. ${single} of them rest on one acquisition, so they cannot separate a decline from normal seasonal drawdown. ${tested.length} zones have a month with at least two independent acquisitions and can be tested.`}
        aside={<Badge tone="watch">evidence sufficiency, not removal</Badge>}
      />
      <div className="grid gap-8 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-5 border-t border-line/70 pt-4">
          <div>
            <div className="label-xs">Zone-month evidence</div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="display text-[30px] leading-none text-canopy">{single}</span>
              <span className="mono text-[10.5px] text-ink-3">single-acquisition</span>
            </div>
            <div className="mt-3">
              <Bar value={single} max={totals.zoneMonthsTotal} tone="alert" label={`${single}`} />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="display text-[22px] leading-none text-info">{multi}</span>
              <span className="mono text-[10.5px] text-ink-3">repeat-acquisition</span>
            </div>
          </div>
          <div className="rule pt-4 space-y-2 font-mono text-[10px] leading-relaxed text-ink-3">
            <div className="flex justify-between gap-2">
              <span>Zones with a baseline</span>
              <span className="text-ink-2">{totals.zonesWithAnyBaseline}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Zones with a seasonal test</span>
              <span className="text-ink-2">{totals.zonesWithSeasonalTest}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Mean within-year NDVI swing</span>
              <span className="text-ink-2">{fmtNum(totals.meanWithinYearNdviSwing, 3)}</span>
            </div>
          </div>
          <div className="rule pt-4">
            <p className="text-[10.5px] leading-relaxed text-ink-3">
              {report.limitations[0]} {report.limitations[1]}
            </p>
            <p className="mt-2 text-[10px] text-ink-3">Report generated {report.generatedAt.slice(0, 10)}.</p>
          </div>
        </div>

        <div className="overflow-x-auto border-t border-line/70">
          <table className="table-base">
            <thead>
              <tr>
                <th>Zone</th>
                <th className="text-right">Months observed</th>
                <th className="text-right">One acquisition</th>
                <th className="text-right">November acquisitions</th>
                <th className="text-right">NDVI swing</th>
                <th>Seasonal test</th>
              </tr>
            </thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.zoneCode} className="align-top">
                  <td className="text-[10.5px]">
                    <div className="text-ink">{z.zoneName}</div>
                    <div className="mono text-[9px] text-ink-3">
                      {z.zoneCode} · {z.state} · {z.environment.toLowerCase()}
                    </div>
                  </td>
                  <td className="mono text-right text-[10.5px]">{z.monthsWithObservations}/12</td>
                  <td className="mono text-right text-[10.5px] text-watch">{z.ndviMonthsOnOneAcquisition}</td>
                  <td className="mono text-right text-[10.5px]">{z.novemberBaselineCount}</td>
                  <td className="mono text-right text-[10.5px]">{fmtNum(z.withinYearNdviSwing, 3)}</td>
                  <td className="max-w-[260px] text-[9.5px] leading-snug text-ink-3">
                    <span className={z.seasonalTestPossible ? "text-canopy" : "text-watch"}>
                      {z.seasonalTestPossible ? "available" : "insufficient"}
                    </span>
                    <div>{z.reason}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
            {insufficient.length} of {zones.length} zones cannot support a seasonal test. Empty months are gaps, not zeros, and
            nothing is interpolated. This table classifies evidence sufficiency; it does not say that any vegetation was removed.
          </p>
        </div>
      </div>
    </section>
  );
}

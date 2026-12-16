"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Layers,
  Search,
  Ruler,
  Box,
  Map as MapIcon,
  Satellite,
  Mountain,
  ChevronDown,
  X,
  ArrowUpRight,
  GitCompareArrows,
} from "lucide-react";
import { DelhiMap, DEFAULT_LAYERS, CLASS_COLORS, type BasemapKey, type CaseFeatureProps, type MapLayers, type ZoneFeatureProps } from "./DelhiMap";
import { Badge, StatusChip, Notice, EmptyState } from "@/components/ui";
import { cn, fmtDate, fmtHa, fmtNum, fmtCoord } from "@/lib/format";
import { classMeta, TERMINOLOGY_NOTES } from "@/lib/taxonomy";

function TemporalComparison({ measurements, zones }: { measurements: any[]; zones: ZoneFeatureProps[] }) {
  const zoneIds = Array.from(new Set(measurements.map((m) => m.zone_id)));
  const [activeZone, setActiveZone] = useState<string>(zoneIds[0] ?? "");
  const byDate = new Map<string, any>();
  measurements
    .filter((m) => m.zone_id === activeZone)
    .forEach((m) => {
      const key = m.acquired_at;
      const entry = byDate.get(key) ?? {
        acquired_at: key,
        source: m.source,
        platform: m.platform,
        preview_ref: m.preview_ref,
        cloud: m.cloud_pct,
      };
      entry[m.index_name] = m;
      byDate.set(key, entry);
    });
  const dates = Array.from(byDate.values()).sort(
    (a, b) => new Date(a.acquired_at).getTime() - new Date(b.acquired_at).getTime()
  );
  const first = dates[0];
  const last = dates[dates.length - 1];
  const delta =
    first?.NDVI?.mean_value != null && last?.NDVI?.mean_value != null && dates.length > 1
      ? last.NDVI.mean_value - first.NDVI.mean_value
      : null;
  const zone = zones.find((z) => z.id === activeZone);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label-xs">Zone</span>
        <select
          value={activeZone}
          onChange={(e) => setActiveZone(e.target.value)}
          className="border border-ink bg-surface-2 px-1.5 py-1 text-[11px] text-ink"
        >
          {zoneIds.map((id) => (
            <option key={id} value={id}>
              {zones.find((z) => z.id === id)?.name ?? id}
            </option>
          ))}
        </select>
        <span className="text-[10.5px] text-ink-3">
          {dates.length} processed acquisition{dates.length === 1 ? "" : "s"} · {zone?.environment.toLowerCase() ?? ""}
        </span>
        {delta !== null && (
          <span className="ml-auto mono text-[11px]">
            NDVI {first.NDVI.mean_value.toFixed(3)} → {last.NDVI.mean_value.toFixed(3)}{" "}
            <span className={delta < 0 ? "text-alert" : "text-canopy"}>
              ({delta > 0 ? "+" : ""}
              {delta.toFixed(3)})
            </span>
          </span>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {dates.map((d) => (
          <div key={d.acquired_at} className="border border-ink bg-surface-2/30">
            <div className="flex items-center justify-between border-b border-ink px-2 py-1">
              <span className="mono text-[10.5px] text-ink">{fmtDate(d.acquired_at)}</span>
              <span className="text-[9.5px] text-ink-3">{d.platform ?? d.source}</span>
            </div>
            {d.preview_ref ? (
              // Preview rendered from the real Sentinel-2 window by the ingestion pipeline
              // eslint-disable-next-line @next/next/no-img-element
              <img src={d.preview_ref} alt={`NDVI window for ${zone?.name ?? "zone"} on ${fmtDate(d.acquired_at)}`} className="h-[130px] w-full object-cover" />
            ) : (
              <div className="flex h-[130px] items-center justify-center text-[10px] text-ink-3">
                no preview rendered
              </div>
            )}
            <div className="grid grid-cols-3 gap-1 px-2 py-1 text-[10px]">
              {(["NDVI", "NDMI", "NBR"] as const).map((idx) => (
                <div key={idx}>
                  <div className="text-[9px] uppercase tracking-wider text-ink-3">{idx}</div>
                  <div className="mono text-ink">{d[idx]?.mean_value != null ? fmtNum(d[idx].mean_value, 3) : "—"}</div>
                </div>
              ))}
            </div>
            <div className="border-t border-ink px-2 py-1 text-[9.5px] text-ink-3">
              p10–p90 NDVI {d.NDVI?.p10 != null ? `${fmtNum(d.NDVI.p10, 2)}–${fmtNum(d.NDVI.p90, 2)}` : "—"} · cloud {d.cloud != null ? `${Number(d.cloud).toFixed(2)}%` : "—"}
            </div>
          </div>
        ))}
      </div>

      <p className="text-[10px] leading-snug text-ink-3">
        Previews are rendered from the actual Sentinel-2 L2A pixel windows read by the ingestion pipeline, coloured by NDVI
        (brown → green). The difference above is between two acquisition dates; it is <em>not</em> a change detection result
        and no cause is attributed. Single-date NDVI is strongly affected by atmospheric haze, sun angle and — where two
        platforms are involved — inter-sensor calibration, which is why the pipeline records the platform and cloud cover for
        every acquisition.
      </p>
    </div>
  );
}

interface SearchItem {
  kind: "zone" | "district" | "case";
  label: string;
  sub: string;
  center: [number, number];
  zoom: number;
}

const LAYER_DEFS: {
  key: keyof MapLayers;
  label: string;
  provenance: string;
  legend?: { color: string; label: string; kind?: "line" | "dash" | "dot" }[];
  unavailable?: string;
}[] = [
  {
    key: "districts",
    label: "Administrative boundaries",
    provenance: "OSM via Nominatim · ODbL · 11 districts",
    legend: [{ color: "#8fa89a", label: "District boundary", kind: "line" }],
  },
  {
    key: "nct",
    label: "NCT Delhi outline",
    provenance: "geoBoundaries ADM1 (2021) · ODbL",
    legend: [{ color: "#7fb894", label: "Union Territory outline", kind: "dash" }],
  },
  {
    key: "greens",
    label: "Forests, sanctuaries & parks",
    provenance: "OSM named polygons · PARTIAL coverage (17 features)",
    legend: [
      { color: "#2f6b45", label: "Protected area polygon" },
      { color: "#2b6b42", label: "Forest / wood" },
      { color: "#3f7d52", label: "Park / garden" },
    ],
  },
  {
    key: "zones",
    label: "Monitoring zones",
    provenance: "Derived analysis units · district + greenspace geometry",
    legend: [
      { color: "#4fa06a", label: "Forest zone", kind: "dash" },
      { color: "#6a98c4", label: "Urban zone", kind: "dash" },
    ],
  },
  {
    key: "cases",
    label: "Disturbance cases",
    provenance: "This database · every record carries data provenance",
    legend: [
      { color: CLASS_COLORS.SUSPECTED_CANOPY_REMOVAL, label: "Suspected canopy removal" },
      { color: CLASS_COLORS.POSSIBLE_NATURAL_DISTURBANCE, label: "Possible natural disturbance" },
      { color: CLASS_COLORS.POSSIBLE_STRESS, label: "Possible vegetation stress" },
      { color: CLASS_COLORS.LIKELY_SEASONAL, label: "Likely seasonal" },
      { color: CLASS_COLORS.NO_SIGNIFICANT_CHANGE, label: "No significant change" },
    ],
  },
  {
    key: "organisations",
    label: "Organisations and authorities",
    provenance: "Delhi directory · public addresses geocoded with Nominatim (approximate)",
    legend: [
      { color: "#2f6b45", label: "NGO / trust", kind: "dot" },
      { color: "#111111", label: "Government / municipal", kind: "dot" },
      { color: "#6a98c4", label: "Research centre", kind: "dot" },
    ],
  },
  {
    key: "restoration",
    label: "Restoration sites",
    provenance: "Restoration module · verification status recorded",
    legend: [{ color: "#4fa06a", label: "Restoration site", kind: "dot" }],
  },
  {
    key: "labels",
    label: "Tree-cover observations (raster)",
    provenance: "Requires the Sentinel-2 ingestion pipeline",
    unavailable:
      "No processed vegetation-index raster exists in this database. Run the satellite pipeline to populate real index layers; they are not simulated here.",
  },
];

export function MapWorkspace({
  cases,
  zones,
  restoration,
  districts,
  measurements,
}: {
  cases: CaseFeatureProps[];
  zones: ZoneFeatureProps[];
  restoration: any[];
  districts: { name: string; lon: number; lat: number }[];
  measurements: any[];
}) {
  const [basemap, setBasemap] = useState<BasemapKey>("imagery");
  const [is3D, setIs3D] = useState(false);
  const [layers, setLayers] = useState<MapLayers>(DEFAULT_LAYERS);
  const [layerOpen, setLayerOpen] = useState(true);
  const [measure, setMeasure] = useState<"distance" | null>(null);
  const [selected, setSelected] = useState<CaseFeatureProps | null>(null);
  const [cursor, setCursor] = useState<{ lon: number; lat: number; zoom: number } | null>(null);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<{ center: [number, number]; zoom?: number; nonce: number } | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareZone, setCompareZone] = useState<string | null>(null);

  const searchIndex = useMemo<SearchItem[]>(() => {
    const z = zones.map((zone) => ({
      kind: "zone" as const,
      label: zone.name,
      sub: `${zone.environment.toLowerCase()} zone · ${zone.code}${zone.district ? " · " + zone.district : ""}`,
      center: [((zone as any).centroid_lon ?? 77.2), ((zone as any).centroid_lat ?? 28.6)] as [number, number],
      zoom: 13.4,
    }));
    const d = districts.map((dist) => ({
      kind: "district" as const,
      label: dist.name,
      sub: "district boundary",
      center: [dist.lon, dist.lat] as [number, number],
      zoom: 11.6,
    }));
    const c = cases.map((cs) => ({
      kind: "case" as const,
      label: cs.case_ref,
      sub: `${classMeta(cs.observation_class).short} · ${cs.district ?? "district unknown"}`,
      center: [cs.centroid_lon, cs.centroid_lat] as [number, number],
      zoom: 14.5,
    }));
    return [...d, ...z, ...c];
  }, [zones, districts, cases]);

  const results = query.trim()
    ? searchIndex.filter((i) => (i.label + " " + i.sub).toLowerCase().includes(query.toLowerCase())).slice(0, 8)
    : [];

  const zoneMeasurements = useMemo(() => {
    if (!selected) return [];
    const zoneId = zones.find((z) => z.name === selected.district)?.id;
    return measurements.filter((m) => !zoneId || m.zone_id === zoneId);
  }, [selected, measurements, zones]);

  const visibleCaseCount = useMemo(() => {
    if (!dateFrom && !dateTo) return cases.length;
    const from = dateFrom ? new Date(dateFrom).getTime() : -Infinity;
    const to = dateTo ? new Date(dateTo).getTime() + 86400000 : Infinity;
    return cases.filter((c) => {
      const t = new Date(c.detection_date).getTime();
      return t >= from && t <= to;
    }).length;
  }, [cases, dateFrom, dateTo]);

  const toggle = (key: keyof MapLayers) => setLayers((l) => ({ ...l, [key]: !l[key] }));

  return (
    <div className="flex h-full min-h-0">
      <div className="relative min-w-0 flex-1">
        {/* toolbar */}
        <div className="absolute left-0 right-0 top-0 z-20 flex flex-wrap items-center gap-1.5 border-b border-ink bg-surface px-2 py-1.5 backdrop-blur">
          <button type="button" className={cn("btn h-[26px] px-2 text-[11px]", layerOpen && "border-canopy/50 text-canopy")} onClick={() => setLayerOpen((v) => !v)}>
            <Layers className="h-3.5 w-3.5" /> Layers
          </button>
          <div className="flex items-center border border-ink">
            {(
              [
                ["imagery", Satellite, "Satellite"],
                ["vector", MapIcon, "Streets"],
                ["terrain", Mountain, "Terrain"],
              ] as const
            ).map(([key, Icon, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setBasemap(key)}
                className={cn(
                  "flex items-center gap-1 px-2 py-[5px] text-[11px] transition-colors",
                  basemap === key ? "bg-canopy/15 text-canopy" : "text-ink-2 hover:bg-surface-2"
                )}
                title={`${label} basemap`}
              >
                <Icon className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setIs3D((v) => !v)}
            className={cn("btn h-[26px] px-2 text-[11px]", is3D && "border-canopy/50 bg-canopy/15 text-canopy")}
            title="Toggle 3D terrain and building extrusions"
          >
            <Box className="h-3.5 w-3.5" /> {is3D ? "3D" : "2D"}
          </button>
          <button
            type="button"
            onClick={() => setMeasure((m) => (m ? null : "distance"))}
            className={cn("btn h-[26px] px-2 text-[11px]", measure && "border-canopy/50 bg-canopy/15 text-canopy")}
          >
            <Ruler className="h-3.5 w-3.5" /> Measure
          </button>
          <button
            type="button"
            onClick={() => setCompareOpen((v) => !v)}
            className={cn("btn h-[26px] px-2 text-[11px]", compareOpen && "border-canopy/50 bg-canopy/15 text-canopy")}
          >
            <GitCompareArrows className="h-3.5 w-3.5" /> Temporal
          </button>

          <div className="relative ml-auto">
            <div className="flex items-center border border-ink bg-surface-2">
              <Search className="ml-1.5 h-3.5 w-3.5 text-ink-3" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="District, zone, case ID"
                className="w-[170px] bg-transparent px-1.5 py-1 text-[11.5px] text-ink outline-none placeholder:text-ink-3"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} className="px-1 text-ink-3 hover:text-ink">
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            {results.length > 0 && (
              <div className="absolute right-0 top-[calc(100%+4px)] z-30 w-[280px] border border-ink bg-surface shadow-xl">
                {results.map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setFocus({ center: r.center, zoom: r.zoom, nonce: Date.now() });
                      setQuery("");
                    }}
                    className="block w-full border-b border-ink/60 px-2.5 py-1.5 text-left last:border-0 hover:bg-surface-2"
                  >
                    <div className="text-[11.5px] text-ink">{r.label}</div>
                    <div className="text-[10px] text-ink-3">{r.sub}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <DelhiMap
          className="absolute inset-0 top-[41px]"
          cases={cases}
          zones={zones}
          restoration={restoration}
          layers={layers}
          basemap={basemap}
          is3D={is3D}
          measure={measure}
          dateFrom={dateFrom || undefined}
          dateTo={dateTo || undefined}
          selectedCaseId={selected?.id ?? null}
          onCaseSelect={(c) => setSelected(c)}
          onCursor={setCursor}
          focus={focus}
        />

        {/* layer manager */}
        {layerOpen && (
          <div className="absolute left-2 top-[49px] z-20 max-h-[calc(100%-100px)] w-[286px] overflow-y-auto border border-ink bg-surface shadow-2xl backdrop-blur">
            <div className="flex items-center justify-between border-b border-ink px-2.5 py-1.5">
              <span className="label-xs">Map layers</span>
              <button type="button" onClick={() => setLayerOpen(false)} className="text-ink-3 hover:text-ink">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="divide-y divide-line/60">
              {LAYER_DEFS.map((def) => (
                <div key={def.key} className="px-2.5 py-2">
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={!!layers[def.key]}
                      disabled={!!def.unavailable}
                      onChange={() => toggle(def.key)}
                      className="mt-0.5 h-3 w-3 accent-[rgb(var(--canopy))]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-[11.5px]", def.unavailable ? "text-ink-3" : "text-ink")}>
                        {def.label}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-snug text-ink-3">{def.provenance}</span>
                    </span>
                  </label>
                  {def.unavailable ? (
                    <p className="mt-1.5 border-l border-watch/50 pl-2 text-[10px] leading-snug text-watch/90">
                      {def.unavailable}
                    </p>
                  ) : (
                    def.legend && (
                      <div className="mt-1.5 space-y-1 pl-5">
                        {def.legend.map((lg) => (
                          <div key={lg.label} className="flex items-center gap-1.5 text-[10px] text-ink-2">
                            <span
                              className="inline-block shrink-0"
                              style={{
                                background: lg.kind === "line" || lg.kind === "dash" ? "transparent" : lg.color,
                                border: lg.kind === "line" || lg.kind === "dash" ? `1.5px ${lg.kind === "dash" ? "dashed" : "solid"} ${lg.color}` : "none",
                                width: 12,
                                height: lg.kind === "dot" ? 7 : 7,
                                borderRadius: lg.kind === "dot" ? 999 : 0,
                                opacity: lg.color.startsWith("#2") ? 0.9 : 1,
                                borderColor: lg.color,
                              }}
                            />
                            {lg.label}
                          </div>
                        ))}
                      </div>
                    )
                  )}
                </div>
              ))}
              <div className="px-2.5 py-2">
                <div className="label-xs mb-1">Not shown on this map</div>
                <ul className="space-y-1 text-[10px] leading-snug text-ink-3">
                  <li>· Individual urban trees — no reliable georeferenced inventory available.</li>
                  <li>· Authorisation records — shown in the Authorisation module, not as a public map layer.</li>
                  <li>· Live satellite alert layers — not integrated. Sentinel-2 observations are periodically updated, not a live feed; see Data &amp; Provenance.</li>
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* date filter */}
        <div className="absolute bottom-2 right-2 z-20 flex items-center gap-1.5 border border-ink bg-surface px-2 py-1 text-[10.5px] text-ink-2 backdrop-blur">
          <span className="label-xs">Detection</span>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border border-ink bg-surface-2 px-1 py-0.5 text-[10.5px] text-ink" />
          <span className="text-ink-3">→</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border border-ink bg-surface-2 px-1 py-0.5 text-[10.5px] text-ink" />
          <span className="mono text-ink-3">{visibleCaseCount}/{cases.length}</span>
        </div>

        {/* coordinate readout */}
        <div className="absolute bottom-2 left-2 z-20 border border-ink bg-surface px-2 py-0.5 text-[10px] text-ink-3 backdrop-blur">
          {cursor ? (
            <span className="mono">
              {cursor.lat.toFixed(5)}°N {cursor.lon.toFixed(5)}°E · z{cursor.zoom.toFixed(2)}
            </span>
          ) : (
            <span>Move the cursor over the map for coordinates</span>
          )}
        </div>

        {/* temporal comparison drawer */}
        {compareOpen && (
          <div className="absolute bottom-9 left-2 right-2 z-20 max-h-[46%] overflow-y-auto border border-ink bg-surface shadow-2xl backdrop-blur">
            <div className="flex items-center justify-between border-b border-ink px-3 py-1.5">
              <span className="text-[11.5px] font-medium text-ink">
                Temporal comparison — processed vegetation indices
              </span>
              <button type="button" onClick={() => setCompareOpen(false)} className="text-ink-3 hover:text-ink">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="p-3">
              {measurements.length === 0 ? (
                <EmptyState title="No processed observations are available" compact>
                  The comparison view reads NDVI / NDMI / NBR statistics and index previews from the observations
                  table. That table is empty because the Sentinel-2 pipeline has not been executed against Delhi in
                  this database. Demonstration cases are not used as imagery.
                  <div className="mt-2 space-y-1 font-mono text-[10.5px] text-ink-2">
                    <div>npm run pipeline:check</div>
                    <div>npm run pipeline:run -- --zones 6 --max-scenes 2</div>
                  </div>
                </EmptyState>
              ) : (
                <TemporalComparison measurements={measurements} zones={zones} />
              )}
            </div>
          </div>
        )}
      </div>

      {/* inspector */}
      {selected && (
        <aside className="hidden w-[352px] shrink-0 overflow-y-auto border-l border-ink bg-surface md:block">
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink bg-surface px-3 py-2">
            <div>
              <div className="label-xs">Case inspection</div>
              <div className="mono text-[13px] font-medium text-ink">{selected.case_ref}</div>
            </div>
            <div className="flex items-center gap-1">
              <Link href={`/incidents/${selected.id}`} className="btn h-[26px] px-2 text-[11px]">
                Open <ArrowUpRight className="h-3 w-3" />
              </Link>
              <button type="button" onClick={() => setSelected(null)} className="btn btn-ghost h-[26px] w-[26px] justify-center p-0">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-3 p-3">
            <div className="flex flex-wrap items-center gap-1">
              <StatusChip kind="class" code={selected.observation_class} />
              {selected.data_provenance === "DEMONSTRATION" && <Badge tone="watch">DEMO FIXTURE</Badge>}
            </div>

            <dl className="grid grid-cols-2 gap-x-3">
              {(
                [
                  ["Coordinates", fmtCoord(selected.centroid_lon, selected.centroid_lat)],
                  ["District", selected.district ?? "—"],
                  ["Environment", selected.environment],
                  ["Detection date", fmtDate(selected.detection_date)],
                  ["Affected area", fmtHa(selected.affected_area_ha)],
                  ["Evidence indicator", fmtNum(selected.evidence_score, 2)],
                ] as [string, string][]
              ).map(([k, v]) => (
                <div key={k} className="border-b border-ink/50 py-1.5">
                  <dt className="text-[10px] uppercase tracking-wider text-ink-3">{k}</dt>
                  <dd className="mt-0.5 text-[11.5px] text-ink">{v}</dd>
                </div>
              ))}
            </dl>

            <div className="space-y-1.5">
              <div className="label-xs">Assessment state</div>
              <div className="flex flex-wrap gap-1">
                <StatusChip kind="review" code={selected.review_status} />
                <StatusChip kind="case" code={selected.case_status} />
              </div>
            </div>

            <Notice tone="watch" title="What this panel does not say">
              {TERMINOLOGY_NOTES.score}
            </Notice>

            <div className="border border-ink">
              <div className="border-b border-ink px-2.5 py-1.5 text-[11px] font-medium text-ink">Evidence basis</div>
              <div className="space-y-1.5 p-2.5 text-[11px] text-ink-2">
                <p>
                  Case geometry and attributes are read from the VAN-RAKSHA database.{" "}
                  {selected.data_provenance === "DEMONSTRATION"
                    ? "This record is a synthetic fixture generated to exercise the workflow; its NDVI values are not measurements."
                    : "This record derives from a processed observation."}
                </p>
                <p className="text-ink-3">
                  Available processed index observations for this area: {zoneMeasurements.length}.
                </p>
              </div>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

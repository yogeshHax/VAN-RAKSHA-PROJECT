"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  Layers,
  MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Mountain,
  Satellite,
  Search,
  X,
} from "lucide-react";
import type {
  BasemapKey,
  CaseFeatureProps,
  MapLayers,
  OrgFeatureProps,
  ZoneFeatureProps,
} from "./DelhiMap";
import { cn } from "@/lib/format";
import { Badge } from "@/components/ui";
import { OBSERVATION_CLASSES } from "@/lib/taxonomy";

// The map engine (MapLibre) is the heaviest part of the app. Load it after the panel paints.
const DelhiMap = dynamic(() => import("./DelhiMap").then((m) => m.DelhiMap), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 grid place-items-center bg-surface-2/60 text-[11px] text-ink-3">Loading map…</div>
  ),
});

/**
 * /monitoring — satellite change workspace.
 *
 * Every number here is read from the SQLite rows for the current filter. The only raster
 * overlays drawn are the georeferenced PNGs written by backend/pipeline/change_rasters.py
 * from real Sentinel-2 L2A windows; areas outside a processed zone have no raster and the
 * legend says so instead of colouring them.
 */

type OverlayMode = "NONE" | "CONDITION" | "CHANGE";
type CompareMode = "SWIPE" | "BASELINE" | "LATEST";

const OVERLAY_LABEL: Record<OverlayMode, string> = {
  NONE: "No raster overlay",
  CONDITION: "Vegetation condition (latest NDVI)",
  CHANGE: "Observed vegetation change (ΔNDVI)",
};

const DELHI_BOUNDS: [[number, number], [number, number]] = [
  [76.84, 28.4],
  [77.35, 28.89],
];

const fmtHa = (v: number | null | undefined) =>
  v == null ? "—" : v >= 1000 ? `${(v / 1000).toFixed(2)}k ha` : `${v.toFixed(v < 10 ? 2 : 1)} ha`;
const fmtNum = (v: number | null | undefined, d = 3) => (v == null ? "—" : Number(v).toFixed(d));
const fmtDate = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const fmtCoord = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

function geomBounds(geom: any): [[number, number], [number, number]] | null {
  if (!geom) return null;
  let parsed = geom;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  const g = parsed?.type === "Feature" ? parsed.geometry : parsed;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c: any) => {
    if (typeof c?.[0] === "number" && typeof c?.[1] === "number") {
      w = Math.min(w, c[0]);
      e = Math.max(e, c[0]);
      s = Math.min(s, c[1]);
      n = Math.max(n, c[1]);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(g?.coordinates);
  return Number.isFinite(w) ? [[w, s], [e, n]] : null;
}

function Section({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border-b border-line/20 px-4 py-3.5", className)}>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-3">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Metric({
  label,
  value,
  unit,
  note,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  note?: string;
  tone?: "watch" | "alert" | "canopy";
}) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] leading-tight text-ink-3">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span
          className={cn(
            "display text-[21px] font-bold leading-none tracking-tight",
            tone === "watch" ? "text-watch" : tone === "alert" ? "text-alert" : tone === "canopy" ? "text-canopy" : "text-ink"
          )}
        >
          {value}
        </span>
        {unit && <span className="text-[9.5px] text-ink-3">{unit}</span>}
      </div>
      {note && <div className="mt-1 text-[9px] leading-snug text-ink-3">{note}</div>}
    </div>
  );
}

function LayerRow({
  on,
  label,
  note,
  swatch,
  onClick,
  disabled,
  disabledNote,
}: {
  on: boolean;
  label: string;
  note?: string;
  swatch?: string;
  onClick?: () => void;
  disabled?: boolean;
  disabledNote?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={cn(
        "flex w-full items-center gap-2.5 py-[7px] text-left",
        disabled ? "cursor-not-allowed opacity-55" : "hover:bg-surface-2"
      )}
    >
      <span
        className={cn(
          "grid h-3.5 w-3.5 shrink-0 place-items-center border",
          on ? "border-ink bg-ink" : "border-ink/45 bg-surface"
        )}
      >
        {on && <span className="h-1.5 w-1.5 bg-surface" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          {swatch && <span className="h-2 w-2 shrink-0" style={{ background: swatch }} />}
          <span className="truncate text-[11.5px] leading-tight text-ink">{label}</span>
        </span>
        {(note || disabledNote) && (
          <span className="mt-0.5 block truncate text-[9px] text-ink-3">{disabledNote ?? note}</span>
        )}
      </span>
    </button>
  );
}

function Swatch({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <span
        className={cn("w-4 shrink-0 border-t-2", dashed && "border-dashed")}
        style={{ borderColor: color }}
      />
      <span className="text-[9px] leading-tight text-ink-2">{label}</span>
    </span>
  );
}

export function MonitoringWorkspace({
  zones,
  cases,
  districts,
  measurements,
  rasters,
  organisations,
  quicklooks,
  summary,
}: {
  zones: any[];
  cases: any[];
  districts: { name: string; lon: number; lat: number; area_km2?: number; bounds?: [[number, number], [number, number]] }[];
  measurements: any[];
  rasters: any[];
  organisations: any[];
  quicklooks: any[];
  summary: any;
}) {
  const params = useSearchParams();
  const initialCase = cases.find((c) => c.id === params.get("case") || c.case_ref === params.get("case")) ?? null;
  const paramDistrict = params.get("district");
  const initialDistrict = districts.some((d) => d.name === paramDistrict) ? (paramDistrict as string) : "ALL";
  const paramOverlay = params.get("overlay");
  const initialDistrictRow = districts.find((d) => d.name === initialDistrict);

  const [district, setDistrict] = useState(initialDistrict);
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");
  const [overlay, setOverlay] = useState<OverlayMode>(
    paramOverlay === "NONE" || paramOverlay === "CONDITION" || paramOverlay === "CHANGE" ? paramOverlay : "CHANGE"
  );
  const [opacity, setOpacity] = useState(0.72);
  const [forest, setForest] = useState(true);
  const [disturbances, setDisturbances] = useState(true);
  const [orgs, setOrgs] = useState(false);
  const [basemap, setBasemap] = useState<BasemapKey>("imagery");
  const [selectedCase, setSelectedCase] = useState<CaseFeatureProps | null>(initialCase);
  const [selectedZone, setSelectedZone] = useState<ZoneFeatureProps | null>(null);
  const [selectedOrg, setSelectedOrg] = useState<OrgFeatureProps | null>(null);
  const [focus, setFocus] = useState<{ center?: [number, number]; bounds?: [[number, number], [number, number]]; zoom?: number; nonce: number } | null>(
    initialCase
      ? { bounds: geomBounds(initialCase.geometry) ?? undefined, center: [initialCase.centroid_lon, initialCase.centroid_lat], zoom: 13.4, nonce: 1 }
      : initialDistrictRow
        ? { bounds: initialDistrictRow.bounds, center: [initialDistrictRow.lon, initialDistrictRow.lat], zoom: 11.4, nonce: 1 }
        : null
  );
  const [query, setQuery] = useState("");
  const [swipe, setSwipe] = useState(52);
  const [compare, setCompare] = useState<CompareMode>("SWIPE");
  const [showChangeImage, setShowChangeImage] = useState(false);
  const [full, setFull] = useState(false);
  const shell = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);

  /* --------------------------------------------------------------- filtering */
  const realCases = useMemo(() => cases.filter((c) => c.data_provenance === "REAL_OBSERVATION"), [cases]);
  const districtZoneIds = useMemo(
    () => (district === "ALL" ? null : new Set(zones.filter((z) => z.district === district).map((z) => z.id))),
    [district, zones]
  );

  const filteredCases = useMemo(
    () =>
      realCases.filter((c) => {
        if (district !== "ALL" && c.district !== district && !(districtZoneIds && districtZoneIds.has(c.zone_id))) return false;
        const d = String(c.detection_date).slice(0, 10);
        if (from && d < from) return false;
        if (to && d > to) return false;
        return true;
      }),
    [realCases, district, from, to, districtZoneIds]
  );

  const scopeZones = useMemo(
    () => (districtZoneIds ? zones.filter((z) => districtZoneIds.has(z.id)) : zones),
    [zones, districtZoneIds]
  );
  const scopeZoneIds = useMemo(() => new Set(scopeZones.map((z) => z.id)), [scopeZones]);

  const activeRasters = useMemo(() => {
    if (overlay === "NONE") return [];
    return rasters
      .filter((r) => r.kind === overlay)
      .filter((r) => scopeZoneIds.has(r.zone_id))
      .filter((r) => (!from || String(r.last_date) >= from) && (!to || String(r.first_date) <= to))
      .map((r) => ({ ...r, bounds: typeof r.bounds === "string" ? JSON.parse(r.bounds) : r.bounds }));
  }, [rasters, overlay, from, to, scopeZoneIds]);

  const scopeMeasurements = useMemo(
    () => measurements.filter((m) => m.data_provenance === "REAL_OBSERVATION" && scopeZoneIds.has(m.zone_id)),
    [measurements, scopeZoneIds]
  );

  const scopeObs = useMemo(() => {
    const scenes = new Set<string>();
    const dates = new Set<string>();
    let n = 0;
    for (const m of scopeMeasurements) {
      if (m.index_name !== "NDVI") continue;
      n += 1;
      if (m.scene_id) scenes.add(m.scene_id);
      if (m.acquired_at) dates.add(String(m.acquired_at).slice(0, 10));
    }
    return { n, scenes: scenes.size, dates: dates.size };
  }, [scopeMeasurements]);

  const monitoredArea = useMemo(() => scopeZones.reduce((a, z) => a + (z.area_ha ?? 0), 0), [scopeZones]);
  const candidateArea = useMemo(() => filteredCases.reduce((a, c) => a + (c.affected_area_ha ?? 0), 0), [filteredCases]);
  const awaiting = filteredCases.filter((c) => c.review_status === "REQUIRES_VERIFICATION").length;

  const freshnessDays = useMemo(() => {
    const last = summary?.obs?.last_at ? new Date(summary.obs.last_at).getTime() : null;
    return last ? Math.max(0, Math.round((Date.now() - last) / 86400000)) : null;
  }, [summary]);

  const layers: MapLayers = useMemo(
    () => ({
      districts: true,
      nct: true,
      greens: forest,
      zones: forest,
      cases: disturbances,
      restoration: false,
      organisations: orgs,
      labels: false,
    }),
    [forest, disturbances, orgs]
  );

  /* --------------------------------------------------------------- selection */
  const selectedZoneRow = selectedZone ? zones.find((z) => z.id === selectedZone.id) : null;

  function selectCase(c: CaseFeatureProps | null) {
    setSelectedCase(c);
    setSelectedZone(null);
    setSelectedOrg(null);
    setShowChangeImage(false);
    if (c) {
      const b = geomBounds(c.geometry);
      setFocus({ bounds: b ?? undefined, center: [c.centroid_lon, c.centroid_lat], zoom: 13.6, nonce: Date.now() });
    }
  }

  function selectZone(z: ZoneFeatureProps | null) {
    setSelectedZone(z);
    setSelectedCase(null);
    setSelectedOrg(null);
    if (z) {
      const b = geomBounds(z.geometry);
      setFocus({ bounds: b ?? undefined, center: [z.centroid_lon ?? 77.209, z.centroid_lat ?? 28.6139], zoom: 13, nonce: Date.now() });
    }
  }

  function selectOrg(o: OrgFeatureProps | null) {
    setSelectedOrg(o);
    setSelectedCase(null);
    setSelectedZone(null);
    if (o) setFocus({ center: [o.longitude, o.latitude], zoom: 13.2, nonce: Date.now() });
  }

  function clearAll() {
    setSelectedCase(null);
    setSelectedZone(null);
    setSelectedOrg(null);
    setFocus({ bounds: DELHI_BOUNDS, nonce: Date.now() });
  }

  function chooseDistrict(name: string) {
    setDistrict(name);
    setSelectedCase(null);
    setSelectedZone(null);
    setSelectedOrg(null);
    if (name === "ALL") {
      setFocus({ bounds: DELHI_BOUNDS, nonce: Date.now() });
      return;
    }
    const d = districts.find((x) => x.name === name);
    setFocus(
      d
        ? { bounds: d.bounds, center: [d.lon, d.lat], zoom: 11.5, nonce: Date.now() }
        : { bounds: DELHI_BOUNDS, nonce: Date.now() }
    );
  }

  function runSearch() {
    const q = query.trim().toLowerCase();
    if (!q) return;
    const c = cases.find(
      (x) =>
        x.case_ref?.toLowerCase().includes(q) ||
        x.zone_name?.toLowerCase().includes(q) ||
        x.district?.toLowerCase().includes(q)
    );
    if (c) return selectCase(c);
    const z = zones.find((x) => x.name?.toLowerCase().includes(q) || x.code?.toLowerCase().includes(q));
    if (z) return selectZone(z);
    const d = districts.find((x) => x.name.toLowerCase().includes(q));
    if (d) return chooseDistrict(d.name);
  }

  async function toggleFullscreen() {
    if (!shell.current) return;
    try {
      if (!document.fullscreenElement) {
        await shell.current.requestFullscreen();
        setFull(true);
      } else {
        await document.exitFullscreen();
        setFull(false);
      }
    } catch {
      setFull(false);
    }
  }

  /* --------------------------------------------------------------- selected case details */
  const ql = useMemo(() => quicklooks.filter((q) => q.case_id === selectedCase?.id), [quicklooks, selectedCase]);
  const before = ql.find((q) => q.role === "BASELINE");
  const after = ql.find((q) => q.role === "CURRENT");
  const caseZone = selectedCase ? zones.find((z) => z.id === (selectedCase as any).zone_id) : null;
  const caseChangeRaster = useMemo(
    () =>
      selectedCase
        ? rasters.find((r) => r.zone_id === (selectedCase as any).zone_id && r.kind === "CHANGE")
        : null,
    [rasters, selectedCase]
  );

  const statusRows = useMemo(() => {
    const rows = [
      { label: "Insufficient evidence", n: 0, tone: "bg-ink-3" },
      { label: "Possible seasonal variation", n: 0, tone: "bg-info" },
      { label: "Potential disturbance", n: 0, tone: "bg-watch" },
      { label: "Awaiting human review", n: 0, tone: "bg-alert" },
      { label: "Independently corroborated", n: 0, tone: "bg-canopy" },
      { label: "Officially confirmed", n: 0, tone: "bg-canopy-dim" },
    ];
    for (const c of filteredCases) {
      const i =
        c.review_status === "REQUIRES_VERIFICATION"
          ? 3
          : c.observation_class === "INSUFFICIENT_BASELINE" || c.observation_class === "NO_SIGNIFICANT_CHANGE"
            ? 0
            : c.observation_class === "LIKELY_SEASONAL"
              ? 1
              : 2;
      rows[i].n += 1;
    }
    return rows;
  }, [filteredCases]);

  const zoneObs = (zoneId?: string | null) =>
    measurements.filter((m) => m.zone_id === zoneId && m.index_name === "NDVI" && m.data_provenance === "REAL_OBSERVATION");
  const zoneCandidates = (zoneId?: string | null) => realCases.filter((c) => c.zone_id === zoneId);

  return (
    <div ref={shell} className={cn("flex h-full min-h-0 flex-col bg-surface", full && "h-screen")}>
      {/* ------------------------------------------------------------ top bar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b-2 border-ink bg-surface px-4 py-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h1 className="display text-[16px] font-bold leading-none tracking-tight text-ink">Delhi Deforestation Monitor</h1>
            <span className="hidden font-mono text-[8.5px] uppercase tracking-[0.14em] text-ink-3 md:inline">
              satellite change intelligence
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[8.5px] uppercase tracking-[0.08em] text-ink-3">
            <span className="inline-flex items-center gap-1">
              <span className={cn("inline-block h-1.5 w-1.5 rounded-full", freshnessDays != null && freshnessDays <= 14 ? "bg-canopy" : "bg-watch")} />
              Sentinel-2 L2A
            </span>
            <span>· Planetary Computer</span>
            <span>· {fmtDate(summary?.obs?.first_at)} → {fmtDate(summary?.obs?.last_at)}</span>
            <span>· {freshnessDays == null ? "no acquisition" : `${freshnessDays} d since last scene`}</span>
          </div>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-1.5">
          <select
            value={district}
            onChange={(e) => chooseDistrict(e.target.value)}
            className="h-[30px] max-w-[170px] border border-ink/40 bg-surface px-2 text-[11px] text-ink outline-none focus:border-ink"
            aria-label="Geographic area"
          >
            <option value="ALL">All Delhi</option>
            {districts.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
              className="h-[30px] border border-ink/40 bg-surface px-1.5 text-[10.5px] text-ink outline-none focus:border-ink"
              aria-label="Observation date from"
            />
            <span className="text-[9px] text-ink-3">to</span>
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
              className="h-[30px] border border-ink/40 bg-surface px-1.5 text-[10.5px] text-ink outline-none focus:border-ink"
              aria-label="Observation date to"
            />
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-ink-3" />
            <input
              list="vr-monitor-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && runSearch()}
              placeholder="Search district, zone, candidate"
              className="h-[30px] w-[190px] border border-ink/40 bg-surface pl-7 pr-2 text-[10.5px] text-ink outline-none placeholder:text-ink-3 focus:border-ink"
              aria-label="Search geography"
            />
            <datalist id="vr-monitor-search">
              {cases.map((c) => (
                <option key={c.id} value={c.case_ref}>
                  {c.zone_name ?? ""}
                </option>
              ))}
              {zones.map((z) => (
                <option key={z.id} value={z.name}>
                  {z.district ?? ""}
                </option>
              ))}
              {districts.map((d) => (
                <option key={d.name} value={d.name} />
              ))}
            </datalist>
          </div>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="grid h-[30px] w-[30px] place-items-center border border-ink/40 bg-surface text-ink hover:bg-surface-2"
            aria-label="Toggle full screen"
            title="Full screen"
          >
            {full ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* ---------------------------------------------------------- map */}
        <div className="relative min-h-[54vh] flex-1 lg:min-h-0">
          <DelhiMap
            cases={filteredCases}
            zones={zones}
            organisations={organisations}
            layers={layers}
            basemap={basemap}
            rasters={activeRasters}
            rasterOpacity={opacity}
            selectedCaseId={selectedCase?.id ?? null}
            onCaseSelect={selectCase}
            onZoneSelect={selectZone}
            onOrgSelect={selectOrg}
            focus={focus}
            className="absolute inset-0"
            initialZoom={10.4}
          />

          {/* basemap + reset, top-left */}
          <div className="absolute left-3 top-3 z-10 flex flex-col gap-1.5">
            <div className="flex overflow-hidden border border-ink/40 bg-surface/95 shadow-sm backdrop-blur">
              {(
                [
                  ["imagery", Satellite, "Satellite"],
                  ["terrain", Mountain, "Terrain"],
                  ["vector", MapIcon, "Streets"],
                ] as const
              ).map(([key, Icon, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setBasemap(key)}
                  title={`${label} basemap`}
                  aria-label={`${label} basemap`}
                  aria-pressed={basemap === key}
                  className={cn(
                    "flex items-center gap-1 border-r border-ink/20 px-2 py-1.5 text-[9.5px] last:border-r-0",
                    basemap === key ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"
                  )}
                >
                  <Icon className="h-3 w-3" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>
            {(selectedCase || selectedZone || selectedOrg || district !== "ALL") && (
              <button
                type="button"
                onClick={clearAll}
                className="flex items-center gap-1 border border-ink/40 bg-surface/95 px-2 py-1 text-[9.5px] text-ink-2 backdrop-blur hover:text-ink"
              >
                <X className="h-3 w-3" /> Clear selection
              </button>
            )}
          </div>

          {/* legend, bottom-left */}
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 w-[252px] border border-ink/25 bg-surface/95 p-2.5 shadow-sm backdrop-blur-[2px]">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[8.5px] uppercase tracking-[0.14em] text-ink-3">Legend</span>
              <span className="font-mono text-[8px] uppercase tracking-[0.06em] text-ink-3">{basemap === "imagery" ? "imagery display only" : basemap}</span>
            </div>

            {overlay === "CHANGE" ? (
              <>
                <div className="mt-2 text-[10px] font-semibold text-ink">Observed NDVI decline</div>
                <div className="mt-1 h-2 w-full" style={{ background: "linear-gradient(90deg,#e7c34a 0%,#e08a2e 45%,#c6452c 75%,#9c2620 100%)" }} />
                <div className="mt-1 flex justify-between font-mono text-[8px] text-ink-3">
                  <span>−0.12</span>
                  <span>−0.22</span>
                  <span>−0.32</span>
                  <span>−0.50</span>
                </div>
                <div className="mt-1.5 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-3 border border-ink/25 bg-[repeating-linear-gradient(45deg,#fff,#fff_2px,#c9d3cc_2px,#c9d3cc_3px)]" />
                    <span className="text-[9px] leading-tight text-ink-2">Transparent = no material change or no data</span>
                  </div>
                  <Swatch color="#e0764f" label="Candidate footprint outline" />
                </div>
              </>
            ) : overlay === "CONDITION" ? (
              <>
                <div className="mt-2 text-[10px] font-semibold text-ink">Latest NDVI condition</div>
                <div className="mt-1 h-2 w-full" style={{ background: "linear-gradient(90deg,#76684a,#a8a068,#769e60,#307042)" }} />
                <div className="mt-1 flex justify-between font-mono text-[8px] text-ink-3">
                  <span>0.05 bare</span>
                  <span>0.40 mixed</span>
                  <span>0.80 dense</span>
                </div>
                <div className="mt-1.5 space-y-1">
                  <div className="text-[9px] leading-tight text-ink-2">Grey/transparent = no valid observation in the window.</div>
                  <Swatch color="#7fd79b" label="Forest & protected boundary" dashed />
                </div>
              </>
            ) : (
              <>
                <div className="mt-2 text-[10px] font-semibold text-ink">Boundaries and candidates</div>
                <div className="mt-1.5 space-y-1">
                  <Swatch color="#7fd79b" label="Forest & protected boundary" dashed />
                  <Swatch color="#d9e6dc" label="District boundary" />
                  <Swatch color="#e0764f" label="Candidate footprint (ΔNDVI decline)" />
                  <Swatch color="#111111" label="Authority location" />
                  <Swatch color="#2f6b45" label="NGO / research location" />
                </div>
              </>
            )}

            <p className="mt-1.5 border-t border-line/20 pt-1.5 text-[8.5px] leading-snug text-ink-3">
              Colour is observed change intensity from Sentinel-2 10 m. It is not confirmed deforestation, legal status or a cause.
            </p>
          </div>

          {disturbances && filteredCases.length === 0 && (
            <div className="pointer-events-none absolute bottom-[92px] left-1/2 z-10 -translate-x-1/2 border border-ink/30 bg-surface/95 px-2.5 py-1 text-center text-[10px] text-ink-2 shadow-sm backdrop-blur">
              No candidate footprint above the decline threshold for this filter.
            </div>
          )}

          {/* coordinates, bottom-right */}
          <div className="pointer-events-none absolute bottom-9 right-3 z-10 text-right font-mono text-[8px] leading-snug text-surface/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
            <div>WGS84 · EPSG:4326 · geodesic areas</div>
            <div>Imagery © Esri, Maxar · boundaries © OpenStreetMap, geoBoundaries</div>
          </div>
        </div>

        {/* ---------------------------------------------------------- analysis panel */}
        <aside className="flex w-full shrink-0 flex-col overflow-y-auto overflow-x-hidden bg-surface lg:w-[352px] lg:border-l-2 lg:border-l-ink">
          <Section
            title="Analysis results"
            action={<span className="font-mono text-[8px] uppercase tracking-[0.14em] text-ink-3">database</span>}
          >
            <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
              <Metric
                label="Monitored area"
                value={fmtHa(monitoredArea)}
                note={`${scopeZones.length} zones · ${district === "ALL" ? "NCT of Delhi" : district}`}
              />
              <Metric
                label="Valid observations"
                value={scopeObs.scenes.toLocaleString("en-GB")}
                unit="scenes"
                note={`${scopeObs.n} zone reads · ${scopeObs.dates} dates`}
              />
              <Metric
                label="Candidate disturbances"
                value={filteredCases.length}
                note={filteredCases.length ? "real observations only" : "no decline patch above threshold"}
                tone={filteredCases.length ? "watch" : undefined}
              />
              <Metric
                label="Candidate area"
                value={fmtHa(candidateArea)}
                note="sum of footprints, not a union"
              />
              <Metric label="Rasters in view" value={activeRasters.length} note={OVERLAY_LABEL[overlay]} />
              <Metric label="Awaiting review" value={awaiting} note="human decision pending" tone={awaiting ? "alert" : undefined} />
            </div>
            <p className="mt-3 border-t border-line/20 pt-2 text-[9px] leading-snug text-ink-3">
              Counted from stored rows for the selected area and date window. No example or placeholder values.
            </p>
          </Section>

          <Section title="Layers" action={<Layers className="h-3.5 w-3.5 text-ink-3" />}>
            <div className="divide-y divide-line/10">
              <LayerRow
                on={forest}
                label="Forest & protected areas"
                note="OSM boundaries · zone outlines"
                swatch="#7fd79b"
                onClick={() => setForest((v) => !v)}
              />
              <LayerRow
                on={overlay === "CONDITION"}
                label="Vegetation condition"
                note="latest NDVI raster per zone"
                onClick={() => setOverlay(overlay === "CONDITION" ? "NONE" : "CONDITION")}
              />
              <LayerRow
                on={overlay === "CHANGE"}
                label="Observed change"
                note="ΔNDVI against baseline date"
                onClick={() => setOverlay(overlay === "CHANGE" ? "NONE" : "CHANGE")}
              />
              <LayerRow
                on={disturbances}
                label="Candidate footprints"
                note="connected decline mask polygons"
                swatch="#e0764f"
                onClick={() => setDisturbances((v) => !v)}
              />
              <LayerRow
                on={orgs}
                label="Organisations & authorities"
                note="stored coordinates with precision"
                onClick={() => setOrgs((v) => !v)}
              />
              <LayerRow
                on={false}
                label="Fire-related observations"
                disabled
                disabledNote="no active-fire product ingested"
              />
            </div>

            <div className={cn("mt-2.5", overlay === "NONE" && "opacity-40")}>
              <div className="flex items-center justify-between text-[10px]">
                <label htmlFor="raster-opacity" className="text-ink-2">
                  Raster opacity
                </label>
                <span className="font-mono text-[9.5px] text-ink-3">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                id="raster-opacity"
                type="range"
                min={10}
                max={100}
                value={Math.round(opacity * 100)}
                disabled={overlay === "NONE"}
                onChange={(e) => setOpacity(Number(e.target.value) / 100)}
                className="mt-1 h-1 w-full accent-[#0c120e]"
              />
            </div>
            <p className="mt-1.5 text-[8.5px] leading-snug text-ink-3">
              Overlays exist only inside zones with processed observations. Blank ground is unobserved, not zero change.
            </p>
          </Section>

          <Section
            title="Selected area"
            action={
              (selectedCase || selectedZone || selectedOrg) && (
                <button type="button" onClick={clearAll} className="flex items-center gap-0.5 text-[9px] text-ink-3 hover:text-ink">
                  <X className="h-3 w-3" /> clear
                </button>
              )
            }
          >
            {selectedOrg ? (
              <div className="space-y-2">
                <div className="flex items-start gap-2">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-canopy" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold leading-tight text-ink">{selectedOrg.name}</div>
                    <div className="mt-0.5 text-[10px] capitalize text-ink-3">
                      {String(selectedOrg.type).toLowerCase()} · {selectedOrg.district ?? "district not recorded"}
                    </div>
                  </div>
                </div>
                <dl className="space-y-1 border-t border-line/20 pt-2 text-[10px]">
                  <Row k="Coordinate precision" v={selectedOrg.coordinate_precision ?? "unknown"} />
                  <Row
                    k="Uncertainty"
                    v={`±${((selectedOrg.coordinate_uncertainty_m ?? 0) / 1000).toFixed((selectedOrg.coordinate_uncertainty_m ?? 0) >= 1000 ? 0 : 1)} km`}
                  />
                  <Row k="Public email" v={selectedOrg.public_email ?? "not published"} />
                  <Row k="Stored point" v={fmtCoord(selectedOrg.latitude, selectedOrg.longitude)} mono />
                </dl>
                <p className="text-[9px] leading-snug text-ink-3">
                  The point comes from geocoding the published address. The precision states how far the true site can be from it.
                </p>
              </div>
            ) : selectedCase ? (
              <div className="space-y-3">
                <div className="min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-[11.5px] font-semibold text-ink">{selectedCase.case_ref}</span>
                    <Badge
                      tone={(OBSERVATION_CLASSES as any)[selectedCase.observation_class]?.tone ?? "neutral"}
                      title={(OBSERVATION_CLASSES as any)[selectedCase.observation_class]?.definition}
                    >
                      {(OBSERVATION_CLASSES as any)[selectedCase.observation_class]?.short ?? selectedCase.observation_class}
                    </Badge>
                  </div>
                  <div className="mt-1 truncate text-[10.5px] text-ink-2" title={caseZone?.name ?? ""}>
                    {caseZone?.name ?? (selectedCase as any).zone_name ?? "Zone not recorded"}
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[10px]">
                  <Field k="Centroid" v={fmtCoord(selectedCase.centroid_lat, selectedCase.centroid_lon)} mono />
                  <Field k="Affected area" v={fmtHa(selectedCase.affected_area_ha)} />
                  <Field k="First observed" v={fmtDate(selectedCase.detection_date)} />
                  <Field k="Last observed" v={fmtDate((selectedCase as any).last_observation_date)} />
                  <Field k="Satellite source" v="Sentinel-2 L2A" />
                  <Field k="Spatial resolution" v="10 m (20 m SWIR)" />
                  <Field k="ΔNDVI in footprint" v={fmtNum((selectedCase as any).delta_ndvi)} />
                  <Field k="Evidence quality" v={String((selectedCase as any).data_quality ?? "—").toLowerCase()} />
                  <Field k="Review status" v={String(selectedCase.review_status).replaceAll("_", " ").toLowerCase()} />
                  <Field k="Authorisation" v={String((selectedCase as any).authorisation_status ?? "not checked").replaceAll("_", " ").toLowerCase()} />
                </dl>
                <div className="border-t border-line/20 pt-2">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-ink-3">TREE-EVIDENCE indicator</span>
                    <span className="font-mono text-ink">{fmtNum(selectedCase.evidence_score, 2)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px]">
                    <span className="text-ink-3">NDVI baseline → latest</span>
                    <span className="font-mono text-ink">
                      {fmtNum((selectedCase as any).ndvi_before)} → {fmtNum((selectedCase as any).ndvi_after)}
                    </span>
                  </div>
                </div>
                <p className="text-[9px] leading-snug text-ink-3">
                  A decline is a question for a reviewer. It does not establish removal, illegality or a cause. The outline is
                  simplified to ~16 m for display; the stored area uses the full analytical geometry.
                </p>

                {before && after ? (
                  <div className="border-t border-line/20 pt-3">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="font-mono text-[8.5px] uppercase tracking-[0.12em] text-ink-3">Before / after</span>
                      <div className="flex border border-ink/30">
                        {(
                          [
                            ["SWIPE", "Swipe"],
                            ["BASELINE", "Before"],
                            ["LATEST", "After"],
                          ] as const
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setCompare(k)}
                            className={cn(
                              "px-1.5 py-0.5 text-[9px]",
                              compare === k ? "bg-ink text-surface" : "text-ink-2 hover:bg-surface-2"
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="relative aspect-square w-full overflow-hidden border border-ink/30 bg-surface-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={after.png_path}
                        alt={`Latest observation ${String(after.acquired_at).slice(0, 10)}`}
                        loading="lazy"
                        decoding="async"
                        className="absolute inset-0 h-full w-full object-fill"
                      />
                      {compare !== "LATEST" && (
                        <div className="absolute inset-0 overflow-hidden" style={{ width: compare === "BASELINE" ? "100%" : `${swipe}%` }}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={before.png_path}
                            alt={`Baseline observation ${String(before.acquired_at).slice(0, 10)}`}
                            loading="lazy"
                            decoding="async"
                            className="absolute inset-0 h-full w-full object-fill"
                            style={compare === "SWIPE" ? { width: `${(100 / Math.max(swipe, 1)) * 100}%`, maxWidth: "none" } : undefined}
                          />
                        </div>
                      )}
                      {showChangeImage && caseChangeRaster && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={caseChangeRaster.png_path}
                          alt="Vegetation change overlay for the same window"
                          loading="lazy"
                          decoding="async"
                          className="absolute inset-0 h-full w-full object-fill opacity-70"
                        />
                      )}
                      {compare === "SWIPE" && (
                        <div className="pointer-events-none absolute inset-y-0" style={{ left: `${swipe}%` }}>
                          <div className="h-full w-px bg-white/90" />
                        </div>
                      )}
                      <span className="absolute left-1.5 top-1.5 bg-ink/80 px-1.5 py-0.5 font-mono text-[8px] text-surface">
                        {String(before.acquired_at).slice(0, 10)}
                      </span>
                      <span className="absolute right-1.5 top-1.5 bg-ink/80 px-1.5 py-0.5 font-mono text-[8px] text-surface">
                        {String(after.acquired_at).slice(0, 10)}
                      </span>
                    </div>
                    {compare === "SWIPE" && (
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={swipe}
                        onChange={(e) => setSwipe(Number(e.target.value))}
                        className="mt-1.5 w-full accent-[#0c120e]"
                        aria-label="Compare baseline and latest imagery"
                      />
                    )}
                    <label className="mt-1 flex items-center gap-1.5 text-[9px] text-ink-2">
                      <input
                        type="checkbox"
                        checked={showChangeImage}
                        disabled={!caseChangeRaster}
                        onChange={(e) => setShowChangeImage(e.target.checked)}
                        className="h-3 w-3 accent-[#0c120e]"
                      />
                      Change overlay on the same window
                      {!caseChangeRaster && <span className="text-ink-3">(not processed)</span>}
                    </label>
                    <div className="mt-1 space-y-0.5 font-mono text-[8px] leading-snug text-ink-3">
                      <div className="truncate">Base {before.scene_id} · {fmtNum(before.cloud_pct, 1)}% cloud</div>
                      <div className="truncate">Latest {after.scene_id} · {fmtNum(after.cloud_pct, 1)}% cloud</div>
                      <div>Sentinel-2 L2A · 10 m · true colour, 2–98% stretch · same bounds</div>
                    </div>
                  </div>
                ) : (
                  <p className="border-t border-line/20 pt-2 text-[9px] leading-snug text-ink-3">
                    No aligned before/after pair is stored for this candidate. The comparison is not replaced with unrelated dates.
                  </p>
                )}
              </div>
            ) : selectedZoneRow ? (
              <div className="space-y-2">
                <div className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-canopy" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold leading-tight text-ink">{selectedZoneRow.name}</div>
                    <div className="mt-0.5 font-mono text-[9.5px] uppercase tracking-[0.08em] text-ink-3">
                      {selectedZoneRow.code} · {selectedZoneRow.district ?? "district not recorded"}
                    </div>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-line/20 pt-2 text-[10px]">
                  <Field k="Zone area" v={fmtHa(selectedZoneRow.area_ha)} />
                  <Field k="Observations" v={zoneObs(selectedZoneRow.id).length} />
                  <Field k="First observed" v={fmtDate(zoneObs(selectedZoneRow.id)[0]?.acquired_at)} />
                  <Field k="Latest observed" v={fmtDate(zoneObs(selectedZoneRow.id).at(-1)?.acquired_at)} />
                  <Field k="Candidates" v={zoneCandidates(selectedZoneRow.id).length} />
                  <Field
                    k="Mean cloud"
                    v={(() => {
                      const o = zoneObs(selectedZoneRow.id);
                      if (!o.length) return "—";
                      return `${(o.reduce((a, x) => a + (x.cloud_pct ?? 0), 0) / o.length).toFixed(1)}%`;
                    })()}
                  />
                </dl>
                <div className="border-t border-line/20 pt-2 text-[9.5px] leading-snug text-ink-3">
                  Latest NDVI <span className="font-mono text-ink">{fmtNum(zoneObs(selectedZoneRow.id).at(-1)?.mean_value)}</span>, first{" "}
                  <span className="font-mono text-ink">{fmtNum(zoneObs(selectedZoneRow.id)[0]?.mean_value)}</span>. Raster overlays compare
                  the earliest and latest ingested scenes for this zone.
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-[12px] font-semibold text-ink">{district === "ALL" ? "NCT of Delhi" : district}</div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[10px]">
                  <Field k="Monitored zones" v={scopeZones.length} />
                  <Field k="Observations" v={scopeObs.n} />
                  <Field k="Candidates" v={filteredCases.length} />
                  <Field k="Period" v={`${fmtDate(summary?.obs?.first_at)} – ${fmtDate(summary?.obs?.last_at)}`} />
                </dl>
                <p className="border-t border-line/20 pt-2 text-[9.5px] leading-snug text-ink-3">
                  Select a district, a forest zone outline or a candidate footprint. Clicking an organisation shows its stored coordinate
                  precision.
                </p>
              </div>
            )}
          </Section>

          <Section title="Evidence status">
            <ul className="space-y-1.5">
              {statusRows.map((r) => (
                <li key={r.label} className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className={cn("h-1.5 w-1.5 shrink-0", r.tone)} />
                    <span className="truncate text-ink-2">{r.label}</span>
                  </span>
                  <span className="font-mono text-[10px] text-ink">{r.n}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 border-t border-line/20 pt-2 text-[9px] leading-snug text-ink-3">
              Counts are per candidate, not per hectare. Rows stay at zero until a stored review, corroboration or official record supports
              them.
            </p>
          </Section>

          <Section title="Method & provenance" className="border-b-0">
            <div className="space-y-1.5 text-[10px]">
              <Row k="Imagery" v="Copernicus Sentinel-2 L2A" />
              <Row k="Catalogue" v="Microsoft Planetary Computer" />
              <Row k="Basemap" v="Esri World Imagery" />
              <Row k="Boundaries" v="OSM · geoBoundaries" />
              <Row k="Change raster" v={`${summary?.rasters?.n ?? 0} models · 10 m`} />
            </div>
            <p className="mt-2 border-t border-line/20 pt-2 text-[9px] leading-snug text-ink-3">
              Method: NDVI difference between the earliest and latest ingested Sentinel-2 L2A scene per zone. Pixels with invalid data,
              no material decline (`&lt; 0.12 NDVI`) or greening stay transparent. Areas are measured geodesically on WGS84. No cloud mask
              beyond invalid pixels, no persistence test, no NDMI/NBR component yet. A coloured pixel is a question for a reviewer, not a
              determination.
            </p>
          </Section>
        </aside>
      </div>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="shrink-0 text-ink-3">{k}</dt>
      <dd className={cn("min-w-0 truncate text-right font-medium text-ink", mono && "font-mono text-[9.5px]")}>{v}</dd>
    </div>
  );
}

function Field({ k, v, mono }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[9px] text-ink-3">{k}</dt>
      <dd className={cn("truncate font-medium text-ink", mono && "font-mono text-[9.5px]")} title={typeof v === "string" ? v : undefined}>
        {v}
      </dd>
    </div>
  );
}

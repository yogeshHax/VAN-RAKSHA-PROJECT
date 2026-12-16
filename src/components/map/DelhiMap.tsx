"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl, { Map as MlMap, MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

export type BasemapKey = "imagery" | "vector" | "terrain";

export interface CaseFeatureProps {
  id: string;
  case_ref: string;
  district: string | null;
  environment: string;
  centroid_lon: number;
  centroid_lat: number;
  detection_date: string;
  observation_class: string;
  case_status: string;
  review_status: string;
  evidence_score: number | null;
  affected_area_ha: number | null;
  data_provenance: string;
  geometry?: string | any | null;
}

export interface ZoneFeatureProps {
  id: string;
  code: string;
  name: string;
  district: string | null;
  environment: string;
  zone_type: string;
  area_ha: number | null;
  centroid_lon?: number | null;
  centroid_lat?: number | null;
  geometry?: any;
}

export interface OrgFeatureProps {
  id: string;
  name: string;
  type: string;
  latitude: number;
  longitude: number;
  public_email?: string | null;
  district?: string | null;
  coordinate_precision?: string | null;
  coordinate_uncertainty_m?: number | null;
}

export interface RasterOverlay {
  id: string;
  kind: "CHANGE" | "CONDITION";
  png_path: string;
  bounds: [number, number, number, number];
  first_date: string;
  last_date: string;
}

export interface MapLayers {
  districts: boolean;
  nct: boolean;
  greens: boolean;
  zones: boolean;
  cases: boolean;
  restoration: boolean;
  organisations: boolean;
  labels: boolean;
}

export const DEFAULT_LAYERS: MapLayers = {
  districts: true,
  nct: true,
  greens: true,
  zones: false,
  cases: true,
  restoration: false,
  organisations: false,
  labels: false,
};

export const CLASS_COLORS: Record<string, string> = {
  NO_SIGNIFICANT_CHANGE: "#8a958d",
  LIKELY_SEASONAL: "#6a98c4",
  POSSIBLE_STRESS: "#d6a23e",
  POSSIBLE_NATURAL_DISTURBANCE: "#c98a3c",
  SUSPECTED_CANOPY_REMOVAL: "#c6543d",
  REMOVAL_AUTHORISED: "#5eb276",
  REMOVAL_NO_MATCH_FOUND: "#e0764f",
  AUTHORISATION_UNKNOWN: "#b08a5a",
  REQUIRES_VERIFICATION: "#d6a23e",
  REVIEWED_OUTCOME_RECORDED: "#5eb276",
};

const DELHI_CENTER: [number, number] = [77.209, 28.6139];
const DELHI_BOUNDS: [[number, number], [number, number]] = [
  [76.72, 28.2],
  [77.62, 29.02],
];

function classColorExpression(): any {
  const pairs: any[] = [];
  for (const [k, v] of Object.entries(CLASS_COLORS)) pairs.push(k, v);
  return ["match", ["get", "observation_class"], ...pairs, "#8a958d"];
}

export function DelhiMap({
  cases = [],
  zones = [],
  restoration = [],
  organisations = [],
  layers = DEFAULT_LAYERS,
  basemap = "imagery",
  is3D = false,
  measure = null,
  dateFrom,
  dateTo,
  selectedCaseId = null,
  rasters = [],
  rasterOpacity = 0.55,
  onCaseSelect,
  onZoneSelect,
  onOrgSelect,
  onCursor,
  onDistrict,
  className,
  compact = false,
  interactive = true,
  initialCenter = DELHI_CENTER,
  initialZoom = compact ? 9.6 : 10.4,
  focus,
}: {
  cases?: CaseFeatureProps[];
  zones?: ZoneFeatureProps[];
  restoration?: any[];
  organisations?: OrgFeatureProps[];
  layers?: MapLayers;
  basemap?: BasemapKey;
  is3D?: boolean;
  measure?: "distance" | null;
  dateFrom?: string;
  dateTo?: string;
  selectedCaseId?: string | null;
  rasters?: RasterOverlay[];
  rasterOpacity?: number;
  onCaseSelect?: (c: CaseFeatureProps | null) => void;
  onZoneSelect?: (z: ZoneFeatureProps | null) => void;
  onOrgSelect?: (o: OrgFeatureProps | null) => void;
  onCursor?: (info: { lon: number; lat: number; zoom: number } | null) => void;
  onDistrict?: (name: string | null) => void;
  className?: string;
  compact?: boolean;
  interactive?: boolean;
  initialCenter?: [number, number];
  initialZoom?: number;
  focus?: { center?: [number, number]; bounds?: [[number, number], [number, number]]; zoom?: number; nonce: number } | null;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const loaded = useRef(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const measureRef = useRef<{ points: [number, number][]; markers: maplibregl.Marker[] }>({ points: [], markers: [] });
  const [measureLabel, setMeasureLabel] = useState<string | null>(null);
  const onCaseSelectRef = useRef(onCaseSelect);
  onCaseSelectRef.current = onCaseSelect;
  const onZoneSelectRef = useRef(onZoneSelect);
  onZoneSelectRef.current = onZoneSelect;
  const onOrgSelectRef = useRef(onOrgSelect);
  onOrgSelectRef.current = onOrgSelect;
  const rasterIds = useRef<string[]>([]);
  const rasterArgs = useRef({ rasters, opacity: rasterOpacity });
  rasterArgs.current = { rasters, opacity: rasterOpacity };
  const onCursorRef = useRef(onCursor);
  onCursorRef.current = onCursor;
  const onDistrictRef = useRef(onDistrict);
  onDistrictRef.current = onDistrict;
  const measureModeRef = useRef(measure);
  measureModeRef.current = measure;

  /* ---------------------------------------------------------------- init */
  useEffect(() => {
    if (!container.current || map.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: "/map-style.json",
      center: initialCenter,
      zoom: initialZoom,
      pitch: is3D ? 60 : 0,
      bearing: is3D ? -18 : 0,
      maxBounds: DELHI_BOUNDS,
      minZoom: 8,
      maxZoom: 18.5,
      attributionControl: false,
      dragRotate: true,
      pitchWithRotate: true,
      interactive,
    });
    map.current = m;
    // Exposed for diagnostics and for the map test harness. It carries no write capability.
    (window as any).__vanrakshaMap = m;
    m.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    if (interactive) {
      m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
      m.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");
    }
    m.on("error", (e: any) => {
      const msg = e?.error?.message ?? String(e);
      console.warn("[maplibre]", msg);
      if (/Failed to fetch|NetworkError|403|401|429|style/i.test(msg)) setMapError(msg);
    });

    m.on("load", async () => {
      try {
        const [nct, districts, greens] = await Promise.all([
          fetch("/geo/delhi-nct.geojson").then((r) => r.json()),
          fetch("/geo/delhi-districts.geojson").then((r) => r.json()),
          fetch("/geo/delhi-greenspaces.geojson").then((r) => r.json()),
        ]);

        // real administrative geography
        m.addSource("nct", { type: "geojson", data: nct });
        m.addLayer({
          id: "nct-line",
          type: "line",
          source: "nct",
          paint: { "line-color": "#7fb894", "line-width": 1.6, "line-opacity": 0.75, "line-dasharray": [3, 2] },
        });

        m.addSource("districts", { type: "geojson", data: districts });
        m.addLayer({
          id: "districts-fill",
          type: "fill",
          source: "districts",
          paint: { "fill-color": "#5eb276", "fill-opacity": 0.02 },
        });
        m.addLayer({
          id: "districts-line",
          type: "line",
          source: "districts",
          paint: { "line-color": "#d9e6dc", "line-width": 0.9, "line-opacity": 0.7 },
        });
        // Restrained reference labels from the real district geometry.
        m.addLayer({
          id: "district-labels",
          type: "symbol",
          source: "districts",
          minzoom: 9.2,
          layout: {
            "text-field": ["coalesce", ["get", "name"], ""],
            "text-font": ["Noto Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 9.2, 9, 12, 11],
            "text-letter-spacing": 0.08,
            "text-max-width": 9,
            "text-transform": "uppercase",
          },
          paint: {
            "text-color": "#eef4ef",
            "text-halo-color": "rgba(8,14,10,0.72)",
            "text-halo-width": 1.2,
            "text-opacity": 0.82,
          },
        });

        m.addSource("greens", { type: "geojson", data: greens });
        m.addLayer({
          id: "greens-fill",
          type: "fill",
          source: "greens",
          paint: {
            "fill-color": [
              "match",
              ["get", "kind"],
              "protected_area", "#2f6b45",
              "forest", "#2b6b42",
              "park", "#3f7d52",
              "garden", "#4a855c",
              "grass", "#4c7d5a",
              "#3a6b4c",
            ],
            "fill-opacity": 0.18,
          },
        });
        m.addLayer({
          id: "greens-line",
          type: "line",
          source: "greens",
          paint: { "line-color": "#8fd0a4", "line-width": 1.0, "line-opacity": 0.9 },
        });

        // monitoring zones (real boundary geometry, PATCH-level analysis units)
        m.addSource("zones", {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: zones.map((z) => ({
              type: "Feature",
              geometry: (z as any).geometry,
              properties: { ...z, geometry: undefined },
            })),
          },
        });
        m.addLayer({
          id: "zones-fill",
          type: "fill",
          source: "zones",
          layout: { visibility: layers.zones ? "visible" : "none" },
          paint: { "fill-color": "#4fa06a", "fill-opacity": 0.01 },
        });
        m.addLayer({
          id: "zones-line",
          type: "line",
          source: "zones",
          layout: { visibility: layers.zones ? "visible" : "none" },
          paint: {
            "line-color": ["match", ["get", "environment"], "FOREST", "#7fd79b", "#8fb8dd"],
            "line-width": 1.2,
            "line-dasharray": [3, 2],
            "line-opacity": 0.85,
          },
        });
        m.addLayer({
          id: "zone-labels",
          type: "symbol",
          source: "zones",
          minzoom: 11.6,
          filter: ["==", ["get", "environment"], "FOREST"],
          layout: {
            "text-field": ["coalesce", ["get", "name"], ""],
            "text-font": ["Noto Sans Regular"],
            "text-size": 9.5,
            "text-letter-spacing": 0.04,
            "text-max-width": 10,
          },
          paint: {
            "text-color": "#d7f0de",
            "text-halo-color": "rgba(8,14,10,0.8)",
            "text-halo-width": 1.2,
            "text-opacity": 0.75,
          },
        });

        // cases, clustered (source data is filtered in the client when a date window is applied)
        m.addSource("cases", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
          cluster: true,
          clusterRadius: 42,
          clusterMaxZoom: 12,
        });
        m.addLayer({
          id: "case-clusters",
          type: "circle",
          source: "cases",
          filter: ["has", "point_count"],
          paint: {
            "circle-color": "#1d2a23",
            "circle-stroke-color": "#7fb894",
            "circle-stroke-width": 1.1,
            "circle-radius": ["interpolate", ["linear"], ["get", "point_count"], 1, 11, 10, 18, 50, 26],
            "circle-opacity": 0.92,
          },
        });
        m.addLayer({
          id: "case-points",
          type: "circle",
          source: "cases",
          filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": classColorExpression(),
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3.4, 14, 6.5],
            "circle-stroke-color": "#0b0f0d",
            "circle-stroke-width": 1,
            "circle-opacity": 0.95,
          },
        });
        m.addLayer({
          id: "case-selected",
          type: "circle",
          source: "cases",
          filter: ["==", ["get", "id"], "___none___"],
          paint: {
            "circle-color": "rgba(0,0,0,0)",
            "circle-radius": 12,
            "circle-stroke-color": "#e7eee9",
            "circle-stroke-width": 1.6,
          },
        });

        // real disturbance footprints (GeoJSON polygons stored by the detection pipeline)
        m.addSource("case-polygons", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({
          id: "case-polygons-fill",
          type: "fill",
          source: "case-polygons",
          layout: { visibility: layers.cases ? "visible" : "none" },
          paint: { "fill-color": "#c6543d", "fill-opacity": 0.18 },
        });
        // Pale halo so the outline stays readable over dark and light imagery.
        m.addLayer({
          id: "case-polygons-halo",
          type: "line",
          source: "case-polygons",
          layout: { visibility: layers.cases ? "visible" : "none" },
          paint: { "line-color": "#f7fbf8", "line-width": 3.2, "line-opacity": 0.45 },
        });
        m.addLayer({
          id: "case-polygons-line",
          type: "line",
          source: "case-polygons",
          layout: { visibility: layers.cases ? "visible" : "none" },
          paint: { "line-color": "#e0764f", "line-width": 1.8, "line-opacity": 1 },
        });
        m.addLayer({
          id: "case-polygon-selected",
          type: "line",
          source: "case-polygons",
          filter: ["==", ["get", "id"], "___none___"],
          layout: { visibility: layers.cases ? "visible" : "none" },
          paint: { "line-color": "#0c120e", "line-width": 3.2, "line-opacity": 1 },
        });

        // restoration sites
        m.addSource("restoration", {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: restoration.map((r) => ({
              type: "Feature",
              geometry: typeof r.geometry === "string" ? JSON.parse(r.geometry) : r.geometry,
              properties: { ...r, geometry: undefined },
            })),
          },
        });
        m.addLayer({
          id: "restoration-points",
          type: "circle",
          source: "restoration",
          layout: { visibility: layers.restoration ? "visible" : "none" },
          paint: {
            "circle-color": "#4fa06a",
            "circle-radius": 5,
            "circle-stroke-color": "#dfeee4",
            "circle-stroke-width": 1,
          },
        });

        // Delhi environmental organisations and statutory authorities, plotted from stored
        // geocoded coordinates only. Type is shown by colour; no inferred jurisdiction is drawn.
        m.addSource("organisations", {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: organisations.map((o) => ({
              type: "Feature",
              geometry: { type: "Point", coordinates: [o.longitude, o.latitude] },
              properties: { ...o },
            })),
          },
        });
        m.addLayer({
          id: "org-points",
          type: "circle",
          source: "organisations",
          layout: { visibility: layers.organisations ? "visible" : "none" },
          paint: {
            "circle-color": [
              "match",
              ["get", "type"],
              "GOVERNMENT",
              "#111111",
              "MUNICIPAL",
              "#111111",
              "RESEARCH",
              "#6a98c4",
              "#2f6b45",
            ],
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 4, 14, 7],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1.4,
          },
        });

        loaded.current = true;
        applyCaseData();
        applyVisibility();
        applyRasters();
        applyBasemap();
        if (is3D) {
          m.setTerrain({ source: "dem", exaggeration: 1.35 });
          if (m.getLayer("buildings-3d")) m.setLayoutProperty("buildings-3d", "visibility", "visible");
        }

        m.on("click", "case-polygons-fill", (e: MapMouseEvent & any) => {
          const p = e.features?.[0]?.properties as CaseFeatureProps | undefined;
          if (p) onCaseSelectRef.current?.(p);
        });
        m.on("mouseenter", "case-polygons-fill", () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", "case-polygons-fill", () => (m.getCanvas().style.cursor = ""));
        m.on("click", "zones-fill", (e: MapMouseEvent & any) => {
          const p = e.features?.[0]?.properties as ZoneFeatureProps | undefined;
          if (p) onZoneSelectRef.current?.(p);
        });
        m.on("mouseenter", "zones-fill", () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", "zones-fill", () => (m.getCanvas().style.cursor = ""));
        m.on("click", "case-points", (e: MapMouseEvent & any) => {
          const p = e.features?.[0]?.properties as CaseFeatureProps | undefined;
          if (p) onCaseSelectRef.current?.(p);
        });
        m.on("click", "case-clusters", async (e: MapMouseEvent & any) => {
          const f = e.features?.[0];
          if (!f) return;
          const src: any = m.getSource("cases");
          const zoom = await src.getClusterExpansionZoom(f.properties.cluster_id);
          m.easeTo({ center: (f.geometry as any).coordinates, zoom, duration: 550 });
        });
        m.on("click", "org-points", (e: MapMouseEvent & any) => {
          const p = e.features?.[0]?.properties ?? {};
          const precision = p.coordinate_precision
            ? `${String(p.coordinate_precision).toLowerCase()} coordinate · ±${
                (Number(p.coordinate_uncertainty_m ?? 0) / 1000).toFixed(p.coordinate_uncertainty_m >= 1000 ? 0 : 1)
              } km`
            : "precision unknown";
          new maplibregl.Popup({ closeButton: true, maxWidth: "280px" })
            .setLngLat(e.lngLat)
            .setHTML(
              `<div style="font-weight:600;font-size:11.5px">${escapeHtml(p.name ?? "Organisation")}</div>
               <div style="font-size:10.5px;color:rgb(94 110 99);margin-top:2px">${escapeHtml(
                 String(p.type ?? "").toLowerCase()
               )}${p.district ? " · " + escapeHtml(p.district) : ""}</div>
               ${p.public_email ? `<div style="font-size:10.5px;margin-top:4px">${escapeHtml(p.public_email)}</div>` : ""}
               <div style="font-size:10px;margin-top:4px">${escapeHtml(precision)}. From public address geocoding.</div>`
            )
            .addTo(m);
          onOrgSelectRef.current?.(p as OrgFeatureProps);
        });
        m.on("mouseenter", "case-points", () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", "case-points", () => (m.getCanvas().style.cursor = ""));
        m.on("click", "greens-fill", (e: MapMouseEvent & any) => {
          const p = e.features?.[0]?.properties ?? {};
          new maplibregl.Popup({ closeButton: true, maxWidth: "260px" })
            .setLngLat(e.lngLat)
            .setHTML(
              `<div style="font-weight:600;font-size:11.5px">${escapeHtml(p.name ?? "Unnamed greenspace")}</div>
               <div style="font-size:10.5px;color:rgb(158 173 165);margin-top:2px">${
                 p.kind ? String(p.kind).replaceAll("_", " ") : "greenspace"
               } · OSM</div>
               <div style="font-size:10.5px;margin-top:4px">Geometry from OpenStreetMap. Not a legal protection status.</div>`
            )
            .addTo(m);
        });
        m.on("click", "districts-fill", (e: MapMouseEvent & any) => {
          const p = e.features?.[0]?.properties ?? {};
          onDistrictRef.current?.(p.name ?? null);
        });

        // Only listen to pointer movement when a caller shows the coordinates.
        if (onCursorRef.current) {
          m.on("mousemove", (e) => {
            onCursorRef.current?.({ lon: e.lngLat.lng, lat: e.lngLat.lat, zoom: m.getZoom() });
          });
          m.on("mouseout", () => onCursorRef.current?.(null));
        }

        m.on("click", (e) => {
          if (measureModeRef.current === "distance") {
            const pt: [number, number] = [e.lngLat.lng, e.lngLat.lat];
            const state = measureRef.current;
            if (state.points.length >= 2) {
              state.markers.forEach((mk) => mk.remove());
              measureRef.current = { points: [], markers: [] };
            }
            state.points.push(pt);
            const mk = new maplibregl.Marker({ color: "#e7eee9" }).setLngLat(pt).addTo(m);
            state.markers.push(mk);
            const coords = measureRef.current.points;
            (m.getSource("measure") as any)?.setData({
              type: "Feature",
              geometry: { type: "LineString", coordinates: coords },
              properties: {},
            });
            if (coords.length === 2) setMeasureLabel(formatDistance(haversine(coords[0], coords[1])));
            else setMeasureLabel("Select second point");
          }
        });
      } catch (err) {
        setMapError(`Base geography could not be loaded: ${(err as Error).message}`);
      }
    });

    return () => {
      m.remove();
      map.current = null;
      loaded.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // measurement source must exist before clicks draw into it
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const attach = () => {
      if (!m.getSource("measure")) {
        m.addSource("measure", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        m.addLayer({
          id: "measure-line",
          type: "line",
          source: "measure",
          paint: { "line-color": "#e7eee9", "line-width": 1.4, "line-dasharray": [2, 1] },
        });
      }
    };
    if (m.isStyleLoaded()) attach();
    else m.once("load", attach);
  }, []);

  /* ---------------------------------------------------------------- data updates */
  const filteredCases = () => {
    if (!dateFrom && !dateTo) return cases;
    const from = dateFrom ? new Date(dateFrom).getTime() : -Infinity;
    const to = dateTo ? new Date(dateTo).getTime() + 86400000 : Infinity;
    return cases.filter((c) => {
      const t = new Date(c.detection_date).getTime();
      return t >= from && t <= to;
    });
  };

  function applyCaseData() {
    const m = map.current;
    if (!m || !loaded.current) return;
    const src: any = m.getSource("cases");
    if (!src) return;
    src.setData({
      type: "FeatureCollection",
      features: filteredCases().map((c) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [c.centroid_lon, c.centroid_lat] },
        properties: { ...c, geometry: undefined },
      })),
    });
    const polySrc: any = m.getSource("case-polygons");
    if (polySrc) {
      const features = filteredCases()
        .filter((c) => c.geometry)
        .map((c) => {
          try {
            const parsed = typeof c.geometry === "string" ? JSON.parse(c.geometry) : c.geometry;
            const geometry = parsed?.type === "Feature" ? parsed.geometry : parsed;
            if (!geometry || geometry.type === "Point") return null;
            return { type: "Feature", geometry, properties: { ...c, geometry: undefined } };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      polySrc.setData({ type: "FeatureCollection", features });
    }
  }

  function applyVisibility() {
    const m = map.current;
    if (!m || !loaded.current) return;
    const set = (id: string, on: boolean, fallback = "none") =>
      m.getLayer(id) && m.setLayoutProperty(id, "visibility", on ? "visible" : fallback);
    set("districts-fill", layers.districts);
    set("districts-line", layers.districts);
    set("nct-line", layers.nct);
    set("greens-fill", layers.greens);
    set("greens-line", layers.greens);
    set("zones-fill", layers.zones);
    set("zones-line", layers.zones);
    set("case-clusters", layers.cases);
    set("case-points", layers.cases);
    set("case-selected", layers.cases);
    set("case-polygons-fill", layers.cases);
    set("case-polygons-halo", layers.cases);
    set("case-polygons-line", layers.cases);
    set("case-polygon-selected", layers.cases);
    set("restoration-points", layers.restoration);
    set("org-points", layers.organisations);
  }

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    const src: any = m.getSource("organisations");
    if (!src) return;
    src.setData({
      type: "FeatureCollection",
      features: organisations.map((o) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [o.longitude, o.latitude] },
        properties: { ...o },
      })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organisations]);

  useEffect(() => {
    applyCaseData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cases, dateFrom, dateTo]);

  useEffect(() => {
    applyVisibility();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers]);

  function applyBasemap() {
    const m = map.current;
    if (!m || !loaded.current) return;
    const vector = basemap !== "imagery";
    if (m.getLayer("esri-imagery"))
      m.setLayoutProperty("esri-imagery", "visibility", basemap === "imagery" ? "visible" : "none");
    ["vec-water", "vec-park", "vec-landuse", "vec-roads", "buildings-fill"].forEach((id) => {
      if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", vector ? "visible" : "none");
    });
    if (m.getLayer("hillshade"))
      m.setLayoutProperty("hillshade", "visibility", basemap === "terrain" ? "visible" : "none");
  }

  useEffect(() => {
    applyBasemap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap]);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    if (is3D) {
      m.setTerrain({ source: "dem", exaggeration: 1.35 });
      if (m.getLayer("buildings-3d")) m.setLayoutProperty("buildings-3d", "visibility", "visible");
      m.easeTo({ pitch: 60, bearing: -18, duration: 900 });
      // Some environments drop the animated camera change while the terrain source is attaching;
      // re-assert the oblique view once it has settled.
      const t = setTimeout(() => {
        if (m.getPitch() < 10) m.jumpTo({ pitch: 60, bearing: -18 });
      }, 1100);
      return () => clearTimeout(t);
    } else {
      m.setTerrain(null);
      if (m.getLayer("buildings-3d")) m.setLayoutProperty("buildings-3d", "visibility", "none");
      m.easeTo({ pitch: 0, bearing: 0, duration: 700 });
    }
  }, [is3D]);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    m.setFilter("case-selected", ["==", ["get", "id"], selectedCaseId ?? "___none___"]);
    if (m.getLayer("case-polygon-selected"))
      m.setFilter("case-polygon-selected", ["==", ["get", "id"], selectedCaseId ?? "___none___"]);
  }, [selectedCaseId]);

  /**
   * Georeferenced raster overlays. Each PNG was produced by the Python change pipeline from the
   * same Sentinel-2 window that produced the detection. The image source is placed on the WGS84
   * bounds stored with the raster, so it cannot drift against the polygons or boundaries.
   */
  function applyRasters() {
    const m = map.current;
    if (!m || !loaded.current) return;
    const { rasters: list, opacity } = rasterArgs.current;
    const wanted = new Set(list.map((r) => `raster-${r.id}`));
    for (const id of [...rasterIds.current]) {
      if (wanted.has(id)) continue;
      try {
        if (m.getLayer(id)) m.removeLayer(id);
        if (m.getSource(id)) m.removeSource(id);
      } catch {
        /* style may be mid-update */
      }
      rasterIds.current = rasterIds.current.filter((x) => x !== id);
    }
    for (const r of list) {
      const id = `raster-${r.id}`;
      const coords: [[number, number], [number, number], [number, number], [number, number]] = [
        [r.bounds[0], r.bounds[1]],
        [r.bounds[2], r.bounds[1]],
        [r.bounds[2], r.bounds[3]],
        [r.bounds[0], r.bounds[3]],
      ];
      if (!m.getSource(id)) {
        try {
          m.addSource(id, { type: "image", url: r.png_path, coordinates: coords });
          m.addLayer(
            {
              id,
              type: "raster",
              source: id,
              // The PNG carries the analytical window pixel-for-pixel; nearest sampling keeps the
              // displayed footprint identical to the source raster and avoids softening edges.
              ["raster-resampling" as string]: "nearest",
              paint: { "raster-opacity": opacity, "raster-fade-duration": 0, "raster-contrast": 0.05 },
            },
            m.getLayer("case-polygons-fill") ? "case-polygons-fill" : undefined
          );
          rasterIds.current.push(id);
        } catch (err) {
          console.warn("[raster]", r.png_path, (err as Error).message);
        }
      } else if (m.getLayer(id)) {
        m.setPaintProperty(id, "raster-opacity", opacity);
      }
    }
  }

  useEffect(() => {
    applyRasters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rasters, rasterOpacity]);

  useEffect(() => {
    const m = map.current;
    if (!m || !focus) return;
    if (focus.bounds) {
      m.fitBounds(focus.bounds, { padding: { top: 70, bottom: 70, left: 70, right: 70 }, duration: 900, maxZoom: 15.4 });
      return;
    }
    if (!focus.center) return;
    m.flyTo({ center: focus.center, zoom: focus.zoom ?? 13.2, duration: 900 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.getCanvas().style.cursor = measure === "distance" ? "crosshair" : "";
    if (measure !== "distance") {
      measureRef.current.markers.forEach((mk) => mk.remove());
      measureRef.current = { points: [], markers: [] };
      (m.getSource("measure") as any)?.setData({ type: "FeatureCollection", features: [] });
      setMeasureLabel(null);
    } else if (!measureLabel) setMeasureLabel("Select first point");
  }, [measure, measureLabel]);

  return (
    <div className={className ?? "relative h-full w-full"}>
      {/* MapLibre sets position:relative on its container, so this must be sized, not absolutely positioned. */}
      <div ref={container} className="h-full w-full" />
      {measure && (
        <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 border border-line bg-surface/95 px-2.5 py-1 text-[11px] text-ink shadow-lg">
          Measure · {measureLabel ?? "Select first point"}
          <button
            type="button"
            className="pointer-events-auto ml-2 text-ink-3 hover:text-ink"
            onClick={() => {
              const m = map.current;
              measureRef.current.markers.forEach((mk) => mk.remove());
              measureRef.current = { points: [], markers: [] };
              (m?.getSource("measure") as any)?.setData({ type: "FeatureCollection", features: [] });
              setMeasureLabel("Select first point");
            }}
          >
            clear
          </button>
        </div>
      )}
      {mapError && (
        <div className="absolute inset-x-0 top-0 z-10 border-b border-alert/40 bg-alert/15 px-3 py-1.5 text-[11px] text-alert">
          {mapError}
        </div>
      )}
    </div>
  );
}

function escapeHtml(s: string) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function haversine(a: [number, number], b: [number, number]) {
  const R = 6371008.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function formatDistance(metres: number) {
  return metres >= 1000 ? `${(metres / 1000).toFixed(2)} km` : `${metres.toFixed(0)} m`;
}

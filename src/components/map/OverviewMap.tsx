"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Box, Satellite, Map as MapIcon, Mountain } from "lucide-react";
import type { BasemapKey, CaseFeatureProps, MapLayers } from "./DelhiMap";
import { Badge, StatusChip } from "@/components/ui";
import { cn, fmtCoord, fmtDate } from "@/lib/format";
import { classMeta } from "@/lib/taxonomy";

// The map engine (MapLibre) is large. It loads after the page paints so the first screen stays light.
const DelhiMap = dynamic(() => import("./DelhiMap").then((m) => m.DelhiMap), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 grid place-items-center bg-surface-2/60 text-[11px] text-ink-3">Loading map…</div>
  ),
});

const OVERVIEW_LAYERS: MapLayers = {
  districts: true,
  nct: true,
  greens: true,
  zones: true,
  cases: true,
  restoration: true,
  organisations: false,
  labels: false,
};

export function OverviewMap({ cases }: { cases: CaseFeatureProps[] }) {
  const [basemap, setBasemap] = useState<BasemapKey>("imagery");
  const [is3D, setIs3D] = useState(false);
  const [selected, setSelected] = useState<CaseFeatureProps | null>(null);

  return (
    <div className="relative h-full min-h-[380px] w-full">
      <DelhiMap
        className="absolute inset-0"
        cases={cases}
        layers={OVERVIEW_LAYERS}
        basemap={basemap}
        is3D={is3D}
        compact
        selectedCaseId={selected?.id ?? null}
        onCaseSelect={setSelected}
      />
      <div className="absolute left-2 top-2 z-10 flex items-center gap-1">
        {(
          [
            ["imagery", Satellite],
            ["vector", MapIcon],
            ["terrain", Mountain],
          ] as const
        ).map(([k, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => setBasemap(k)}
            title={`${k} basemap`}
            className={cn(
              "border border-ink bg-surface p-1 backdrop-blur hover:text-ink",
              basemap === k ? "text-canopy" : "text-ink-2"
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        ))}
        <button
          type="button"
          onClick={() => setIs3D((v) => !v)}
          className={cn(
            "flex items-center gap-1 border border-ink bg-surface px-1.5 py-1 text-[10px] backdrop-blur",
            is3D ? "text-canopy" : "text-ink-2 hover:text-ink"
          )}
        >
          <Box className="h-3 w-3" /> {is3D ? "3D" : "2D"}
        </button>
        <Link href="/monitoring" className="border border-ink bg-surface px-1.5 py-1 text-[10px] text-ink-2 backdrop-blur hover:text-ink">
          full workspace
        </Link>
      </div>

      {selected && (
        <div className="absolute bottom-2 left-2 z-10 w-[270px] border border-ink bg-surface p-2.5 shadow-xl backdrop-blur">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="mono text-[12px] text-ink">{selected.case_ref}</div>
              <div className="text-[10px] text-ink-3">{fmtDate(selected.detection_date)} · {selected.district ?? "district unknown"}</div>
            </div>
            <button type="button" onClick={() => setSelected(null)} className="text-ink-3 hover:text-ink">
              ×
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            <StatusChip kind="class" code={selected.observation_class} />
            {selected.data_provenance === "DEMONSTRATION" && <Badge tone="watch">demo</Badge>}
          </div>
          <div className="mt-1.5 text-[10.5px] text-ink-2">{classMeta(selected.observation_class).definition}</div>
          <div className="mt-1 mono text-[10px] text-ink-3">{fmtCoord(selected.centroid_lon, selected.centroid_lat)}</div>
          <Link href={`/incidents/${selected.id}`} className="mt-2 block text-[11px] text-canopy hover:underline">
            Open investigation →
          </Link>
        </div>
      )}
    </div>
  );
}

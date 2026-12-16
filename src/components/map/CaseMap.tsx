"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Box } from "lucide-react";
import type { BasemapKey, CaseFeatureProps, MapLayers } from "./DelhiMap";
import { cn } from "@/lib/format";

// Load the map engine only when this map is on screen.
const DelhiMap = dynamic(() => import("./DelhiMap").then((m) => m.DelhiMap), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 grid place-items-center bg-surface-2/60 text-[11px] text-ink-3">Loading map…</div>
  ),
});

const CASE_LAYERS: MapLayers = {
  districts: false,
  nct: true,
  greens: true,
  zones: false,
  cases: true,
  restoration: false,
  organisations: true,
  labels: false,
};

export function CaseMap({
  caseProps,
  organisations = [],
}: {
  caseProps: CaseFeatureProps;
  organisations?: { id: string; name: string; type: string; latitude: number; longitude: number }[];
}) {
  const [is3D, setIs3D] = useState(false);
  const [basemap, setBasemap] = useState<BasemapKey>("imagery");

  return (
    <div className="relative h-[260px] w-full border border-ink">
      <DelhiMap
        className="absolute inset-0"
        cases={[caseProps]}
        organisations={organisations}
        layers={CASE_LAYERS}
        basemap={basemap}
        is3D={is3D}
        compact
        initialCenter={[caseProps.centroid_lon, caseProps.centroid_lat]}
        initialZoom={14.2}
        selectedCaseId={caseProps.id}
      />
      <div className="absolute left-1.5 top-1.5 z-10 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setBasemap((b) => (b === "imagery" ? "vector" : b === "vector" ? "terrain" : "imagery"))}
          className="border border-ink bg-surface px-1.5 py-0.5 text-[10px] text-ink-2 backdrop-blur hover:text-ink"
        >
          {basemap}
        </button>
        <button
          type="button"
          onClick={() => setIs3D((v) => !v)}
          className={cn(
            "flex items-center gap-1 border border-ink bg-surface px-1.5 py-0.5 text-[10px] backdrop-blur",
            is3D ? "text-canopy" : "text-ink-2 hover:text-ink"
          )}
        >
          <Box className="h-3 w-3" /> {is3D ? "3D" : "2D"}
        </button>
      </div>
    </div>
  );
}

"use client";

import dynamic from "next/dynamic";
import type { MapLayers, OrgFeatureProps } from "@/components/map/DelhiMap";

// Load the map engine only when this map is on screen.
const DelhiMap = dynamic(() => import("@/components/map/DelhiMap").then((m) => m.DelhiMap), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 grid place-items-center bg-surface-2/60 text-[11px] text-ink-3">Loading map…</div>
  ),
});

const ORG_LAYERS: MapLayers = {
  districts: true,
  nct: true,
  greens: false,
  zones: false,
  cases: false,
  restoration: false,
  organisations: true,
  labels: false,
};

export function OrganisationMap({ organisations }: { organisations: OrgFeatureProps[] }) {
  return (
    <div className="relative h-[440px] w-full border-2 border-ink">
      <DelhiMap
        className="absolute inset-0"
        organisations={organisations}
        layers={ORG_LAYERS}
        basemap="vector"
        initialZoom={10.2}
      />
      <div className="absolute bottom-2 left-2 z-10 border border-ink bg-surface px-2 py-1 text-[9.5px] text-ink-3">
        {organisations.length} plotted · approximate coordinates from public addresses
      </div>
    </div>
  );
}

import { MonitoringWorkspace } from "@/components/map/MonitoringWorkspace";
import {
  getGeoFeatures,
  getMonitorSummary,
  listCaseQuicklooks,
  listChangeRasters,
  listDirectory,
  listDistrictGeometryFeatures,
  listMeasurements,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default function MonitoringPage() {
  const geo = getGeoFeatures();
  const zones = geo.zones.map((z: any) => ({ ...z, geometry: JSON.parse(z.geometry) }));
  const rasters = listChangeRasters();
  const quicklooks = listCaseQuicklooks();
  const summary = getMonitorSummary();
  const districts = listDistrictGeometryFeatures().map((d: any) => ({
    name: d.name,
    lon: d.centroid_lon,
    lat: d.centroid_lat,
    area_km2: d.area_km2,
    bounds:
      d.bbox_min_lon != null
        ? ([
            [d.bbox_min_lon, d.bbox_min_lat],
            [d.bbox_max_lon, d.bbox_max_lat],
          ] as [[number, number], [number, number]])
        : undefined,
  }));
  const organisations = listDirectory()
    .filter((o: any) => o.latitude != null && o.longitude != null)
    .map((o: any) => ({
      id: o.id,
      name: o.name,
      type: o.type,
      latitude: o.latitude,
      longitude: o.longitude,
      public_email: o.public_email,
      district: o.district,
      coordinate_precision: o.coordinate_precision,
      coordinate_uncertainty_m: o.coordinate_uncertainty_m,
    }));

  return (
    <div className="h-[calc(100dvh-64px)] overflow-hidden">
      <MonitoringWorkspace
        zones={zones}
        cases={geo.cases as any[]}
        districts={districts}
        measurements={listMeasurements()}
        rasters={rasters}
        organisations={organisations}
        quicklooks={quicklooks}
        summary={summary}
      />
    </div>
  );
}

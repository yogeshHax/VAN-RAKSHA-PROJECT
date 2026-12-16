# Mapping and heatmap rebuild — 14 December 2026

Scope: the Delhi monitoring workspace (`/monitoring`), the map component and the detector that feeds it.

## 1. Audit findings

| Area | Finding |
| --- | --- |
| Basemap | Real Esri World Imagery tiles were already in use. Imagery was slightly desaturated and shared the screen with dense toolbars, so it never dominated. |
| Heatmap | The "heatmap" is six georeferenced RGBA PNGs written by `backend/pipeline/change_rasters.py` from real Sentinel-2 L2A windows. It is not a point-density heatmap. Areas outside a processed zone had no raster, which was correct but only explained in small print. |
| **Disturbance polygons were wrong** | `backend/pipeline/change_detection.py` built the decline mask on the 256×256 *output* grid, then reprojected the polygon with the full scene transform (`ds.transform`). Every patch landed near the scene's top-left corner, up to ~30 km from the zone. The duplicate guard then merged unrelated zones into one case, because all their coordinates fell into the same wrong place. |
| **Areas were wrong** | Area was `polygon.area × native_pixel_size²`. The polygon lived on the 256 grid, whose pixel size is the zone window ÷ 256 (2–40 m), not the 10 m native pixel. |
| Geographic alignment | Raster PNGs, quicklooks and administrative boundaries were already aligned: raster bounds come from the zone bbox and the PNG is drawn on exactly those bounds in EPSG:4326. |
| Labels | District and zone labels were added in the previous pass but never rendered: the glyph stack (`Open Sans Regular`) returns 404 from the tile host. |
| Layout | The map took ~71% of the workspace next to the analysis panel. The panel overflowed horizontally when a long evidence-status chip was shown. |
| Stale artefacts | PNGs from an earlier session remained in `public/change` and `public/quicklooks` with no database row pointing at them. |
| Acquisition date | Was shown. The panel now also shows the last observation date and image freshness in days. |

## 2. Changes

### Geospatial accuracy

* `change_detection.py` now derives the correct window transform:
  `from_bounds(left, bottom, right, top, 256, 256)` in the scene CRS, taken from the same bbox used for the window read. The full-scene transform is no longer used.
* Area is measured geodesically (`pyproj.Geod`, WGS84 ellipsoid) on the reprojected polygon, not from pixel counts.
* A sanity gate rejects a footprint whose representative point falls outside its own zone window, so a projection error can never be stored as a candidate.
* Centroids come from the polygon's representative point.
* Cases were recomputed from the same real scenes after the fix. Candidate footprints now sit inside their zones (e.g. Central Ridge 28.59907, 77.17406; Sanjay Van 28.52987, 77.18728).

### Map rendering

* `DelhiMap.tsx`: district and zone labels use `Noto Sans Regular` (200 OK), so they now render.
* Candidate polygons get a pale halo line under the orange outline and a slightly stronger fill, so the actual footprint stays readable over dark and light imagery.
* Raster layers use `raster-resampling: nearest`, no fade and a small contrast value, so the displayed footprint matches the source raster pixel for pixel.
* Focus now accepts geographic bounds. Selecting a case fits its real polygon (max zoom 15.4) instead of flying to a centroid.
* Basemap imagery gets a small saturation and contrast lift.

### Workspace

* `MonitoringWorkspace.tsx` rebuilt around the satellite map: basemap switch and clear-selection control on the map, legend with explicit NoData/no-change states, honest empty state when no candidate passes the threshold, filter-aware analysis panel.
* Right panel: Analysis results (6 database counts), Layers (forest, vegetation condition, observed change, candidate footprints, organisations, fire shown as unavailable), Selected area (candidate, zone, organisation or district), Evidence status, Method & provenance.
* Selected candidate shows ID, coordinates, area, first/last observation, satellite, resolution, ΔNDVI, evidence quality, review status, authorisation status and the TREE-EVIDENCE indicator, kept separate from the physical change raster.
* Before/after panel: swipe, baseline-only and latest-only modes, plus the change overlay for the same window. Acquisition dates, scene ids and cloud cover are shown. If no aligned pair exists, the panel says so.
* Layer controls act on the map; opacity applies to the active raster; district, date, search, selection and full screen all work.
* Deep links: `?case=`, `?district=`, `?overlay=CONDITION|CHANGE|NONE`, `?from=`, `?to=`.

## 3. Data in the database after this run

| Item | Value |
| --- | --- |
| Source | Copernicus Sentinel-2 L2A via Microsoft Planetary Computer STAC |
| Observations | 96 zone-month reads from 12 scenes, 8 Delhi forest zones, 2025-12-24 → 2026-11-29 |
| Indices | NDVI, NDMI, NBR per zone window |
| Change rasters | 6 zones × CHANGE + CONDITION, 10 m sampling, PNG on WGS84 bounds |
| Candidates | 3 real footprints (Central Ridge 35.25 ha, Sanjay Van 59.76 ha, Aravalli 24.90 ha) |
| Zone assessments | 13 comparisons, including 3 without a significant decline |
| Quicklooks | 6 aligned baseline/latest true-colour images |
| Evidence class | All three are `INSUFFICIENT_BASELINE`: no independent same-calendar-month acquisition exists to separate the decline from seasonal drawdown. None is labelled removal. |

## 4. Checks performed

* `npx tsc --noEmit` passes.
* `npm run build` passes.
* `/monitoring` renders at 1600×1000: map 1012×885 px (74% of the workspace width), right panel 352 px.
* District filter (South Delhi): 6 zones, 48 reads, 2 candidates, 84.7 ha, 3 rasters; the map fits the district bounds.
* Condition and change overlay switches replace the raster layers and update the legend and opacity.
* Candidate selection fits the real polygon and opens its evidence.
* Raster PNG geometry matches the stored WGS84 bounds; polygon centroids fall inside their zones.

## 5. Remaining limitations

* Two-date NDVI difference only. No cloud mask beyond invalid pixels, no persistence test in the raster product, no NDMI/NBR component in the sorted raster.
* No active-fire product is ingested, so the fire layer is shown as unavailable.
* 10 m pixels: the product describes canopy patches, not individual trees.
* Only 6 of 26 Delhi zones have rasters; everywhere else is unobserved, not unchanged.
* The 2026-11-29 scene carries visible haze in the window although scene-level cloud is reported as 0%. The true-colour quicklooks show it.
* Seasonal separation is not possible for these three candidates with one year of data.
* Basemap imagery is display-only and never measured.

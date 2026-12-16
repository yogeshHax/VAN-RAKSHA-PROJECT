/**
 * Register a second monitoring region with REAL geography.
 *
 * The boundary and greenspace polygons come from OpenStreetMap via Nominatim (ODbL 1.0), exactly
 * like the Delhi layers. Nothing here is drawn by hand or nudged to fit: if Nominatim returns no
 * polygon, that place is skipped and reported instead of being approximated.
 *
 * What this script does
 * ---------------------
 * 1. Ensures `monitoring_zones.state_code` exists (adds the column on older databases and backfills
 *    existing Delhi zones to IN-DL — no rows are deleted).
 * 2. Fetches the state boundary, district boundaries and selected protected areas for Karnataka.
 * 3. Writes public/geo/karnataka-greenspaces.geojson with provenance metadata.
 * 4. Upserts region rows (STATE + DISTRICT) and monitoring_zone rows with state_code set.
 * 5. Registers the Karnataka data sources, including the permission feed that does NOT exist.
 *
 * Usage: node scripts/add-region.mjs
 *        node scripts/add-region.mjs --refresh-geometry   # refetch polygons for existing zones
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { geometryAreaHa, centroidOf, bboxOf } from "../src/lib/geo.mjs";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const OUT = path.join(ROOT, "public", "geo", "karnataka-greenspaces.geojson");
const UA = "VAN-RAKSHA-research/0.2 (local environmental monitoring platform; ODbL attribution)";
const NOW = new Date().toISOString();
const REFRESH = process.argv.includes("--refresh-geometry");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const STATE = { code: "IN-KA", name: "Karnataka", query: "Karnataka, India" };
const DISTRICTS = [
  { code: "IN-KA-D1", name: "Chamarajanagar", query: "Chamarajanagar district, Karnataka, India" },
  { code: "IN-KA-D2", name: "Kodagu", query: "Kodagu district, Karnataka, India" },
  { code: "IN-KA-D3", name: "Bengaluru Urban", query: "Bengaluru Urban district, Karnataka, India" },
];
const ZONES = [
  {
    id: "zone-ka-01",
    code: "KA-FRST-01",
    name: "Bandipur National Park",
    district: "Chamarajanagar",
    kind: "protected_area",
    query: "Bandipur National Park, Karnataka, India",
    note: "Tiger reserve / national park on the Mysore–Ooty road, part of the Nilgiri Biosphere Reserve.",
  },
  {
    id: "zone-ka-02",
    code: "KA-FRST-02",
    name: "Nagarhole National Park",
    district: "Kodagu",
    kind: "protected_area",
    query: "Nagarhole National Park, Karnataka, India",
    note: "Rajiv Gandhi (Nagarahole) National Park and tiger reserve, Western Ghats.",
  },
  {
    id: "zone-ka-03",
    code: "KA-FRST-03",
    name: "Bannerghatta National Park",
    district: "Bengaluru Urban",
    kind: "protected_area",
    query: "Bannerghatta National Park, Karnataka, India",
    note: "Protected area on the southern edge of Bengaluru; a different biome and district context from the Delhi zones.",
  },
];

async function nominatim(query) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
    query
  )}&format=jsonv2&polygon_geojson=1&limit=5`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  return res.json();
}

/** Keep the first polygon result that actually sits in Karnataka. */
async function fetchPolygon(query, expectedNameFragment) {
  const results = await nominatim(query);
  for (const r of results) {
    if (!r.geojson || !/Polygon/.test(r.geojson.type)) continue;
    const b = (r.boundingbox ?? []).map(Number); // [south, north, west, east]
    if (b.length !== 4) continue;
    const centreLat = (b[0] + b[1]) / 2;
    const centreLon = (b[2] + b[3]) / 2;
    if (centreLat < 11.0 || centreLat > 18.5 || centreLon < 74.0 || centreLon > 78.6) continue;
    return r;
  }
  return null;
}

if (!fs.existsSync(DB_PATH)) {
  console.error(`Database not found: ${DB_PATH}. Run \`npm run db:refresh\` first.`);
  process.exit(1);
}

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

/* ---------------------------------------------------------------- schema guard */
const zoneColumns = db.prepare("PRAGMA table_info(monitoring_zones)").all().map((c) => c.name);
if (!zoneColumns.includes("state_code")) {
  db.exec("ALTER TABLE monitoring_zones ADD COLUMN state_code TEXT");
  console.log("Added monitoring_zones.state_code (existing rows are backfilled to IN-DL).");
}
db.prepare("UPDATE monitoring_zones SET state_code = 'IN-DL' WHERE state_code IS NULL").run();
db.exec("CREATE INDEX IF NOT EXISTS idx_zones_state ON monitoring_zones(state_code)");

/* ---------------------------------------------------------------- geography */
const features = [];
const retrieved = NOW.slice(0, 10);

async function addPlace(kindLabel, item, kind) {
  try {
    const r = await fetchPolygon(item.query);
    if (!r) {
      console.log(`  ! no Karnataka polygon returned for ${item.name}`);
      return null;
    }
    const geom = r.geojson;
    const c = centroidOf(geom);
    const bb = bboxOf(geom);
    const areaHa = geometryAreaHa(geom);
    features.push({
      type: "Feature",
      geometry: geom,
      properties: {
        name: item.name || r.name,
        kind: kindLabel,
        osm_type: r.osm_type,
        osm_id: r.osm_id,
        display_name: r.display_name,
        area_ha: Number(areaHa.toFixed(2)),
      },
    });
    console.log(`  ✓ ${item.name || item.query}: ${geom.type}, ${areaHa.toFixed(0)} ha`);
    await sleep(1300);
    return { r, geom, c, bb, areaHa };
  } catch (e) {
    console.log(`  ! ${item.name || item.query}: ${e.message}`);
    return null;
  }
}

const statePoly = await addPlace("state_boundary", STATE, "state");
const districtPolys = [];
for (const d of DISTRICTS) {
  const got = await addPlace("district_boundary", d, "district");
  if (got) districtPolys.push({ ...d, ...got });
}

const zonePolys = [];
for (const z of ZONES) {
  const got = await addPlace(z.kind, z, "zone");
  if (got) zonePolys.push({ ...z, ...got });
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(
  OUT,
  JSON.stringify(
    {
      type: "FeatureCollection",
      features,
      metadata: {
        source: "OpenStreetMap via Nominatim (state, district and protected-area polygons)",
        licence: "Open Data Commons Open Database License 1.0",
        attribution: "© OpenStreetMap contributors",
        retrieved,
        region: STATE.name,
        coverage: "PARTIAL",
        coverageNote:
          "Selected protected areas only. This is not a complete forest or tree-cover inventory for Karnataka, and no polygon here implies that the area is being monitored. Monitoring status is computed from stored observations.",
      },
    },
    null,
    0
  )
);
console.log(`Wrote ${features.length} polygons → ${path.relative(ROOT, OUT)}`);

/* ---------------------------------------------------------------- regions */
const insertRegion = db.prepare(`INSERT INTO regions
  (id, code, name, level, parent_code, country, geometry_ref, bbox_min_lon, bbox_min_lat, bbox_max_lon, bbox_max_lat,
   centroid_lon, centroid_lat, area_km2, source, licence, retrieved_at, is_default_region)
  VALUES (@id,@code,@name,@level,@parent_code,'IN',@geometry_ref,@minLon,@minLat,@maxLon,@maxLat,@lon,@lat,@area_km2,
          @source,@licence,@retrieved_at,0)
  ON CONFLICT(id) DO UPDATE SET
    bbox_min_lon=excluded.bbox_min_lon, bbox_min_lat=excluded.bbox_min_lat,
    bbox_max_lon=excluded.bbox_max_lon, bbox_max_lat=excluded.bbox_max_lat,
    centroid_lon=excluded.centroid_lon, centroid_lat=excluded.centroid_lat,
    area_km2=excluded.area_km2, geometry_ref=excluded.geometry_ref,
    source=excluded.source, licence=excluded.licence, retrieved_at=excluded.retrieved_at`);

if (statePoly) {
  insertRegion.run({
    id: "region-ka",
    code: STATE.code,
    name: STATE.name,
    level: "STATE",
    parent_code: "IN",
    geometry_ref: "public/geo/karnataka-greenspaces.geojson#state_boundary",
    minLon: statePoly.bb.minLon,
    minLat: statePoly.bb.minLat,
    maxLon: statePoly.bb.maxLon,
    maxLat: statePoly.bb.maxLat,
    lon: statePoly.c[0],
    lat: statePoly.c[1],
    area_km2: statePoly.areaHa / 100,
    source: `OpenStreetMap ${statePoly.r.osm_type}/${statePoly.r.osm_id} via Nominatim`,
    licence: "ODbL 1.0",
    retrieved_at: retrieved,
  });
  console.log(`Region row: ${STATE.name} (${STATE.code})`);
}
for (const d of districtPolys) {
  insertRegion.run({
    id: `region-ka-${d.code.slice(-1)}`,
    code: d.code,
    name: d.name,
    level: "DISTRICT",
    parent_code: STATE.code,
    geometry_ref: "public/geo/karnataka-greenspaces.geojson#district_boundary",
    minLon: d.bb.minLon,
    minLat: d.bb.minLat,
    maxLon: d.bb.maxLon,
    maxLat: d.bb.maxLat,
    lon: d.c[0],
    lat: d.c[1],
    area_km2: d.areaHa / 100,
    source: `OpenStreetMap ${d.r.osm_type}/${d.r.osm_id} via Nominatim`,
    licence: "ODbL 1.0",
    retrieved_at: retrieved,
  });
  console.log(`District row: ${d.name} (${d.code})`);
}

/* ---------------------------------------------------------------- zones */
const insertZone = db.prepare(`INSERT INTO monitoring_zones
  (id, code, name, state_code, district, environment, zone_type, geometry, centroid_lon, centroid_lat,
   bbox_min_lon, bbox_min_lat, bbox_max_lon, bbox_max_lat, area_ha, description, analysis_unit,
   imagery_resolution_note, data_provenance, source, licence, created_at)
  VALUES (@id,@code,@name,@state_code,@district,'FOREST',@zone_type,@geometry,@lon,@lat,@minLon,@minLat,@maxLon,@maxLat,
   @area_ha,@description,'CANOPY_PATCH',@resolution_note,'OSM_GEOGRAPHY',@source,@licence,@created_at)
  ON CONFLICT(id) DO NOTHING`);

for (const z of zonePolys) {
  const existing = db.prepare("SELECT id FROM monitoring_zones WHERE id = ?").get(z.id);
  if (existing && !REFRESH) {
    console.log(`  = ${z.code} already registered — geometry untouched (use --refresh-geometry to refetch)`);
    continue;
  }
  if (existing && REFRESH) {
    db.prepare(
      `UPDATE monitoring_zones SET geometry=?, centroid_lon=?, centroid_lat=?, bbox_min_lon=?, bbox_min_lat=?,
        bbox_max_lon=?, bbox_max_lat=?, area_ha=?, source=?, licence=? WHERE id=?`
    ).run(
      JSON.stringify(z.geom), z.c[0], z.c[1], z.bb.minLon, z.bb.minLat, z.bb.maxLon, z.bb.maxLat,
      z.areaHa, `OpenStreetMap ${z.r.osm_type}/${z.r.osm_id} via Nominatim`, "ODbL 1.0", z.id
    );
    console.log(`  ~ ${z.code} geometry refreshed`);
    continue;
  }
  insertZone.run({
    id: z.id,
    code: z.code,
    name: z.name,
    state_code: STATE.code,
    district: z.district,
    zone_type: z.kind,
    geometry: JSON.stringify(z.geom),
    lon: z.c[0],
    lat: z.c[1],
    minLon: z.bb.minLon,
    minLat: z.bb.minLat,
    maxLon: z.bb.maxLon,
    maxLat: z.bb.maxLat,
    area_ha: z.areaHa,
    description: `${z.note} Boundary from OpenStreetMap.`,
    resolution_note:
      "Sentinel-2 L2A at 10–20 m describes canopy patches here; it cannot resolve individual trees. Individual-tree analysis requires aerial or field inventory data.",
    source: `OpenStreetMap ${z.r.osm_type}/${z.r.osm_id} via Nominatim`,
    licence: "ODbL 1.0",
    created_at: NOW,
  });
  console.log(`  + ${z.code} ${z.name} registered (${z.areaHa.toFixed(0)} ha)`);
}

/* ---------------------------------------------------------------- source registry */
const insertSource = db.prepare(`INSERT INTO data_sources
  (id,name,provider,category,access_method,licence,status,status_detail,url,checked_at)
  VALUES (?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET status=excluded.status, status_detail=excluded.status_detail, checked_at=excluded.checked_at`);

insertSource.run(
  "ds-green-ka",
  "Karnataka protected areas (selected)",
  "OpenStreetMap via Nominatim",
  "GREENSPACE",
  "Nominatim polygon_geojson for named protected areas",
  "ODbL 1.0",
  "CONNECTED",
  "PARTIAL COVERAGE: 3 named protected-area polygons (Bandipur, Nagarhole, Bannerghatta). Not a Karnataka tree-cover inventory.",
  "https://www.openstreetmap.org/",
  NOW
);
insertSource.run(
  "ds-perm-ka",
  "Karnataka tree-felling permission records",
  "Karnataka Forest Department",
  "PERMISSION",
  "No public programmatic API identified",
  "Not stated publicly",
  "NOT_AVAILABLE",
  "Investigating state-specific permission sources found no machine-readable Karnataka feed. Authorisation remains manual evidence entry with reviewer verification; absence of a record proves nothing.",
  "https://aranya.gov.in/",
  NOW
);

db.close();
console.log("\nKarnataka region registered. Next: ingest observations with the shared pipeline, then recompute coverage.");

/**
 * VAN-RAKSHA database builder.
 *
 * Two clearly separated kinds of data are written:
 *
 *  1. GEOGRAPHY (real): NCT Delhi outline, 11 district boundaries and 17 named
 *     greenspace polygons acquired from geoBoundaries and OpenStreetMap. Provenance,
 *     licence and retrieval date are stored on every record.
 *
 *  2. DEMONSTRATION FIXTURES (synthetic, labelled): disturbance cases, evidence,
 *     authorisation test records, labels and restoration observations used to exercise
 *     the workflow before any satellite observation has been ingested. Every synthetic
 *     row carries data_provenance = 'DEMONSTRATION' and every case reference starts with
 *     "DEMO-". No live observation is implied, and no real organisation is claimed as a
 *     participant.
 *
 * Usage:
 *   node scripts/seed-demo.mjs            # geography + demonstration fixtures (idempotent reset)
 *   node scripts/seed-demo.mjs --clean    # geography, data-source registry and directory only
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { geometryAreaHa, centroidOf, bboxOf, pointInGeometry, squareAround } from "../src/lib/geo.mjs";
import { scoreCase, evaluateBinary } from "../src/lib/tree-evidence.mjs";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const GEO = path.join(ROOT, "public", "geo");
const SCHEMA = path.join(ROOT, "db", "schema.sql");

const readGeo = (name) => JSON.parse(fs.readFileSync(path.join(GEO, name), "utf8"));
const NOW = "2026-11-24T09:00:00Z";
const CLEAN_ONLY = process.argv.includes("--clean");

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

// Only an explicit --reset replaces the database file. Without it, reference data and
// demonstration fixtures are reseeded and ingested observations, vegetation measurements,
// zone assessments and real cases are preserved.
const RESET = process.argv.includes("--reset");
const PRESERVED = fs.existsSync(DB_PATH) && !RESET;
if (!PRESERVED) {
  if (fs.existsSync(DB_PATH)) fs.rmSync(DB_PATH);
  ["-wal", "-shm"].forEach((s) => fs.existsSync(DB_PATH + s) && fs.rmSync(DB_PATH + s));
}

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(fs.readFileSync(SCHEMA, "utf8"));

if (PRESERVED) {
  db.pragma("foreign_keys = OFF");
  const demoCaseIds = db
    .prepare("SELECT id FROM cases WHERE data_provenance = 'DEMONSTRATION'")
    .all()
    .map((r) => r.id);
  const demoSiteIds = db
    .prepare("SELECT id FROM restoration_sites WHERE data_provenance = 'DEMONSTRATION'")
    .all()
    .map((r) => r.id);
  const inC = demoCaseIds.length ? `(${demoCaseIds.map(() => "?").join(",")})` : "(NULL)";
  const inS = demoSiteIds.length ? `(${demoSiteIds.map(() => "?").join(",")})` : "(NULL)";

  db.prepare("DELETE FROM referrals").run();
  // Seed-generated audit entries have deterministic ids tied to fixture entities; clear only those,
  // keeping audit records for real cases and real reviewer actions.
  db.prepare("DELETE FROM audit_events WHERE entity_id LIKE 'case-demo-%' OR id = 'audit-ref-1'").run();
  db.prepare("DELETE FROM audit_events WHERE actor IN ('seed-demo','system:detector')").run();
  for (const table of [
    "labels",
    "detection_results",
    "evidence_records",
    "case_authorisation_checks",
    "cause_assessments",
    "human_reviews",
    "case_updates",
    "field_reports",
  ]) {
    db.prepare(`DELETE FROM ${table} WHERE case_id IN ${inC}`).run(...demoCaseIds);
  }
  db.prepare("DELETE FROM labels WHERE data_provenance = 'DEMONSTRATION'").run();
  db.prepare(`DELETE FROM restoration_observations WHERE site_id IN ${inS}`).run(...demoSiteIds);
  db.prepare("DELETE FROM restoration_sites WHERE data_provenance = 'DEMONSTRATION'").run();
  db.prepare("DELETE FROM field_reports WHERE site_id IN " + inS).run(...demoSiteIds);
  db.prepare(
    "DELETE FROM case_authorisation_checks WHERE authorisation_id IN (SELECT id FROM authorisation_records WHERE data_provenance='DEMONSTRATION')"
  ).run();
  db.prepare("DELETE FROM authorisation_records WHERE data_provenance = 'DEMONSTRATION'").run();
  db.prepare(`DELETE FROM cases WHERE id IN ${inC}`).run(...demoCaseIds);
  db.prepare("DELETE FROM evaluation_runs").run();
  db.prepare("DELETE FROM experiments").run();
  db.prepare("DELETE FROM datasets").run();
  db.prepare("DELETE FROM organisations").run();
  db.prepare("DELETE FROM data_sources").run();
  db.prepare("DELETE FROM users").run();
  db.prepare("DELETE FROM model_versions").run();
  db.pragma("foreign_keys = ON");
  console.log(
    `Existing database preserved: ${demoCaseIds.length} demonstration cases and their dependants removed; ` +
      "ingested observations, vegetation measurements, zone assessments and non-demo cases retained."
  );
}

const iso = (d) => new Date(d).toISOString();
const uid = (p, n) => `${p}-${String(n).padStart(3, "0")}`;

// deterministic PRNG so the fixture set is reproducible
let seed = 20261124;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const between = (a, b) => a + rnd() * (b - a);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

/* ------------------------------------------------------------------ geography */
const nct = readGeo("delhi-nct.geojson");
const districts = readGeo("delhi-districts.geojson");
const greens = readGeo("delhi-greenspaces.geojson");

const insertRegion = db.prepare(`INSERT INTO regions
  (id, code, name, level, parent_code, country, geometry_ref, bbox_min_lon, bbox_min_lat, bbox_max_lon, bbox_max_lat,
   centroid_lon, centroid_lat, area_km2, source, licence, retrieved_at, is_default_region)
  VALUES (@id,@code,@name,@level,@parent_code,'IN',@geometry_ref,@minLon,@minLat,@maxLon,@maxLat,@lon,@lat,@area_km2,
          @source,@licence,@retrieved_at,@is_default)`);

const nctGeom = nct.features[0].geometry;
const nctBb = bboxOf(nctGeom);
const nctC = centroidOf(nctGeom);
if (!PRESERVED) insertRegion.run({
  id: "region-dl",
  code: "IN-DL",
  name: "NCT of Delhi",
  level: "STATE",
  parent_code: "IN",
  geometry_ref: "public/geo/delhi-nct.geojson#0",
  ...nctBb,
  lon: nctC[0],
  lat: nctC[1],
  area_km2: geometryAreaHa(nctGeom) / 100,
  source: nct.metadata.source,
  licence: nct.metadata.licence,
  retrieved_at: nct.metadata.retrieved,
  is_default: 1,
});

districts.features.forEach((f, i) => {
  const c = centroidOf(f.geometry);
  const bb = bboxOf(f.geometry);
  if (!PRESERVED) insertRegion.run({
    id: `region-dl-d${i + 1}`,
    code: `IN-DL-${String(i + 1).padStart(2, "0")}`,
    name: f.properties.name,
    level: "DISTRICT",
    parent_code: "IN-DL",
    geometry_ref: `public/geo/delhi-districts.geojson#${i}`,
    ...bb,
    lon: c[0],
    lat: c[1],
    area_km2: geometryAreaHa(f.geometry) / 100,
    source: districts.metadata.source,
    licence: districts.metadata.licence,
    retrieved_at: districts.metadata.retrieved,
    is_default: 0,
  });
});

const districtFor = (pt) => {
  for (const f of districts.features) if (pointInGeometry(pt, f.geometry)) return f.properties.name;
  return "Delhi (boundary uncertain)";
};

/* ------------------------------------------------------------------ zones */
const insertZone = db.prepare(`INSERT INTO monitoring_zones
  (id, code, name, district, environment, zone_type, geometry, centroid_lon, centroid_lat,
   bbox_min_lon, bbox_min_lat, bbox_max_lon, bbox_max_lat, area_ha, description, analysis_unit,
   imagery_resolution_note, data_provenance, source, licence, created_at)
  VALUES (@id,@code,@name,@district,@environment,@zone_type,@geometry,@lon,@lat,@minLon,@minLat,@maxLon,@maxLat,
   @area_ha,@description,@analysis_unit,@resolution_note,'OSM_GEOGRAPHY',@source,@licence,@created_at)`);

const zones = [];
let fIdx = 0, uIdx = 0;
for (const f of greens.features) {
  const area = geometryAreaHa(f.geometry);
  if (area < 0.5) continue;
  const c = centroidOf(f.geometry);
  const forest = f.properties.kind === "forest" || f.properties.kind === "protected_area";
  const prefix = forest ? "FRST" : "URBN";
  const idx = forest ? ++fIdx : ++uIdx;
  const zone = {
    id: `zone-${prefix.toLowerCase()}-${String(idx).padStart(2, "0")}`,
    code: `${prefix}-${String(idx).padStart(2, "0")}`,
    name: f.properties.name || "Unnamed greenspace",
    district: districtFor(c),
    environment: forest ? "FOREST" : "URBAN",
    zone_type: f.properties.kind,
    geometry: JSON.stringify(f.geometry),
    lon: c[0],
    lat: c[1],
    ...bboxOf(f.geometry),
    area_ha: area,
    description: `${f.properties.kind.replace("_", " ")} geometry from OpenStreetMap. ${f.properties.note ?? ""}`.trim(),
    analysis_unit: "CANOPY_PATCH",
    resolution_note:
      "Sentinel-2 L2A at 10–20 m can describe canopy patches here; it cannot resolve individual trees. Individual-tree analysis requires aerial or field inventory data.",
    source: `OpenStreetMap ${f.properties.osm_type}/${f.properties.osm_id}`,
    licence: "ODbL 1.0",
    created_at: NOW,
  };
  if (!PRESERVED) insertZone.run(zone);
  zones.push(zone);
}

// District-wide urban canopy monitoring zones derived from real administrative boundaries.
districts.features.forEach((f, i) => {
  const c = centroidOf(f.geometry);
  const zone = {
    id: `zone-dstr-${String(i + 1).padStart(2, "0")}`,
    code: `DSTR-${String(i + 1).padStart(2, "0")}`,
    name: `${f.properties.name} — district canopy`,
    district: f.properties.name,
    environment: "URBAN",
    zone_type: "urban_canopy",
    geometry: JSON.stringify(f.geometry),
    lon: c[0],
    lat: c[1],
    ...bboxOf(f.geometry),
    area_ha: geometryAreaHa(f.geometry),
    description: "District-level urban canopy monitoring zone derived from the OSM administrative boundary.",
    analysis_unit: "DISTRICT_CANOPY",
    resolution_note:
      "District canopy fractions from Sentinel-2 are aggregated indicators. Roadside and individual trees are below the resolvable unit and are not measured here.",
    source: f.properties.display_name ?? "OpenStreetMap administrative boundary",
    licence: "ODbL 1.0",
    created_at: NOW,
  };
  if (!PRESERVED) insertZone.run(zone);
  zones.push(zone);
});

/* ------------------------------------------------------------------ data source registry */
const sources = [
  ["ds-s2", "Sentinel-2 MSI Level-2A", "Copernicus / ESA", "OPTICAL",
    "STAC search + COG window reads (Copernicus Data Space or Planetary Computer)",
    "Copernicus Sentinel data: free, open, attribution required",
    "AVAILABLE_UNUSED",
    "The Sentinel-2 ingestion pipeline is implemented but has not been executed for Delhi in this database. No live optical observation is claimed.",
    "https://dataspace.copernicus.eu/"],
  ["ds-s1", "Sentinel-1 GRD", "Copernicus / ESA", "RADAR",
    "STAC search + backscatter statistics", "Copernicus Sentinel data: free, open",
    "AVAILABLE_UNUSED",
    "Radar corroboration feature is implemented as optional input; no Sentinel-1 scene has been processed for this database.",
    "https://dataspace.copernicus.eu/"],
  ["ds-l89", "Landsat 8/9 Collection 2 Level-2", "USGS / NASA", "OPTICAL",
    "STAC search (USGS EROS / Planetary Computer)", "Public domain (USGS)",
    "REQUIRES_CREDENTIALS",
    "Historical baseline source. USGS EROS STAC requires a free Earthdata/USGS login; no key is configured.",
    "https://earthexplorer.usgs.gov/"],
  ["ds-dem", "AWS Terrain Tiles (Terrarium, SRTM/GMTED derived)", "AWS Open Data / Mapzen", "ELEVATION",
    "XYZ raster tiles encoding elevation (terrarium)", "Mixed open licences (SRTM, GMTED, NED); attribution preserved",
    "CONNECTED",
    "Serves the 3D terrain surface used in the 3D geospatial workspace. Vertical accuracy is typical of SRTM (~10–30 m), which is coarse for Delhi's relief.",
    "https://registry.opendata.aws/terrain-tiles/"],
  ["ds-buildings", "OSM building footprints (OpenFreeMap vector tiles)", "OpenStreetMap / OpenFreeMap", "CONTEXT",
    "Vector tiles (OpenMapTiles schema), render_height attribute", "ODbL 1.0",
    "CONNECTED",
    "Real OSM building footprints with mapped render_height. Where a building has no mapped height, the renderer uses a documented default and must not be read as a measured height.",
    "https://openfreemap.org/"],
  ["ds-basemap", "Esri World Imagery (visual basemap)", "Esri / Maxar / Earthstar Geographics", "CONTEXT",
    "Raster XYZ tiles", "Esri attribution required; not licensed for analysis",
    "CONNECTED",
    "Display-only basemap for orientation. It is NOT used for any measurement, index calculation or change detection in this system.",
    "https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9"],
  ["ds-admin", "Delhi NCT boundary (geoBoundaries ADM1)", "geoBoundaries / W&M geoLab", "ADMIN_BOUNDARY",
    "Direct GeoJSON download", "ODbL 1.0", "CONNECTED",
    "Region outline for the default monitoring region, represented year 2021.", "https://www.geoboundaries.org/"],
  ["ds-districts", "Delhi district boundaries", "OpenStreetMap via Nominatim", "ADMIN_BOUNDARY",
    "Nominatim polygon_geojson", "ODbL 1.0", "CONNECTED",
    "11 district boundaries. Delhi Cantonment and South Central Delhi are not separate districts in OSM and are therefore not presented as districts.",
    "https://www.openstreetmap.org/"],
  ["ds-green", "Delhi forests, sanctuaries and parks (selected)", "OpenStreetMap via Nominatim", "GREENSPACE",
    "Nominatim polygon_geojson for named places", "ODbL 1.0", "CONNECTED",
    "PARTIAL COVERAGE: 17 named polygons. Whole-city greenspace extraction via Overpass was unavailable at capture time. This is not a tree-cover inventory.",
    "https://www.openstreetmap.org/"],
  ["ds-perm", "Delhi tree-removal permission records", "Delhi Forest Department / e-Forest", "PERMISSION",
    "No public programmatic API identified", "Not stated publicly", "NOT_AVAILABLE",
    "No machine-readable permission feed is available. The authorisation module therefore implements manual evidence entry with reviewer verification and an audit trail.",
    "https://forest.delhi.gov.in/"],
  ["ds-field", "Field verification observations", "No partner agreement in place", "FIELD",
    "Manual entry only", "—", "NOT_AVAILABLE",
    "No field observations exist. Ground verification is a required next step that this system cannot generate.",
    null],
  ["ds-inventory", "Individual urban tree inventory", "No reliable public dataset identified", "GREENSPACE",
    "—", "—", "NOT_AVAILABLE",
    "No georeferenced individual-tree inventory is available for Delhi. Individual-tree records are therefore not fabricated; urban analysis is limited to canopy patches and district indicators.",
    null],
  ["ds-weather", "NASA POWER daily meteorology", "NASA LaRC", "WEATHER",
    "REST API (point queries)", "Public domain (NASA)", "AVAILABLE_UNUSED",
    "Can supply rainfall and temperature context for drought/seasonal explanations. No Delhi time series has been pulled into this database yet.",
    "https://power.larc.nasa.gov/"],
];

const insertSource = db.prepare(`INSERT INTO data_sources
  (id,name,provider,category,access_method,licence,status,status_detail,url,checked_at)
  VALUES (?,?,?,?,?,?,?,?,?,?)`);
sources.forEach((s) => insertSource.run(...s, NOW));

/* ------------------------------------------------------------------ people */
const users = [
  ["user-analyst-1", "A. Menon", "ANALYST", "analyst@vanraksha.local", "VAN-RAKSHA research group"],
  ["user-reviewer-1", "R. Iyer", "REVIEWER", "reviewer@vanraksha.local", "VAN-RAKSHA research group"],
  ["user-admin-1", "S. Kulkarni", "ADMIN", "admin@vanraksha.local", "VAN-RAKSHA research group"],
];
const insertUser = db.prepare("INSERT INTO users (id,name,role,email,organisation) VALUES (?,?,?,?,?)");
users.forEach((u) => insertUser.run(...u));

/* ------------------------------------------------------------------ model version */
const modelJson = JSON.parse(fs.readFileSync(path.join(ROOT, "models", "tree-evidence.v0.1-experimental.json"), "utf8"));
db.prepare(
  `INSERT INTO model_versions (version,name,weights,feature_spec,calibration_status,trained_on,notes,created_at)
   VALUES (?,?,?,?,?,?,?,?)`
).run(
  modelJson.version,
  modelJson.name,
  JSON.stringify(modelJson.weights),
  JSON.stringify(modelJson.features),
  modelJson.calibration_status,
  null,
  modelJson.limitations.join(" "),
  NOW
);

/* ------------------------------------------------------------------ organisation directory
 * Real, publicly documented organisations with a public website are listed as a
 * reference directory ONLY. None has agreed to receive referrals: participation_status
 * is NOT_CONTACTED and referral_consent is 0 for every one of them. The final entry is
 * an explicit local simulation sink, not an organisation.
 */
const orgs = [
  ["org-delhi-forest", "Delhi Forest Department (GNCTD)", "GOVERNMENT", "https://forest.delhi.gov.in/",
    null, "Delhi", "National Capital Territory of Delhi",
    ["Tree protection", "Forest administration", "Permission records"],
    "NOT_CONTACTED", 0, null,
    "Public reference entry: official department website. No partnership, referral agreement or data-sharing arrangement exists."],
  ["org-dpgs", "Delhi Parks & Gardens Society", "MUNICIPAL", "https://dpgs.delhi.gov.in/",
    null, "Delhi", "Delhi parks and gardens under GNCTD",
    ["Urban parks", "Horticulture", "Urban canopy"],
    "NOT_CONTACTED", 0, null,
    "Public reference entry only; no consent to receive referrals recorded."],
  ["org-cse", "Centre for Science and Environment", "NGO", "https://www.cseindia.org/",
    null, "New Delhi", "India (national)",
    ["Environmental research", "Urban air and green cover", "Policy"],
    "NOT_CONTACTED", 0, null,
    "Public reference entry only. CSE has not been contacted and has not agreed to receive referrals."],
  ["org-wwf", "WWF-India", "NGO", "https://www.wwfindia.org/",
    null, "New Delhi", "India (national)",
    ["Conservation", "Forest restoration", "Species and habitat"],
    "NOT_CONTACTED", 0, null,
    "Public reference entry only; no participation or referral consent recorded."],
  ["org-wti", "Wildlife Trust of India", "NGO", "https://www.wti.org.in/",
    null, "Noida / New Delhi", "India (national)",
    ["Wildlife rescue", "Habitat protection", "Field response"],
    "NOT_CONTACTED", 0, null,
    "Public reference entry only; no participation or referral consent recorded."],
  ["org-sandbox", "Referral simulation sandbox", "SIMULATION", null,
    null, "Local machine", "None — simulation only",
    ["Referral workflow testing"],
    "AGREED", 1, NOW,
    "LOCAL TEST SINK, NOT AN ORGANISATION. Referrals written here never leave this computer; the channel is recorded as SIMULATED."],
];
const insertOrg = db.prepare(`INSERT INTO organisations
  (id,name,type,website,public_contact,location,coverage,focus,participation_status,referral_consent,
   consent_recorded_at,last_verified_at,source_note,data_provenance,created_at)
  VALUES (@id,@name,@type,@website,@contact,@location,@coverage,@focus,@status,@consent,
   @consent_at,@verified_at,@note,@provenance,@created_at)`);
orgs.forEach((o) => {
  const [id, name, type, website, contact, location, coverage, focus, status, consent, consentAt, note] = o;
  insertOrg.run({
    id, name, type, website, contact, location, coverage,
    focus: JSON.stringify(focus),
    status, consent, consent_at: consentAt, verified_at: NOW, note,
    provenance: id === "org-sandbox" ? "DEMONSTRATION" : "REAL_OBSERVATION",
    created_at: NOW,
  });
});

if (CLEAN_ONLY) {
  db.close();
  console.log(`Geography-only database built: ${zones.length} zones, ${districts.features.length + 1} regions.`);
  console.log("No demonstration cases, labels or restoration fixtures were written (--clean).");
  process.exit(0);
}

/* ------------------------------------------------------------------ demonstration fixtures */
const casePlans = [
  // [environment, class, cause, authStatus, caseStatus, reviewStatus]
  ["FOREST", "SUSPECTED_CANOPY_REMOVAL", "SUSPECTED_PHYSICAL_REMOVAL", "NO_MATCH_IN_AVAILABLE_RECORDS", "UNDER_REVIEW", "IN_REVIEW"],
  ["FOREST", "SUSPECTED_CANOPY_REMOVAL", "SUSPECTED_PHYSICAL_REMOVAL", "VERIFIED_MATCH", "AUTHORISATION_VERIFIED", "REVIEWED_CONFIRMED"],
  ["FOREST", "POSSIBLE_NATURAL_DISTURBANCE", "STORM", "NOT_APPLICABLE", "NATURAL_CAUSE_CONFIRMED", "REVIEWED_CONFIRMED"],
  ["FOREST", "POSSIBLE_NATURAL_DISTURBANCE", "FIRE", "NOT_APPLICABLE", "UNDER_REVIEW", "QUEUED"],
  ["FOREST", "POSSIBLE_STRESS", "DROUGHT", "NOT_APPLICABLE", "AWAITING_EVIDENCE", "NOT_REVIEWED"],
  ["FOREST", "LIKELY_SEASONAL", "SEASONAL_VARIATION", "NOT_APPLICABLE", "CLOSED", "REVIEWED_REJECTED"],
  ["FOREST", "REQUIRES_VERIFICATION", "UNKNOWN", "AUTHORISATION_UNKNOWN", "FIELD_VERIFICATION_REQUESTED", "CHANGES_REQUESTED"],
  ["URBAN", "SUSPECTED_CANOPY_REMOVAL", "CONSTRUCTION", "POSSIBLE_MATCH_NEEDS_REVIEW", "UNDER_REVIEW", "IN_REVIEW"],
  ["URBAN", "SUSPECTED_CANOPY_REMOVAL", "PRUNING", "VERIFIED_MATCH", "AUTHORISATION_VERIFIED", "REVIEWED_CONFIRMED"],
  ["URBAN", "SUSPECTED_CANOPY_REMOVAL", "SUSPECTED_PHYSICAL_REMOVAL", "NO_MATCH_IN_AVAILABLE_RECORDS", "REFERRED_TO_AUTHORITY", "REVIEWED_CONFIRMED"],
  ["URBAN", "POSSIBLE_STRESS", "VEGETATION_STRESS", "NOT_APPLICABLE", "UNDER_REVIEW", "IN_REVIEW"],
  ["URBAN", "LIKELY_SEASONAL", "SEASONAL_VARIATION", "NOT_APPLICABLE", "CLOSED", "REVIEWED_REJECTED"],
  ["URBAN", "NO_SIGNIFICANT_CHANGE", "UNKNOWN", "NOT_APPLICABLE", "CLOSED", "REVIEWED_REJECTED"],
  ["URBAN", "REQUIRES_VERIFICATION", "UNKNOWN", "NOT_CHECKED", "DETECTED", "NOT_REVIEWED"],
];

const forestZones = zones.filter((z) => z.environment === "FOREST");
const urbanZones = zones.filter((z) => z.environment === "URBAN" && z.zone_type !== "urban_canopy");
const districtZones = zones.filter((z) => z.zone_type === "urban_canopy");

const insertCase = db.prepare(`INSERT INTO cases
  (id, case_ref, zone_id, district, environment, geometry, centroid_lon, centroid_lat, detection_date,
   last_observation_date, affected_area_ha, ndvi_before, ndvi_after, delta_ndvi, observation_class,
   evidence_score, model_version, uncertainty, data_quality, evidence_availability, possible_causes,
   authorisation_status, review_status, case_status, data_provenance, created_at, updated_at)
  VALUES (@id,@case_ref,@zone_id,@district,@environment,@geometry,@lon,@lat,@detection_date,@last_observation_date,
   @affected_area_ha,@ndvi_before,@ndvi_after,@delta_ndvi,@observation_class,@evidence_score,@model_version,@uncertainty,
   @data_quality,@evidence_availability,@possible_causes,@authorisation_status,@review_status,@case_status,
   'DEMONSTRATION',@created_at,@updated_at)`);

const insertEvidence = db.prepare(`INSERT INTO evidence_records
  (id,case_id,kind,summary,source,observed_at,direction,weight,data_provenance,created_at)
  VALUES (?,?,?,?,?,?,?,?,'DEMONSTRATION',?)`);
const insertDetection = db.prepare(`INSERT INTO detection_results
  (id,case_id,model_version,features,component_scores,score,explanations,created_at) VALUES (?,?,?,?,?,?,?,?)`);
const insertAssessment = db.prepare(`INSERT INTO cause_assessments
  (id,case_id,hypothesis,supporting,contradicting,missing,limitations,alternatives,next_step,assessed_by,assessed_at,is_current)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`);
const insertReview = db.prepare(`INSERT INTO human_reviews
  (id,case_id,reviewer,decision,rationale,previous_status,new_status,decided_at) VALUES (?,?,?,?,?,?,?,?)`);
const insertUpdate = db.prepare(`INSERT INTO case_updates
  (id,case_id,at,actor,kind,body,status_from,status_to) VALUES (?,?,?,?,?,?,?,?)`);
const insertAuth = db.prepare(`INSERT INTO authorisation_records
  (id,permission_ref,issuing_authority,site_name,district,geometry,centroid_lon,centroid_lat,area_ha,tree_count,
   permission_date,valid_from,valid_to,permitted_activity,conditions,verification_source,record_status,data_provenance,
   verified_by,verified_at,created_at)
  VALUES (@id,@ref,@authority,@site,@district,@geometry,@lon,@lat,@area,@trees,@pdate,@vfrom,@vto,@activity,@conditions,
   @vsource,'DEMONSTRATION_ONLY','DEMONSTRATION',@by,@at,@at)`);
const insertCheck = db.prepare(`INSERT INTO case_authorisation_checks
  (id,case_id,authorisation_id,outcome,match_distance_m,match_area_overlap_pct,assessed_by,assessed_at,notes)
  VALUES (?,?,?,?,?,?,?,?,?)`);
const insertLabel = db.prepare(`INSERT INTO labels
  (id,case_id,label,label_source,labelled_by,labelled_at,notes,data_provenance)
  VALUES (?,?,?,?,?,?,?, 'DEMONSTRATION')`);
const insertAudit = db.prepare(`INSERT INTO audit_events (id,at,actor,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?,?,?)`);

const deltaProfile = {
  NO_SIGNIFICANT_CHANGE: [-0.005, -0.025],
  LIKELY_SEASONAL: [-0.06, -0.1],
  POSSIBLE_STRESS: [-0.08, -0.14],
  POSSIBLE_NATURAL_DISTURBANCE: [-0.16, -0.24],
  SUSPECTED_CANOPY_REMOVAL: [-0.24, -0.4],
  REQUIRES_VERIFICATION: [-0.1, -0.18],
};

const causeDetail = {
  SEASONAL_VARIATION: {
    supporting: ["Decline begins at the start of the dry-season NDVI drawdown seen in the zone baseline.", "No abrupt edge or geometric footprint in the change patch."],
    contradicting: ["Partial greening has not yet been observed in a later clear scene."],
    missing: ["A full post-monsoon observation for the same footprint."],
    alternatives: ["Drought stress", "Understory moisture change"],
    next: "Re-check the same footprint after the next clear post-monsoon acquisition before any escalation.",
  },
  SUSPECTED_PHYSICAL_REMOVAL: {
    supporting: ["Persistent, spatially coherent decline over more than one clear observation.", "Patch boundary aligns with a straight edge rather than a natural canopy gap."],
    contradicting: ["No independent high-resolution or field observation exists for the footprint."],
    missing: ["Field verification", "Matching permission record", "Higher-resolution imagery"],
    alternatives: ["Severe pruning", "Construction clearance", "Storm damage followed by clearance"],
    next: "Request field verification and check the applicable permission records with the competent authority.",
  },
  STORM: {
    supporting: ["Patch shape is irregular and clustered, consistent with windthrow.", "Decline coincides with a reported high-wind period in the regional record."],
    contradicting: ["Optical evidence alone cannot separate storm damage from subsequent clearance."],
    missing: ["Damage assessment record from the managing authority"],
    alternatives: ["Natural tree fall", "Post-storm clearance"],
    next: "Confirm with the managing authority whether a storm damage record exists for the site.",
  },
  FIRE: {
    supporting: ["NBR decline exceeds NDVI decline in the same footprint, which is the expected burn signature."],
    contradicting: ["No active-fire record has been checked for the date."],
    missing: ["Fire incident record", "Sentinel-1 corroboration"],
    alternatives: ["Dry-season senescence", "Grass-layer burning without canopy loss"],
    next: "Check the fire incident record for the date and re-test the NBR anomaly in the next clear scene.",
  },
  DROUGHT: {
    supporting: ["NDMI declined alongside NDVI, indicating a moisture-driven rather than structural change."],
    contradicting: ["The decline is larger than the zone's seasonal moisture baseline."],
    missing: ["Rainfall anomaly series for the zone", "Post-rainfall observation"],
    alternatives: ["Irrigation change", "Vegetation stress from pests"],
    next: "Pull the NASA POWER rainfall series for the zone and re-evaluate after the next rainfall event.",
  },
  VEGETATION_STRESS: {
    supporting: ["Gradual decline without a sharp canopy edge.", "NDMI anomaly indicates reduced moisture."],
    contradicting: ["Stress can precede canopy loss, so structural change cannot be ruled out."],
    missing: ["Ground assessment of crown condition"],
    alternatives: ["Drought", "Pest or disease outbreak", "Root-zone disturbance from construction"],
    next: "Request a field crown-condition assessment; monitor the next two observations.",
  },
  CONSTRUCTION: {
    supporting: ["Decline adjacent to a mapped road/construction corridor.", "Change footprint is geometric and aligned with parcel edges."],
    contradicting: ["No construction permit or works record has been verified."],
    missing: ["Works permit record", "Site photographs"],
    alternatives: ["Pruning for utilities", "Clearance for road widening"],
    next: "Check municipal works records and request site photographs from the ward office.",
  },
  PRUNING: {
    supporting: ["Decline is localised to a street corridor and bounded by individual crowns."],
    contradicting: ["Pruning normally produces partial, not complete, canopy loss."],
    missing: ["Maintenance schedule from the managing body"],
    alternatives: ["Removal", "Storm damage"],
    next: "Verify the maintenance schedule with the managing body before drawing any conclusion.",
  },
  UNKNOWN: {
    supporting: ["A measurable decline is present in the record."],
    contradicting: ["No single explanation is supported by more than one evidence stream."],
    missing: ["Clear post-event observation", "Independent corroboration", "Field verification"],
    alternatives: ["All cause categories remain open"],
    next: "Acquire at least two further clear observations and request field verification.",
  },
};

const demoAuthSpecs = [];
let caseN = 0;
const createdCases = [];

casePlans.forEach((plan, i) => {
  const [environment, cls, cause, authStatus, caseStatus, reviewStatus] = plan;
  const pool = environment === "FOREST" ? forestZones : i % 4 === 3 ? districtZones : urbanZones;
  const zone = pool[i % pool.length];
  const [dLo, dHi] = deltaProfile[cls];
  const delta = between(dLo, dHi);
  const ndviBefore = environment === "FOREST" ? between(0.38, 0.62) : between(0.24, 0.46);
  const ndviAfter = ndviBefore + delta;
  const detection = new Date(Date.UTC(2025, 4 + (i % 12), 3 + ((i * 5) % 25), 6, 30));
  const lastObs = new Date(detection.getTime() + (14 + (i % 6) * 9) * 86400000);
  const areaHa = environment === "FOREST" ? between(1.2, 7.5) : between(0.06, 0.9);
  const obsCount = 2 + (i % 6);
  const persistence = cls === "LIKELY_SEASONAL" ? between(0.05, 0.3) : cls === "NO_SIGNIFICANT_CHANGE" ? between(0, 0.2) : between(0.4, 0.9);
  const corroboration = cls === "SUSPECTED_CANOPY_REMOVAL" ? pick([0, 0, 0.35, 0.55]) : pick([0, 0.15, 0.3]);
  const context = environment === "FOREST" ? between(0.35, 0.7) : between(0.45, 0.8);
  const quality = pick([0.45, 0.6, 0.7, 0.8, 0.85]);
  const dataQuality = quality >= 0.7 ? "GOOD" : quality >= 0.5 ? "MODERATE" : "POOR";
  const evidenceAvail = corroboration >= 0.5 ? "MULTIPLE_SOURCES" : "OPTICAL_ONLY";

  const scored = scoreCase({
    deltaNdvi: delta,
    persistence,
    corroboration,
    context,
    quality,
    observationCount: obsCount,
    dataQuality,
  });

  const id = `case-demo-${String(i + 1).padStart(2, "0")}`;
  const detectionGeometry = squareAround(
    zone.lon + between(-0.004, 0.004),
    zone.lat + between(-0.004, 0.004),
    Math.max(120, Math.sqrt(areaHa * 10000))
  );
  const c = centroidOf(detectionGeometry);

  insertCase.run({
    id,
    case_ref: `DEMO-${environment === "FOREST" ? "F" : "U"}-${String(i + 1).padStart(3, "0")}`,
    zone_id: zone.id,
    district: zone.district,
    environment,
    geometry: JSON.stringify(detectionGeometry),
    lon: c[0],
    lat: c[1],
    detection_date: iso(detection),
    last_observation_date: iso(lastObs),
    affected_area_ha: areaHa,
    ndvi_before: ndviBefore,
    ndvi_after: ndviAfter,
    delta_ndvi: delta,
    observation_class: cls,
    evidence_score: scored.score,
    model_version: scored.modelVersion,
    uncertainty: scored.uncertainty,
    data_quality: dataQuality,
    evidence_availability: evidenceAvail,
    possible_causes: JSON.stringify([cause, ...(cause === "SEASONAL_VARIATION" ? [] : ["SEASONAL_VARIATION", "UNKNOWN"])]),
    authorisation_status: authStatus,
    review_status: reviewStatus,
    case_status: caseStatus,
    created_at: iso(new Date(detection.getTime() + 86400000)),
    updated_at: iso(new Date(lastObs.getTime() + 2 * 86400000)),
  });

  insertDetection.run(
    `det-${id}`,
    id,
    scored.modelVersion,
    JSON.stringify({ D: scored.features.D ?? null, P: scored.features.P ?? null, R: scored.features.R ?? null, S: scored.features.S ?? null, Q: scored.features.Q ?? null, deltaNdvi: delta, observationCount: obsCount, moistureAnomaly: between(-0.25, 0.05) }),
    JSON.stringify(scored.contributions),
    JSON.stringify({ score: scored.score, uncertainty: scored.uncertainty, band: scored.band }),
    JSON.stringify(scored.explanations),
    iso(new Date(lastObs.getTime() + 3 * 3600000))
  );

  // Evidence records reflect only what the demonstration fixture asserts, labelled DEMONSTRATION.
  insertEvidence.run(`${id}-ev-1`, id, "OPTICAL",
    `Sentinel-2 NDVI declined from ${ndviBefore.toFixed(3)} to ${ndviAfter.toFixed(3)} across ${obsCount} clear observations (fixture values).`,
    "Demonstration fixture", iso(detection), cls === "LIKELY_SEASONAL" ? "SUPPORTS_SEASONAL" : "SUPPORTS_DISTURBANCE", 1, iso(detection));
  insertEvidence.run(`${id}-ev-2`, id, "IMAGERY_QUALITY",
    `Scene quality index ${quality.toFixed(2)} (proxy for cloud and valid-pixel share).`,
    "Demonstration fixture", iso(detection), quality >= 0.6 ? "INCONCLUSIVE" : "MISSING", quality, iso(detection));
  insertEvidence.run(`${id}-ev-3`, id, "IMAGERY_QUALITY",
    corroboration >= 0.5
      ? "Independent corroboration recorded (radar or higher-resolution observation)."
      : "No independent corroboration available for this footprint.",
    "Demonstration fixture", iso(lastObs), corroboration >= 0.5 ? "SUPPORTS_DISTURBANCE" : "MISSING", corroboration, iso(lastObs));
  insertEvidence.run(`${id}-ev-4`, id, "CONTEXT",
    "Seasonal baseline for the zone is a 5-year index climatology in the fixture set; real baselines require the ingestion pipeline.",
    "Demonstration fixture", iso(detection), "INCONCLUSIVE", null, iso(detection));

  const cd = causeDetail[cause] ?? causeDetail.UNKNOWN;
  insertAssessment.run(
    `ca-${id}`, id, cause,
    JSON.stringify(cd.supporting), JSON.stringify(cd.contradicting), JSON.stringify(cd.missing),
    JSON.stringify([
      "Demonstration fixture: values are synthetic and cannot support a real conclusion.",
      cls === "SUSPECTED_CANOPY_REMOVAL" ? "Medium-resolution imagery cannot resolve individual trees." : "Seasonal baseline is not yet calibrated for this zone.",
    ]),
    JSON.stringify(cd.alternatives), cd.next,
    "A. Menon (analyst profile)", iso(new Date(lastObs.getTime() + 86400000))
  );

  insertUpdate.run(`${id}-up-1`, id, iso(detection), "system:detector", "STATUS",
    "Potential canopy disturbance recorded by the detection step. Cause and legal status not established.",
    null, "DETECTED");
  insertUpdate.run(`${id}-up-2`, id, iso(new Date(detection.getTime() + 2 * 86400000)), "A. Menon", "NOTE",
    cd.next, "DETECTED", caseStatus);

  if (reviewStatus === "REVIEWED_CONFIRMED" || reviewStatus === "REVIEWED_REJECTED") {
    const decision = reviewStatus === "REVIEWED_CONFIRMED"
      ? (cls === "SUSPECTED_CANOPY_REMOVAL" ? "CONFIRMED" : "CONFIRMED")
      : "REJECTED";
    insertReview.run(
      `hr-${id}`, id, "R. Iyer (reviewer profile)", decision,
      decision === "CONFIRMED"
        ? "Reviewed the optical record and the available context. The disturbance signal is accepted; cause and authorisation remain separate questions."
        : "Signal is consistent with seasonal variation. No disturbance case is carried forward.",
      "UNDER_REVIEW", caseStatus, iso(new Date(lastObs.getTime() + 5 * 86400000))
    );
    insertAudit.run(`audit-${id}-r`, iso(new Date(lastObs.getTime() + 5 * 86400000)), "R. Iyer",
      "REVIEW_RECORDED", "case", id, JSON.stringify({ decision }));
  }

  insertAudit.run(`audit-${id}-c`, iso(new Date(detection.getTime() + 86400000)), "system:detector",
    "CASE_CREATED", "case", id, JSON.stringify({ score: scored.score, model: scored.modelVersion }));

  // Synthetic authorisation test records for cases whose authorisation status implies a check.
  if (authStatus === "VERIFIED_MATCH" || authStatus === "POSSIBLE_MATCH_NEEDS_REVIEW") {
    const authId = `auth-demo-${String(demoAuthSpecs.length + 1).padStart(2, "0")}`;
    const ref = `DEMO/AUTH/2025/${String(demoAuthSpecs.length + 1).padStart(3, "0")}`;
    insertAuth.run({
      id: authId,
      ref,
      authority: "SYNTHETIC TEST RECORD — not an official Delhi Forest Department permission",
      site: zone.name,
      district: zone.district,
      geometry: JSON.stringify(squareAround(c[0], c[1], Math.max(150, Math.sqrt(areaHa * 10000) * 1.4))),
      lon: c[0],
      lat: c[1],
      area: areaHa * 1.3,
      trees: environment === "URBAN" ? 4 + (i % 9) : null,
      pdate: iso(new Date(detection.getTime() - 20 * 86400000)),
      vfrom: iso(new Date(detection.getTime() - 10 * 86400000)),
      vto: iso(new Date(detection.getTime() + 60 * 86400000)),
      activity: environment === "URBAN" ? "Pruning / removal of identified trees under test conditions" : "Test-only record",
      conditions: "Demonstration fixture. No legal effect, no verification against a primary source.",
      vsource: "Synthetic fixture created by seed-demo.mjs",
      by: authStatus === "VERIFIED_MATCH" ? "R. Iyer (reviewer profile)" : null,
      at: iso(new Date(lastObs.getTime() + 3 * 86400000)),
    });
    demoAuthSpecs.push(authId);
    insertCheck.run(
      `cac-${id}`, id, authId,
      authStatus === "VERIFIED_MATCH" ? "VERIFIED_MATCH" : "POSSIBLE_MATCH",
      between(20, 90), between(55, 95),
      "R. Iyer (reviewer profile)", iso(new Date(lastObs.getTime() + 3 * 86400000)),
      authStatus === "VERIFIED_MATCH"
        ? "Fixture record overlaps the footprint and period. In a real workflow this requires verification against a primary source, which this system cannot do automatically."
        : "Fixture overlap is partial. A reviewer must confirm whether the scope covers the observed area."
    );
    insertAudit.run(`audit-${id}-a`, iso(new Date(lastObs.getTime() + 3 * 86400000)), "R. Iyer",
      "AUTHORISATION_CHECK", "case", id, JSON.stringify({ outcome: authStatus }));
  }

  // Labels for the research lab (demonstration labels only).
  let label = "UNCERTAIN";
  if (["SUSPECTED_CANOPY_REMOVAL", "POSSIBLE_NATURAL_DISTURBANCE"].includes(cls)) label = "DISTURBANCE";
  else if (["LIKELY_SEASONAL", "NO_SIGNIFICANT_CHANGE"].includes(cls)) label = "NO_DISTURBANCE";
  // Two fixture labels deliberately disagree with the detection class so the evaluation
  // harness sees false positives/negatives instead of a trivially separable toy problem.
  const conflict = i === 5 || i === 8;
  if (conflict) label = label === "DISTURBANCE" ? "NO_DISTURBANCE" : "DISTURBANCE";
  insertLabel.run(
    `label-${id}`, id, label,
    conflict ? "REVIEWED_IMAGERY" : "DEMONSTRATION_FIXTURE",
    "seed-demo", iso(NOW),
    conflict
      ? "Fixture label intentionally conflicts with the detection class to exercise the evaluation harness (simulated reviewer disagreement)."
      : "Label derived from the synthetic class assigned to this fixture."
  );

  createdCases.push({ id, environment, cls, label, cause, ...scored });
  caseN++;
});

/* ------------------------------------------------------------------ referrals */
const insertReferral = db.prepare(`INSERT INTO referrals
  (id,case_id,organisation_id,status,channel,created_at,sent_at,acknowledged_at,notes)
  VALUES (?,?,?,?,?,?,?,?,?)`);
const referredCase = createdCases.find((c) => c.label === "DISTURBANCE");
if (referredCase) {
  insertReferral.run("ref-demo-1", referredCase.id, "org-sandbox", "TEST_SENT", "SIMULATED",
    iso(NOW), iso(NOW), null,
    "Delivered to the local simulation sink only. No external organisation was contacted.");
  insertUpdate.run("up-ref-1", referredCase.id, iso(NOW), "A. Menon", "REFERRAL",
    "Referral simulated to the local sandbox. Real referrals require recorded consent and are disabled for every directory entry.",
    "UNDER_REVIEW", "REFERRED_TO_AUTHORITY");
  insertAudit.run("audit-ref-1", iso(NOW), "A. Menon", "REFERRAL_SIMULATED", "case", referredCase.id,
    JSON.stringify({ organisation: "org-sandbox", channel: "SIMULATED" }));
}

/* ------------------------------------------------------------------ restoration */
const restorationSites = [
  {
    id: "site-demo-1", name: "Ridge compartment recovery plot (demo)", caseId: createdCases[0].id,
    zoneId: "zone-frst-01", env: "FOREST", area: 2.4, activity: "Assisted natural regeneration, pit planting",
    date: "2025-09-12", planted: 480, species: "Prosopis juliflora removal, native Acacia/Dalbergia mix",
  },
  {
    id: "site-demo-2", name: "Urban park replanting block (demo)", caseId: createdCases[3].id,
    zoneId: "zone-urbn-01", env: "URBAN", area: 0.35, activity: "Compensatory replanting",
    date: "2025-10-04", planted: 60, species: "Neem, Peepal, Amaltas",
  },
];
const insertSite = db.prepare(`INSERT INTO restoration_sites
  (id,name,case_id,zone_id,district,environment,geometry,centroid_lon,centroid_lat,disturbance_date,area_ha,activity,
   activity_date,planted_count,planted_species,verification_status,data_provenance,notes,created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insertRO = db.prepare(`INSERT INTO restoration_observations
  (id,site_id,observed_at,source,indicator_label,ndvi,ndmi,canopy_cover_pct,ground_observation,quality,data_provenance)
  VALUES (?,?,?,?,?,?,?,?,?,?, 'DEMONSTRATION')`);

restorationSites.forEach((s, si) => {
  const zone = zones.find((z) => z.id === s.zoneId) ?? forestZones[0];
  const geom = JSON.stringify(squareAround(zone.lon, zone.lat, Math.max(120, Math.sqrt(s.area * 10000))));
  const c = centroidOf(JSON.parse(geom));
  insertSite.run(s.id, s.name, s.caseId, zone.id, zone.district, s.env, geom, c[0], c[1], "2025-06-18",
    s.area, s.activity, s.date, s.planted, s.species, "UNVERIFIED", "DEMONSTRATION",
    "Demonstration restoration record. Planting counts are not surviving-tree counts and no field verification exists.", NOW);
  for (let k = 0; k < 5; k++) {
    const obsDate = new Date(Date.UTC(2025, 6 + k * 2, 12));
    const recovery = 0.16 + k * 0.035;
    insertRO.run(
      `${s.id}-obs-${k + 1}`, s.id, iso(obsDate),
      "Demonstration fixture",
      "vegetation recovery indicator",
      Number(recovery.toFixed(3)), Number((0.05 + k * 0.02).toFixed(3)), Number((18 + k * 4.5).toFixed(1)),
      k === 4 ? "No ground observation recorded." : null,
      k < 2 ? "POOR" : "MODERATE"
    );
  }
});

/* ------------------------------------------------------------------ research */
const insertDataset = db.prepare(`INSERT INTO datasets
  (id,name,version,description,region,label_count,data_provenance,created_at) VALUES (?,?,?,?,?,?,?,?)`);
insertDataset.run("ds-demo-labels", "Delhi demonstration label set", "v0.1",
  "Synthetic labels generated with the demonstration cases. Useful for exercising the evaluation harness only; metrics computed on this set are not scientific results.",
  "IN-DL", createdCases.filter((c) => c.label !== "UNCERTAIN").length, "DEMONSTRATION", NOW);

const experiments = [
  ["exp-1", "B1", "NDVI-only baseline", "ndvi-threshold-v0"],
  ["exp-2", "B2", "NDVI + NDMI baseline", "ndvi-ndmi-v0"],
  ["exp-3", "B3", "Multi-temporal persistence baseline", "multitemporal-v0"],
  ["exp-4", "TE", "TREE-EVIDENCE v0.1 (experimental)", "tree-evidence-0.1-experimental"],
];
const insertExp = db.prepare(`INSERT INTO experiments
  (id,code,name,model_version,dataset_id,status,notes,created_at) VALUES (?,?,?,?,?,?,?,?)`);
const insertEval = db.prepare(`INSERT INTO evaluation_runs
  (id,experiment_id,split,sample_size,metrics,confusion,per_class,is_baseline,data_provenance,created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?)`);

const labelled = createdCases.filter((c) => c.label === "DISTURBANCE" || c.label === "NO_DISTURBANCE");
const predictions = {
  "exp-1": (c) => c.features.D ?? 0,
  "exp-2": (c) => 0.65 * (c.features.D ?? 0) + 0.35 * Math.max(0, Math.min(1, -(c.moisture ?? 0.1) / 0.4)),
  "exp-3": (c) => 0.6 * (c.features.D ?? 0) + 0.4 * (c.features.P ?? 0),
  "exp-4": (c) => c.score,
};

// A moisture anomaly per case is stored in detection_results; read it back for the NDVI+NDMI baseline.
const moistureByCase = {};
for (const c of createdCases) {
  const row = db.prepare("SELECT features FROM detection_results WHERE case_id=?").get(c.id);
  if (row) moistureByCase[c.id] = JSON.parse(row.features).moistureAnomaly ?? 0;
}
createdCases.forEach((c) => (c.moisture = moistureByCase[c.id] ?? 0));

experiments.forEach(([id, code, name]) => {
  insertExp.run(id, code, name, predictions[id] ? "see-run" : null, "ds-demo-labels", "COMPLETE",
    "Evaluation executed on the demonstration label set. Replace with reviewed labels before drawing any research conclusion.", NOW);
  const splits = [
    ["ALL", labelled],
    ["FOREST", labelled.filter((c) => c.environment === "FOREST")],
    ["URBAN", labelled.filter((c) => c.environment === "URBAN")],
  ];
  splits.forEach(([split, rows]) => {
    if (!rows.length) return;
    const samples = rows.map((c) => ({ predicted: predictions[id](c), actual: c.label }));
    const res = evaluateBinary(samples, 0.5);
    const perClass = {
      disturbance: rows.filter((c) => c.label === "DISTURBANCE").length,
      noDisturbance: rows.filter((c) => c.label === "NO_DISTURBANCE").length,
    };
    insertEval.run(
      `eval-${id}-${split.toLowerCase()}`, id, split, res.sampleSize,
      JSON.stringify({ ...res.metrics, threshold: res.threshold, excludedUncertain: res.excludedUncertain }),
      JSON.stringify(res.confusion), JSON.stringify(perClass), id === "exp-1" ? 1 : 0, "DEMONSTRATION", NOW
    );
  });
});

/* ------------------------------------------------------------------ ingest run record */
db.prepare(`INSERT OR IGNORE INTO ingest_runs (id,pipeline,started_at,finished_at,status,scenes_found,scenes_processed,message,config)
  VALUES (?,?,?,?,?,?,?,?,?)`).run(
  "ingest-0", "sentinel2_delhi", "2026-11-01T00:00:00Z", "2026-11-01T00:00:01Z", "BLOCKED", 0, 0,
  "Initial database state: the Sentinel-2 pipeline had not been executed when this database was built. Run `npm run pipeline:run` to ingest real observations.",
  JSON.stringify({ region: "IN-DL", bbox: [76.83, 28.4, 77.35, 28.89] })
);

db.prepare(`INSERT OR IGNORE INTO audit_events (id,at,actor,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?,?,?)`).run(
  "audit-seed", NOW, "seed-demo", "DATABASE_BUILT", "system", "db", JSON.stringify({ zones: zones.length, cases: createdCases.length })
);

db.close();
console.log("VAN-RAKSHA database built.");
console.log(`  regions: ${districts.features.length + 1} (real boundaries)`);
console.log(`  zones:   ${zones.length} (${forestZones.length} forest, ${zones.filter((z) => z.environment === "URBAN").length} urban)`);
console.log(`  demonstration cases: ${createdCases.length}`);
console.log("  all synthetic records are marked data_provenance='DEMONSTRATION'");

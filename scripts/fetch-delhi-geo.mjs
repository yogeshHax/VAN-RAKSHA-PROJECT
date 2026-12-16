/**
 * VAN-RAKSHA — geographic data acquisition
 *
 * Downloads genuine public geographic data for the Delhi monitoring region and
 * writes it, with provenance metadata, into public/geo/.
 *
 * Sources:
 *  - geoBoundaries (gbOpen IND ADM1)  — Delhi NCT outline, ODbL 1.0
 *  - OpenStreetMap via Nominatim      — Delhi district boundaries, ODbL 1.0
 *  - OpenStreetMap via Overpass API   — parks / forest / protected areas, ODbL 1.0
 *
 * Rate limits are respected (Nominatim policy: <= 1 request/second, identifying UA).
 *
 * Usage: node scripts/fetch-delhi-geo.mjs [--refresh]
 */
import fs from "node:fs";
import path from "node:path";

const OUT_DIR = path.join(process.cwd(), "public", "geo");
const CACHE_DIR = path.join(process.cwd(), "data", "cache");
const UA = "VAN-RAKSHA-research/0.1 (local environmental monitoring platform; ODbL attribution)";
const BBOX = "28.30,76.80,28.90,77.40"; // minLat,minLon,maxLat,maxLon — NCT Delhi and immediate surrounds

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, { tries = 3, asText = true } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return asText ? await res.text() : res;
    } catch (e) {
      lastErr = e;
      await sleep(2000 * (i + 1));
    }
  }
  throw lastErr;
}

function writeJson(name, obj) {
  const p = path.join(OUT_DIR, name);
  fs.writeFileSync(p, JSON.stringify(obj));
  console.log(`  wrote ${name} (${(fs.statSync(p).size / 1024).toFixed(1)} KB)`);
}

/** 1. Delhi NCT outline — geoBoundaries ADM1 */
async function fetchNct() {
  console.log("→ Delhi NCT outline (geoBoundaries IND ADM1)");
  const raw = JSON.parse(
    await get("https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/IND/ADM1/geoBoundaries-IND-ADM1_simplified.geojson")
  );
  const dl = raw.features.find((f) => f.properties.shapeISO === "IN-DL");
  if (!dl) throw new Error("Delhi (IN-DL) not found in ADM1 release");
  writeJson("delhi-nct.geojson", {
    type: "FeatureCollection",
    features: [{ ...dl, properties: { name: "NCT of Delhi", level: "state", iso: "IN-DL" } }],
    metadata: {
      source: "geoBoundaries gbOpen IND ADM1 (boundaryID 1811400B23625213884851, year 2021)",
      licence: "Open Data Commons Open Database License 1.0",
      attribution: "geoBoundaries (William & Mary geoLab), source data Pathways Data / lgdirectory.gov.in",
      retrieved: new Date().toISOString().slice(0, 10),
    },
  });
  return dl;
}

/** 2. Districts — OpenStreetMap administrative relations via Nominatim */
const DISTRICTS = [
  "Central Delhi",
  "East Delhi",
  "New Delhi",
  "North Delhi",
  "North East Delhi",
  "North West Delhi",
  "Shahdara",
  "South Delhi",
  "South East Delhi",
  "South West Delhi",
  "West Delhi",
];

async function fetchDistricts() {
  console.log("→ District boundaries (OpenStreetMap via Nominatim)");
  const features = [];
  for (const name of DISTRICTS) {
    const q = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      name + ", Delhi, India"
    )}&format=json&polygon_geojson=1&limit=3&featuretype=settlement`;
    const results = JSON.parse(await get(q));
    const hit = results.find(
      (r) => r.class === "boundary" && r.geojson && /Polygon/.test(r.geojson.type)
    );
    if (!hit) {
      console.warn(`  ! no boundary polygon for ${name}`);
      await sleep(1200);
      continue;
    }
    features.push({
      type: "Feature",
      geometry: hit.geojson,
      properties: {
        name: hit.name || name,
        level: "district",
        osm_type: hit.osm_type,
        osm_id: hit.osm_id,
        display_name: hit.display_name,
      },
    });
    console.log(`  ✓ ${name} (osm ${hit.osm_type}/${hit.osm_id})`);
    await sleep(1300); // Nominatim usage policy
  }
  writeJson("delhi-districts.geojson", {
    type: "FeatureCollection",
    features,
    metadata: {
      source: "OpenStreetMap administrative boundaries (admin_level 5/6) via Nominatim",
      licence: "Open Data Commons Open Database License 1.0",
      attribution: "© OpenStreetMap contributors",
      retrieved: new Date().toISOString().slice(0, 10),
    },
  });
}

/** 3. Parks, forests, protected areas — OSM Overpass API */
const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

async function fetchGreenspaces() {
  console.log("→ Parks, forests and protected areas (OpenStreetMap via Overpass)");
  const query = `[out:json][timeout:180];
(
  way["leisure"="park"](${BBOX});
  relation["leisure"="park"](${BBOX});
  way["landuse"="forest"](${BBOX});
  relation["landuse"="forest"](${BBOX});
  way["natural"="wood"](${BBOX});
  relation["natural"="wood"](${BBOX});
  way["boundary"="protected_area"](${BBOX});
  relation["boundary"="protected_area"](${BBOX});
  way["leisure"="garden"](${BBOX});
  way["landuse"="grass"](${BBOX});
);
out geom;`;

  let data = null;
  for (const host of OVERPASS) {
    for (let attempt = 0; attempt < 2 && !data; attempt++) {
      try {
        console.log(`  · ${host} (attempt ${attempt + 1})`);
        const res = await fetch(host, {
          method: "POST",
          headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(200000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.elements?.length) data = json;
      } catch (e) {
        console.warn(`    ! ${e.message}`);
        await sleep(4000);
      }
    }
    if (data) break;
  }
  if (!data) {
    console.warn("  ! Overpass unavailable — greenspace layer not written this run");
    return;
  }

  const features = [];
  const toPoly = (geometry) => {
    const ring = [];
    for (const p of geometry) if (p.lat !== undefined && (ring.length === 0 || ring[ring.length - 1][0] !== p.lon || ring[ring.length - 1][1] !== p.lat)) ring.push([p.lon, p.lat]);
    if (ring.length < 4) return null;
    ring.push(ring[0]);
    return { type: "Polygon", coordinates: [ring] };
  };
  for (const el of data.elements) {
    const tags = el.tags || {};
    if (el.type !== "way" || !el.geometry) continue;
    const geom = toPoly(el.geometry);
    if (!geom) continue;
    features.push({
      type: "Feature",
      geometry: geom,
      properties: {
        name: tags.name || null,
        name_hi: tags["name:hi"] || null,
        kind: tags.boundary === "protected_area" ? "protected_area" : tags.landuse === "forest" || tags.natural === "wood" ? "forest" : tags.leisure === "garden" ? "garden" : tags.landuse === "grass" ? "grass" : "park",
        protection_title: tags.protection_title || null,
        operator: tags.operator || null,
        osm_id: el.id,
      },
    });
  }
  writeJson("delhi-greenspaces.geojson", {
    type: "FeatureCollection",
    features,
    metadata: {
      source: "OpenStreetMap via Overpass API (leisure=park, landuse=forest, natural=wood, boundary=protected_area, leisure=garden, landuse=grass)",
      licence: "Open Data Commons Open Database License 1.0",
      attribution: "© OpenStreetMap contributors",
      retrieved: new Date().toISOString().slice(0, 10),
      featureCount: features.length,
    },
  });
  console.log(`  ✓ ${features.length} polygons`);
}

const only = process.argv.slice(2);
const main = async () => {
  const t0 = Date.now();
  try {
    if (!only.length || only.includes("nct")) await fetchNct();
    if (!only.length || only.includes("districts")) await fetchDistricts();
    if (!only.length || only.includes("greens")) await fetchGreenspaces();
    console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s → public/geo/`);
  } catch (e) {
    console.error("FAILED:", e.message);
    process.exit(1);
  }
};
main();

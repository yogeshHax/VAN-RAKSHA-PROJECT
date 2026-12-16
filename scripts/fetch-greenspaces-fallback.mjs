/**
 * Greenspace acquisition fallback.
 *
 * Overpass API mirrors reject or time out on whole-city greenspace extraction, so this
 * script retrieves the real OSM polygons for a set of individually named Delhi forests,
 * sanctuaries, biodiversity parks and public gardens through Nominatim.
 *
 * Coverage is deliberately recorded as PARTIAL: this is not a complete Delhi tree-cover
 * inventory, and the interface must say so.
 *
 * Usage: node scripts/fetch-greenspaces-fallback.mjs
 */
import fs from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), "public", "geo", "delhi-greenspaces.geojson");
const UA = "VAN-RAKSHA-research/0.1 (local environmental monitoring platform; ODbL attribution)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Real, publicly documented Delhi greenspaces. kind is our analysis class, not an official legal status.
const PLACES = [
  ["Delhi Ridge", "forest", "Ridge forest complex — multiple contiguous segments in OSM"],
  ["Sanjay Van", "forest", "City forest, South Delhi"],
  ["Asola Bhatti Wildlife Sanctuary", "protected_area", "Wildlife sanctuary, Southern Ridge"],
  ["Aravalli Biodiversity Park", "forest", "Biodiversity park on the Aravalli ridge"],
  ["Yamuna Biodiversity Park", "forest", "Biodiversity park, Yamuna floodplain"],
  ["Okhla Bird Sanctuary", "protected_area", "Protected wetland and woodland, Yamuna"],
  ["Lodhi Garden", "park", "Heritage park, Central Delhi"],
  ["Nehru Park", "park", "Public park, Chanakyapuri"],
  ["Deer Park", "park", "Public park, Hauz Khas"],
  ["Garden of Five Senses", "park", "Public garden, Said-ul-Ajaib"],
  ["Sunder Nursery", "park", "Heritage park, Nizamuddin"],
  ["Buddha Jayanti Park", "park", "Public park, Ridge Road"],
  ["Kamla Nehru Ridge", "forest", "Northern Ridge forest"],
  ["Central Ridge Reserve Forest", "protected_area", "Reserved forest, Central Ridge"],
  ["Tughlaqabad Reserve Forest", "protected_area", "Reserved forest, Southern Delhi"],
  ["Rajokri Protected Forest", "protected_area", "Protected forest, South West Delhi"],
];

async function get(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const features = [];
const found = [];
const missed = [];

for (const [name, kind, note] of PLACES) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
    name + ", Delhi, India"
  )}&format=json&polygon_geojson=1&limit=5`;
  try {
    const results = await get(url);
    const polys = results.filter((r) => r.geojson && /Polygon/.test(r.geojson.type));
    if (!polys.length) {
      missed.push(name);
      console.log(`  ! no polygon: ${name}`);
      await sleep(1200);
      continue;
    }
    let added = 0;
    for (const r of polys) {
      // Only keep polygons anchored in the Delhi region; Nominatim can return distant namesakes.
      const b = r.boundingbox?.map(Number) ?? [];
      // Nominatim boundingbox order is [south, north, west, east].
      const inDelhi = b.length === 4 && b[0] > 28.1 && b[1] < 29.0 && b[2] > 76.6 && b[3] < 77.7;
      if (!inDelhi) continue;
      features.push({
        type: "Feature",
        geometry: r.geojson,
        properties: {
          name: r.name || name,
          requested_name: name,
          kind,
          note,
          osm_type: r.osm_type,
          osm_id: r.osm_id,
          osm_class: r.class,
          osm_type_tag: r.type,
          display_name: r.display_name,
        },
      });
      added++;
    }
    if (added) {
      found.push(`${name} (${added})`);
      console.log(`  ✓ ${name}: ${added} polygon(s)`);
    } else {
      missed.push(name);
      console.log(`  ! outside Delhi bbox: ${name}`);
    }
  } catch (e) {
    missed.push(name);
    console.log(`  ! ${name}: ${e.message}`);
  }
  await sleep(1300);
}

fs.writeFileSync(
  OUT,
  JSON.stringify({
    type: "FeatureCollection",
    features,
    metadata: {
      source: "OpenStreetMap via Nominatim (selected named greenspaces)",
      licence: "Open Data Commons Open Database License 1.0",
      attribution: "© OpenStreetMap contributors",
      retrieved: new Date().toISOString().slice(0, 10),
      coverage: "PARTIAL",
      coverageNote:
        "Overpass API whole-city extraction was unavailable when this dataset was captured. This layer contains named Delhi forests, sanctuaries, biodiversity parks and public gardens only. It is not a complete tree-cover inventory and must not be read as one.",
      featureCount: features.length,
      found,
      missed,
    },
  })
);
console.log(`\nWrote ${features.length} polygons → ${path.relative(process.cwd(), OUT)}`);
console.log(`Found ${found.length}/${PLACES.length} places; missing: ${missed.join(", ") || "none"}`);

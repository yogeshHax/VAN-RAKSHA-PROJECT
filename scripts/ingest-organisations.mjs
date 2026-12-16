/**
 * Ingest the Delhi environmental organisation directory.
 *
 * What is real here:
 *  - every organisation and address comes from data/organisations-delhi.json, compiled from the
 *    organisation's own site or an official government page (source_url is stored);
 *  - each source page is refetched, and the public email is only marked "confirmed on source"
 *    when that address actually appears in the fetched HTML;
 *  - coordinates come from OpenStreetMap Nominatim for the recorded address. Failed lookups stay
 *    NULL and are labelled UNAVAILABLE — no coordinate is invented.
 *
 * The script is idempotent: it can be re-run to re-check contacts without duplicating rows.
 * Existing rows are matched by normalised name, so the hand-entered reference entries are updated
 * rather than replaced.
 *
 * Usage: node scripts/ingest-organisations.mjs [--skip-geocode] [--skip-fetch]
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const DB_PATH = process.env.VANRAKSHA_DB ?? path.join(ROOT, "data", "van-raksha.db");
const SEED = path.join(ROOT, "data", "organisations-delhi.json");
const CACHE_DIR = path.join(ROOT, "data", "cache");
const GEO_CACHE = path.join(CACHE_DIR, "geocode-nominatim-v2.json");

const args = new Set(process.argv.slice(2));
const SKIP_GEO = args.has("--skip-geocode");
const SKIP_FETCH = args.has("--skip-fetch");
const NOW = new Date().toISOString();
const UA = "VAN-RAKSHA/0.1 (student environmental monitoring project; contact: local operator)";

fs.mkdirSync(CACHE_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

const ORG_COLUMNS = {
  address: "TEXT",
  district: "TEXT",
  latitude: "REAL",
  longitude: "REAL",
  public_email: "TEXT",
  public_phone: "TEXT",
  activities: "TEXT",
  tree_experience: "TEXT",
  government_relationship: "TEXT",
  registration: "TEXT",
  source_url: "TEXT",
  sources: "TEXT",
  verification_status: "TEXT",
  contact_status: "TEXT",
  relevance_confidence: "TEXT",
  geocode_quality: "TEXT",
  geocoded_at: "TEXT",
  coordinate_precision: "TEXT",          // STREET | NEIGHBOURHOOD | POSTCODE | DISTRICT | UNAVAILABLE
  coordinate_uncertainty_m: "INTEGER",   // conservative radius around the stored point
  geocode_query: "TEXT",
  geocode_match: "TEXT",
};

// --- idempotent migration ---------------------------------------------------------------
const existingCols = new Set(db.prepare("PRAGMA table_info(organisations)").all().map((c) => c.name));
for (const [name, type] of Object.entries(ORG_COLUMNS)) {
  if (!existingCols.has(name)) db.exec(`ALTER TABLE organisations ADD COLUMN ${name} ${type}`);
}
db.exec(fs.readFileSync(path.join(ROOT, "db", "schema.sql"), "utf8"));

// --- helpers ---------------------------------------------------------------------------
const normName = (s) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

function decodeEntities(html) {
  return html
    .replace(/&#64;|&commat;/g, "@")
    .replace(/&#46;/g, ".")
    .replace(/&amp;/g, "&");
}

/** Fetch a page and report whether a public email appears in it (plain or obfuscated). */
async function checkContact(org) {
  if (SKIP_FETCH || !org.email) return { status: null, http: null, found: null, note: "fetch skipped" };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    const res = await fetch(org.source_url, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": UA, Accept: "text/html,*/*" },
    });
    clearTimeout(timer);
    const html = decodeEntities(await res.text());
    const plain = org.email.toLowerCase();
    const at = plain.replace("@", "[at]").replace(/\./g, "[dot]");
    const found = html.toLowerCase().includes(plain) || html.toLowerCase().includes(at);
    return {
      status: res.status,
      http: res.status,
      found,
      note: found
        ? `Email ${org.email} appears on the fetched source page.`
        : `Page fetched (HTTP ${res.status}) but ${org.email} did not appear in the HTML; the address remains unconfirmed.`,
    };
  } catch (err) {
    return { status: null, http: null, found: false, note: `Source page could not be fetched: ${err.name}: ${err.message}` };
  }
}

function readGeoCache() {
  try {
    return JSON.parse(fs.readFileSync(GEO_CACHE, "utf8"));
  } catch {
    return {};
  }
}
const geoCache = readGeoCache();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Precision tiers. The uncertainty radius is a conservative statement of how far the stored point
 * may be from the organisation's actual address. It is shown next to every distance, so a distance
 * from a PIN-code centroid is never presented like a street-level distance.
 */
const PRECISION = {
  STREET: { rank: 4, uncertaintyM: 250 },
  NEIGHBOURHOOD: { rank: 3, uncertaintyM: 800 },
  POSTCODE: { rank: 2, uncertaintyM: 2000 },
  DISTRICT: { rank: 1, uncertaintyM: 5000 },
  UNAVAILABLE: { rank: 0, uncertaintyM: null },
};

const DELHI = { south: 28.2, north: 29.02, west: 76.72, east: 77.62 };
const CITY_WORDS = /^(new delhi|delhi|north delhi|south delhi|east delhi|west delhi|central delhi|north east delhi|north west delhi|south east delhi|south west delhi|india)$/i;
const UNIT_WORDS = /^(h\.? ?no\.?|house|flat|floor|ground floor|second floor|third floor|basement|block|ward|plot|shop|unit|room|pocket|sector|phase|part|extension)\b/i;

function classifyPlace(row) {
  const cls = String(row.class ?? "");
  const type = String(row.type ?? "");
  const addrType = String(row.addresstype ?? "");
  if (["house", "building"].includes(addrType)) return "STREET";
  if (["building", "amenity", "shop", "office", "tourism"].includes(cls)) return "STREET";
  if (cls === "highway" || ["road", "residential", "tertiary", "secondary", "primary", "service", "living_street", "pedestrian"].includes(type)) {
    return "STREET";
  }
  if (["neighbourhood", "suburb", "quarter", "locality", "hamlet", "village", "isolated_dwelling"].includes(addrType)) {
    return "NEIGHBOURHOOD";
  }
  if (["neighbourhood", "suburb", "quarter", "locality", "hamlet", "village"].includes(type)) return "NEIGHBOURHOOD";
  // A named railway station is a landmark inside the locality, not the organisation's address.
  if (cls === "railway" && type === "station") return "NEIGHBOURHOOD";
  if (addrType === "postcode" || type === "postcode") return "POSTCODE";
  if (["city", "town", "administrative", "county", "state_district", "district"].includes(addrType)) return "DISTRICT";
  return null;
}

function insideDelhi(row) {
  const lat = Number(row.lat);
  const lon = Number(row.lon);
  return lat >= DELHI.south && lat <= DELHI.north && lon >= DELHI.west && lon <= DELHI.east;
}

async function geocodeRows(kind, value) {
  const key = kind === "postcode" ? `postcode:${value}` : value.toLowerCase();
  if (key in geoCache) return geoCache[key];
  const base = "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in";
  const url = kind === "postcode" ? `${base}&postalcode=${encodeURIComponent(value)}` : `${base}&q=${encodeURIComponent(value)}`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!res.ok) return null;
    const raw = await res.json();
    const rows = (Array.isArray(raw) ? raw : []).slice(0, 5).map((r) => ({
      lat: Number(r.lat),
      lon: Number(r.lon),
      display: r.display_name,
      class: r.class,
      type: r.type,
      addresstype: r.addresstype,
      postcode: r.address?.postcode ?? null,
      importance: r.importance ?? null,
    }));
    geoCache[key] = rows;
    fs.writeFileSync(GEO_CACHE, JSON.stringify(geoCache, null, 1));
    return rows;
  } catch {
    return null;
  }
}

/**
 * Choose the most precise acceptable result. A result with a different PIN code from the address
 * is rejected: that usually means the name matched a same-named place in another part of Delhi.
 */
function pickResult(rows, orgPin, orgDistrict) {
  if (!Array.isArray(rows)) return null;
  let best = null;
  for (const row of rows) {
    if (!insideDelhi(row)) continue;
    if (["bus_stop", "subway_entrance", "bus_station", "tram_stop"].includes(row.type)) continue;
    const precision = classifyPlace(row);
    if (!precision) continue;
    const postcodeMatch = Boolean(orgPin && row.postcode && String(row.postcode) === String(orgPin));
    // A conflicting PIN code is a wrong-place match: drop it. District labels are not used to
    // filter, because the published address district and OSM's boundary name often disagree at
    // the edges, and that rejection removed correct neighbourhood matches.
    if (orgPin && row.postcode && !postcodeMatch) continue;
    const score = PRECISION[precision].rank * 10 + (postcodeMatch ? 5 : 0);
    if (!best || score > best.score) best = { row, precision, score };
  }
  return best;
}

function geocodeAttempts(org) {
  const parts = org.address
    .split(",")
    .map((s) => s.replace(/\b11\d{4}\b/g, "").trim())
    .filter(Boolean);
  const pin = (org.address.match(/\b(11\d{4})\b/) ?? [])[1] ?? null;
  // Only components with a real name are localities. House numbers, floors and fragments like
  // "Pocket 6" or "Sector 5" alone match the wrong place, so they are skipped.
  const baseLocalities = [...new Set(parts)]
    .filter((p) => !CITY_WORDS.test(p) && !UNIT_WORDS.test(p) && !/^\d+[a-z]?$/i.test(p))
    .filter((p) => /[a-z]{4,}/i.test(p))
    .reverse()
    .slice(0, 3)
    .map((p) =>
      p
        .replace(/^village\s+/i, "")
        .replace(/-/g, " ")
        .replace(/\s+/g, " ")
    );
  // "Lajpat Nagar III" does not resolve, but "Lajpat Nagar" does. Offer both, most specific first.
  const localities = baseLocalities.flatMap((p) => {
    const stripped = p.replace(/\s+(I{1,3}|IV|V|VI)$/i, "").trim();
    return stripped && stripped !== p ? [p, stripped] : [p];
  });
  return {
    pin,
    attempts: [
      ...localities.map((locality) => ({ kind: "query", value: `${locality}, Delhi, India` })),
      ...(pin ? [{ kind: "postcode", value: pin }] : []),
      { kind: "query", value: `${org.district ?? "Delhi"}, Delhi, India` },
    ],
  };
}

function relevance(org) {
  const text = [org.tree_experience, ...(org.activities ?? [])].join(" ").toLowerCase();
  if (/(tree|forest|afforest|plantation|canopy|miyawaki|sapling|rewild)/.test(text)) return "HIGH";
  if (/(biodiversity|habitat|wildlife|environment|ecological|conservation|river)/.test(text)) return "MEDIUM";
  return "LOW";
}

function upsertOrg(org) {
  const all = db.prepare("SELECT id, name FROM organisations").all();
  const existing = all.find((o) => normName(o.name) === normName(org.name));
  const id = existing?.id ?? `org-${slug(org.name)}`;
  const contact = org.email ? (org.contact_check.found ? "EMAIL_CONFIRMED_ON_SOURCE" : "EMAIL_UNCONFIRMED") : "NO_PUBLIC_EMAIL";
  const verification = !org.email
    ? "CONTACT_UNAVAILABLE"
    : org.contact_check.found
      ? "VERIFIED"
      : org.contact_check.http
        ? "PARTIALLY_VERIFIED"
        : "UNVERIFIED";
    const geocodeQuality = org.geo ? org.geo.quality : "UNAVAILABLE";
  const precision = org.geo?.precision ?? "UNAVAILABLE";
  const values = {
    id,
    name: org.name,
    type: org.type,
    website: org.website ?? null,
    public_contact: org.email ?? org.phone ?? null,
    location: org.address ?? org.district ?? "Delhi",
    coverage: org.type === "GOVERNMENT" || org.type === "MUNICIPAL" ? "Delhi (statutory jurisdiction defined by law)" : "Delhi NCR",
    focus: JSON.stringify(org.activities ?? []),
    participation_status: "NOT_CONTACTED",
    referral_consent: 0,
    last_verified_at: NOW,
    source_note: [
      "Public directory record compiled from the organisation's own or an official government page.",
      `Contact check: ${org.contact_check.note}`,
      org.government_relationship === "NONE_VERIFIED"
        ? "No government partnership, affiliation or referral agreement is verified."
        : `Government relationship recorded as: ${org.government_relationship}. No partnership with VAN-RAKSHA is implied.`,
    ].join(" "),
    data_provenance: "PUBLIC_DIRECTORY",
    created_at: NOW,
    address: org.address ?? null,
    district: org.district ?? null,
    latitude: org.geo?.lat ?? null,
    longitude: org.geo?.lon ?? null,
    public_email: org.email ?? null,
    public_phone: org.phone ?? null,
    activities: JSON.stringify(org.activities ?? []),
    tree_experience: org.tree_experience ?? null,
    government_relationship: org.government_relationship ?? "NONE_VERIFIED",
    registration: org.registration ?? null,
    source_url: org.source_url,
    sources: JSON.stringify([org.source_url, org.website].filter(Boolean)),
    verification_status: verification,
    contact_status: contact,
    relevance_confidence: relevance(org),
    geocode_quality: geocodeQuality,
    geocoded_at: org.geo ? NOW : null,
    coordinate_precision: precision,
    coordinate_uncertainty_m: org.geo?.uncertaintyM ?? null,
    geocode_query: org.geo?.query ?? null,
    geocode_match: org.geo?.match ?? null,
  };

  if (existing) {
    const keys = Object.keys(values).filter((k) => !["id", "created_at"].includes(k));
    db.prepare(`UPDATE organisations SET ${keys.map((k) => `${k}=@${k}`).join(", ")} WHERE id=@id`).run(values);
  } else {
    const keys = Object.keys(values);
    db.prepare(`INSERT INTO organisations (${keys.join(",")}) VALUES (${keys.map((k) => "@" + k).join(",")})`).run(values);
  }

  db.prepare("DELETE FROM organisation_sources WHERE organisation_id = ?").run(id);
  db.prepare(
    "INSERT INTO organisation_sources (id, organisation_id, url, kind, checked_at, http_status, email_found, note) VALUES (?,?,?,?,?,?,?,?)"
  ).run(
    `osrc-${crypto.randomUUID()}`,
    id,
    org.source_url,
    org.type === "GOVERNMENT" || org.type === "MUNICIPAL" ? "GOVERNMENT_SOURCE" : "OFFICIAL_SITE",
    NOW,
    org.contact_check.http,
    org.contact_check.found ? 1 : 0,
    org.contact_check.note
  );
  return { id, verification, contact, geocodeQuality, precision };
}

// --- run -------------------------------------------------------------------------------
const seed = JSON.parse(fs.readFileSync(SEED, "utf8"));
console.log(`[directory] ${seed.organisations.length} source entries from ${seed.compiled_at}`);

const results = [];
for (const org of seed.organisations) {
  const contact_check = await checkContact(org);
  process.stdout.write(
    `[contact] ${org.name.slice(0, 44).padEnd(44)} http=${contact_check.http ?? "-"} email=${contact_check.found === null ? "skip" : contact_check.found ? "confirmed" : org.email ? "not found" : "none"}\n`
  );

  let geo = null;
  if (!SKIP_GEO && org.address) {
    const { pin, attempts } = geocodeAttempts(org);
    let best = null;
    for (const attempt of attempts) {
      const rows = await geocodeRows(attempt.kind, attempt.value);
      const picked = pickResult(rows, pin, org.district);
      const label = attempt.kind === "postcode" ? `postcode ${attempt.value}` : attempt.value;
      if (picked) {
        if (!best || picked.score > best.score) {
          best = { ...picked, query: label };
          console.log(`[geo] ${org.name.slice(0, 30)} · "${label}" → ${picked.precision} (${picked.row.display.slice(0, 60)})`);
        }
        if (picked.precision === "STREET") break; // cannot do better than a named street or building
      } else {
        console.log(`[geo] ${org.name.slice(0, 30)} · "${label}" → no acceptable match (${Array.isArray(rows) ? rows.length : 0} rows)`);
      }
      await sleep(1100);
    }
    if (best) {
      geo = {
        lat: best.row.lat,
        lon: best.row.lon,
        quality: `NOMINATIM_${best.precision}`,
        precision: best.precision,
        uncertaintyM: PRECISION[best.precision].uncertaintyM,
        query: best.query,
        match: best.row.display,
      };
    }
  }

  const out = upsertOrg({ ...org, contact_check, geo });
  results.push({ ...out, name: org.name, email: org.email });
}

db.prepare(
  "INSERT INTO audit_events (id, at, actor, action, entity_type, entity_id, detail) VALUES (?,?,?,?,?,?,?)"
).run(
  `aud-${crypto.randomUUID()}`,
  NOW,
  "directory-ingest",
  "ORGANISATION_DIRECTORY_INGESTED",
  "organisation",
  "delhi-directory",
  JSON.stringify({ entries: results.length, verified: results.filter((r) => r.verification === "VERIFIED").length })
);
db.close();

const by = (k) => results.reduce((m, r) => ((m[r[k]] = (m[r[k]] ?? 0) + 1), m), {});
console.log("[done] verification:", JSON.stringify(by("verification")));
console.log("[done] contact:", JSON.stringify(by("contact")));
console.log("[done] geocode:", JSON.stringify(by("precision")));

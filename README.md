# VAN-RAKSHA

**A Technology-Driven Network for Forest and Urban Tree Protection**
*Detect tree loss. Verify the cause. Protect what remains.*

VAN-RAKSHA is a working environmental-intelligence platform for monitoring tree cover in Delhi
(IN-DL). It combines genuine Delhi geography, an interactive 2D/3D GIS workspace, a Sentinel-2
ingestion pipeline that computes real vegetation indices, an evidence-weighted disturbance model
(TREE-EVIDENCE), a separate authorisation-verification workflow, consent-gated referrals and
longitudinal restoration tracking.

It is deliberately **not** a landing page, not a static mockup, and not a fake-live dashboard.

---

## 1. What is real and what is not

This distinction is enforced in the database and surfaced in the UI. Read it before interpreting
anything.

### Real, verified, and used by the application

| Data | Source | Licence | In this repository |
|---|---|---|---|
| Delhi NCT outline | geoBoundaries gbOpen IND ADM1 (year 2021) | ODbL 1.0 | `public/geo/delhi-nct.geojson` |
| 11 Delhi district boundaries | OpenStreetMap via Nominatim (admin relations) | ODbL 1.0 | `public/geo/delhi-districts.geojson` |
| 17 named forests, sanctuaries and parks | OpenStreetMap via Nominatim (named polygons) | ODbL 1.0 | `public/geo/delhi-greenspaces.geojson` |
| Satellite basemap (display only) | Esri World Imagery | Esri attribution | rendered live, never measured |
| Terrain (3D) | AWS Terrain Tiles (SRTM/GMTED derived, terrarium encoding) | open, attributed | rendered live |
| Building footprints (3D extrusions) | OSM via OpenFreeMap vector tiles, `render_height` | ODbL 1.0 | rendered live |
| Sentinel-2 L2A observations | Copernicus (accessed via Microsoft Planetary Computer STAC) | free, open, attribution | **ingested into SQLite by the pipeline** |

The repository ships with **real ingested observations**: 8 Delhi forest zones, 96 zone-month
readings from 12 Sentinel-2 L2A scenes (2025-12-24 → 2026-11-29), NDVI/NDMI/NBR per zone computed
with rasterio from actual pixel windows, six georeferenced NDVI change/condition rasters and six
aligned true-colour quicklooks. Ingestion is idempotent: re-running it skips an observation that
already exists for the same zone, scene and acquisition. The mapping rebuild is recorded in
`docs/MAPPING-REBUILD-2026-12-14.md`.

### Demonstration fixtures (synthetic, labelled, removable)

`scripts/seed-demo.mjs` creates 14 disturbance cases, evidence records, three synthetic
authorisation test records, research labels, two restoration sites and a local referral sandbox.
Every one of them is:

* stored with `data_provenance = 'DEMONSTRATION'`;
* given a `DEMO-…` case reference;
* badged **DEMO FIXTURE** in the interface, with a banner on the case page and on the report;
* excluded from any scientific claim on the Research Lab page.

Remove them without touching real observations:

```bash
npm run db:clean-demo
```

Synthetic authorisation records are stamped
`SYNTHETIC TEST RECORD — not an official Delhi Forest Department permission`.

### Geographic coverage is two states — and the UI says so

No national coverage is claimed anywhere. Observations exist for **2 of India's 36 states/UTs**,
computed from stored rows by `npm run coverage:report`:

| State | Status | Zones observed | Districts | Observations | Acquisition dates | Range |
|---|---|---|---|---|---|---|
| NCT of Delhi (`IN-DL`) | PROCESSED | 8 of 26 | 4 of 11 | 117 | 19 | 2025-12-16 → 2026-12-09 |
| Karnataka (`IN-KA`) | PROCESSED | 3 of 3 | 3 of 3 | 42 | 25 | 2025-12-08 → 2026-12-08 |

Delhi's eight forest zones carry a full 12-month series. Karnataka's three protected areas (Bandipur,
Nagarhole, Bannerghatta) were registered with real OSM polygons and then processed by the same
pipeline. PROCESSED means at least one `REAL_OBSERVATION` is stored inside the state; a registered
boundary never counts. The 18 Delhi district-canopy zones and 7 urban park zones still have no
observations and are reported as gaps, not as coverage.

The `/data` page renders a **Seasonal baseline** panel built from the `seasonal_baselines` table: a
month-of-year mean per forest zone and index, computed only from stored observations. A month with no
clear scene is an empty slot and no value is interpolated.

The `/` Command Centre and `/data` pages render a **Coverage extent and freshness** panel computed
directly from the database: covered state/UT, districts, zones with observations, observed bounding
box, acquisition dates, last successful ingestion, and the number of zone comparisons. It states
plainly that no observation exists outside Delhi, so a national boundary drawn behind the map is
never allowed to imply national monitoring. The platform is described as **periodically updated,
not live**: Sentinel-2 revisits roughly every 5 days, but this database reflects discrete runs.

### Not available (and shown as unavailable)

* Individual urban tree inventory / tree-pit coordinates — no reliable dataset, so none is invented.
* Machine-readable Delhi tree-removal permission records — no public API was found.
* Field verification observations — no partner data exists.
* Active-fire and storm incident records.
* Landsat history — USGS/Planetary Computer access requires a free credential that is not configured.
* Sentinel-1 radar corroboration — implemented as an optional feature, not yet ingested.

---

## 2. Architecture

```
Next.js 15 (App Router, TypeScript, Tailwind)     FastAPI (Python 3.13)
  ├─ Command Centre / Monitoring / Forest / Urban   ├─ /api/indices/window   (rasterio + NumPy)
  ├─ Case register & investigation                  ├─ /api/evidence/score   (TREE-EVIDENCE)
  ├─ Authorisation / Network / Restoration          ├─ /api/evaluation/metrics
  ├─ Research Lab / Data & Provenance               ├─ /api/scenes/search    (STAC discovery)
  └─ REST API routes (casework mutations)           └─ /api/pipeline/last-run
                 │                                            │
                 └──────────── SQLite (better-sqlite3) ────────┘
                        data/van-raksha.db  +  model file
```

* **Model parameters are externalised** in `models/tree-evidence.v0.1-experimental.json`, read by
  both the TypeScript serving implementation and the Python research implementation, so weights and
  missing-data policy cannot drift.
* **Geometry** is stored as GeoJSON plus bbox and centroid columns, indexed for filtering. The schema
  maps 1:1 onto PostgreSQL/PostGIS (`geometry(Geometry,4326)` with GiST) for deployment; no schema
  rewrite is needed.
* **The web app does not require Python.** If the analysis service is offline, index-dependent pages
  show an explicit empty state and the pipeline status reports "offline".

---

## 3. Install and run (Windows, no GPU required)

Prerequisites: Node.js 20+, Python 3.11+ (`py` launcher), Git Bash or PowerShell.

```bash
# 1. Web application
npm install
npm run db:refresh      # seed geography + reference data, PRESERVING ingested observations
npm run dev            # http://127.0.0.1:3000

# 2. Analysis service (separate terminal, optional but needed for raster work)
py -m venv backend/.venv
backend/.venv/Scripts/python -m pip install -r backend/requirements.txt
npm run api             # http://127.0.0.1:8000/docs
```

Database commands, by effect:

| Command | Effect |
|---|---|
| `npm run db:refresh` | Reseeds geography, source registry and labelled fixtures. **Keeps** ingested observations, vegetation measurements, zone assessments and non-demonstration cases. Idempotent. |
| `npm run db:clean-demo` | Removes every `DEMONSTRATION` fixture. Keeps geography and all real observations/cases. |
| `npm run db:geo-only` | Reseeds geography and the registry only, preserving real observation data. |
| `npm run db:reset` | **Destructive.** Deletes the database file and rebuilds it from scratch (fixtures included). Only use when you intend to discard ingested observations. |
| `npm run db:migrate-nochange` | Moves legacy "no significant change" detector rows out of the case register into `zone_change_assessments`. Idempotent. |
| `npm run db:dedupe` | Removes duplicate real observations (same zone/scene/acquisition) and their measurements, keeping the earliest. Idempotent. |
| `npm run db:baseline` | Recomputes `seasonal_baselines` (month-of-year means per zone and index) from `REAL_OBSERVATION` measurements. Derived table, idempotent, observations untouched. |

### Geographic data acquisition (already committed, re-runnable)

```bash
npm run geo:fetch                     # NCT outline + district boundaries
node scripts/fetch-greenspaces-fallback.mjs   # named forests/parks via Nominatim
```

Overpass API returned 502 on every mirror during the build, so the greenspace layer uses Nominatim
for individually named places and records **PARTIAL coverage** in its metadata. It is not a tree-cover
inventory and the UI says so.

---

## 4. Satellite pipeline (real data, no API key)

```bash
npm run pipeline:check        # dependencies, database, STAC reachability, recent scene availability
npm run pipeline:run -- --zones 6 --max-scenes 2 --window-px 256 --cloud 20 --days 45
```

What happens:

1. Per monitoring zone, a STAC search (`sentinel-2-l2a`, cloud filter, date window) finds scenes whose
   footprint actually covers that zone — a single MGRS tile rarely covers the whole NCT.
2. For B04/B08/B11/B12 COG assets, the zone window is read with rasterio over HTTPS. Bounds are
   transformed from WGS84 into the scene's UTM CRS before the pixel window is built.
3. Surface reflectance is scaled (`(DN − 1000) / 10000`, baseline ≥ 04.00), NDVI/NDMI/NBR are computed,
   valid-pixel share and distribution statistics are recorded.
4. Each observation is written with scene ID, tile, platform, acquisition time, cloud cover, licence,
   processing version and `data_provenance = 'REAL_OBSERVATION'`.
5. An NDVI preview PNG is rendered to `public/observations/`.
6. The run is recorded as `SUCCEEDED`, `FAILED` or `BLOCKED` with its reason. Failures are never
   dressed up as success.
7. Pixel-level change detection (`backend/pipeline/change_detection.py`) records **every** zone
   comparison in `zone_change_assessments`. A comparison that finds no connected decline above the
   threshold is stored there as `BELOW_THRESHOLD` — it is never inserted into `cases`. Only a real
   decline patch creates a disturbance case. The case register therefore contains disturbance
   candidates only, not "we looked and found nothing" rows.

Options: `--days`, `--date-from`, `--date-to`, `--cloud`, `--max-scenes`, `--zones`, `--window-px`,
and for baseline mode `--baseline`, `--months`, `--workers`.

**Seasonal baseline time series.** `--baseline` walks month by month instead of taking the newest
scenes: for every selected zone and calendar month it ingests the *clearest* usable scene (lowest
scene-level cloud cover), giving one window per month. It never substitutes another month's scene
for a month with no clear acquisition — that month is reported as a gap. Reads run concurrently while
Planetary Computer's signing endpoint is throttled and retried, so a rate limit is not recorded as a
missing month.

```bash
npm run pipeline:baseline     # 12 whole months × 8 forest zones, clearest scene per zone-month
npm run db:baseline           # month-of-year means → seasonal_baselines (idempotent)
```

The baseline is what makes a decline comparable with the normal seasonal curve: Delhi's forest zones
peak in the monsoon (August NDVI ≈ 0.74 on the Central Ridge zones) and bottom out in the
pre-monsoon weeks (June NDVI ≈ 0.37), so a June-to-June comparison is meaningful where a
November-to-November one is not.

**Observed caveat, recorded honestly:** two November 2026 acquisitions (S2C 2026-11-09 and S2A
2026-11-11) differ by roughly +0.2 NDVI across every zone simultaneously. That pattern is atmospheric
(November haze) and/or inter-sensor calibration, not vegetation change. The Temporal Comparison panel
states this explicitly; it is exactly why a single-date NDVI difference is not a detection. The
12-month series shows the same effect at monthly scale, which is why the baseline is per calendar
month rather than one annual mean.

---

## 5. Modules

| Route | Purpose |
|---|---|
| `/` | Command centre: real KPIs, Delhi map (2D/3D), coverage, source availability, recent cases |
| `/monitoring` | Full GIS workspace: satellite/street/terrain basemaps, layer manager with provenance, clustered cases, district/zone search, date filter, measurement tool, coordinate readout, case inspector, temporal comparison with real index previews |
| `/forest` | Forest & Ridge workspace: canopy-patch zones, area analysis, fire/storm hypotheses, forest case history |
| `/urban` | Urban canopy workspace: park polygons, district canopy units, construction/pruning hypotheses, explicit individual-tree data limitation |
| `/incidents` | Case register with filters and provenance column |
| `/incidents/[id]` | Investigation: evidence register, TREE-EVIDENCE breakdown, cause assessment, authorisation checks, review history, timeline, reviewer/authorisation/referral/note forms |
| `/incidents/[id]/report` | Structured case report with map, print/PDF export |
| `/authorisation` | Permission records, case-level checks, manual entry workflow, audit trail |
| `/network` | Organisation directory (public reference only), consent recording, consent-gated simulated referrals |
| `/restoration` | Sites, recovery indicators, follow-up due dates, field-verification status |
| `/research` | Labels, experiments, confusion matrices, precision/recall/F1/FPR, per-environment splits, CSV export, explicit "not available" metrics |
| `/data` | Source registry, ingestion history, live analysis-service status, dataset provenance, architecture |

---

## 6. Statuses, and why the wording matters

Observation classes (10) separate *what changed* from *why* and from *legal status*:

`NO_SIGNIFICANT_CHANGE`, `LIKELY_SEASONAL`, `POSSIBLE_STRESS`, `POSSIBLE_NATURAL_DISTURBANCE`,
`SUSPECTED_CANOPY_REMOVAL`, `REMOVAL_AUTHORISED`, `REMOVAL_NO_MATCH_FOUND`,
`AUTHORISATION_UNKNOWN`, `REQUIRES_VERIFICATION`, `REVIEWED_OUTCOME_RECORDED`.

Hard rules encoded in `src/lib/taxonomy.ts` and applied in copy throughout:

* A reduction in NDVI does not prove a tree was cut.
* Tree-cover loss is not automatically illegal felling.
* Satellite imagery cannot establish legal status.
* A missing permission record means "not found in available records" — never "unauthorised".
* Greening is a "vegetation recovery indicator", not proven restoration.
* The TREE-EVIDENCE score is an evidence indicator, not a legal probability and never an accusation.
* No individual or organisation is named as a suspect. The organisation directory lists public
  reference entries only; none has consented to referrals.

---

## 7. TREE-EVIDENCE

`E = wD·D + wP·P + wR·R + wS·S + wQ·Q`

| Feature | Meaning | Source |
|---|---|---|
| D | magnitude of vegetation change | ΔNDVI against baseline, normalised to [−0.5, 0] |
| P | persistence across observations | share of clear post-event observations retaining the change |
| R | independent corroboration | radar, higher-resolution imagery, field observation |
| S | spatial/environmental context | patch shape, proximity to works, land-cover context |
| Q | measurement quality | cloud, valid-pixel share, resolution adequacy |

Weights (0.32/0.24/0.20/0.14/0.10) are **provisional priors, not fitted parameters**, and the model is
marked `EXPERIMENTAL_UNCALIBRATED`. Missing features follow a documented policy and increase
uncertainty. Every score stores its feature vector, per-feature contribution, band, uncertainty and
explanations, so a reviewer can audit it.

Baselines compared in the Research Lab: NDVI-only, NDVI+NDMI, multi-temporal persistence,
TREE-EVIDENCE. The page now keeps two label sets apart: documented-event validation (below) and the
synthetic demonstration harness, which is shown separately and labelled as a harness check only.

---

## 8. Known limitations

1. **No live monitoring claim.** Real observation counts are shown as numbers; nothing is described as
   a live alert feed. If ingestion has not run, counts are zero.
2. **Partial greenspace coverage.** 17 named polygons, not a complete Delhi tree inventory.
3. **10–20 m resolution.** Sentinel-2 cannot resolve individual urban trees. Urban analysis is
   patch/district scale; individual-tree analysis is explicitly unavailable.
4. **No permission API.** Authorisation status depends on a reviewer entering records with their
   source. Absence of a record proves nothing.
5. **No field verification.** Every restoration site and every demonstration case lacks ground truth.
6. **The seasonal baseline is one year of observations.** `seasonal_baselines` holds month-of-year
   means per forest zone and index from the 114 real observations (2025-12 → 2026-11), but 87 of the
   96 NDVI zone-month rows rest on a single clear acquisition. It separates a change from that year's
   seasonal curve, not from a multi-year climatology; a Landsat series is still needed for that. The
   change detector still compares the earliest and latest ingested acquisitions and does not yet
   score against the baseline.
7. **Terrain is coarse.** SRTM-derived DEM (~10–30 m vertical accuracy) is not survey-grade; Delhi's
   relief is subtle and the 3D view is context, not analysis.
8. **Building heights** come from OSM `render_height` where mapped; unmapped buildings render at a
   documented 6 m default and are not measurements.
9. **Authentication is out of scope** in this prototype: reviewer identity is selected from a local
   profile list and every decision is audited, but there is no login or role enforcement layer.
10. **PDF export** uses the browser print dialog; no server-side renderer is bundled.

---

### Phase 12 — scientific validation and expansion (current state)

**Label set.** `data/validation/events.json` registers four documented events, each with a published
source, URL and date. Only two sit inside a monitored zone (Central Ridge clearing, Sanjay Van
clearing) and therefore become positive labels. The two Karnataka fire reports are district-level,
so they are stored but create no label and no metric. No label is derived from the imagery under test.

**Samples.** `npm run research:validate` builds 9 non-overlapping samples: 2 documented positives and
7 seasonal controls (the same post-monsoon drawdown in zones with no documented event). Duplicate OSM
polygons FRST-03 and FRST-08 are excluded because they would duplicate samples, and zones without
observations are excluded and reported. `validation_samples` stores every feature, prediction and
label source.

**Measured result (threshold 0.50, N = 9):**

| Method | Precision | Recall | F1 | FPR | FNR | TP/FP/TN/FN |
|---|---|---|---|---|---|---|
| NDVI magnitude (B1) | — | 0.00 | — | 0.00 | 1.00 | 0/0/7/2 |
| NDVI + NDMI (B2) | — | 0.00 | — | 0.00 | 1.00 | 0/0/7/2 |
| NDVI + persistence (B3) | 0.33 | 0.50 | 0.40 | 0.29 | 0.50 | 1/2/5/1 |
| TREE-EVIDENCE v0.1 | 0.50 | 0.50 | 0.50 | 0.14 | 0.50 | 1/1/6/1 |

Whole-zone and later-period hold-outs were scored separately: TREE-EVIDENCE recall is 0 on both
(N = 4 and N = 5). Wilson 95% intervals are stored with every run. Area-estimation error is **not**
reported: no documented footprint is smaller than the 250 m monitoring window, so no reference area
exists to compare against. The weights remain unfitted priors; the dataset is below the project's
20-sample minimum, so every row is flagged preliminary.

**Seasonal baseline.** `npm run research:seasonal` writes `data/validation/seasonal-report.json`.
Current state: 131 zone-month NDVI rows, of which 120 rest on a single acquisition; mean within-year
swing 0.344; 6 zones have an independent November repeat and can support a seasonal test, the rest are
classified `INSUFFICIENT_EVIDENCE` rather than being called removal.

**Ingestion reliability.** `npm run ingest:reliability` runs the real pipeline twice. Latest result:
verdict PASS, observations 159 → 159 → 159, duplicate (zone, scene, acquisition) groups 0 → 0 → 0,
0 rows added by the second run, both runs exit 0, 24/24 runs with a terminal status and message. A
re-run that only skips stored observations exits 0: idempotency is success, not failure.

**Authorisation connectors.** `config/authorisation-sources.json` defines four connectors. Probe result:
the Delhi Forest Department site and the Karnataka Aranya site are reachable but expose no documented
permission API (`REACHABLE_NO_API`); both manual registers are `AVAILABLE`. A connector that cannot
return a record yields `AUTHORISATION_UNKNOWN`, never "unauthorised".

**Conservation response.** Consent, verification and delivery are implemented end to end: an
organisation needs a written consent reference, a `VERIFIED` verification record with an evidence
reference, and a named reviewer's approval, which generates an evidence report in `logs/referrals/`.
Outbound transport is disabled (`config/referral-transport.json`), so a dispatch attempt records
`BLOCKED_NO_TRANSPORT` instead of claiming delivery. No organisation has consented, so no partnership
is claimed and no message has left this machine.

**Remaining limitations of this phase:** no positive sample for fire, storm, cloud/shadow or
construction; no Karnataka label; no field-measured area; one year of seasonal controls; no
multi-year climatology; and a documented-event clearing whose NDVI signal is mostly masked by monsoon
greening (Central Ridge, ΔNDVI ≈ −0.001).

## 9. Project layout

```
backend/                 FastAPI service, index engine, sentinel access, pipeline CLI
db/schema.sql            relational schema (SQLite; PostGIS-mappable)
models/                  versioned TREE-EVIDENCE parameters
public/geo/              real Delhi boundary + greenspace GeoJSON (with provenance metadata)
public/observations/     NDVI previews rendered by the pipeline (git-ignored)
scripts/                 geo acquisition, database build/clean, Python runner
src/app/                 routes (pages + API)
src/components/          map workspace, case forms, charts, UI system, shell
src/lib/                 db, queries, taxonomy, geometry, TREE-EVIDENCE serving implementation
logs/                    local run logs (git-ignored)
```

---

## 10. Phase status

| Phase | Status |
|---|---|
| 1. Audit & architecture | Complete — repository was empty; architecture, schema and data sourcing documented above |
| 2. Design system & main interface | Complete |
| 3. 3D geospatial experience | Complete — real terrain + real OSM building extrusions, 2D/3D switch |
| 4. Satellite data pipeline | Complete and executed — real Sentinel-2 observations ingested |
| 5. TREE-EVIDENCE | Complete — implemented, explainable, versioned, evaluated on demonstration labels |
| 6. Forest & urban engines | Complete — distinct units and explicit limitations |
| 7. Verification & case management | Complete — manual authorisation workflow, review, reports, consent-gated simulated referrals |
| 8. Restoration | Complete — longitudinal tracking with careful wording |
| 9. Testing & documentation | Complete for the scope above; see limitations |
| 10. Coverage honesty & data preservation | Complete — database-derived coverage/freshness panel; destructive reset made explicit; zone assessments separated from cases |
| 11. Seasonal baseline | Complete — 12-month Sentinel-2 series over all 8 forest zones; month-of-year means computed into `seasonal_baselines` and shown on `/data` with gaps left empty |
| 12. Scientific validation & expansion | Complete for the evidence available — TREE-EVIDENCE scored against 9 independently labelled samples (preliminary, N < 20), both baselines compared, Karnataka processed (42 observations), ingestion tested twice with zero duplicates, seasonal separability reported, state permission connectors probed, referral delivery workflow implemented but blocked (no consent, no transport) |

### Next steps that would make this operational

1. Field-reviewed label set → real calibration of TREE-EVIDENCE.
2. Multi-year Landsat/Sentinel-2 series → a climatological baseline instead of the current one-year
   month-of-year means.
3. Sentinel-1 ingestion → cloud-independent corroboration.
4. A second region (e.g. a Karnataka district) → cross-region evaluation.
5. Written data-sharing agreement with the competent authority → permission records at source.
6. Authentication and role enforcement before any multi-user deployment.

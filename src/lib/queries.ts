import "server-only";
import { getDb, dataMode } from "./db";
import { matchOrganisations } from "./matching";
import type { CaseRow } from "./types";

const db = () => getDb();

export function getOverview() {
  const d = db();
  const one = (sql: string, ...args: any[]) => d.prepare(sql).get(...args) as any;
  const all = (sql: string, ...args: any[]) => d.prepare(sql).all(...args) as any[];

  const caseCounts = one(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN data_provenance='DEMONSTRATION' THEN 1 ELSE 0 END) AS demo,
      SUM(CASE WHEN data_provenance IN ('REAL_OBSERVATION','FIELD_VERIFIED') THEN 1 ELSE 0 END) AS real
    FROM cases`);

  const byStatus = all(`SELECT case_status AS status, COUNT(*) AS n FROM cases GROUP BY case_status ORDER BY n DESC`);
  const byClass = all(`SELECT observation_class AS cls, COUNT(*) AS n FROM cases GROUP BY observation_class ORDER BY n DESC`);
  const byEnv = all(`SELECT environment AS env, COUNT(*) AS n,
      SUM(CASE WHEN data_provenance='DEMONSTRATION' THEN 1 ELSE 0 END) AS demo FROM cases GROUP BY environment`);
  const byAuth = all(`SELECT authorisation_status AS status, COUNT(*) AS n FROM cases GROUP BY authorisation_status`);
  const byReview = all(`SELECT review_status AS status, COUNT(*) AS n FROM cases GROUP BY review_status`);
  const byDistrict = all(`SELECT district, COUNT(*) AS n,
      SUM(CASE WHEN observation_class='SUSPECTED_CANOPY_REMOVAL' THEN 1 ELSE 0 END) AS suspected
    FROM cases GROUP BY district ORDER BY n DESC`);

  const recentCases = all(`SELECT * FROM cases ORDER BY detection_date DESC LIMIT 8`);
  const recentActivity = all(`SELECT cu.*, c.case_ref FROM case_updates cu
    JOIN cases c ON c.id = cu.case_id ORDER BY cu.at DESC LIMIT 10`);

  const observations = one(`SELECT COUNT(*) AS n,
      SUM(CASE WHEN data_provenance='REAL_OBSERVATION' THEN 1 ELSE 0 END) AS real,
      MIN(acquired_at) AS first_date, MAX(acquired_at) AS last_date FROM observations`);
  const obsBySource = all(`SELECT source, COUNT(*) AS n, MAX(acquired_at) AS latest FROM observations GROUP BY source`);

  const zones = one(`SELECT COUNT(*) AS n,
      SUM(CASE WHEN environment='FOREST' THEN 1 ELSE 0 END) AS forest,
      SUM(CASE WHEN environment='URBAN' THEN 1 ELSE 0 END) AS urban,
      SUM(area_ha) AS area_ha FROM monitoring_zones`);

  const regions = one(`SELECT COUNT(*) AS n FROM regions WHERE level='DISTRICT'`);
  const sources = all(`SELECT * FROM data_sources ORDER BY category, name`);
  const ingest = all(`SELECT * FROM ingest_runs ORDER BY started_at DESC LIMIT 3`);
  const restoration = one(`SELECT COUNT(*) AS sites FROM restoration_sites`);
  const restorationObs = one(`SELECT COUNT(*) AS n, MAX(observed_at) AS latest FROM restoration_observations`);
  const authRecords = one(`SELECT COUNT(*) AS n, SUM(CASE WHEN data_provenance='DEMONSTRATION' THEN 1 ELSE 0 END) AS demo FROM authorisation_records`);
  const orgs = one(`SELECT COUNT(*) AS n, SUM(referral_consent) AS consented FROM organisations WHERE type != 'SIMULATION'`);
  const labels = one(`SELECT COUNT(*) AS n, SUM(CASE WHEN data_provenance='DEMONSTRATION' THEN 1 ELSE 0 END) AS demo FROM labels`);
  const audits = all(`SELECT * FROM audit_events ORDER BY at DESC LIMIT 12`);
  const assessments = one(`SELECT COUNT(*) AS n FROM zone_change_assessments`);

  const coverage = all(`SELECT environment, district, COUNT(*) AS zones, SUM(area_ha) AS area_ha
    FROM monitoring_zones GROUP BY environment, district ORDER BY district`);

  return {
    mode: dataMode(),
    caseCounts,
    byStatus,
    byClass,
    byEnv,
    byAuth,
    byReview,
    byDistrict,
    recentCases,
    recentActivity,
    observations,
    obsBySource,
    zones,
    regions,
    sources,
    ingest,
    restoration,
    restorationObs,
    authRecords,
    orgs,
    labels,
    assessments,
    audits,
    coverage,
  };
}

/**
 * Coverage and freshness, computed only from rows present in this database.
 *
 * This is the single source of truth for the "what does this map actually cover?" question:
 * how many states/UTs have observations, over which dates, from how many scenes, and how
 * stale the last successful ingestion is. It must never be widened by drawing a national
 * boundary behind the monitoring layer.
 */
export function getCoverageTruth() {
  const d = db();
  const obs = d
    .prepare(
      `SELECT COUNT(*) AS n,
        SUM(CASE WHEN data_provenance='REAL_OBSERVATION' THEN 1 ELSE 0 END) AS real_n,
        COUNT(DISTINCT substr(acquired_at,1,10)) AS dates,
        COUNT(DISTINCT scene_id) AS scenes,
        MIN(acquired_at) AS first_at, MAX(acquired_at) AS last_at
      FROM observations`
    )
    .get() as any;
  const zonesWithObs = d
    .prepare("SELECT COUNT(DISTINCT zone_id) AS n FROM observations WHERE data_provenance='REAL_OBSERVATION'")
    .get() as any;
  const zones = d.prepare("SELECT COUNT(*) AS n FROM monitoring_zones").get() as any;
  const states = d.prepare("SELECT code, name, area_km2 FROM regions WHERE level='STATE' ORDER BY name").all() as any[];
  const districts = d.prepare("SELECT COUNT(*) AS n FROM regions WHERE level='DISTRICT'").get() as any;
  // Per-state coverage from stored rows only. A registered boundary is not monitoring: a state
  // appears as observed only when it has at least one REAL_OBSERVATION.
  const byState = d
    .prepare(
      `SELECT r.code, r.name,
         (SELECT COUNT(*) FROM monitoring_zones z WHERE z.state_code = r.code) AS zones,
         COUNT(DISTINCT o.zone_id) AS observed_zones,
         COUNT(o.id) AS observations,
         COUNT(DISTINCT substr(o.acquired_at,1,10)) AS dates,
         COUNT(DISTINCT substr(o.acquired_at,1,7)) AS months,
         COUNT(DISTINCT o.scene_id) AS scenes,
         GROUP_CONCAT(DISTINCT o.source) AS sources,
         MIN(o.acquired_at) AS first_at, MAX(o.acquired_at) AS last_at
       FROM regions r
       LEFT JOIN monitoring_zones z ON z.state_code = r.code
       LEFT JOIN observations o ON o.zone_id = z.id AND o.data_provenance = 'REAL_OBSERVATION'
       WHERE r.level = 'STATE'
       GROUP BY r.code, r.name
       ORDER BY r.name`
    )
    .all() as any[];
  const bbox = d
    .prepare(
      `SELECT MIN(bbox_min_lon) AS w, MIN(bbox_min_lat) AS s, MAX(bbox_max_lon) AS e, MAX(bbox_max_lat) AS n
       FROM monitoring_zones
       WHERE id IN (SELECT DISTINCT zone_id FROM observations WHERE data_provenance='REAL_OBSERVATION')`
    )
    .get() as any;
  // Freshness means the last run that actually read scenes, not a later idempotent re-run that
  // only skipped rows already stored.
  const lastIngest = d
    .prepare(
      "SELECT * FROM ingest_runs WHERE status='SUCCEEDED' AND COALESCE(scenes_processed,0) > 0 ORDER BY started_at DESC LIMIT 1"
    )
    .get() as any;
  const assessments = d.prepare("SELECT COUNT(*) AS n FROM zone_change_assessments").get() as any;
  const candidates = d.prepare("SELECT COUNT(*) AS n FROM cases WHERE data_provenance='REAL_OBSERVATION'").get() as any;
  // geoBoundaries IND ADM1 (2021 release) reports 36 states/UTs. Recorded here so the
  // denominator is explicit rather than implied by a boundary drawn on the map.
  return { obs, zonesWithObs, zones, states, byState, districts, bbox, lastIngest, assessments, candidates, statesInRelease: 36 };
}

const CASE_SELECT = `SELECT c.*, z.name AS zone_name, z.code AS zone_code, z.analysis_unit
  FROM cases c LEFT JOIN monitoring_zones z ON z.id = c.zone_id`;

export function listCases(filters: { environment?: string; status?: string; q?: string; class?: string; limit?: number } = {}) {
  const where: string[] = [];
  const args: any[] = [];
  if (filters.environment && filters.environment !== "ALL") {
    where.push("c.environment = ?");
    args.push(filters.environment);
  }
  if (filters.status && filters.status !== "ALL") {
    where.push("c.case_status = ?");
    args.push(filters.status);
  }
  if (filters.class && filters.class !== "ALL") {
    where.push("c.observation_class = ?");
    args.push(filters.class);
  }
  if (filters.q) {
    where.push("(c.case_ref LIKE ? OR c.district LIKE ? OR z.name LIKE ? OR c.case_status LIKE ?)");
    const like = `%${filters.q}%`;
    args.push(like, like, like, like);
  }
  const sql = `${CASE_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY c.detection_date DESC LIMIT ?`;
  args.push(filters.limit ?? 200);
  return db().prepare(sql).all(...args) as CaseRow[];
}

export function getCaseById(id: string) {
  const d = db();
  const c = d.prepare(`${CASE_SELECT} WHERE c.id = ?`).get(id) as any;
  if (!c) return null;
  const evidence = d.prepare("SELECT * FROM evidence_records WHERE case_id = ? ORDER BY created_at").all(id) as any[];
  const detection = d.prepare("SELECT * FROM detection_results WHERE case_id = ? ORDER BY created_at DESC LIMIT 1").get(id) as any;
  const assessments = d.prepare("SELECT * FROM cause_assessments WHERE case_id = ? ORDER BY is_current DESC, assessed_at DESC").all(id) as any[];
  const reviews = d.prepare("SELECT * FROM human_reviews WHERE case_id = ? ORDER BY decided_at DESC").all(id) as any[];
  const updates = d.prepare("SELECT * FROM case_updates WHERE case_id = ? ORDER BY at DESC").all(id) as any[];
  const checks = d
    .prepare(`SELECT cac.*, a.permission_ref, a.issuing_authority, a.record_status, a.data_provenance AS auth_provenance
      FROM case_authorisation_checks cac LEFT JOIN authorisation_records a ON a.id = cac.authorisation_id
      WHERE cac.case_id = ? ORDER BY cac.assessed_at DESC`)
    .all(id) as any[];
  const labels = d.prepare("SELECT * FROM labels WHERE case_id = ?").all(id) as any[];
  const referrals = d
    .prepare(`SELECT r.*, o.name AS org_name, o.type AS org_type FROM referrals r
      JOIN organisations o ON o.id = r.organisation_id WHERE r.case_id = ? ORDER BY r.created_at DESC`)
    .all(id) as any[];
  const measurements = d
    .prepare(`SELECT vm.*, o.acquired_at, o.source, o.scene_id FROM vegetation_measurements vm
      JOIN observations o ON o.id = vm.observation_id WHERE vm.zone_id = ? ORDER BY o.acquired_at`)
    .all(c.zone_id) as any[];
  const zone = c.zone_id ? (d.prepare("SELECT * FROM monitoring_zones WHERE id = ?").get(c.zone_id) as any) : null;
  const fieldReports = d.prepare("SELECT * FROM field_reports WHERE case_id = ? ORDER BY observed_at DESC").all(id) as any[];
  const audits = d
    .prepare("SELECT * FROM audit_events WHERE entity_type='case' AND entity_id=? ORDER BY at DESC")
    .all(id) as any[];
  const nearbyAuth = d
    .prepare(`SELECT * FROM authorisation_records WHERE district = ? ORDER BY permission_date DESC LIMIT 10`)
    .all(c.district) as any[];
  return { case: c, evidence, detection, assessments, reviews, updates, checks, labels, referrals, measurements, zone, fieldReports, audits, nearbyAuth };
}

export function listZones(environment?: string) {
  const sql = environment && environment !== "ALL"
    ? "SELECT * FROM monitoring_zones WHERE environment = ? ORDER BY area_ha DESC"
    : "SELECT * FROM monitoring_zones ORDER BY environment, area_ha DESC";
  return (environment ? db().prepare(sql).all(environment) : db().prepare(sql).all()) as any[];
}

export function getGeoFeatures() {
  const d = db();
  return {
    zones: d
      .prepare(
        "SELECT id, code, name, district, environment, zone_type, geometry, centroid_lon, centroid_lat, area_ha, analysis_unit FROM monitoring_zones"
      )
      .all() as any[],
    cases: d
      .prepare(`SELECT c.id, c.case_ref, c.zone_id, z.name AS zone_name, c.district, c.environment,
        COALESCE(c.display_geometry, c.geometry) AS geometry,
        c.centroid_lon, c.centroid_lat, c.detection_date, c.last_observation_date,
        c.observation_class, c.case_status, c.review_status,
        c.evidence_score, c.data_provenance, c.affected_area_ha, c.delta_ndvi,
        c.ndvi_before, c.ndvi_after, c.data_quality, c.uncertainty, c.authorisation_status
        FROM cases c LEFT JOIN monitoring_zones z ON z.id = c.zone_id`)
      .all() as any[],
    restoration: d
      .prepare("SELECT id, name, environment, geometry, district, area_ha, verification_status FROM restoration_sites")
      .all() as any[],
  };
}

export function listAuthorisations() {
  return db().prepare("SELECT * FROM authorisation_records ORDER BY created_at DESC").all() as any[];
}

export function listCaseAuthorisationChecks() {
  return db()
    .prepare(`SELECT cac.*, c.case_ref, c.environment FROM case_authorisation_checks cac
      JOIN cases c ON c.id = cac.case_id ORDER BY cac.assessed_at DESC`)
    .all() as any[];
}

export function listOrganisations() {
  return db().prepare("SELECT * FROM organisations ORDER BY type, name").all() as any[];
}

export function listReferrals() {
  return db()
    .prepare(`SELECT r.*, c.case_ref, c.district, o.name AS org_name, o.type AS org_type, o.referral_consent
      FROM referrals r JOIN cases c ON c.id = r.case_id JOIN organisations o ON o.id = r.organisation_id
      ORDER BY r.created_at DESC`)
    .all() as any[];
}

export function listRestorationSites() {
  const d = db();
  const sites = d.prepare("SELECT * FROM restoration_sites ORDER BY created_at DESC").all() as any[];
  return sites.map((s) => ({
    ...s,
    observations: d
      .prepare("SELECT * FROM restoration_observations WHERE site_id = ? ORDER BY observed_at")
      .all(s.id) as any[],
  }));
}

export function getResearch() {
  const d = db();
  const datasets = d.prepare("SELECT * FROM datasets").all() as any[];
  const experiments = d.prepare("SELECT * FROM experiments ORDER BY code").all() as any[];
  const runs = d.prepare("SELECT * FROM evaluation_runs").all() as any[];
  const labels = d.prepare("SELECT label, COUNT(*) AS n, data_provenance FROM labels GROUP BY label, data_provenance").all() as any[];
  const bySource = d.prepare("SELECT label_source, COUNT(*) AS n FROM labels GROUP BY label_source").all() as any[];
  const modelVersions = d.prepare("SELECT * FROM model_versions").all() as any[];
  const detections = d.prepare(`SELECT d.*, c.case_ref, c.environment FROM detection_results d
    JOIN cases c ON c.id = d.case_id ORDER BY d.created_at DESC`).all() as any[];
  return {
    datasets,
    experiments: experiments.map((e) => ({
      ...e,
      runs: runs
        .filter((r) => r.experiment_id === e.id)
        .map((r) => ({ ...r, metrics: JSON.parse(r.metrics), confusion: JSON.parse(r.confusion) })),
    })),
    labels,
    bySource,
    modelVersions,
    detections,
  };
}

export function listZoneAssessments(limit = 50) {
  return db()
    .prepare(
      `SELECT a.*, z.code AS zone_code, z.name AS zone_name, z.environment
       FROM zone_change_assessments a LEFT JOIN monitoring_zones z ON z.id = a.zone_id
       ORDER BY a.last_observation_at DESC LIMIT ?`
    )
    .all(limit) as any[];
}

export function listSeasonalBaselines() {
  return db()
    .prepare(
      `SELECT s.*, z.code AS zone_code, z.name AS zone_name, z.environment
       FROM seasonal_baselines s LEFT JOIN monitoring_zones z ON z.id = s.zone_id
       ORDER BY z.environment, z.code, s.index_name, s.calendar_month`
    )
    .all() as any[];
}

export function listDataSources() {
  return db().prepare("SELECT * FROM data_sources ORDER BY category, name").all() as any[];
}

export function listIngestRuns() {
  return db().prepare("SELECT * FROM ingest_runs ORDER BY started_at DESC LIMIT 20").all() as any[];
}

export function listAudit(limit = 50) {
  return db().prepare("SELECT * FROM audit_events ORDER BY at DESC LIMIT ?").all(limit) as any[];
}

export function listChangeRasters() {
  return db()
    .prepare(
      `SELECT r.*, z.code AS zone_code, z.name AS zone_name, z.district
         FROM change_rasters r JOIN monitoring_zones z ON z.id = r.zone_id
        ORDER BY z.code, r.kind`
    )
    .all() as any[];
}

export function listCaseQuicklooks() {
  return db()
    .prepare("SELECT * FROM case_quicklooks ORDER BY case_id, role")
    .all() as any[];
}

export function getMonitorSummary() {
  const d = db();
  const zones = d
    .prepare(
      `SELECT z.id, z.code, z.name, z.district, z.area_ha, COUNT(o.id) AS observations,
              MIN(o.acquired_at) AS first_at, MAX(o.acquired_at) AS last_at,
              AVG(o.cloud_pct) AS avg_cloud
         FROM monitoring_zones z
         JOIN observations o ON o.zone_id = z.id AND o.data_provenance='REAL_OBSERVATION'
        WHERE z.state_code='IN-DL'
        GROUP BY z.id ORDER BY z.name`
    )
    .all() as any[];
  const obs = d
    .prepare(
      `SELECT COUNT(*) n, COUNT(DISTINCT scene_id) scenes, COUNT(DISTINCT substr(acquired_at,1,10)) dates,
              MIN(acquired_at) first_at, MAX(acquired_at) last_at
         FROM observations WHERE data_provenance='REAL_OBSERVATION'`
    )
    .get() as any;
  const cases = d
    .prepare(
      `SELECT COUNT(*) n, COALESCE(SUM(affected_area_ha),0) area,
              SUM(CASE WHEN review_status='REQUIRES_VERIFICATION' THEN 1 ELSE 0 END) verify
         FROM cases WHERE data_provenance='REAL_OBSERVATION'`
    )
    .get() as any;
  const rasters = d
    .prepare("SELECT COUNT(*) n FROM change_rasters WHERE data_provenance='REAL_OBSERVATION'")
    .get() as any;
  const lastIngest = d
    .prepare("SELECT * FROM ingest_runs WHERE status='SUCCEEDED' ORDER BY started_at DESC LIMIT 1")
    .get() as any;
  const monitoredArea = zones.reduce((a: number, z: any) => a + (z.area_ha ?? 0), 0);
  return { zones, obs, cases, rasters, lastIngest, monitoredArea };
}

export function listDistrictGeometryFeatures() {
  return db()
    .prepare(
      "SELECT code, name, geometry_ref, centroid_lon, centroid_lat, area_km2, bbox_min_lon, bbox_min_lat, bbox_max_lon, bbox_max_lat FROM regions WHERE level='DISTRICT' ORDER BY name"
    )
    .all() as any[];
}

export function listUsers() {
  return db().prepare("SELECT * FROM users ORDER BY role").all() as any[];
}

export function listMeasurements() {
  return db()
    .prepare(`SELECT vm.zone_id, vm.index_name, vm.mean_value, vm.median_value, vm.p10, vm.p90,
        vm.baseline_mean, vm.anomaly, vm.valid_pixels, vm.total_pixels, o.acquired_at, o.source,
        o.platform, o.scene_id, o.cloud_pct, o.preview_ref, o.data_provenance
      FROM vegetation_measurements vm JOIN observations o ON o.id = vm.observation_id
      ORDER BY o.acquired_at`)
    .all() as any[];
}

/**
 * Validation results computed by scripts/validate.mjs from documented events.
 * These are the only metrics on the platform that come from labels independent of the model.
 */
export function getValidationSummary() {
  const d = db();
  const experiments = d.prepare("SELECT * FROM experiments ORDER BY code").all() as any[];
  const runs = (d.prepare("SELECT * FROM evaluation_runs WHERE data_provenance='DOCUMENTED_EVENT' ORDER BY split, experiment_id").all() as any[]).map(
    (r) => ({
      ...r,
      metrics: JSON.parse(r.metrics),
      confusion: JSON.parse(r.confusion),
      per_class: r.per_class ? JSON.parse(r.per_class) : null,
    })
  );
  const samples = d
    .prepare(
      `SELECT s.*, z.code AS zone_code, z.name AS zone_name
         FROM validation_samples s LEFT JOIN monitoring_zones z ON z.id = s.zone_id
        ORDER BY s.label DESC, s.after_at DESC`
    )
    .all() as any[];
  const events = d.prepare("SELECT * FROM validation_events ORDER BY state_code, source_date").all() as any[];
  const classes = d
    .prepare("SELECT sample_class, label, label_tier, COUNT(*) AS n FROM validation_samples GROUP BY sample_class, label, label_tier")
    .all() as any[];
  const dataset = d.prepare("SELECT * FROM datasets WHERE id='ds-documented-events'").get() as any;
  return { experiments, runs, samples, events, classes, dataset };
}

export function getCoverageSnapshots() {
  const latest = db().prepare("SELECT MAX(computed_at) AS at FROM coverage_snapshots").get() as any;
  if (!latest?.at) return { at: null, rows: [] as any[] };
  const rows = db()
    .prepare("SELECT * FROM coverage_snapshots WHERE computed_at = ? ORDER BY state_name")
    .all(latest.at) as any[];
  return { at: latest.at, rows };
}

export function getReliabilityChecks() {
  return (db().prepare("SELECT * FROM ingest_reliability_checks ORDER BY run_at DESC LIMIT 5").all() as any[]).map((r) => ({
    ...r,
    config: r.config ? JSON.parse(r.config) : null,
    checks: JSON.parse(r.checks),
  }));
}

export function getAuthorisationConnectors() {
  return db().prepare("SELECT * FROM authorisation_connectors ORDER BY state_code, name").all() as any[];
}

export function getReferralDeliveries() {
  return db()
    .prepare(
      `SELECT rd.*, r.channel, r.case_id, c.case_ref, o.name AS org_name, o.type AS org_type, o.referral_consent
         FROM referral_deliveries rd
         JOIN referrals r ON r.id = rd.referral_id
         JOIN cases c ON c.id = r.case_id
         JOIN organisations o ON o.id = r.organisation_id
        ORDER BY rd.approved_at DESC`
    )
    .all() as any[];
}

export function getOrganisationVerifications() {
  return db()
    .prepare(
      `SELECT v.*, o.name AS org_name FROM organisation_verifications v
        JOIN organisations o ON o.id = v.organisation_id ORDER BY v.verified_at DESC`
    )
    .all() as any[];
}

export function listFieldReports() {
  return db()
    .prepare(`SELECT fr.*, c.case_ref FROM field_reports fr LEFT JOIN cases c ON c.id = fr.case_id
      ORDER BY fr.observed_at DESC`)
    .all() as any[];
}

/* ---------------------------------------------------------------- Delhi organisation directory */

export function listDirectory() {
  const d = db();
  return d
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM organisation_sources s WHERE s.organisation_id = o.id) AS source_count
         FROM organisations o WHERE o.type != 'SIMULATION' ORDER BY o.type, o.name`
    )
    .all() as any[];
}

export function listDirectorySources() {
  return db()
    .prepare("SELECT * FROM organisation_sources ORDER BY checked_at DESC")
    .all() as any[];
}

export function getDirectoryStats() {
  const d = db();
  const total = d.prepare("SELECT COUNT(*) n FROM organisations WHERE type != 'SIMULATION'").get() as any;
  const byStatus = d
    .prepare("SELECT COALESCE(verification_status,'UNVERIFIED') status, COUNT(*) n FROM organisations WHERE type != 'SIMULATION' GROUP BY 1")
    .all() as any[];
  const withEmail = d
    .prepare("SELECT COUNT(*) n FROM organisations WHERE type != 'SIMULATION' AND public_email IS NOT NULL")
    .get() as any;
  const noLocation = d
    .prepare("SELECT COUNT(*) n FROM organisations WHERE type != 'SIMULATION' AND (latitude IS NULL OR longitude IS NULL)")
    .get() as any;
  const byDistrict = d
    .prepare(
      "SELECT COALESCE(district,'Unknown') district, COUNT(*) n FROM organisations WHERE type != 'SIMULATION' GROUP BY 1 ORDER BY n DESC"
    )
    .all() as any[];
  const byType = d
    .prepare("SELECT type, COUNT(*) n FROM organisations WHERE type != 'SIMULATION' GROUP BY 1 ORDER BY n DESC")
    .all() as any[];
  return { total: total.n, byStatus, withEmail: withEmail.n, noLocation: noLocation.n, byDistrict, byType };
}

export function getNearbyForCase(caseRow: any) {
  const orgs = db()
    .prepare("SELECT * FROM organisations WHERE type != 'SIMULATION' AND latitude IS NOT NULL AND longitude IS NOT NULL")
    .all() as any[];
  return matchOrganisations({ lat: caseRow.centroid_lat, lon: caseRow.centroid_lon }, orgs);
}

export function getOutreachMessages(caseId?: string) {
  const sql = `SELECT m.*, o.name AS org_name, o.type AS org_type, o.district AS org_district,
      o.verification_status, o.website
    FROM outreach_messages m JOIN organisations o ON o.id = m.organisation_id
    ${caseId ? "WHERE m.case_id = ?" : ""}
    ORDER BY m.created_at DESC`;
  return (caseId ? db().prepare(sql).all(caseId) : db().prepare(sql).all()) as any[];
}

export function getOutreachResponses(caseId?: string) {
  const sql = `SELECT r.*, o.name AS org_name FROM outreach_responses r
    JOIN organisations o ON o.id = r.organisation_id
    ${caseId ? "WHERE r.case_id = ?" : ""}
    ORDER BY r.received_at DESC`;
  return (caseId ? db().prepare(sql).all(caseId) : db().prepare(sql).all()) as any[];
}

export function getNearbyOrganisationsForCase(caseId: string) {
  const c = db().prepare("SELECT * FROM cases WHERE id = ?").get(caseId) as any;
  if (!c) return null;
  return { case: c, ...getNearbyForCase(c) };
}

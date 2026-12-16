/**
 * VAN-RAKSHA — state-specific authorisation verification connectors.
 *
 * What this does
 * --------------
 * 1. Probes each installed connector and records what actually happened: HTTP status, whether a
 *    machine-readable permission feed exists, and the time of the probe.
 * 2. With `--case <id>`, evaluates the case against (a) stored authorisation records and (b) the
 *    connectors available for the case's state, and stores ONE of five separate outcomes.
 *
 * The five outcomes are kept strictly separate:
 *   AUTHORISATION_VERIFIED       a matching record was found in a primary/entered source
 *   NO_MATCHING_RECORD           the available records were searched and nothing matched
 *   AUTHORISATION_UNKNOWN        the source cannot answer (no feed, unreachable, out of scope)
 *   POSSIBLE_LEGAL_EXCEPTION     a record or documented exception exists that needs official review
 *   AWAITING_OFFICIAL_REVIEW     a request to the authority is outstanding
 *
 * A connector that has no feed returns AUTHORISATION_UNKNOWN. This system never infers illegality
 * from a missing record, and it never writes "unauthorised" anywhere.
 *
 * Usage:
 *   npm run auth:connectors
 *   npm run auth:connectors -- --case <case-id>
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "van-raksha.db");
const SCHEMA = path.join(ROOT, "db", "schema.sql");
const CONFIG = path.join(ROOT, "config", "authorisation-sources.json");
const now = new Date().toISOString();

const caseArgIndex = process.argv.indexOf("--case");
const caseId = caseArgIndex >= 0 ? process.argv[caseArgIndex + 1] : null;

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.exec(fs.readFileSync(SCHEMA, "utf8"));

const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));

const upsertConnector = db.prepare(`
  INSERT INTO authorisation_connectors
    (id, state_code, name, authority, source_url, access_method, connector_type, status,
     status_detail, last_probe_at, last_http_status, config, data_provenance, created_at)
  VALUES (@id,@state_code,@name,@authority,@source_url,@access_method,@connector_type,@status,
     @status_detail,@last_probe_at,@last_http_status,@config,'REAL_OBSERVATION',@created_at)
  ON CONFLICT(id) DO UPDATE SET
    status=excluded.status, status_detail=excluded.status_detail,
    last_probe_at=excluded.last_probe_at, last_http_status=excluded.last_http_status`);

async function probe(connector) {
  if (connector.connector_type === "MANUAL_ENTRY") {
    return {
      status: "AVAILABLE",
      http: null,
      detail:
        "Manual entry only. A reviewer records permission data from an official written response and cites it. No automated lookup exists.",
    };
  }
  try {
    const res = await fetch(connector.source_url, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": "VAN-RAKSHA-research/0.2 (permission-source check)" },
      signal: AbortSignal.timeout(20000),
    });
    const text = res.ok ? await res.text() : "";
    // A public HTML page is not a permission feed. Search for a documented JSON/API link only to
    // describe the source; even a match is not treated as a verified permission service.
    const mentionsApi = /application\/json|openapi|api\/v\d/i.test(text.slice(0, 200000));
    return {
      status: "REACHABLE_NO_API",
      http: res.status,
      detail:
        `Public page reachable (HTTP ${res.status}). ` +
        (mentionsApi
          ? "The page mentions an API-like link, but no documented permission endpoint with an access contract was found; the connector still cannot return a permission record."
          : "No documented machine-readable permission endpoint was found, so this connector cannot return a permission record."),
    };
  } catch (err) {
    return {
      status: "NOT_AVAILABLE",
      http: null,
      detail: `Source unreachable at probe time: ${err?.name ?? "Error"}: ${err?.message ?? "unknown"}. Reachability failure is not evidence about any permission.`,
    };
  }
}

const probes = [];
for (const c of config.connectors) {
  const p = await probe(c);
  upsertConnector.run({
    ...c,
    status: p.status,
    status_detail: p.detail,
    last_probe_at: now,
    last_http_status: p.http,
    config: JSON.stringify({ connectorType: c.connector_type }),
    created_at: now,
  });
  probes.push({ ...c, ...p });
  console.log(`[connector] ${c.state_code} ${c.name}: ${p.status}${p.http ? ` (HTTP ${p.http})` : ""}`);
  console.log(`            ${p.detail}`);
}

/* ------------------------------------------------------------------ case check */
function recordRun(connectorId, outcome, detail, records = 0) {
  db.prepare(
    `INSERT INTO authorisation_connector_runs
       (id, connector_id, case_id, queried_at, outcome, http_status, records_returned, detail)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(
    `acr-${crypto.randomUUID()}`,
    connectorId,
    caseId,
    now,
    outcome,
    probes.find((p) => p.id === connectorId)?.http ?? null,
    records,
    detail
  );
}

if (caseId) {
  const c = db.prepare(
    `SELECT c.*, z.state_code, z.code AS zone_code, z.name AS zone_name
       FROM cases c LEFT JOIN monitoring_zones z ON z.id = c.zone_id WHERE c.id = ?`
  ).get(caseId);
  if (!c) {
    console.error(`[case] not found: ${caseId}`);
    process.exit(1);
  }
  const state = c.state_code ?? "IN-DL";
  const stateConnectors = probes.filter((p) => p.state_code === state);
  const stored = db
    .prepare(
      `SELECT * FROM authorisation_records
        WHERE district = ? OR (centroid_lon IS NOT NULL AND ABS(centroid_lon - ?) < 0.02 AND ABS(centroid_lat - ?) < 0.02)`
    )
    .all(c.district, c.centroid_lon ?? 0, c.centroid_lat ?? 0);

  let outcome = "AUTHORISATION_UNKNOWN";
  let detail =
    `Searched ${stored.length} stored authorisation record(s) and ${stateConnectors.length} connector(s) for ${state}. ` +
    "No connector can return an official permission record for this site, so the status is UNKNOWN. " +
    "A missing record does not mean a permission was absent.";

  const verified = stored.find((r) => r.record_status === "VERIFIED_PRIMARY_SOURCE");
  if (verified) {
    outcome = "AUTHORISATION_VERIFIED";
    detail = `A record verified against a primary source matches this district: ${verified.permission_ref} (${verified.issuing_authority}).`;
  } else if (stored.length) {
    outcome = "AWAITING_OFFICIAL_REVIEW";
    detail = `${stored.length} stored record(s) exist for this district but none is verified against a primary source. An official check is required.`;
  }

  const evidence = db.prepare(
    `SELECT summary FROM evidence_records WHERE case_id = ? AND kind = 'PERMISSION'`
  ).all(caseId);
  if (evidence.some((e) => /exception/i.test(e.summary))) {
    outcome = "POSSIBLE_LEGAL_EXCEPTION";
    detail = "A recorded evidence note describes a possible statutory exception. This needs official review and is not a finding.";
  }

  for (const p of stateConnectors) {
    const connectorOutcome = p.connector_type === "MANUAL_ENTRY" ? "AWAITING_OFFICIAL_REVIEW" : "AUTHORISATION_UNKNOWN";
    recordRun(
      p.id,
      outcome === "AUTHORISATION_VERIFIED" || outcome === "POSSIBLE_LEGAL_EXCEPTION" ? outcome : connectorOutcome,
      outcome === "AUTHORISATION_VERIFIED" || outcome === "POSSIBLE_LEGAL_EXCEPTION" ? detail : p.detail
    );
  }

  const nowStatus =
    outcome === "AUTHORISATION_VERIFIED"
      ? "VERIFIED_MATCH"
      : outcome === "AWAITING_OFFICIAL_REVIEW"
        ? "POSSIBLE_MATCH_NEEDS_REVIEW"
        : outcome === "POSSIBLE_LEGAL_EXCEPTION"
          ? "EXCEPTION_REQUIRES_OFFICIAL_VERIFICATION"
          : "AUTHORISATION_UNKNOWN";

  db.prepare("UPDATE cases SET authorisation_status = ?, updated_at = ? WHERE id = ?").run(nowStatus, now, caseId);
  db.prepare(
    `INSERT INTO case_authorisation_checks
       (id, case_id, authorisation_id, outcome, match_distance_m, match_area_overlap_pct, assessed_by, assessed_at, notes)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(
    `cac-${crypto.randomUUID()}`,
    caseId,
    verified?.id ?? null,
    outcome === "AUTHORISATION_VERIFIED"
      ? "VERIFIED_MATCH"
      : outcome === "AWAITING_OFFICIAL_REVIEW"
        ? "POSSIBLE_MATCH"
        : outcome === "POSSIBLE_LEGAL_EXCEPTION"
          ? "EXCEPTION_NEEDS_OFFICIAL_VERIFICATION"
          : stored.length
            ? "POSSIBLE_MATCH"
            : "UNKNOWN",
    null,
    null,
    "system:authorisation-connector",
    now,
    detail
  );
  db.prepare(
    `INSERT INTO audit_events (id,at,actor,action,entity_type,entity_id,detail) VALUES (?,?,?,?,?,?,?)`
  ).run(
    `audit-authconn-${Date.now()}`,
    now,
    "system:authorisation-connector",
    "AUTHORISATION_CONNECTOR_QUERY",
    "case",
    caseId,
    JSON.stringify({ state, outcome, caseAuthorisationStatus: nowStatus, connectors: stateConnectors.map((s) => s.id) })
  );
  console.log(`\n[case] ${c.case_ref ?? caseId} (${state}) → ${outcome}`);
  console.log(`[case] status set to ${nowStatus}. ${detail}`);
}

db.close();

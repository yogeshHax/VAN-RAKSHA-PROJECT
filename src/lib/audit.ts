import "server-only";
import { getDb } from "./db";

/** Append to the immutable audit trail. Every state-changing action must call this. */
export function audit(
  actor: string,
  action: string,
  entityType: string,
  entityId: string,
  detail?: Record<string, unknown>
) {
  getDb()
    .prepare("INSERT INTO audit_events (id, at, actor, action, entity_type, entity_id, detail) VALUES (?,?,?,?,?,?,?)")
    .run(
      `audit-${crypto.randomUUID()}`,
      new Date().toISOString(),
      actor,
      action,
      entityType,
      entityId,
      detail ? JSON.stringify(detail) : null
    );
}

export function addCaseUpdate(
  caseId: string,
  actor: string,
  kind: string,
  body: string,
  statusFrom: string | null,
  statusTo: string | null
) {
  getDb()
    .prepare(
      "INSERT INTO case_updates (id, case_id, at, actor, kind, body, status_from, status_to) VALUES (?,?,?,?,?,?,?,?)"
    )
    .run(`up-${crypto.randomUUID()}`, caseId, new Date().toISOString(), actor, kind, body, statusFrom, statusTo);
}
